-- Shop location link: a Google Maps (or similar) link the owner pastes in
-- Business info. The public shop shows a "Directions" button that opens it.
alter table businesses add column if not exists shop_map_url text;

-- Replaces the version from 022 (adds map_url).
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
    'map_url',         b.shop_map_url,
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
          'category',     nullif(btrim(to_jsonb(p) ->> 'category'), ''),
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
              'id',        ps.variant_id,
              'name',      pv.name,
              'sub_name',  nullif(btrim(pv.sub_name), ''),
              'image_url', pv.image_url,
              'price',     ps.selling_price,
              'status',    ps.status
            ) order by pv.name, pv.sub_name)
            from product_stock ps
            join product_variants pv on pv.id = ps.variant_id
            where ps.product_id = p.id and ps.variant_id is not null
          ), '[]'::jsonb) else '[]'::jsonb end
        ) as item
        from products p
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