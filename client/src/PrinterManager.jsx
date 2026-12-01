import { useEffect, useMemo, useState } from 'react';
import { printerService } from './services/printerService.js';

const Button = ({ children, variant = 'primary', ...props }) => <button className={`button ${variant}`} {...props}>{children}</button>;

export function PrinterManager() {
  const native = printerService.isNative();
  const [devices, setDevices] = useState([]);
  const [selectedAddress, setSelectedAddress] = useState('');
  const [connectedAddress, setConnectedAddress] = useState('');
  const [state, setState] = useState(native ? 'idle' : 'unsupported');
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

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

  useEffect(() => { discover(); }, []);

  const connect = async () => {
    if (!selectedAddress) return setError(new Error('Select a paired printer first.'));
    setState('connecting');
    setError(null);
    setNotice(null);
    try {
      const result = await printerService.connect(selectedAddress);
      setConnectedAddress(result.address || selectedAddress);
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

  if (!native) {
    return <section className="panel printer-panel"><div className="panel-heading"><div><p className="eyebrow">Printer setup</p><h1>PSF20 printer</h1><p className="muted">Native Bluetooth printer management is available in the Android app.</p></div><span className="pill">Browser mode</span></div><div className="alert success">Desktop and browser devices continue using the existing browser print workflow.</div></section>;
  }

  const busy = ['discovering', 'connecting', 'disconnecting'].includes(state);
  const statusLabel = { idle: 'Not connected', discovering: 'Finding paired devices…', connecting: 'Connecting…', connected: 'Connected', disconnecting: 'Disconnecting…', failed: 'Connection failed' }[state];

  return <section className="panel printer-panel"><div className="panel-heading"><div><p className="eyebrow">Printer setup</p><h1>PSF20 printer</h1><p className="muted">Manage paired POSIFLOW printers for native text tests.</p></div><span className={`status ${state === 'connected' ? 'valid' : state === 'failed' ? 'cancelled' : ''}`}>{statusLabel}</span></div>{error && <div className="alert error">{error.message}</div>}{notice && <div className="alert success">{notice}</div>}<div className="printer-status"><span className={`status-dot ${state === 'connected' ? 'connected' : ''}`} /><div><strong>{connectedDevice?.name || (connectedAddress ? 'Connected printer' : 'No printer connected')}</strong>{connectedAddress && <small>{connectedAddress}</small>}</div></div><div className="printer-controls"><div className="field"><span>Paired Bluetooth devices</span><select value={selectedAddress} onChange={(event) => setSelectedAddress(event.target.value)} disabled={busy}><option value="">Select a printer</option>{devices.map((device) => <option key={device.address} value={device.address}>{device.name} · {device.address}</option>)}</select></div><div className="button-row"><Button type="button" variant="secondary" onClick={discover} disabled={busy}>{state === 'discovering' ? 'Searching…' : 'Refresh paired devices'}</Button><Button type="button" onClick={connect} disabled={busy || !selectedAddress || state === 'connected'}>{state === 'connecting' ? 'Connecting…' : 'Connect'}</Button><Button type="button" variant="secondary" onClick={disconnect} disabled={busy || state !== 'connected'}>Disconnect</Button><Button type="button" onClick={testPrint} disabled={busy || state !== 'connected'}>Test print</Button></div></div><p className="muted printer-note">This test sends text only. Product labels still use the existing browser preview and print workflow until native bitmap printing is implemented.</p></section>;
}

