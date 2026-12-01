import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const pluginPath = new URL('../android/app/src/main/java/com/craftmore/pos/PSF20PrinterPlugin.java', import.meta.url);
const activityPath = new URL('../android/app/src/main/java/com/craftmore/pos/MainActivity.java', import.meta.url);
const servicePath = new URL('../client/src/services/printerService.js', import.meta.url);

test('PSF20 native plugin exposes the Stage 1 and Stage 2 surface', () => {
  const source = fs.readFileSync(pluginPath, 'utf8');

  assert.match(source, /@CapacitorPlugin\(\s*name = "PSF20Printer"/);
  for (const method of ['getPairedDevices', 'connect', 'disconnect', 'isConnected', 'printText', 'printImage']) {
    assert.match(source, new RegExp(`void ${method}\\(`));
  }
  for (const sdkMethod of ['BluetoothManager.getInstance', 'connectToDevice', 'getBluetoothSocket', 'cleanUp']) {
    assert.match(source, new RegExp(sdkMethod.replace('.', '\\.') + '\\('));
  }
  assert.match(source, /new PrinterSDK\(socket\)/);
  assert.match(source, /printer\.printText\(lines\[index\]\)/);
  assert.match(source, /printer\.printNewLine\(\)/);
  assert.match(source, /PRINT_IN_PROGRESS/);
  assert.match(source, /CONNECTION_IN_PROGRESS/);
  assert.match(source, /connectionInProgress = true/);
  assert.match(source, /PRINTER_NOT_CONNECTED/);
  assert.match(source, /BluetoothManager\.connectToDevice/);
  assert.match(source, /adapter\.cancelDiscovery\(\)/);
  assert.match(source, /Log\.i\(TAG/);
  assert.match(source, /Log\.e\(TAG/);
  assert.match(source, /manufacturer SDK hides its internal exception/);
  assert.doesNotMatch(source, /Utils\.decodeBitmap|prepareImageForPrint/);
  assert.match(source, /CONNECTION_TIMEOUT_MS/);
  assert.match(source, /handleOnDestroy/);
});

test('Capacitor registers the PSF20 plugin and browser service guards native calls', () => {
  const activity = fs.readFileSync(activityPath, 'utf8');
  const service = fs.readFileSync(servicePath, 'utf8');

  assert.match(activity, /registerPlugin\(PSF20PrinterPlugin\.class\)/);
  assert.match(activity, /setAcceptThirdPartyCookies/);
  assert.match(service, /registerPlugin\('PSF20Printer'\)/);
  assert.match(service, /Bluetooth printing is available in the Android app only/);
  for (const method of ['getPairedDevices', 'connect', 'disconnect', 'isConnected', 'printText', 'printImage']) {
    assert.match(service, new RegExp(`${method}\\(`));
  }
  assert.match(service, /PSF20Printer\.printText\(\{ text \}\)/);
});

test('Android build configuration follows the API scheme', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../capacitor.config.json', import.meta.url), 'utf8'));
  const buildScript = fs.readFileSync(new URL('../scripts/build-android.mjs', import.meta.url), 'utf8');

  assert.ok(['http', 'https'].includes(config.server.androidScheme));
  assert.match(buildScript, /androidScheme/);
  assert.match(buildScript, /startsWith\('http:\/\/'\)/);
  assert.match(buildScript, /ANDROID_API_MODE === 'adb-reverse'/);
});
