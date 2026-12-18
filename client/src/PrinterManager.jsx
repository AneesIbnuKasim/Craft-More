import { useEffect, useMemo, useState } from 'react';
import { printerService } from './services/printerService.js';
import {
  createPrinterDiagnosticBitmap,
  DIAGNOSTIC_COPIES,
} from './printerDiagnostic.js';

const Button = ({ children, variant = 'primary', ...props }) => <button className={`button ${variant}`} {...props}>{children}</button>;

export function PrinterManager() {
  const native = printerService.isNative();
  const [devices, setDevices] = useState([]);
  const [selectedAddress, setSelectedAddress] = useState('');
  const [connectedAddress, setConnectedAddress] = useState('');
  const [connectedName, setConnectedName] = useState('');
  const [state, setState] = useState(native ? 'loading' : 'unsupported');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [diagnosticBusy, setDiagnosticBusy] = useState(false);

  const connectedDevice = useMemo(() => devices.find((device) => device.address === connectedAddress), [devices, connectedAddress]);

  const discover = async () => {
    if (!native) return;
    setState('discovering');
    setError(null);
    try {
      const result = await printerService.getPairedDevices();
      const paired = Array.isArray(result?.devices) ? result.devices : [];
      setDevices(paired);
      setSelectedAddress((current) => current || paired[0]?.address || '');
      setState('idle');
    } catch (err) {
      setState('failed');
      setError(err);
    }
  };

  const refreshStatus = async () => {
    if (!native) return;
    try {
      const result = await printerService.getConnectionStatus();
      if (result?.connected && result?.socketConnected !== false) {
        setConnectedAddress(result.address || '');
        setConnectedName(result.printerName || '');
        setState('connected');
      } else {
        setConnectedAddress('');
        setConnectedName('');
        setState((current) => ['connecting', 'discovering', 'disconnecting'].includes(current) ? current : 'idle');
      }
    } catch (err) {
      setState('failed');
      setError(err);
    }
  };

  useEffect(() => {
    if (!native) return undefined;
    let active = true;
    (async () => {
      await discover();
      if (active) await refreshStatus();
    })();
    const timer = window.setInterval(() => { if (active) refreshStatus(); }, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [native]);

  const connect = async () => {
    if (!selectedAddress) return setError(new Error('Select a paired printer first.'));
    setState('connecting');
    setError(null);
    setNotice(null);
    try {
      const result = await printerService.connect(selectedAddress);
      setConnectedAddress(result.address || selectedAddress);
      setConnectedName(result.printerName || devices.find((device) => device.address === (result.address || selectedAddress))?.name || '');
      setState('connected');
      setNotice('PSF20 connected successfully.');
    } catch (err) {
      setState('failed');
      setError(err);
    }
  };

  const disconnect = async () => {
    setState('disconnecting');
    setError(null);
    try {
      await printerService.disconnect();
      setConnectedAddress('');
      setConnectedName('');
      setState('idle');
      setNotice('Printer disconnected.');
    } catch (err) {
      setState('failed');
      setError(err);
    }
  };

  const testPrint = async () => {
    setError(null);
    setNotice(null);
    try {
      await printerService.printText('CRAFT & MORE\nPSF20 test print\nConnection successful');
      setNotice('Test text sent to the PSF20.');
    } catch (err) {
      setError(err);
    }
  };

  const diagnosticPrint = async () => {
    setDiagnosticBusy(true);
    setError(null);
    setNotice(null);
    try {
      await printerService.printImage(createPrinterDiagnosticBitmap(), DIAGNOSTIC_COPIES, { diagnostic: true, productId: 'diagnostic', sku: 'PSF20-DIAGNOSTIC' });
      setNotice('Three diagnostic images transmitted. Measure the printed reference lines on each PSF20 label.');
    } catch (err) {
      setError(err);
    } finally {
      setDiagnosticBusy(false);
    }
  };

  if (!native) {
    return <section className="panel printer-panel"><div className="panel-heading"><div><p className="eyebrow">Printer setup</p><h1>PSF20 printer</h1><p className="muted">Native Bluetooth printer management is available in the Android app.</p></div><span className="pill">Browser mode</span></div><div className="alert success">Desktop and browser devices continue using the existing browser print workflow.</div></section>;
  }

  const busy = ['loading', 'discovering', 'connecting', 'disconnecting'].includes(state);
  const statusLabel = { loading: 'Checking connection…', idle: 'Not connected', discovering: 'Finding paired devices…', connecting: 'Connecting…', connected: 'Connected', disconnecting: 'Disconnecting…', failed: 'Connection failed' }[state];

  return <section className="panel printer-panel"><div className="panel-heading"><div><p className="eyebrow">Printer setup</p><h1>PSF20 printer</h1><p className="muted">Manage paired POSIFLOW printers for native text and label transmission.</p></div><span className={`status ${state === 'connected' ? 'valid' : state === 'failed' ? 'cancelled' : ''}`}>{statusLabel}</span></div>{error && <div className="alert error">{error.message}</div>}{notice && <div className="alert success">{notice}</div>}<div className="printer-status"><span className={`status-dot ${state === 'connected' ? 'connected' : ''}`} /><div><strong>{connectedName || connectedDevice?.name || (connectedAddress ? 'Connected printer' : 'No printer connected')}</strong>{connectedAddress && <small>{connectedAddress}</small>}</div></div><div className="printer-controls"><div className="field"><span>Paired Bluetooth devices</span><select value={selectedAddress} onChange={(event) => setSelectedAddress(event.target.value)} disabled={busy}><option value="">Select a printer</option>{devices.map((device) => <option key={device.address} value={device.address}>{device.name} · {device.address}</option>)}</select></div><div className="button-row"><Button type="button" variant="secondary" onClick={discover} disabled={busy}>{state === 'discovering' ? 'Searching…' : 'Refresh paired devices'}</Button><Button type="button" onClick={connect} disabled={busy || !selectedAddress || state === 'connected'}>{state === 'connecting' ? 'Connecting…' : 'Connect'}</Button><Button type="button" variant="secondary" onClick={disconnect} disabled={busy || state !== 'connected'}>Disconnect</Button><Button type="button" onClick={testPrint} disabled={busy || state !== 'connected'}>Test print</Button><Button type="button" variant="secondary" onClick={diagnosticPrint} disabled={busy || diagnosticBusy || state !== 'connected'}>{diagnosticBusy ? 'Printing diagnostic…' : 'Print diagnostic image'}</Button></div></div><p className="muted printer-note">Text and native label transmission report transport completion only; physical printing must be verified on the PSF20.</p></section>;
}

