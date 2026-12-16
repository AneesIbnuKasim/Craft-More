import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const pluginPath = new URL('../android/app/src/main/java/com/craftmore/pos/PSF20PrinterPlugin.java', import.meta.url);
const activityPath = new URL('../android/app/src/main/java/com/craftmore/pos/MainActivity.java', import.meta.url);
const servicePath = new URL('../client/src/services/printerService.js', import.meta.url);

test('PSF20 native plugin exposes the Stage 1 and Stage 2 surface', () => {
  const source = fs.readFileSync(pluginPath, 'utf8');

  assert.match(source, /@CapacitorPlugin\(\s*name = "PSF20Printer"/);
  for (const method of ['getPairedDevices', 'connect', 'disconnect', 'isConnected', 'getConnectionStatus', 'printText', 'printImage']) {
    assert.match(source, new RegExp(`void ${method}\\(`));
  }
  for (const sdkMethod of ['BluetoothManager.getInstance', 'connectToDevice', 'getBluetoothSocket', 'cleanUp']) {
    assert.match(source, new RegExp(sdkMethod.replace('.', '\\.') + '\\('));
  }
  assert.match(source, /new PrinterSDK\(socket\)/);
  assert.match(source, /Utils\.decodeBitmap\(processed\)/);
  assert.match(source, /prepareImageForPrint/);
  assert.match(source, /resizeBitmap/);
  assert.match(source, /INVALID_PRINT_IMAGE/);
  assert.match(source, /PRINT_IMAGE_FAILED/);
  assert.match(source, /\[PSF20_PRINT\] bitmapDecoded/);
  assert.match(source, /\[PSF20_PRINT\] bitmapResized/);
  assert.match(source, /\[PSF20_PRINT\] rasterEncoded/);
  assert.match(source, /\[PSF20_PRINT\] bitmapBounds/);
  assert.match(source, /originalFirstNonWhiteRow/);
  assert.match(source, /processedLastNonWhiteRow/);
  assert.match(source, /rasterCommandBytes/);
  assert.match(source, /firstNonWhiteRow\(Bitmap bitmap\)/);
  assert.match(source, /lastNonWhiteRow\(Bitmap bitmap\)/);
  assert.match(source, /transmitImageCommand/);
  assert.match(source, /OutputStream output/);
  assert.match(source, /output\.write\(command\)/);
  assert.match(source, /output\.flush\(\)/);
  assert.match(source, /bytesRequested/);
  assert.match(source, /physicalConfirmation/);
  assert.match(source, /PrinterCommands\.FEED_LINE/);
  assert.match(source, /\[PSF20_PRINT\] jobStarted/);
  assert.match(source, /diagnostic=/);
  assert.match(source, /\[PSF20_PRINT\] jobCompleted/);
  assert.match(source, /UUID\.randomUUID/);
  assert.match(source, /productId/);
  assert.match(source, /sku/);
  assert.match(source, /feedBytesPerCopy=0/);
  assert.match(source, /Print job failed but socket remains connected/);
  assert.match(source, /Connection lost unexpectedly/);
  assert.match(source, /Socket closed/);
  assert.match(source, /Cleanup started/);
  assert.match(source, /Cleanup completed/);
  assert.match(source, /Connection already active; reusing socket/);
  assert.match(source, /lines\[index\]\.getBytes\(StandardCharsets\.UTF_8\)/);
  assert.match(source, /Text transmission completed/);
  assert.match(source, /feedBytesPerCopy=0/);
  assert.match(source, /PRINT_IN_PROGRESS/);
  assert.match(source, /CONNECTION_IN_PROGRESS/);
  assert.match(source, /connectionInProgress = true/);
  assert.match(source, /PRINTER_NOT_CONNECTED/);
  assert.match(source, /BluetoothManager\.connectToDevice/);
  assert.match(source, /new Handler\(Looper\.getMainLooper\(\)\)/);
  assert.match(source, /CountDownLatch/);
  assert.match(source, /dispatched\.await\(2, TimeUnit\.SECONDS\)/);
  assert.match(source, /while \(SystemClock\.elapsedRealtime\(\) < deadline && !destroyed\)/);
  assert.match(source, /SystemClock\.sleep\(100L\)/);
  assert.match(source, /connectedSocket = socket/);
  assert.match(source, /BLUETOOTH_CONNECTION_TIMEOUT/);
  assert.match(source, /closeSocket\(socket, "tracked socket"\)/);
  assert.match(source, /closeSocket\(sdkSocket, "SDK socket"\)/);
  assert.match(source, /if \(sdkReceiverRegistered\)/);
  assert.match(source, /initialize\(\) was not called/);
  assert.match(source, /adapter\.cancelDiscovery\(\)/);
  assert.match(source, /Log\.i\(TAG/);
  assert.match(source, /Log\.e\(TAG/);
  assert.match(source, /manufacturer SDK hides its internal exception/);
  assert.match(source, /Utils\.decodeBitmap|prepareImageForPrint/);
  assert.match(source, /CONNECTION_TIMEOUT_MS/);
  assert.match(source, /handleOnDestroy/);
  assert.match(source, /Skipping manufacturer SDK cleanUp/);
});

test('PSF20 connection lifecycle keeps SDK UI work on main and I/O off main', () => {
  const source = fs.readFileSync(pluginPath, 'utf8');

  assert.match(source, /private void dispatchSdkConnect\(BluetoothManager manager, BluetoothDevice device\)/);
  assert.match(source, /new Handler\(Looper\.getMainLooper\(\)\)\.post/);
  assert.match(source, /manager\.connectToDevice\(device\)/);
  assert.match(source, /dispatchSdkConnect\(manager, device\)/);
  assert.match(source, /executor\.execute\(\(\) -> connectInternal/);
  assert.doesNotMatch(source, /manager\.initialize\(\)/);
  assert.doesNotMatch(source, /bluetoothManager\.initialize\(\)/);
  assert.match(source, /if \(socket != null && socket\.isConnected\(\)/);
  assert.match(source, /disconnectInternal\(\);\s*call\.reject\("The PSF20 connection timed out/);
});

test('Capacitor registers the PSF20 plugin and browser service guards native calls', () => {
  const activity = fs.readFileSync(activityPath, 'utf8');
  const service = fs.readFileSync(servicePath, 'utf8');

  assert.match(activity, /registerPlugin\(PSF20PrinterPlugin\.class\)/);
  assert.match(activity, /setAcceptCookie\(true\)/);
  assert.match(activity, /setAcceptThirdPartyCookies/);
  assert.match(service, /registerPlugin\('PSF20Printer'\)/);
  assert.match(service, /Bluetooth printing is available in the Android app only/);
  for (const method of ['getPairedDevices', 'connect', 'disconnect', 'isConnected', 'getConnectionStatus', 'printText', 'printImage']) {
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
