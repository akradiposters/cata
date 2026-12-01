create table public.admins (id uuid primary key references auth.users on delete cascade);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;

create function public.is_admin() returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.admins where id = auth.uid());
$$;
revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;

create table public.categories (
  id text primary key check (id ~ '^[a-z0-9-]{1,48}$'), label text not null,
  cover text, position integer not null default 0
);
create table public.formats (
  id text primary key, dimensions text not null, width_mm integer not null,
  height_mm integer not null, price integer not null check (price between 0 and 10000000),
  custom_price integer not null check (custom_price between 0 and 10000000)
);
create table public.products (
  id text primary key check (id ~ '^[A-Z0-9-]{1,48}$'),
  category text not null references public.categories,
  name text not null, image text not null, description text not null default '',
  active boolean not null default true, featured boolean not null default false,
  is_new boolean not null default false, created_at timestamptz not null default now()
);
create table public.product_prices (
  product_id text references public.products on delete cascade,
  format_id text references public.formats,
  price integer not null check (price between 0 and 10000000),
  primary key (product_id, format_id)
);
create table public.delivery_rates (
  city text primary key, price integer not null check (price between 0 and 10000000)
);
create table public.settings (
  id boolean primary key default true check (id),
  whatsapp text not null default '212780873100' check (whatsapp ~ '^[0-9]{8,15}$'),
  free_threshold integer not null default 40000 check (free_threshold >= 0),
  default_delivery integer check (default_delivery between 0 and 10000000),
  custom_enabled boolean not null default true,
  max_file_bytes integer not null default 5000000 check (max_file_bytes between 1 and 5000000),
  max_order_bytes integer not null default 20000000 check (max_order_bytes between 1 and 20000000),
  max_photos integer not null default 20 check (max_photos between 1 and 20),
  storage_limit bigint not null default 850000000 check (storage_limit between 1 and 900000000)
);
create table public.promotions (
  id uuid primary key default gen_random_uuid(), label text not null,
  code text unique check (code ~ '^[A-Z0-9-]{1,40}$'),
  kind text not null check (kind in ('percent','fixed')),
  amount integer not null check (amount > 0 and amount <= 10000000 and (kind <> 'percent' or amount <= 100)),
  min_quantity integer not null default 1 check (min_quantity between 1 and 500),
  product_ids text[] not null default '{}',
  active boolean not null default true,
  starts_at timestamptz, ends_at timestamptz,
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  reference text unique not null default ('AK-' || upper(replace(gen_random_uuid()::text, '-', ''))),
  request_id uuid unique not null, request_hash text not null,
  name text not null, phone text not null, city text not null, address text not null, note text,
  kind text not null check (kind in ('classic','custom','mixed')),
  status text not null default 'nouvelle' check (status in ('nouvelle','confirmée','en préparation','expédiée','livrée','annulée')),
  subtotal bigint not null, discount bigint not null, delivery bigint not null, total bigint not null,
  created_at timestamptz not null default now()
);
create table public.order_lines (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders on delete cascade,
  product_id text, name text not null, format_id text not null,
  dimensions text not null, quantity integer not null, price integer not null,
  photo_path text unique
);
create index on public.order_lines(order_id);
create index on public.orders(created_at desc);
create table public.order_history (
  id bigint generated always as identity primary key, order_id uuid not null references public.orders on delete cascade,
  status text not null, changed_at timestamptz not null default now(), actor uuid
);
create table public.checkout_limits (
  id text primary key, window_start timestamptz not null, hits integer not null
);
create table public.upload_reservations (
  id uuid primary key, bytes bigint not null, created_at timestamptz not null default now()
);
alter table public.checkout_limits enable row level security;
alter table public.upload_reservations enable row level security;
revoke all on public.checkout_limits, public.upload_reservations from anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['categories','formats','products','product_prices','delivery_rates','settings','promotions']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select,insert,update,delete on public.%I to authenticated', t);
    execute format('create policy admin_manage on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
  foreach t in array array['orders','order_lines','order_history']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy admin_read on public.%I for select to authenticated using ((select public.is_admin()))', t);
  end loop;
end $$;
grant update(status) on public.orders to authenticated;
create policy admin_status on public.orders for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));

create function public.log_order_status() returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.order_history(order_id,status,actor) values(new.id,new.status,auth.uid());
  end if;
  return new;
end;
$$;
revoke all on function public.log_order_status() from public, anon, authenticated;
create trigger order_status after insert or update of status on public.orders
for each row execute function public.log_order_status();

insert into public.settings default values;
insert into public.formats values
 ('A5','14,8 × 21 cm',148,210,5000,5000), ('A4','22 × 32 cm',220,320,8000,8000),
 ('A3','32 × 42 cm',320,420,12000,12000), ('A2','40 × 60 cm',400,600,25000,25000);
insert into public.categories values
 ('football','Football','thumbs/football/5.jpg',1),('anime','Anime','thumbs/anime/4.jpg',2),
 ('art-culture','Art & Culture','thumbs/art-culture/2.jpg',3),('cars','Cars','thumbs/cars/3.jpg',4),
 ('barber','Barber','thumbs/barber/6.jpg',5),('rappers','Rappers','thumbs/rappers/3.jpg',6);
insert into public.products(id,category,name,image,featured)
select sku, c.id, c.label || ' ' || n, 'thumbs/' || c.id || '/' || n || '.jpg',
       sku in ('ART-001','FOO-003','CAR-008','RAP-005')
from public.categories c
join (values ('football','FOO',41),('anime','ANI',41),('art-culture','ART',41),
 ('cars','CAR',42),('barber','BAR',26),('rappers','RAP',35)) s(id,prefix,count) on s.id=c.id
cross join lateral generate_series(1,s.count) n
cross join lateral (select s.prefix || '-' || lpad(n::text,3,'0') as sku) k;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('catalog','catalog',true,2000000,array['image/jpeg','image/png','image/webp']),
 ('customer-photos','customer-photos',false,5000000,array['image/jpeg','image/png','image/webp']);
grant select on public.admins, public.settings, public.orders to service_role;
grant select, update on public.order_lines to service_role;
grant select, delete on public.upload_reservations, public.checkout_limits to service_role;

create function public.shop_catalog() returns jsonb language sql stable security definer
set search_path = '' as $$
select jsonb_build_object(
 'categories',(select coalesce(jsonb_agg(to_jsonb(c) order by position,id),'[]') from public.categories c),
 'formats',(select jsonb_agg(to_jsonb(f) order by width_mm) from public.formats f),
 'products',(select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('variants',(
   select jsonb_agg(jsonb_build_object('id',f.id,'dimensions',f.dimensions,'price',coalesce(pp.price,f.price))
                    order by f.width_mm)
   from public.formats f left join public.product_prices pp on pp.format_id=f.id and pp.product_id=p.id
 )) order by p.is_new desc, p.id),'[]') from public.products p where active),
 'deliveryByCity',(select coalesce(jsonb_object_agg(city,price),'{}') from public.delivery_rates),
 'promotions',(select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.promotions p
    where active and code is null and (starts_at is null or starts_at<=now()) and (ends_at is null or ends_at>now())),
 'settings',(select to_jsonb(s)-'storage_limit'-'id' from public.settings s where id)
);
$$;
revoke all on function public.shop_catalog() from public, anon, authenticated;
grant execute on function public.shop_catalog() to anon, authenticated;

create function public.shop_coupon(coupon text) returns jsonb language sql stable security definer
set search_path = '' as $$
select to_jsonb(p) from public.promotions p where active and p.code=upper(btrim(coupon))
  and (starts_at is null or starts_at<=now()) and (ends_at is null or ends_at>now());
$$;
revoke all on function public.shop_coupon(text) from public, anon, authenticated;
grant execute on function public.shop_coupon(text) to anon, authenticated;

create function public.storage_used() returns bigint language sql stable security definer
set search_path = '' as $$
 select coalesce(sum((metadata->>'size')::bigint),0)::bigint
 from storage.objects where bucket_id in ('catalog','customer-photos');
$$;
revoke all on function public.storage_used() from public, anon, authenticated;
grant execute on function public.storage_used() to service_role;

create function public.checkout_gate(key text) returns boolean language plpgsql security definer
set search_path = '' as $$
declare n integer;
begin
  insert into public.checkout_limits values (key,now(),1)
  on conflict (id) do update set
    hits = case when checkout_limits.window_start < now()-interval '10 minutes' then 1 else checkout_limits.hits+1 end,
    window_start = case when checkout_limits.window_start < now()-interval '10 minutes' then now() else checkout_limits.window_start end
  returning hits into n;
  return n <= 8;
end $$;
revoke all on function public.checkout_gate(text) from public, anon, authenticated;
grant execute on function public.checkout_gate(text) to service_role;

create function public.reserve_upload(reservation uuid, size_bytes bigint) returns boolean language plpgsql security definer
set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(48126);
  delete from public.upload_reservations where created_at < now()-interval '30 minutes';
  if size_bytes <= 0 or size_bytes + public.storage_used() +
     (select coalesce(sum(bytes),0) from public.upload_reservations) >
     (select storage_limit from public.settings where id) then return false;
  end if;
  insert into public.upload_reservations values(reservation,size_bytes,now());
  return true;
end $$;
revoke all on function public.reserve_upload(uuid,bigint) from public, anon, authenticated;
grant execute on function public.reserve_upload(uuid,bigint) to service_role;
