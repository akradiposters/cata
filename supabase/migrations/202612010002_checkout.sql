create function public.place_order(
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
    shipping := coalesce((select price from public.delivery_rates where city=customer->>'cityKey'),config.default_delivery);
    if shipping is null then raise exception 'unknown_delivery'; end if;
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
revoke all on function public.place_order(uuid,text,jsonb,jsonb,text,bigint) from public, anon, authenticated;
grant execute on function public.place_order(uuid,text,jsonb,jsonb,text,bigint) to service_role;

create function public.abandoned_photos() returns setof text language sql stable security definer
set search_path = '' as $$
  select name from storage.objects o where bucket_id='customer-photos' and created_at < now()-interval '24 hours'
    and not exists (select 1 from public.order_lines where photo_path=o.name) limit 200;
$$;
revoke all on function public.abandoned_photos() from public, anon, authenticated;
grant execute on function public.abandoned_photos() to service_role;

create function public.abandoned_catalog_images() returns setof text language sql stable security definer
set search_path = '' as $$
  select name from storage.objects o where bucket_id='catalog' and created_at < now()-interval '24 hours'
    and not exists (select 1 from public.products p where right(p.image,length(o.name)+1)='/'||o.name)
    and not exists (select 1 from public.categories c where right(c.cover,length(o.name)+1)='/'||o.name)
    limit 200;
$$;
revoke all on function public.abandoned_catalog_images() from public, anon, authenticated;
grant execute on function public.abandoned_catalog_images() to service_role;

create function public.redact_order(order_key uuid) returns void language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from public.order_lines where order_id=order_key and photo_path is not null)
  then raise exception 'remove_photos_first'; end if;
  update public.orders set name='Données supprimées', phone='', city='', address='', note=null,
    request_hash='' where id=order_key and status in ('livrée','annulée');
  if not found then raise exception 'order_not_closed'; end if;
end $$;
revoke all on function public.redact_order(uuid) from public, anon, authenticated;
grant execute on function public.redact_order(uuid) to service_role;

create function public.admin_metrics() returns jsonb language sql stable security invoker
set search_path = '' as $$
 select case when public.is_admin() then jsonb_build_object(
   'revenue',(select coalesce(sum(total),0) from public.orders where status='livrée'),
   'count',(select count(*) from public.orders),
   'pending',(select count(*) from public.orders where status in ('nouvelle','confirmée','en préparation','expédiée')),
   'delivered',(select count(*) from public.orders where status='livrée'),
   'cancelled',(select count(*) from public.orders where status='annulée'),
   'sales',(select coalesce(jsonb_agg(to_jsonb(s) order by day),'[]') from (
      select (created_at at time zone 'Africa/Casablanca')::date as day,count(*) as orders,sum(total) as total
      from public.orders where status='livrée' and created_at>=now()-interval '30 days' group by 1
   ) s),
   'top',(select coalesce(jsonb_agg(to_jsonb(t) order by quantity desc),'[]') from (
      select product_id,max(l.name) as name,sum(quantity) as quantity
      from public.order_lines l join public.orders o on o.id=l.order_id
      where o.status='livrée' and product_id is not null group by product_id order by quantity desc limit 10
   ) t)
 ) else null end;
$$;
revoke all on function public.admin_metrics() from public, anon, authenticated;
grant execute on function public.admin_metrics() to authenticated;

create function public.admin_save_product(record jsonb, prices jsonb, is_create boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  sku text := record->>'id';
  item jsonb;
begin
  if not public.is_admin() then raise insufficient_privilege; end if;
  if is_create then
    insert into public.products (id,category,name,image,description,active,featured,is_new)
    values (sku,record->>'category',record->>'name',record->>'image',record->>'description',
      (record->>'active')::boolean,(record->>'featured')::boolean,(record->>'is_new')::boolean);
  else
    update public.products set category=record->>'category',name=record->>'name',image=record->>'image',
      description=record->>'description',active=(record->>'active')::boolean,
      featured=(record->>'featured')::boolean,is_new=(record->>'is_new')::boolean where id=sku;
    if not found then raise no_data_found; end if;
  end if;
  delete from public.product_prices where product_id=sku;
  for item in select value from jsonb_array_elements(prices) loop
    insert into public.product_prices values(sku,item->>'format',(item->>'price')::integer);
  end loop;
end $$;
revoke all on function public.admin_save_product(jsonb,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.admin_save_product(jsonb,jsonb,boolean) to authenticated;
