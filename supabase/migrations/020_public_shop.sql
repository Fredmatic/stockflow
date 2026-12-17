-- ============================================================
-- Migration 020 — public online shop  (yourapp.com/shop/<name>)
-- Run in: Supabase Dashboard -> SQL Editor -> New query
-- Safe to run more than once.
--
-- The public shop page is opened by people who are NOT logged in, so it
-- never reads your tables directly (they stay locked by Row Level Security).
-- Instead it calls ONE function, public_shop(), which returns only what a
-- customer may see: product name, category, selling price and whether it is
-- in stock. It never returns cost price, profit, exact quantities, barcodes,
-- IMEIs, customers or sales.
-- ============================================================

-- 1) Per-business switches. The shop is OFF until the owner turns it on.
alter table businesses
add column if not exists shop_enabled boolean not null default false,
add column if not exists shop_slug text;

-- 2) Slug = the web address part: lowercase letters, numbers, hyphens (3–40 chars), unique.
alter table businesses
drop constraint if exists businesses_shop_slug_format;

alter table businesses
add constraint businesses_shop_slug_format check (
    shop_slug is null
    or shop_slug ~ '^[a-z0-9][a-z0-9-]{2,39}$'
);

create unique index if not exists businesses_shop_slug_key on businesses (shop_slug)
where
    shop_slug is not null;

-- 3) The one public door.
create or replace function public_shop(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'name',            b.name,
    'tagline',         b.tagline,
    'location',        b.location,
    'phone',           b.phone,
    'social_platform', b.social_platform,
    'social_handle',   b.social_handle,
    'country_code',    b.settings ->> 'country_code',
    'products', coalesce((
      select jsonb_agg(item)
      from (
        select jsonb_build_object(
          'id',           p.id,
          'name',         p.name,
          'category',     c.name,
          'has_variants', p.has_variants,
          'price',        p.selling_price,
          -- 'in_stock' | 'low_stock' | 'out_of_stock' — never the exact number
          'status', (
            select ps.status from product_stock ps
            where ps.product_id = p.id and ps.variant_id is null
          ),
          'variants', case when p.has_variants then coalesce((
            select jsonb_agg(jsonb_build_object(
              'id',     ps.variant_id,
              'name',   ps.variant_name,
              'price',  ps.selling_price,
              'status', ps.status
            ) order by ps.variant_name)
            from product_stock ps
            where ps.product_id = p.id and ps.variant_id is not null
          ), '[]'::jsonb) else '[]'::jsonb end
        ) as item
        from products p
        left join categories c on c.id = p.category_id
        where p.business_id = b.id and p.is_active = true
        order by p.name
      ) x
    ), '[]'::jsonb)
  )
  from businesses b
  where b.shop_enabled = true
    and b.shop_slug = lower(p_slug)
  limit 1;
$$;

revoke all on function public_shop (text) from public;

grant execute on function public_shop (text) to anon, authenticated;