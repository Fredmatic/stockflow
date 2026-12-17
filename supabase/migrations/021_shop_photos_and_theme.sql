-- ============================================================
-- Migration 021 — product photos on the online shop + shop colour
-- Run in: Supabase Dashboard -> SQL Editor -> New query
-- Run AFTER 020. Safe to run more than once, and safe if you already
-- created the photo bucket by hand.
-- ============================================================

-- 1) Product photo address (the Products page already saves it here).
alter table products add column if not exists image_url text;

-- 2) The shop's accent colour — one of a fixed set of themes.
alter table businesses add column if not exists shop_theme text;
alter table businesses drop constraint if exists businesses_shop_theme_check;
alter table businesses
  add constraint businesses_shop_theme_check
  check (shop_theme is null or shop_theme in ('cobalt', 'sunrise', 'leaf', 'magenta', 'gold', 'plum'));

-- 3) Photo storage. Public bucket = anyone can VIEW a photo from its link
--    (needed so customers on the shop page can see it). Only the signed-in
--    owner can ADD / CHANGE / DELETE photos, and only in their own business folder
--    (files are saved as  <business id>/<product id>.jpg ).
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do update set public = true;

drop policy if exists "product images: owner can view" on storage.objects;
drop policy if exists "product images: owner can upload" on storage.objects;
drop policy if exists "product images: owner can replace" on storage.objects;
drop policy if exists "product images: owner can delete" on storage.objects;

create policy "product images: owner can view" on storage.objects
  for select to authenticated
  using (bucket_id = 'product-images'
    and (storage.foldername(name))[1] in (select id::text from public.businesses where owner_auth_id = auth.uid()));

create policy "product images: owner can upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'product-images'
    and (storage.foldername(name))[1] in (select id::text from public.businesses where owner_auth_id = auth.uid()));

create policy "product images: owner can replace" on storage.objects
  for update to authenticated
  using (bucket_id = 'product-images'
    and (storage.foldername(name))[1] in (select id::text from public.businesses where owner_auth_id = auth.uid()));

create policy "product images: owner can delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'product-images'
    and (storage.foldername(name))[1] in (select id::text from public.businesses where owner_auth_id = auth.uid()));

-- 4) The public shop feed now also returns the photo and the theme.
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
    'theme',           b.shop_theme,
    'products', coalesce((
      select jsonb_agg(item)
      from (
        select jsonb_build_object(
          'id',           p.id,
          'name',         p.name,
          'category',     c.name,
          'image_url',    p.image_url,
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

revoke all on function public_shop(text) from public;
grant execute on function public_shop(text) to anon, authenticated;
