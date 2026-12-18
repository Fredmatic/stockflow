-- Customers can no longer order items that have no selling price.
-- (Replaces place_online_order from 022.)
create or replace function place_online_order(
  p_slug text, p_name text, p_phone text, p_note text, p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b record;
  it jsonb;
  v_pid uuid;
  v_vid uuid;
  v_qty int;
  r record;
  v_digits text;
  v_phone text;
  v_name text;
  v_note text;
  v_total numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_problems jsonb := '[]'::jsonb;
  v_order online_orders%rowtype;
  v_label text;
  v_tracked boolean;
begin
  select id, name into b from businesses where shop_enabled = true and shop_slug = lower(p_slug);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'shop_closed');
  end if;

  v_name  := left(btrim(coalesce(p_name, '')), 60);
  v_note  := left(btrim(coalesce(p_note, '')), 160);
  v_phone := left(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), 20);
  v_digits := regexp_replace(v_phone, '[^0-9]', '', 'g');
  if length(v_digits) < 9 then
    return jsonb_build_object('ok', false, 'error', 'phone');
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 30 then
    return jsonb_build_object('ok', false, 'error', 'items');
  end if;

  -- Anti-spam: a phone number can place 5 orders an hour; a shop can receive 60 new orders an hour.
  if (select count(*) from online_orders
      where business_id = b.id and customer_phone = v_phone and created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  if (select count(*) from online_orders
      where business_id = b.id and status = 'new' and created_at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    begin
      v_pid := (it ->> 'product_id')::uuid;
      v_vid := nullif(it ->> 'variant_id', '')::uuid;
      v_qty := least(greatest((it ->> 'qty')::int, 1), 99);
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'items');
    end;

    select ps.quantity_on_hand, ps.selling_price, p.name as pname, p.attributes as attrs,
           pv.name as vname, pv.sub_name as vsub
      into r
      from product_stock ps
      join products p on p.id = ps.product_id and p.is_active = true
      left join product_variants pv on pv.id = ps.variant_id
     where ps.business_id = b.id
       and ps.product_id = v_pid
       and ps.variant_id is not distinct from v_vid;

    if not found then
      v_problems := v_problems || jsonb_build_object('product_id', v_pid, 'variant_id', v_vid, 'reason', 'unavailable');
      continue;
    end if;

    v_label := case when r.vname is null then null
                    when r.vsub is not null and btrim(r.vsub) <> '' then r.vname || ' – ' || r.vsub
                    else r.vname end;

    -- An item with no selling price can't be ordered (it would be sold for nothing).
    if coalesce(r.selling_price, 0) <= 0 then
      v_problems := v_problems || jsonb_build_object(
        'product_id', v_pid, 'variant_id', v_vid, 'name', r.pname, 'variant_label', v_label,
        'reason', 'no_price');
      continue;
    end if;

    -- Items made to order (e.g. restaurant dishes) are not counted in stock.
    v_tracked := coalesce(r.attrs ->> 'track_stock', 'true') <> 'false';
    if v_tracked and r.quantity_on_hand < v_qty then
      v_problems := v_problems || jsonb_build_object(
        'product_id', v_pid, 'variant_id', v_vid, 'name', r.pname, 'variant_label', v_label,
        'reason', 'stock', 'available', greatest(r.quantity_on_hand, 0));
      continue;
    end if;

    v_total := v_total + v_qty * r.selling_price;
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_pid, 'variant_id', v_vid, 'name', r.pname, 'variant_label', v_label,
      'qty', v_qty, 'price', r.selling_price);
  end loop;

  if jsonb_array_length(v_problems) > 0 then
    return jsonb_build_object('ok', false, 'error', 'stock', 'problems', v_problems);
  end if;

  insert into online_orders (business_id, customer_name, customer_phone, note, total)
  values (b.id, nullif(v_name, ''), v_phone, nullif(v_note, ''), v_total)
  returning * into v_order;

  insert into online_order_items (order_id, business_id, product_id, variant_id, name, variant_label, quantity, unit_price)
  select v_order.id, b.id, (l ->> 'product_id')::uuid, nullif(l ->> 'variant_id', '')::uuid,
         l ->> 'name', l ->> 'variant_label', (l ->> 'qty')::int, (l ->> 'price')::numeric
    from jsonb_array_elements(v_lines) l;

  return jsonb_build_object('ok', true, 'ref', 'WEB-' || v_order.order_no, 'total', v_total);
end;
$$;

revoke all on function place_online_order(text, text, text, text, jsonb) from public;
grant execute on function place_online_order(text, text, text, text, jsonb) to anon, authenticated;
