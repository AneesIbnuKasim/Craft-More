import { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { barcodeOptions } from './barcodeFormat.js';

export const labelDefaults = { shopName: 'CRAFT & MORE', showSku: false, showRegularPrice: true, showSellingPrice: true, nameFontSize: 9, priceFontSize: 11, barcodeHeight: 8, barcodeWidth: 44, alignment: 'center', margin: 2 };
export const labelPrintCss = `.label-renderer{width:50mm;height:25mm;box-sizing:border-box;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.4mm;overflow:hidden;break-inside:avoid;font-family:Arial,sans-serif;color:#111}.label-shop-name{font-size:9px;font-weight:700;letter-spacing:.8px}.label-product-name{font-weight:700;line-height:1.05;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.label-sku{font-size:7px;line-height:1}.label-price{line-height:1.05}.regular-price{font-size:8px}.selling-price{font-weight:800}.label-barcode-wrap{display:flex;align-items:center;justify-content:center;flex-shrink:0}.label-barcode{display:block;width:100%;height:100%}.barcode-error{font-size:6px;color:#a33}.label-renderer-preview{box-shadow:0 12px 30px rgba(27,61,54,.15);border:1px solid #bbb}.label-sheet{display:grid;grid-template-columns:50mm;gap:2mm;justify-content:center}@media print{body{margin:0;padding:0;background:#fff}.label-sheet{gap:0}}`;

export function BarcodeGraphic({ value, height = 8, width = 44 }) {
  const ref = useRef(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let active = true;
    setError(null);
    if (!String(value ?? '').trim()) { setError('Barcode missing'); return undefined; }
    try {
      if (ref.current) {
        ref.current.replaceChildren();
        JsBarcode(ref.current, String(value).trim(), barcodeOptions(value, height));
      }
    } catch { if (active) setError('Unsupported barcode'); }
    return () => { active = false; };
  }, [value, height, width]);
  return <div className="label-barcode-wrap" style={{ width: `${width}mm`, height: `${height}mm` }}>{error ? <span className="barcode-error">{error}</span> : <svg ref={ref} className="label-barcode" aria-label={`Barcode ${value}`} />}</div>;
}

export function LabelRenderer({ item, template = labelDefaults, preview = false }) {
  const settings = { ...labelDefaults, ...template };
  return <div className={`label-renderer${preview ? ' label-renderer-preview' : ''}`} style={{ padding: `${settings.margin}mm`, textAlign: settings.alignment }}><div className="label-shop-name">{settings.shopName}</div><div className="label-product-name" style={{ fontSize: `${settings.nameFontSize}px` }}>{item.name}</div>{settings.showRegularPrice && <div className="label-price regular-price">PRICE: {formatPrice(item.regularPrice)}</div>}{settings.showSellingPrice && <div className="label-price selling-price" style={{ fontSize: `${settings.priceFontSize}px` }}>DISCOUNT PRICE: {formatPrice(item.sellingPrice)}</div>}<BarcodeGraphic value={item.barcode} height={settings.barcodeHeight} width={settings.barcodeWidth} />{settings.showSku && item.sku && <div className="label-sku">{item.sku}</div>}</div>;
}

const formatPrice = (paise) => `₹${(Number(paise || 0) / 100).toFixed(2)}`;
