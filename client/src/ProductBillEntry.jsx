import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from './lib/api.js';
import { formatRupees, todayInput, toPaise } from './utils/currency.js';
import { supportedBarcodeFormats } from './barcodeScanner.js';

const go = (path) => { window.history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate')); };
const Money = ({ value }) => <span className="money">{formatRupees(value)}</span>;
const Button = ({ children, variant = 'primary', className = '', ...props }) => <button className={`button ${variant} ${className}`.trim()} {...props}>{children}</button>;
const Field = ({ label, ...props }) => <label className="field"><span>{label}</span><input {...props} /></label>;
const ErrorMessage = ({ error }) => error ? <div className="alert error">{error.message}</div> : null;
const validQuantity = (value) => Number.isInteger(Number(value)) && Number(value) > 0;
const parseCustomDiscount = (value) => value.trim() === '' ? 0 : Number(value);

export function ProductBillEntry() {
  const [customerQuery, setCustomerQuery] = useState(''); const [customers, setCustomers] = useState([]); const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [barcode, setBarcode] = useState(''); const [products, setProducts] = useState([]); const [items, setItems] = useState([]); const [manualItems, setManualItems] = useState([]);
  const [manualForm, setManualForm] = useState({ name: '', quantity: '1', unitPrice: '', includeInEligibleItems: false }); const [form, setForm] = useState({ billDate: todayInput() });
  const [tierDiscountEnabled, setTierDiscountEnabled] = useState(false); const [customDiscountType, setCustomDiscountType] = useState('percentage'); const [customDiscountValue, setCustomDiscountValue] = useState('0');
  const [error, setError] = useState(null); const [busy, setBusy] = useState(false); const [scannerOpen, setScannerOpen] = useState(false); const videoRef = useRef(null); const streamRef = useRef(null); const detectorRef = useRef(null); const frameRef = useRef(null); const cameraStartingRef = useRef(false);

  useEffect(() => { const timer = setTimeout(async () => { if (!customerQuery.trim()) return setCustomers([]); try { setCustomers((await api.customers(`?q=${encodeURIComponent(customerQuery.trim())}`)).items); } catch (err) { setError(err); } }, 250); return () => clearTimeout(timer); }, [customerQuery]);
  useEffect(() => { const timer = setTimeout(async () => { if (!barcode.trim()) return setProducts([]); try { setProducts((await api.products(`?q=${encodeURIComponent(barcode.trim())}`)).items); } catch (err) { setError(err); } }, 250); return () => clearTimeout(timer); }, [barcode]);
  useEffect(() => () => {
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (!scannerOpen || !streamRef.current || !videoRef.current || !detectorRef.current) return undefined;

    const video = videoRef.current;
    const stream = streamRef.current;
    const detector = detectorRef.current;
    let cancelled = false;

    video.srcObject = stream;
    console.info('[BarcodeScanner] video.srcObject assigned', {
      readyState: video.readyState,
      trackCount: stream.getVideoTracks().length
    });

    const detect = async () => {
      if (cancelled || !streamRef.current || !videoRef.current) return;
      try {
        const codes = await detector.detect(video);
        if (codes[0]?.rawValue) {
          await scanBarcode(codes[0].rawValue);
          stopCamera();
          return;
        }
      } catch (err) {
        console.warn('[BarcodeScanner] detection failed', err);
      }
      if (!cancelled && streamRef.current) frameRef.current = requestAnimationFrame(detect);
    };

    const startPlayback = async () => {
      try {
        await video.play();
        console.info('[BarcodeScanner] video.play succeeded', {
          readyState: video.readyState,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight
        });
        frameRef.current = requestAnimationFrame(detect);
      } catch (err) {
        console.error('[BarcodeScanner] video.play failed', err);
        setError(new Error(`Unable to start the camera preview: ${err.message}`));
      }
    };

    const logMetadata = () => {
      console.info('[BarcodeScanner] video metadata ready', {
        readyState: video.readyState,
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        clientWidth: video.clientWidth,
        clientHeight: video.clientHeight
      });
      startPlayback();
    };

    video.addEventListener('loadedmetadata', logMetadata, { once: true });
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) startPlayback();

    return () => {
      cancelled = true;
      video.removeEventListener('loadedmetadata', logMetadata);
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [scannerOpen]);

  const addProduct = (product) => { setError(null); const existing = items.find((item) => item.productId === product._id); if (existing) setItems(items.map((item) => item.productId === product._id ? { ...item, quantity: item.quantity + 1 } : item)); else setItems([...items, { productId: product._id, name: product.name, barcode: product.barcode, category: product.category, quantity: 1, regularUnitPrice: product.price, specialUnitPrice: product.specialPrice, unitPrice: product.specialPrice, stockQuantity: product.stockQuantity }]); setBarcode(''); setProducts([]); };
  const scanBarcode = async (value) => { const code = value.trim(); if (!code) return; try { addProduct((await api.productByBarcode(code)).product); } catch (err) { setError(err); } };
  const startCamera = async () => {
    if (cameraStartingRef.current || streamRef.current) return;
    if (!('BarcodeDetector' in window)) return setError(new Error('Camera barcode scanning is not supported by this browser. Use the barcode field or Chrome on Android.'));
    if (!navigator.mediaDevices?.getUserMedia) return setError(new Error('Camera access is not available in this app.'));
    cameraStartingRef.current = true;
    setError(null);
    try {
      try {
        const permission = await navigator.permissions?.query({ name: 'camera' });
        console.info('[BarcodeScanner] camera permission', permission?.state ?? 'unavailable');
      } catch (err) {
        console.info('[BarcodeScanner] camera permission status unavailable', err);
      }
      const formats = await supportedBarcodeFormats(window.BarcodeDetector);
      if (!formats.length) throw new Error('This device does not support the barcode formats required by the scanner.');
      const detector = new window.BarcodeDetector({ formats });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
      const track = stream.getVideoTracks()[0];
      console.info('[BarcodeScanner] getUserMedia succeeded', {
        trackLabel: track?.label,
        deviceId: track?.getSettings?.().deviceId,
        facingMode: track?.getSettings?.().facingMode,
        width: track?.getSettings?.().width,
        height: track?.getSettings?.().height
      });
      streamRef.current = stream;
      detectorRef.current = detector;
      setScannerOpen(true);
    } catch (err) {
      console.error('[BarcodeScanner] camera startup failed', err);
      const message = err.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access in Android Settings for Craft More, then try again.' : err.name === 'NotFoundError' ? 'No camera was found on this device.' : `Unable to open the camera: ${err.message}`;
      setError(new Error(message));
    } finally {
      cameraStartingRef.current = false;
    }
  };
  const stopCamera = () => {
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    detectorRef.current = null;
    setScannerOpen(false);
    console.info('[BarcodeScanner] camera stopped');
  };
  const addManualItem = (event) => { event.preventDefault(); const name = manualForm.name.trim(); const quantity = Number(manualForm.quantity); const unitPrice = toPaise(manualForm.unitPrice); if (!name) return setError(new Error('Enter a manual item name.')); if (!validQuantity(quantity)) return setError(new Error('Manual quantity must be a whole number greater than zero.')); if (unitPrice === null || unitPrice < 0) return setError(new Error('Enter a valid manual unit price.')); setManualItems([...manualItems, { id: crypto.randomUUID(), name, quantity, unitPrice: manualForm.unitPrice, includeInEligibleItems: manualForm.includeInEligibleItems }]); setManualForm({ name: '', quantity: '1', unitPrice: '', includeInEligibleItems: false }); setError(null); };
  const updateManualItem = (id, field, value) => setManualItems(manualItems.map((item) => item.id === id ? { ...item, [field]: value } : item));
  const eligible = useMemo(() => items.filter((item) => item.category === 'eligible').reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) + manualItems.filter((item) => item.includeInEligibleItems).reduce((sum, item) => sum + (toPaise(item.unitPrice) ?? 0) * Number(item.quantity || 0), 0), [items, manualItems]); const excluded = useMemo(() => items.filter((item) => item.category === 'excluded').reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) + manualItems.filter((item) => !item.includeInEligibleItems).reduce((sum, item) => sum + (toPaise(item.unitPrice) ?? 0) * Number(item.quantity || 0), 0), [items, manualItems]); const manualAmount = useMemo(() => manualItems.reduce((sum, item) => sum + (toPaise(item.unitPrice) ?? 0) * Number(item.quantity || 0), 0), [manualItems]); const specialSavings = useMemo(() => items.reduce((sum, item) => sum + Math.max(item.regularUnitPrice - item.unitPrice, 0) * item.quantity, 0), [items]);
  const parsedCustomValue = customDiscountType === 'fixed' ? toPaise(customDiscountValue) : parseCustomDiscount(customDiscountValue); const validCustomValue = Number.isFinite(parsedCustomValue) && parsedCustomValue >= 0; const customDiscountAmount = customDiscountType === 'fixed' && validCustomValue ? Math.min(eligible, parsedCustomValue) : (validCustomValue ? Math.round(eligible * parsedCustomValue / 100) : 0); const appliedPercentage = tierDiscountEnabled ? (selectedCustomer?.discountPercentage ?? 0) : (customDiscountType === 'percentage' && validCustomValue ? parsedCustomValue : 0); const discountAmount = tierDiscountEnabled ? Math.round(eligible * appliedPercentage / 100) : customDiscountAmount; const gross = eligible + excluded; const discountLabel = tierDiscountEnabled ? `${appliedPercentage}%` : customDiscountType === 'fixed' ? `${(discountAmount / 100).toFixed(2)}` : `${appliedPercentage}%`;
  const submit = async (event) => { event.preventDefault(); if (!selectedCustomer) return setError(new Error('Select a customer first.')); if (!items.length && !manualItems.length) return setError(new Error('Add at least one product or manual item.')); if (!manualItems.every((item) => validQuantity(item.quantity) && toPaise(item.unitPrice) !== null)) return setError(new Error('Complete every manual item before saving.')); if (!tierDiscountEnabled && !validCustomValue) return setError(new Error(customDiscountType === 'fixed' ? 'Enter a valid fixed discount amount.' : 'Enter a valid percentage discount.')); if (!tierDiscountEnabled && customDiscountType === 'percentage' && parsedCustomValue > 100) return setError(new Error('Custom discount must be between 0 and 100%.')); if (!tierDiscountEnabled && customDiscountType === 'fixed' && parsedCustomValue > eligible) return setError(new Error('Fixed discount cannot exceed the eligible product amount.')); setBusy(true); setError(null); try { const result = await api.createBill({ customerId: selectedCustomer.id, billDate: new Date(`${form.billDate}T12:00:00+05:30`).toISOString(), lineItems: items.map(({ productId, quantity, unitPrice }) => ({ productId, quantity, unitPrice })), manualItems: manualItems.map(({ name, quantity, unitPrice, includeInEligibleItems }) => ({ name, quantity, unitPrice: toPaise(unitPrice), includeInEligibleItems })), discountMode: tierDiscountEnabled ? 'tier' : (discountAmount > 0 ? 'custom' : 'none'), customDiscountType, customDiscountValue: tierDiscountEnabled ? 0 : parsedCustomValue }, crypto.randomUUID()); go(`/bills/${result.bill._id}`); } catch (err) { setError(err); } finally { setBusy(false); } };

  return <><div className="page-heading bill-page-heading"><div><p className="eyebrow">Sales desk</p><h1>New product bill</h1><p className="muted">Scan products or search by barcode. Prices and discounts are calculated by the server.</p></div><Button variant="secondary" onClick={() => go('/customers')}>+ Add customer</Button></div><div className="bill-layout bill-page"><section className="panel customer-panel"><div className="panel-heading"><div><h2>1. Select customer</h2><p className="muted">Search by name or mobile number.</p></div></div>{selectedCustomer ? <div className="selected-customer"><div><strong>{selectedCustomer.name}</strong><span>{selectedCustomer.mobileNumber}</span></div><button className="icon-button" type="button" onClick={() => setSelectedCustomer(null)}>×</button></div> : <><div className="search-row customer-search-row"><input placeholder="Search customer" value={customerQuery} onChange={(e) => setCustomerQuery(e.target.value)} /></div>{customers.length > 0 && <div className="suggestions">{customers.map((customer) => <button type="button" key={customer.id} onClick={() => { setSelectedCustomer(customer); setCustomers([]); }}>{customer.name}<small>{customer.mobileNumber}</small></button>)}</div>}</>}<div className="eligibility-box"><div><span>Customer tier</span><strong>{selectedCustomer?.discountPercentage ?? 0}% discount</strong></div><div><span>Previous month eligible</span><strong><Money value={selectedCustomer?.previousMonthEligiblePurchases ?? 0} /></strong></div></div></section><section className="panel products-panel"><div className="panel-heading"><div><h2>2. Add products and services</h2><p className="muted">Inventory products affect stock. Manual items are recorded on the bill only.</p></div><Button type="button" variant="secondary" onClick={scannerOpen ? stopCamera : startCamera}>{scannerOpen ? 'Close camera' : 'Scan barcode'}</Button></div>{scannerOpen && <video ref={videoRef} autoPlay playsInline muted className="barcode-camera" />}{error && <ErrorMessage error={error} />}<div className="search-row product-search-row"><input placeholder="Enter or scan barcode" value={barcode} onChange={(e) => setBarcode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && scanBarcode(barcode)} /><Button type="button" onClick={() => scanBarcode(barcode)}>Add</Button></div>{products.length > 0 && <div className="suggestions">{products.map((product) => <button type="button" key={product._id} onClick={() => addProduct(product)}>{product.name}<small>{product.barcode} · Stock {product.stockQuantity}</small></button>)}</div>}<form onSubmit={submit} className="stack bill-form"><Field label="Bill date" type="date" required value={form.billDate} onChange={(e) => setForm({ ...form, billDate: e.target.value })} />{items.length > 0 && <div className="line-items product-items">{items.map((item) => <div className="line-item bill-item" key={item.productId}><div><strong>{item.name}</strong><small>{item.category} · <Money value={item.unitPrice} /> each</small></div><input aria-label={`Quantity for ${item.name}`} type="number" min="1" max={item.stockQuantity} value={item.quantity} onChange={(e) => setItems(items.map((row) => row.productId === item.productId ? { ...row, quantity: Math.max(1, Number(e.target.value)) } : row))} /><strong><Money value={item.unitPrice * item.quantity} /></strong><button className="icon-button" type="button" onClick={() => setItems(items.filter((row) => row.productId !== item.productId))}>×</button></div>)}</div>}<div className="manual-entry manual-item-section"><h3>Manual items</h3><div className="form-grid"><Field label="Name" value={manualForm.name} onChange={(e) => setManualForm({ ...manualForm, name: e.target.value })} /><Field label="Quantity" type="number" min="1" step="1" value={manualForm.quantity} onChange={(e) => setManualForm({ ...manualForm, quantity: e.target.value })} /><Field label="Unit price" type="number" min="0" step="0.01" value={manualForm.unitPrice} onChange={(e) => setManualForm({ ...manualForm, unitPrice: e.target.value })} /><label className="manual-eligibility"><input type="checkbox" checked={manualForm.includeInEligibleItems} onChange={(e) => setManualForm({ ...manualForm, includeInEligibleItems: e.target.checked })} /> Include in Eligible Items</label><Button type="button" variant="secondary" onClick={addManualItem}>Add manual item</Button></div>{manualItems.length > 0 && <div className="line-items">{manualItems.map((item) => <div className="line-item bill-item" key={item.id}><input aria-label={`Manual item name ${item.name}`} value={item.name} onChange={(e) => updateManualItem(item.id, 'name', e.target.value)} /><input aria-label={`Manual quantity ${item.name}`} type="number" min="1" step="1" value={item.quantity} onChange={(e) => updateManualItem(item.id, 'quantity', e.target.value)} /><input aria-label={`Manual unit price ${item.name}`} type="number" min="0" step="0.01" value={item.unitPrice} onChange={(e) => updateManualItem(item.id, 'unitPrice', e.target.value)} /><label className="manual-item-eligibility"><input type="checkbox" checked={item.includeInEligibleItems} onChange={(e) => updateManualItem(item.id, 'includeInEligibleItems', e.target.checked)} /> Eligible</label><strong><Money value={(toPaise(item.unitPrice) ?? 0) * Number(item.quantity || 0)} /></strong><button className="icon-button" type="button" onClick={() => setManualItems(manualItems.filter((row) => row.id !== item.id))}>×</button></div>)}</div>}</div><div className="discount-options discount-controls"><label><input type="checkbox" checked={tierDiscountEnabled} onChange={(e) => setTierDiscountEnabled(e.target.checked)} /> Apply customer tier discount ({selectedCustomer?.discountPercentage ?? 0}%)</label><div className="custom-discount"><span className="custom-discount-label">Custom discount</span><div className="discount-type-selector" role="group" aria-label="Custom discount type"><button type="button" className={customDiscountType === 'percentage' ? 'active' : ''} disabled={tierDiscountEnabled} onClick={() => setCustomDiscountType('percentage')}>Percentage %</button><button type="button" className={customDiscountType === 'fixed' ? 'active' : ''} disabled={tierDiscountEnabled} onClick={() => setCustomDiscountType('fixed')}>Fixed amount</button></div><Field label={customDiscountType === 'fixed' ? 'Discount amount' : 'Discount percentage (%)'} type="text" inputMode="decimal" min="0" max={customDiscountType === 'fixed' ? undefined : '100'} step="0.01" aria-label={customDiscountType === 'fixed' ? 'Fixed discount amount' : 'Custom discount percentage'} value={customDiscountValue} disabled={tierDiscountEnabled} onChange={(e) => setCustomDiscountValue(e.target.value)} onBlur={() => { if (customDiscountValue.trim() === '') setCustomDiscountValue('0'); }} /></div></div><div className="calculation bill-totals"><div><span>Special-price savings</span><strong><Money value={specialSavings} /></strong></div><div><span>Eligible subtotal</span><strong><Money value={eligible} /></strong></div><div><span>Excluded products</span><strong><Money value={excluded} /></strong></div><div><span>Manual items</span><strong><Money value={manualAmount} /></strong></div><div><span>Discount</span><strong>{discountLabel} · <Money value={discountAmount} /></strong></div><div><span>Final payable</span><strong><Money value={gross - discountAmount} /></strong></div></div><Button className="bill-submit" disabled={busy || !selectedCustomer || (!items.length && !manualItems.length)}>{busy ? 'Saving bill…' : 'Save and view bill'}</Button></form></section></div></>;
}
