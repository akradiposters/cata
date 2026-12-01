-- Legacy customer references remain valid. Only new orders use the short
-- reference in both the receipt and the administration panel.
create sequence public.order_commercial_numbers as bigint;
revoke all on sequence public.order_commercial_numbers from public, anon, authenticated;
grant usage on sequence public.order_commercial_numbers to service_role;

alter table public.orders
  add column commercial_reference text,
  add column archived_at timestamptz,
  add column is_test boolean not null default false,
  add constraint orders_archive_closed check (archived_at is null or status in ('livrée','annulée'));

select setval('public.order_commercial_numbers',
  coalesce(max(substring(reference from 4)::bigint), 0) + 1, false)
from public.orders where reference ~ '^AK-[0-9]{6,15}$';

create function public.next_commercial_reference() returns text
language sql volatile set search_path = '' as $$
  select 'AK-' || lpad(n, greatest(6, length(n)), '0')
  from (select nextval('public.order_commercial_numbers')::text as n) seq;
$$;
revoke all on function public.next_commercial_reference() from public, anon, authenticated;
grant execute on function public.next_commercial_reference() to service_role;

update public.orders set commercial_reference = case
  when reference ~ '^AK-[0-9]{6,15}$' then reference
  else public.next_commercial_reference()
end;

alter table public.orders alter column commercial_reference set not null,
  alter column commercial_reference set default public.next_commercial_reference(),
  alter column reference drop default,
  add constraint orders_commercial_reference_unique unique (commercial_reference);

create function public.assign_customer_reference() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.reference is null then new.reference := new.commercial_reference; end if;
  return new;
end;
$$;
revoke all on function public.assign_customer_reference() from public, anon, authenticated;
create trigger orders_customer_reference before insert on public.orders
for each row execute function public.assign_customer_reference();

grant update (archived_at, is_test) on public.orders to authenticated;

create view public.admin_order_list with (security_invoker = true) as
select o.id, o.reference, o.commercial_reference, o.created_at, o.status, o.kind,
       o.name, o.phone, o.city, o.total, o.archived_at, o.is_test,
       (select coalesce(sum(l.quantity),0) from public.order_lines l where l.order_id=o.id) as product_count
from public.orders o;
revoke all on public.admin_order_list from public, anon, authenticated;
grant select on public.admin_order_list to authenticated;
