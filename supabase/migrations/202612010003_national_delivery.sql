-- Monetary amounts stay in centimes. Preserve historical orders and old city rates.
update public.settings set default_delivery = 3000, free_threshold = 40000 where id;
alter table public.settings alter column default_delivery set default 3000;
alter table public.settings alter column default_delivery set not null;

-- Retain the empty deliveryByCity key for storefront versions already in use.
create or replace function public.shop_catalog() returns jsonb language sql stable security definer
set search_path = '' as $$
select jsonb_build_object(
 'categories',(select coalesce(jsonb_agg(to_jsonb(c) order by position,id),'[]') from public.categories c),
 'formats',(select jsonb_agg(to_jsonb(f) order by width_mm) from public.formats f),
 'products',(select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('variants',(
   select jsonb_agg(jsonb_build_object('id',f.id,'dimensions',f.dimensions,'price',coalesce(pp.price,f.price))
                    order by f.width_mm)
   from public.formats f left join public.product_prices pp on pp.format_id=f.id and pp.product_id=p.id
 )) order by p.is_new desc, p.id),'[]') from public.products p where active),
 'deliveryByCity','{}'::jsonb,
 'promotions',(select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.promotions p
    where active and code is null and (starts_at is null or starts_at<=now()) and (ends_at is null or ends_at>now())),
 'settings',(select to_jsonb(s)-'storage_limit'-'id' from public.settings s where id)
);
$$;

create or replace function public.place_order(
  request_key uuid, fingerprint text, customer jsonb, items jsonb, coupon text, expected_total bigint
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  previous public.orders%rowtype;
  config public.settings%rowtype;
  item jsonb;
  verified jsonb := '[]';
  sku text;
  title text;
  dimension text;
  format_code text;
  photo text;
  count_units integer;
  units integer := 0;
  custom_count integer := 0;
  price_each integer;
  amount bigint := 0;
  saving bigint := 0;
  shipping bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(request_key::text,0));
  select * into previous from public.orders where request_id=request_key;
  if found then
    if previous.request_hash <> fingerprint then raise exception 'request_conflict'; end if;
    return jsonb_build_object('reference',previous.reference,'total',previous.total,'created',false);
  end if;

  select * into strict config from public.settings where id;
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) not between 1 and 100
     or length(coalesce(btrim(customer->>'name'),'')) not between 2 and 100
     or coalesce(customer->>'phone','') !~ '^[+0-9 ().-]{8,24}$'
     or length(regexp_replace(customer->>'phone','[^0-9]','','g')) not between 8 and 15
     or length(coalesce(btrim(customer->>'city'),'')) not between 2 and 80
     or length(coalesce(btrim(customer->>'address'),'')) not between 5 and 250
     or length(coalesce(customer->>'note','')) > 500 then raise exception 'invalid_order'; end if;

  for item in select value from jsonb_array_elements(items) loop
    sku := nullif(item->>'productId','');
    photo := nullif(item->>'photo','');
    count_units := (item->>'quantity')::integer;
    format_code := item->>'variantId';
    if count_units is null or count_units not between 1 and 99 then raise exception 'invalid_order'; end if;
    if sku is null then
      if not config.custom_enabled or photo is null then raise exception 'invalid_order'; end if;
      custom_count := custom_count + 1;
      title := 'Poster personnalisé';
      select custom_price, dimensions into strict price_each, dimension from public.formats where id=format_code;
    else
      if photo is not null then raise exception 'invalid_order'; end if;
      select p.name, coalesce(pp.price,f.price), f.dimensions into strict title,price_each,dimension
      from public.products p cross join public.formats f left join public.product_prices pp
        on pp.product_id=sku and pp.format_id=f.id
      where p.id=sku and p.active and f.id=format_code;
    end if;
    units := units + count_units;
    amount := amount + price_each::bigint * count_units;
    verified := verified || jsonb_build_array(jsonb_build_object('sku',sku,'title',title,
       'format',format_code,'dimensions',dimension,'quantity',count_units,'price',price_each,'photo',photo));
  end loop;
  if units > 500 then raise exception 'invalid_order'; end if;
  select coalesce(max(least(eligible.subtotal, case when kind='percent'
    then (eligible.subtotal * p.amount + 50) / 100 else p.amount end)),0)
  into saving from public.promotions p
  cross join lateral (
    select sum((z->>'quantity')::integer) as quantity,
           sum((z->>'price')::bigint * (z->>'quantity')::integer) as subtotal
    from jsonb_array_elements(verified) z
    where cardinality(p.product_ids)=0 or z->>'sku'=any(p.product_ids)
  ) eligible
  where p.active and p.min_quantity <= eligible.quantity
    and (p.starts_at is null or p.starts_at<=now()) and (p.ends_at is null or p.ends_at>now())
    and (p.code is null or p.code=upper(btrim(coupon)));
  if amount-saving > config.free_threshold then shipping := 0;
  else
    shipping := config.default_delivery;
  end if;
  if expected_total is distinct from amount-saving+shipping then raise exception 'price_changed'; end if;

  insert into public.orders(request_id,request_hash,name,phone,city,address,note,kind,subtotal,discount,delivery,total)
  values(request_key,fingerprint,btrim(customer->>'name'),btrim(customer->>'phone'),btrim(customer->>'city'),
    btrim(customer->>'address'),nullif(btrim(customer->>'note'),''),
    case when custom_count=0 then 'classic' when custom_count=jsonb_array_length(items) then 'custom' else 'mixed' end,
    amount,saving,shipping,amount-saving+shipping)
  returning * into previous;
  insert into public.order_lines(order_id,product_id,name,format_id,dimensions,quantity,price,photo_path)
  select previous.id,z->>'sku',z->>'title',z->>'format',z->>'dimensions',
    (z->>'quantity')::integer,(z->>'price')::integer,z->>'photo' from jsonb_array_elements(verified) z;
  return jsonb_build_object('reference',previous.reference,'total',previous.total,'created',true);
end $$;
