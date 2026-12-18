import { useState } from 'react';
import { api } from './lib/api.js';
import { toPaise } from './utils/currency.js';

export function ProductEditor({ product, onSaved, onCancel }) {
  const [form, setForm] = useState({ name: product.name, sku: product.sku, barcode: product.barcode, category: product.category, price: (product.price / 100).toFixed(2), specialPrice: (product.specialPrice / 100).toFixed(2), purchaseCost: ((product.purchaseCost ?? 0) / 100).toFixed(2), stockQuantity: String(product.stockQuantity), lowStockThreshold: String(product.lowStockThreshold) });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const update = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const purchaseCost = toPaise(form.purchaseCost);
      if (purchaseCost === null) throw new Error('Product cost must be a valid non-negative amount.');
      const result = await api.updateProduct(product._id, { ...form, price: Math.round(Number(form.price) * 100), specialPrice: Math.round(Number(form.specialPrice) * 100), purchaseCost, stockQuantity: Number(form.stockQuantity), lowStockThreshold: Number(form.lowStockThreshold) });
      await onSaved(result.product);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return <div className="modal-backdrop" role="presentation"><section className="panel product-editor" role="dialog" aria-modal="true" aria-labelledby="edit-product-title"><div className="panel-heading"><div><h2 id="edit-product-title">Edit product</h2><p className="muted">Product changes are saved to MongoDB and affect future labels and bills.</p></div><button className="icon-button" type="button" onClick={onCancel}>×</button></div>{error && <div className="alert error">{error.message}</div>}<form className="form-grid" onSubmit={submit}><label className="field"><span>Name</span><input required minLength="2" value={form.name} onChange={(event) => update('name', event.target.value)} /></label><label className="field"><span>SKU</span><input required value={form.sku} onChange={(event) => update('sku', event.target.value)} /></label><label className="field"><span>Barcode</span><input required value={form.barcode} onChange={(event) => update('barcode', event.target.value)} /></label><label className="field"><span>Category</span><select value={form.category} onChange={(event) => update('category', event.target.value)}><option value="eligible">Eligible product</option><option value="excluded">Excluded product</option></select></label><label className="field"><span>Regular/MRP price</span><input required type="number" min="0" step="0.01" value={form.price} onChange={(event) => update('price', event.target.value)} /></label><label className="field"><span>Selling price</span><input required type="number" min="0" step="0.01" value={form.specialPrice} onChange={(event) => update('specialPrice', event.target.value)} /></label><label className="field"><span>Product cost / purchase cost</span><input required type="number" min="0" step="0.01" value={form.purchaseCost} onChange={(event) => update('purchaseCost', event.target.value)} /></label><label className="field"><span>Stock</span><input required type="number" min="0" step="1" value={form.stockQuantity} onChange={(event) => update('stockQuantity', event.target.value)} /></label><label className="field"><span>Low-stock threshold</span><input required type="number" min="0" step="1" value={form.lowStockThreshold} onChange={(event) => update('lowStockThreshold', event.target.value)} /></label><div className="button-row"><button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save product'}</button><button className="button secondary" type="button" onClick={onCancel} disabled={busy}>Cancel</button></div></form></section></div>;
}
