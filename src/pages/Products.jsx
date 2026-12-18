import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import Spinner from '../components/Spinner'
import RemoveStockModal from '../components/RemoveStockModal'
import { ScannerModal, ScanIcon } from '../components/Scanner'
import { getProfile, expiryStatus, daysUntil } from '../lib/businessTypes'

// What each kind of business sells, and what it needs to know about each item,
// lives in lib/businessTypes.js (pharmacy: batch & expiry, phones: IMEI,
// boutique: size & season, hardware: unit & contractor price…).

export default function Products() {
  const { business } = useAuth()
  const [products, setProducts] = useState([])
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [loading, setLoading] = useState(true)
  const profile = getProfile(business)

  useEffect(() => {
    if (business) load()
  }, [business])

  async function load() {
    setLoading(true)
    const [{ data: productsData }, { data: stockData }] = await Promise.all([
      supabase
        .from('products')
        .select('*')
        .eq('business_id', business.id)
        .eq('is_active', true)
        .order('name'),
      supabase
        .from('product_stock')
        .select('product_id, variant_id, quantity_on_hand, status, selling_price')
        .eq('business_id', business.id),
    ])

    // Group sellable rows (simple products, or each variant) by parent product.
    const byProduct = {}
    for (const s of stockData || []) {
      if (!byProduct[s.product_id]) byProduct[s.product_id] = []
      byProduct[s.product_id].push(s)
    }

    const merged = (productsData || []).map((p) => {
      const rows = byProduct[p.id] || []
      const totalQty = rows.reduce((sum, r) => sum + (r.quantity_on_hand || 0), 0)
      let status = 'out_of_stock'
      if (rows.some((r) => r.status === 'in_stock')) status = 'in_stock'
      else if (rows.some((r) => r.status === 'low_stock')) status = 'low_stock'
      const prices = rows.map((r) => Number(r.selling_price) || 0)
      return {
        ...p,
        stock: { quantity_on_hand: totalQty, status },
        variantCount: rows.length,
        priceRange: prices.length ? [Math.min(...prices), Math.max(...prices)] : [0, 0],
      }
    })
    setProducts(merged)
    setLoading(false)
  }

  function openNew() {
    setEditing(null)
    setShowForm(true)
  }

  function openEdit(p) {
    setEditing(p)
    setShowForm(true)
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-display text-xl font-semibold">{profile.vocab.products}</h1>
          <p className="text-muted text-sm">{profile.vocab.productsSubtitle}</p>
        </div>
        <button onClick={openNew} className="btn-primary">+ Add {profile.vocab.product.toLowerCase()}</button>
      </div>

      {loading ? (
        <Spinner />
      ) : products.length === 0 ? (
        <p className="card px-4 py-8 text-center text-sm text-muted">
          No {profile.vocab.products.toLowerCase()} yet. Add your first one to get started.
        </p>
      ) : (
        <div className="card divide-y divide-line">
          {products.map((p) => (
            <button
              key={p.id}
              onClick={() => openEdit(p)}
              className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-paper"
            >
              <div className="flex items-center gap-3 min-w-0">
                {p.image_url ? (
                  <img src={p.image_url} alt="" className="w-10 h-10 rounded-md object-cover border border-line shrink-0" />
                ) : (
                  <div className="w-10 h-10 rounded-md bg-paper border border-line shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-medium">
                    {p.name}
                    {p.has_variants && (
                      <span className="ml-2 text-xs text-brand-dark bg-brand-light rounded-full px-2 py-0.5">
                        {p.variantCount} type{p.variantCount === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                  {(p.category || p.attributes?.brand || p.attributes?.requires_prescription || p.attributes?.expiry_date || p.attributes?.track_stock === false) && (
                    <div className="text-xs text-muted mt-0.5 flex flex-wrap gap-1">
                      {p.category && <span className="bg-paper border border-line rounded px-1.5 py-0.5">{p.category}</span>}
                      {p.attributes?.brand && <span className="bg-paper border border-line rounded px-1.5 py-0.5">{p.attributes.brand}</span>}
                      {p.attributes?.requires_prescription && <span className="rounded px-1.5 py-0.5 bg-amber-light text-amber">Rx only</span>}
                      {p.attributes?.track_stock === false && <span className="bg-paper border border-line rounded px-1.5 py-0.5">Made to order</span>}
                      <ExpiryChip date={p.attributes?.expiry_date} warnDays={profile.products.expiry?.warnDays ?? 30} />
                    </div>
                  )}
                  <div className="text-xs text-muted">
                    {p.has_variants ? (
                      p.priceRange[0] === p.priceRange[1]
                        ? `UGX ${p.priceRange[0].toLocaleString()}`
                        : `UGX ${p.priceRange[0].toLocaleString()}–${p.priceRange[1].toLocaleString()}`
                    ) : (
                      <>{p.sku ? `SKU ${p.sku} · ` : ''}UGX {Number(p.selling_price).toLocaleString()}</>
                    )}
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm">{p.stock.quantity_on_hand}</div>
                <StatusLabel status={p.stock.status} />
              </div>
            </button>
          ))}
        </div>
      )}

      {showForm && (
        <ProductForm
          business={business}
          product={editing}
          onClose={() => setShowForm(false)}
          onSaved={() => { setShowForm(false); load() }}
        />
      )}
    </div>
  )
}

function ExpiryChip({ date, warnDays }) {
  const status = expiryStatus(date, warnDays)
  if (!status || status === 'ok') return null
  const d = daysUntil(date)
  return status === 'expired' ? (
    <span className="rounded px-1.5 py-0.5 bg-brick-light text-brick">Expired</span>
  ) : (
    <span className="rounded px-1.5 py-0.5 bg-amber-light text-amber">Expires in {d} day{d === 1 ? '' : 's'}</span>
  )
}

function ExtraField({ field, value, onChange }) {
  if (field.type === 'checkbox') {
    return (
      <label className="flex items-start gap-2 text-sm py-1">
        <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} className="w-4 h-4 mt-0.5" />
        <span>
          {field.label}
          {field.hint && <span className="block text-xs text-muted">{field.hint}</span>}
        </span>
      </label>
    )
  }
  return (
    <Field label={field.label}>
      {field.type === 'select' ? (
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          {field.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input
          className="input"
          type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
          min={field.type === 'number' ? '0' : undefined}
          value={value}
          placeholder={field.placeholder || ''}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {field.hint && <span className="text-xs text-muted mt-1 block">{field.hint}</span>}
    </Field>
  )
}

function StatusLabel({ status }) {
  const map = {
    in_stock: { text: 'In stock', color: 'var(--color-brand-dark)' },
    low_stock: { text: 'Low stock', color: 'var(--color-amber)' },
    out_of_stock: { text: 'Out of stock', color: 'var(--color-brick)' },
  }
  const s = map[status] || map.in_stock
  return <div className="text-xs" style={{ color: s.color }}>{s.text}</div>
}

let tempIdCounter = 0
function tempId() {
  tempIdCounter += 1
  return `tmp-${tempIdCounter}`
}

async function uploadProductImage(businessId, productId, file) {
  const ext = file.name.split('.').pop() || 'jpg'
  const path = `${businessId}/${productId}.${ext}`
  const { error: uploadError } = await supabase.storage
    .from('product-images')
    .upload(path, file, { upsert: true, cacheControl: '3600' })
  if (uploadError) throw uploadError
  const { data } = supabase.storage.from('product-images').getPublicUrl(path)
  return data.publicUrl + '?t=' + Date.now() // cache-bust so updated photos show immediately
}

async function uploadVariantImage(businessId, variantId, file) {
  const path = `${businessId}/variants/${variantId}.jpg`
  const { error: uploadError } = await supabase.storage
    .from('product-images')
    .upload(path, file, { upsert: true, cacheControl: '3600', contentType: 'image/jpeg' })
  if (uploadError) throw uploadError
  const { data } = supabase.storage.from('product-images').getPublicUrl(path)
  return data.publicUrl + '?t=' + Date.now()
}

function ProductForm({ business, product, onClose, onSaved }) {
  const { activeStaff, setBusiness } = useAuth()
  const profile = getProfile(business)
  const isElectronics = business?.type === 'electronics'
  const isEditing = !!product

  const [hasVariants, setHasVariants] = useState(product ? !!product.has_variants : profile.products.defaultVariants)
  const [variants, setVariants] = useState([]) // existing variants, when editing
  const [newVariantRows, setNewVariantRows] = useState([
    { key: tempId(), name: '', sub_name: '', cost_price: '', selling_price: '', starting_quantity: '' },
  ])
  const [loadingVariants, setLoadingVariants] = useState(isEditing && product?.has_variants)

  const template = profile.products

  const [form, setForm] = useState({
    name: product?.name || '',
    category: product?.category || '',
    sku: product?.sku || '',
    barcode: product?.barcode || '',
    cost_price: product?.cost_price || '',
    selling_price: product?.selling_price || '',
    reorder_level: product?.reorder_level ?? 5,
    starting_quantity: 0,
  })
  // Extra details this kind of business tracks (batch no., IMEI, size, brand…).
  // Existing values are kept even if a field is later removed from the profile.
  const [extras, setExtras] = useState(() => {
    const init = {}
    for (const f of profile.products.fields) {
      const existing = product?.attributes?.[f.key]
      if (f.type === 'checkbox') {
        // "Count in stock" is on unless it was explicitly switched off (older items have no value = counted).
        if (f.key === 'track_stock') init[f.key] = product ? existing !== false : !!f.default
        else init[f.key] = product ? !!existing : !!f.default
      }
      else init[f.key] = existing ?? ''
    }
    return init
  })
  const setExtra = (key, value) => setExtras((e) => ({ ...e, [key]: value }))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [imageFile, setImageFile] = useState(null)
  const [imagePreview, setImagePreview] = useState(product?.image_url || null)
  const [removeImage, setRemoveImage] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [removingStock, setRemovingStock] = useState(false)

  useEffect(() => {
    if (isEditing && product?.has_variants) {
      supabase
        .from('product_variants')
        .select('*')
        .eq('product_id', product.id)
        .eq('is_active', true)
        .order('created_at')
        .then(({ data }) => {
          setVariants(data || [])
          setLoadingVariants(false)
        })
    }
  }, [isEditing, product])

  function set(key, value) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  function handleScan(code) {
    set('barcode', code)
    setScanning(false)
  }

  function addNewVariantRow() {
    setNewVariantRows((rows) => [
      ...rows,
      { key: tempId(), name: '', cost_price: '', selling_price: '', starting_quantity: '' },
    ])
  }

  function removeNewVariantRow(key) {
    setNewVariantRows((rows) => (rows.length > 1 ? rows.filter((r) => r.key !== key) : rows))
  }

  function setNewVariantField(key, field, value) {
    setNewVariantRows((rows) => rows.map((r) => (r.key === key ? { ...r, [field]: value } : r)))
  }

  function setExistingVariantField(id, field, value) {
    setVariants((rows) => rows.map((r) => (r.id === id ? { ...r, [field]: value } : r)))
  }

  async function removeExistingVariant(id) {
    setBusy(true)
    await supabase.from('product_variants').update({ is_active: false }).eq('id', id)
    setVariants((rows) => rows.filter((r) => r.id !== id))
    setBusy(false)
  }

  // Starting stock is treated as a stock purchase. The stock movement records
  // the inventory, while the capital transaction reduces available capital and
  // makes the purchase visible in Spending.
  async function recordStartingStock({ productId, variantId = null, quantity, unitCost, label }) {
    const qty = Number(quantity) || 0
    const cost = Number(unitCost) || 0
    if (qty <= 0) return

    const totalCost = qty * cost
    const { data: movement, error: movementError } = await supabase
      .from('stock_movements')
      .insert({
        product_id: productId,
        variant_id: variantId,
        business_id: business.id,
        type: 'restock',
        quantity: qty,
        unit_cost: cost > 0 ? cost : null,
        note: 'Starting stock',
        staff_user_id: activeStaff?.id || null,
      })
      .select()
      .single()
    if (movementError) throw movementError

    if (totalCost <= 0) return

    const { data: latestBusiness, error: balanceReadError } = await supabase
      .from('businesses')
      .select('capital_balance')
      .eq('id', business.id)
      .single()
    if (balanceReadError) throw balanceReadError

    const newBalance = Number(latestBusiness?.capital_balance || 0) - totalCost
    const { error: balanceError } = await supabase
      .from('businesses')
      .update({ capital_balance: newBalance })
      .eq('id', business.id)
    if (balanceError) throw balanceError

    const { error: txnError } = await supabase
      .from('capital_transactions')
      .insert({
        business_id: business.id,
        type: 'stock_purchase',
        amount: -totalCost,
        product_id: productId,
        variant_id: variantId,
        note: `Starting stock: ${qty} x ${label}`,
        staff_user_id: activeStaff?.id || null,
        stock_movement_id: movement?.id || null,
      })
    if (txnError) throw txnError

    setBusiness((prev) => (prev ? { ...prev, capital_balance: newBalance } : prev))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')

    if (hasVariants && !isEditing) {
      const cleanRows = newVariantRows.filter((r) => r.name.trim())
      if (cleanRows.length === 0) {
        setError('Add at least one type (e.g. Ceramic) with a name.')
        return
      }
    }

    const missingPrice = hasVariants
      ? [...(isEditing ? variants.filter((v) => !v._remove) : []), ...newVariantRows.filter((r) => r.name.trim())].some((v) => !(Number(v.selling_price) > 0))
      : !(Number(form.selling_price) > 0)
    if (missingPrice && !confirm('No selling price is set. A sale at UGX 0 counts as a loss, and the item stays hidden from your online shop.\n\nSave without a selling price?')) return

    setBusy(true)
    // Start from what the item already had so nothing is silently lost.
    const attributes = { ...(product?.attributes || {}) }
    for (const f of profile.products.fields) {
      const v = extras[f.key]
      if (f.type === 'checkbox') {
        if (f.key === 'track_stock') attributes.track_stock = !!v // explicit true/false
        else if (v) attributes[f.key] = true
        else delete attributes[f.key]
      } else if (v === '' || v === null || v === undefined) {
        delete attributes[f.key]
      } else {
        attributes[f.key] = f.type === 'number' ? Number(v) : v
      }
    }

    const payload = {
      business_id: business.id,
      name: form.name,
      category: form.category || null,
      sku: hasVariants ? null : (form.sku || null),
      barcode: hasVariants ? null : (form.barcode || null),
      cost_price: hasVariants ? 0 : (Number(form.cost_price) || 0),
      selling_price: hasVariants ? 0 : (Number(form.selling_price) || 0),
      reorder_level: hasVariants ? 5 : (Number(form.reorder_level) || 0),
      attributes,
      has_variants: hasVariants,
    }

    try {
      if (product) {
        const { error: err } = await supabase.from('products').update(payload).eq('id', product.id)
        if (err) throw err

        if (imageFile) {
          const url = await uploadProductImage(business.id, product.id, imageFile)
          await supabase.from('products').update({ image_url: url }).eq('id', product.id)
        } else if (removeImage) {
          await supabase.from('products').update({ image_url: null }).eq('id', product.id)
        }

        if (hasVariants) {
          // Save edits to existing variants.
          for (const v of variants) {
            let image // undefined = leave the photo alone
            if (v._file) image = await uploadVariantImage(business.id, v.id, v._file)
            else if (v._remove) image = null
            const { error: vErr } = await supabase
              .from('product_variants')
              .update({
                ...(image !== undefined ? { image_url: image } : {}),
                name: v.name,
                sub_name: v.sub_name?.trim() || null,
                cost_price: Number(v.cost_price) || 0,
                selling_price: Number(v.selling_price) || 0,
                reorder_level: Number(v.reorder_level) || 5,
                sku: v.sku || null,
                barcode: v.barcode || null,
              })
              .eq('id', v.id)
            if (vErr) throw vErr
          }
          // Insert any newly added type rows.
          const cleanRows = newVariantRows.filter((r) => r.name.trim())
          for (const r of cleanRows) {
            const { data: createdVariant, error: vErr } = await supabase
              .from('product_variants')
              .insert({
                product_id: product.id,
                business_id: business.id,
                name: r.name.trim(),
                sub_name: r.sub_name?.trim() || null,
                cost_price: Number(r.cost_price) || 0,
                selling_price: Number(r.selling_price) || 0,
              })
              .select()
              .single()
            if (vErr) throw vErr
            if (r._file) {
              const url = await uploadVariantImage(business.id, createdVariant.id, r._file)
              await supabase.from('product_variants').update({ image_url: url }).eq('id', createdVariant.id)
            }
            if (Number(r.starting_quantity) > 0) {
              await recordStartingStock({
                productId: product.id,
                variantId: createdVariant.id,
                quantity: r.starting_quantity,
                unitCost: r.cost_price,
                label: `${r.name.trim()}${r.sub_name?.trim() ? ` — ${r.sub_name.trim()}` : ''}`,
              })
            }
          }
        }
      } else {
        const { data, error: err } = await supabase.from('products').insert(payload).select().single()
        if (err) throw err

        if (imageFile) {
          const url = await uploadProductImage(business.id, data.id, imageFile)
          await supabase.from('products').update({ image_url: url }).eq('id', data.id)
        }

        if (hasVariants) {
          const cleanRows = newVariantRows.filter((r) => r.name.trim())
          for (const r of cleanRows) {
            const { data: createdVariant, error: vErr } = await supabase
              .from('product_variants')
              .insert({
                product_id: data.id,
                business_id: business.id,
                name: r.name.trim(),
                sub_name: r.sub_name?.trim() || null,
                cost_price: Number(r.cost_price) || 0,
                selling_price: Number(r.selling_price) || 0,
              })
              .select()
              .single()
            if (vErr) throw vErr
            if (r._file) {
              const url = await uploadVariantImage(business.id, createdVariant.id, r._file)
              await supabase.from('product_variants').update({ image_url: url }).eq('id', createdVariant.id)
            }
            if (Number(r.starting_quantity) > 0) {
              await recordStartingStock({
                productId: data.id,
                variantId: createdVariant.id,
                quantity: r.starting_quantity,
                unitCost: r.cost_price,
                label: `${r.name.trim()}${r.sub_name?.trim() ? ` — ${r.sub_name.trim()}` : ''}`,
              })
            }
          }
        } else if (Number(form.starting_quantity) > 0) {
          await recordStartingStock({
            productId: data.id,
            quantity: form.starting_quantity,
            unitCost: form.cost_price,
            label: form.name.trim(),
          })
        }
      }
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Removing a product only ever hid it (is_active = false) — it never
  // touched capital_balance. Any unsold stock still sitting on the shelf had
  // already been deducted from capital at Stock In time, so that money needs
  // to come back to the balance now, the same way a sale recovers cost.
  async function handleDeactivate() {
    if (!product) return
    setBusy(true)
    setError('')
    try {
      let totalRemainingValue = 0
      const remainingLines = []

      if (product.has_variants) {
        const { data: activeVariants, error: variantsError } = await supabase
          .from('product_variants')
          .select('id, name, sub_name, cost_price')
          .eq('product_id', product.id)
          .eq('is_active', true)
        if (variantsError) throw variantsError

        for (const v of activeVariants || []) {
          const { data: movements, error: movementsError } = await supabase
            .from('stock_movements')
            .select('quantity')
            .eq('variant_id', v.id)
          if (movementsError) throw movementsError

          const qty = (movements || []).reduce((sum, m) => sum + (m.quantity || 0), 0)
          if (qty > 0) {
            totalRemainingValue += qty * Number(v.cost_price || 0)
            remainingLines.push(`${qty} x ${v.name}${v.sub_name ? ` — ${v.sub_name}` : ''}`)
          }

          // Deactivate the variant too, so it doesn't linger as "active"
          // under a now-inactive parent product.
          await supabase.from('product_variants').update({ is_active: false }).eq('id', v.id)
        }
      } else {
        const { data: movements, error: movementsError } = await supabase
          .from('stock_movements')
          .select('quantity')
          .eq('product_id', product.id)
          .is('variant_id', null)
        if (movementsError) throw movementsError

        const qty = (movements || []).reduce((sum, m) => sum + (m.quantity || 0), 0)
        if (qty > 0) {
          totalRemainingValue = qty * Number(product.cost_price || 0)
          remainingLines.push(`${qty} x ${product.name}`)
        }
      }

      if (totalRemainingValue > 0) {
        const { data: latestBusiness, error: balanceReadError } = await supabase
          .from('businesses')
          .select('capital_balance')
          .eq('id', business.id)
          .single()
        if (balanceReadError) throw balanceReadError

        const newBalance = Number(latestBusiness?.capital_balance || 0) + totalRemainingValue
        const { error: balanceError } = await supabase
          .from('businesses')
          .update({ capital_balance: newBalance })
          .eq('id', business.id)
        if (balanceError) throw balanceError

        const { error: txnError } = await supabase
          .from('capital_transactions')
          .insert({
            business_id: business.id,
            type: 'adjustment',
            amount: totalRemainingValue,
            product_id: product.id,
            note: `Product removed — unsold stock returned to capital: ${remainingLines.join(', ')}`,
            staff_user_id: activeStaff?.id || null,
          })
        if (txnError) throw txnError

        setBusiness((prev) => (prev ? { ...prev, capital_balance: newBalance } : prev))
      }

      const { error: deactivateError } = await supabase
        .from('products')
        .update({ is_active: false })
        .eq('id', product.id)
      if (deactivateError) throw deactivateError

      onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/30 flex items-end md:items-center justify-center p-0 md:p-4 z-50">
      <div className="bg-paper-raised w-full md:max-w-md rounded-t-lg md:rounded-lg p-6 max-h-[90vh] overflow-y-auto">
        <h2 className="font-display font-semibold mb-4">{product ? 'Edit product' : 'New product'}</h2>
        <form onSubmit={handleSubmit} className="space-y-3">
          <ImagePicker
            preview={imagePreview}
            onPick={(file) => {
              setImageFile(file)
              setRemoveImage(false)
              setImagePreview(URL.createObjectURL(file))
            }}
            onRemove={() => {
              setImageFile(null)
              setImagePreview(null)
              setRemoveImage(true)
            }}
          />

          <Field label={profile.vocab.product + ' name'}>
            <input required className="input" value={form.name} onChange={(e) => set('name', e.target.value)}
              placeholder={profile.vocab.namePlaceholder}
            />
          </Field>

          <Field label="Category">
            <div className="flex gap-2">
              <select
                className="input flex-1"
                value={form.category}
                onChange={(e) => set('category', e.target.value === '__custom__' ? '' : e.target.value)}
              >
                <option value="">— Select a category —</option>
                {template.categories.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
                <option value="__custom__">+ Other (type below)</option>
              </select>
            </div>
            {(form.category === '' || !template.categories.includes(form.category)) && (
              <input
                className="input mt-1"
                placeholder="Type your own category"
                value={form.category}
                onChange={(e) => set('category', e.target.value)}
              />
            )}
          </Field>

          <label className="flex items-center gap-2 text-sm py-1">
            <input
              type="checkbox"
              checked={hasVariants}
              disabled={isEditing}
              onChange={(e) => setHasVariants(e.target.checked)}
              className="w-4 h-4"
            />
            <span>
              {isElectronics ? 'Has types & phone models (e.g. Ceramic → Samsung A15)' : `Comes in different types (${template.variantLabel || 'e.g. Size, Colour'})`}
              {isEditing && <span className="text-muted text-xs"> — set when created</span>}
            </span>
          </label>

          {!hasVariants && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label="SKU">
                  <input className="input" value={form.sku} onChange={(e) => set('sku', e.target.value)} />
                </Field>
                <Field label="Barcode">
                  <div className="flex gap-2">
                    <input className="input flex-1" value={form.barcode} onChange={(e) => set('barcode', e.target.value)} />
                    <button type="button" onClick={() => setScanning(true)} className="btn-secondary px-3" aria-label="Scan barcode">
                      <ScanIcon />
                    </button>
                  </div>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Cost price (UGX)">
                  <input type="number" min="0" className="input font-mono" value={form.cost_price} onChange={(e) => set('cost_price', e.target.value)} />
                </Field>
                <Field label="Selling price (UGX)">
                  <input type="number" min="0" className="input font-mono" value={form.selling_price} onChange={(e) => set('selling_price', e.target.value)} />
                </Field>
              </div>
              <Field label="Reorder level (alert when stock falls to this or below)">
                <input type="number" min="0" className="input font-mono" value={form.reorder_level} onChange={(e) => set('reorder_level', e.target.value)} />
              </Field>

              {!product && (
                <Field label="Starting quantity">
                  <input type="number" min="0" className="input font-mono" value={form.starting_quantity} onChange={(e) => set('starting_quantity', e.target.value)} />
                </Field>
              )}
            </>
          )}

          {hasVariants && (
            <div className="space-y-3 pt-1">
              <div className="text-xs font-medium text-muted">
                {isElectronics
                  ? 'Types (e.g. Cloths, Full Glue) + phone model — each gets its own stock & price'
                  : 'Types — each can have its own cost & selling price'}
              </div>

              {loadingVariants ? (
                <p className="text-xs text-muted">Loading types…</p>
              ) : (
                variants.map((v) => (
                  <div key={v.id} className="rounded-md border border-line p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <input
                        className="input flex-1"
                        placeholder="Type e.g. Ceramic, Full Glue, Matte"
                        value={v.name}
                        onChange={(e) => setExistingVariantField(v.id, 'name', e.target.value)}
                      />
                      <button type="button" onClick={() => removeExistingVariant(v.id)} className="text-xs text-brick whitespace-nowrap">
                        Remove
                      </button>
                    </div>
                    {isElectronics && (
                      <input
                        className="input text-sm"
                        placeholder="Phone model e.g. Samsung A15, iPhone 14"
                        value={v.sub_name || ''}
                        onChange={(e) => setExistingVariantField(v.id, 'sub_name', e.target.value)}
                      />
                    )}
                    <VariantPhoto
                      preview={v._remove ? null : (v._preview || v.image_url)}
                      onPick={(file) => setVariants((rows) => rows.map((x) => (x.id === v.id ? { ...x, _file: file, _remove: false, _preview: URL.createObjectURL(file) } : x)))}
                      onRemove={() => setVariants((rows) => rows.map((x) => (x.id === v.id ? { ...x, _file: null, _preview: null, _remove: true } : x)))}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number" min="0"
                        className="input font-mono text-sm"
                        placeholder="Cost price (optional)"
                        value={v.cost_price}
                        onChange={(e) => setExistingVariantField(v.id, 'cost_price', e.target.value)}
                      />
                      <input
                        type="number" min="0"
                        className="input font-mono text-sm"
                        placeholder="Selling price (optional)"
                        value={v.selling_price}
                        onChange={(e) => setExistingVariantField(v.id, 'selling_price', e.target.value)}
                      />
                    </div>
                  </div>
                ))
              )}

              <div className="text-xs font-medium text-muted pt-1">
                {variants.length > 0 ? 'Add another type' : 'Add types'}
              </div>
              {newVariantRows.map((r) => (
                <div key={r.key} className="rounded-md border border-line border-dashed p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      className="input flex-1"
                      placeholder="Type e.g. Ceramic, Full Glue, Matte"
                      value={r.name}
                      onChange={(e) => setNewVariantField(r.key, 'name', e.target.value)}
                    />
                    {newVariantRows.length > 1 && (
                      <button type="button" onClick={() => removeNewVariantRow(r.key)} className="text-xs text-brick whitespace-nowrap">
                        Remove
                      </button>
                    )}
                  </div>
                  {isElectronics && (
                    <input
                      className="input text-sm"
                      placeholder="Phone model e.g. Samsung A15, iPhone 14"
                      value={r.sub_name || ''}
                      onChange={(e) => setNewVariantField(r.key, 'sub_name', e.target.value)}
                    />
                  )}
                  <VariantPhoto
                    preview={r._preview || null}
                    onPick={(file) => setNewVariantRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, _file: file, _preview: URL.createObjectURL(file) } : x)))}
                    onRemove={() => setNewVariantRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, _file: null, _preview: null } : x)))}
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="number" min="0"
                      className="input font-mono text-sm"
                      placeholder="Cost price (optional)"
                      value={r.cost_price}
                      onChange={(e) => setNewVariantField(r.key, 'cost_price', e.target.value)}
                    />
                    <input
                      type="number" min="0"
                      className="input font-mono text-sm"
                      placeholder="Selling price (optional)"
                      value={r.selling_price}
                      onChange={(e) => setNewVariantField(r.key, 'selling_price', e.target.value)}
                    />
                    <input
                      type="number" min="0"
                      className="input font-mono text-sm"
                      placeholder="Starting qty"
                      value={r.starting_quantity}
                      onChange={(e) => setNewVariantField(r.key, 'starting_quantity', e.target.value)}
                    />
                  </div>
                </div>
              ))}
              <button type="button" onClick={addNewVariantRow} className="btn-secondary w-full text-sm">
                + Add another type
              </button>
            </div>
          )}

          {profile.products.fields.map((f) => (
            <ExtraField key={f.key} field={f} value={extras[f.key]} onChange={(v) => setExtra(f.key, v)} />
          ))}

          {error && <p className="text-brick text-sm">{error}</p>}

          <div className="flex gap-2 pt-2">
            <button type="button" onClick={onClose} className="btn-secondary flex-1">Cancel</button>
            <button type="submit" disabled={busy} className="btn-primary flex-1">{busy ? 'Saving…' : 'Save'}</button>
          </div>
          {product && (
            <div className="flex items-center justify-center gap-4 pt-2">
              <button type="button" onClick={() => setRemovingStock(true)} className="text-xs text-amber">
                Remove stock (not sold)
              </button>
              <button type="button" onClick={handleDeactivate} className="text-xs text-brick">
                Remove product
              </button>
            </div>
          )}
        </form>
      </div>

      {removingStock && product && (
        <RemoveStockModal
          product={product}
          onClose={() => setRemovingStock(false)}
          onDone={onSaved}
        />
      )}

      {scanning && (
        <ScannerModal
          onResult={handleScan}
          onClose={() => setScanning(false)}
          instructions="Point the camera at the product's barcode or QR code to fill it in automatically."
        />
      )}
    </div>
  )
}

// Phone cameras produce huge images (often 3000x4000px+) that look soft when
// the browser downscales them on the fly into a small thumbnail. Resizing to
// a sane max dimension on a canvas before upload fixes the blur and also
// makes uploads much faster on slow mobile data.
function resizeImage(file, maxDimension = 1000, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const reader = new FileReader()
    reader.onload = (e) => {
      img.onload = () => {
        let { width, height } = img
        if (width > height && width > maxDimension) {
          height = Math.round((height * maxDimension) / width)
          width = maxDimension
        } else if (height > maxDimension) {
          width = Math.round((width * maxDimension) / height)
          height = maxDimension
        }
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(img, 0, 0, width, height)
        canvas.toBlob(
          (blob) => {
            if (!blob) { reject(new Error('Could not process image')); return }
            resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }))
          },
          'image/jpeg',
          quality
        )
      }
      img.onerror = () => reject(new Error('Could not read image'))
      img.src = e.target.result
    }
    reader.onerror = () => reject(new Error('Could not read file'))
    reader.readAsDataURL(file)
  })
}

function ImagePicker({ preview, onPick, onRemove }) {
  const [processing, setProcessing] = useState(false)
  async function handleFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 20 * 1024 * 1024) {
      alert('Photo is too large — please pick one under 20MB.')
      e.target.value = ''
      return
    }
    setProcessing(true)
    try {
      const resized = await resizeImage(file)
      onPick(resized)
    } catch (err) {
      alert('Could not process that photo, please try another.')
    } finally {
      setProcessing(false)
      e.target.value = '' // allow re-picking the same file later
    }
  }

  return (
    <div className="flex items-center gap-3">
      {preview ? (
        <div className="relative w-20 h-20 shrink-0">
          <img
            src={preview}
            alt="Product"
            className="w-20 h-20 rounded-md object-cover border border-line bg-paper"
            style={{ imageRendering: 'auto' }}
          />
          {processing && (
            <div className="absolute inset-0 rounded-md bg-black/50 flex items-center justify-center">
              <span className="text-white text-[10px]">Processing…</span>
            </div>
          )}
          <button
            type="button"
            onClick={onRemove}
            disabled={processing}
            className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-brick text-white text-xs flex items-center justify-center"
            aria-label="Remove photo"
          >
            ✕
          </button>
        </div>
      ) : (
        <div className="relative w-20 h-20 rounded-md border border-dashed border-line flex items-center justify-center text-muted shrink-0">
          {processing ? (
            <span className="text-[10px] text-muted">Processing…</span>
          ) : (
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <circle cx="12" cy="12" r="3.5" />
              <path d="M8 5l1.2-2h5.6L16 5" />
            </svg>
          )}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <label className={`btn-secondary text-xs px-3 py-1.5 text-center ${processing ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
          {preview ? 'Retake photo' : '📷 Camera or gallery'}
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFile} disabled={processing} />
        </label>
        <label className={`btn-secondary text-xs px-3 py-1.5 text-center ${processing ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
          Choose from gallery
          <input type="file" accept="image/*" className="hidden" onChange={handleFile} disabled={processing} />
        </label>
      </div>
    </div>
  )
}

// A small photo box for one type/model. Optional — the product's own photo is used when a type has none.
function VariantPhoto({ preview, onPick, onRemove }) {
  const [processing, setProcessing] = useState(false)
  async function handleFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 20 * 1024 * 1024) {
      alert('Photo is too large — please pick one under 20MB.')
      e.target.value = ''
      return
    }
    setProcessing(true)
    try {
      onPick(await resizeImage(file))
    } catch {
      alert('Could not process that photo, please try another.')
    } finally {
      setProcessing(false)
      e.target.value = ''
    }
  }
  return (
    <div className="flex items-center gap-3">
      <div className="w-12 h-12 rounded-md border border-dashed border-line overflow-hidden flex items-center justify-center text-muted shrink-0 bg-paper">
        {preview
          ? <img src={preview} alt="Type photo" className="w-full h-full object-cover" />
          : <span className="text-[10px]">{processing ? '…' : 'Photo'}</span>}
      </div>
      <label className={`btn-secondary text-xs px-3 py-1.5 ${processing ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
        {preview ? 'Change photo' : 'Add photo (optional)'}
        <input type="file" accept="image/*" className="hidden" onChange={handleFile} disabled={processing} />
      </label>
      {preview && (
        <button type="button" onClick={onRemove} disabled={processing} className="text-xs text-brick">Remove photo</button>
      )}
    </div>
  )
}

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-muted mb-1 block">{label}</span>
      {children}
    </label>
  )
}