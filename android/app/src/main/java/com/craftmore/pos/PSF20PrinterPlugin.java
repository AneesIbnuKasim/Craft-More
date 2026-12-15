package com.craftmore.pos;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.microlan.printersdk2.BluetoothManager;
import com.microlan.printersdk2.PrinterCommands;
import com.microlan.printersdk2.PrinterSDK;
import com.microlan.printersdk2.Utils;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.TimeUnit;
import java.util.UUID;

@CapacitorPlugin(
    name = "PSF20Printer",
    permissions = {
        @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT })
    }
)
public class PSF20PrinterPlugin extends Plugin {
    private static final String TAG = "PSF20Printer";
    private static final long CONNECTION_TIMEOUT_MS = 15_000L;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private BluetoothManager bluetoothManager;
    private volatile BluetoothSocket connectedSocket;
    private volatile String connectedAddress;
    private volatile String connectedDeviceName;
    private boolean connectionInProgress;
    private boolean printInProgress;
    private boolean destroyed;
    private boolean sdkReceiverRegistered;

    @PluginMethod
    public void getPairedDevices(PluginCall call) {
        if (!ensureBluetoothPermission(call, "getPairedDevices")) return;

        executor.execute(() -> {
            try {
                BluetoothAdapter adapter = getAdapter();
                if (adapter == null) {
                    call.reject("This device does not support Bluetooth", "BLUETOOTH_UNAVAILABLE");
                    return;
                }

                Set<BluetoothDevice> bondedDevices = adapter.getBondedDevices();
                JSArray devices = new JSArray();
                for (BluetoothDevice device : bondedDevices) {
                    JSObject item = new JSObject();
                    item.put("name", device.getName() == null ? "Unknown device" : device.getName());
                    item.put("address", device.getAddress());
                    devices.put(item);
                }

                JSObject result = new JSObject();
                result.put("devices", devices);
                call.resolve(result);
            } catch (SecurityException error) {
                call.reject("Bluetooth permission is required", "BLUETOOTH_PERMISSION_DENIED", error);
            } catch (Exception error) {
                call.reject("Unable to list paired Bluetooth devices", "BLUETOOTH_DEVICE_LIST_FAILED", error);
            }
        });
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String address = call.getString("address");
        if (address == null || address.trim().isEmpty()) {
            call.reject("A paired Bluetooth device address is required", "INVALID_DEVICE_ADDRESS");
            return;
        }
        if (!ensureBluetoothPermission(call, "connect")) return;

        synchronized (this) {
            if (connectionInProgress) {
                call.reject("Another Bluetooth connection is already in progress", "CONNECTION_IN_PROGRESS");
                return;
            }
            connectionInProgress = true;
        }

        executor.execute(() -> connectInternal(call, address.trim()));
    }

    @PermissionCallback
    private void bluetoothPermissionsCallback(PluginCall call) {
        if (!hasPermission("bluetooth")) {
            call.reject("Bluetooth permission is required", "BLUETOOTH_PERMISSION_DENIED");
            return;
        }

        String method = call.getString("_printerMethod");
        if ("connect".equals(method)) {
            String address = call.getString("address");
            if (address == null || address.trim().isEmpty()) {
                call.reject("A paired Bluetooth device address is required", "INVALID_DEVICE_ADDRESS");
                return;
            }
            synchronized (this) {
                if (connectionInProgress) {
                    call.reject("Another Bluetooth connection is already in progress", "CONNECTION_IN_PROGRESS");
                    return;
                }
                connectionInProgress = true;
            }
            executor.execute(() -> connectInternal(call, address.trim()));
        } else if ("printText".equals(method)) {
            executor.execute(() -> printTextInternal(call));
        } else if ("printImage".equals(method)) {
            String image = call.getString("image");
            int copies = call.getInt("copies", 1);
            executor.execute(() -> printImageInternal(call, image, copies));
        } else {
            executor.execute(() -> listPairedDevices(call));
        }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        executor.execute(() -> {
            Log.i(TAG, "Disconnect requested: state=" + connectionStateLabel());
            disconnectInternal();
            call.resolve(connectionState(false));
        });
    }

    @PluginMethod
    public void isConnected(PluginCall call) {
        JSObject result = connectionState(isSocketConnected());
        call.resolve(result);
    }

    @PluginMethod
    public void getConnectionStatus(PluginCall call) {
        executor.execute(() -> call.resolve(connectionState(isSocketConnected())));
    }

    @PluginMethod
    public void printText(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.isEmpty()) {
            call.reject("Text to print is required", "INVALID_PRINT_TEXT");
            return;
        }
        if (!ensureBluetoothPermission(call, "printText")) return;
        executor.execute(() -> printTextInternal(call));
    }

    @PluginMethod
    public void printImage(PluginCall call) {
        String image = call.getString("image");
        int copies = call.getInt("copies", 1);
        if (image == null || image.trim().isEmpty()) {
            call.reject("A bitmap image is required", "INVALID_PRINT_IMAGE");
            return;
        }
        if (copies < 1 || copies > 100) {
            call.reject("Image copies must be between 1 and 100", "INVALID_PRINT_COPIES");
            return;
        }
        if (!ensureBluetoothPermission(call, "printImage")) return;
        executor.execute(() -> printImageInternal(call, image, copies));
    }

    private boolean ensureBluetoothPermission(PluginCall call, String method) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || hasPermission("bluetooth")) {
            return true;
        }
        call.getData().put("_printerMethod", method);
        requestPermissionForAlias("bluetooth", call, "bluetoothPermissionsCallback");
        return false;
    }

    private void listPairedDevices(PluginCall call) {
        try {
            BluetoothAdapter adapter = getAdapter();
            if (adapter == null) {
                call.reject("This device does not support Bluetooth", "BLUETOOTH_UNAVAILABLE");
                return;
            }
            JSArray devices = new JSArray();
            for (BluetoothDevice device : adapter.getBondedDevices()) {
                JSObject item = new JSObject();
                item.put("name", device.getName() == null ? "Unknown device" : device.getName());
                item.put("address", device.getAddress());
                devices.put(item);
            }
            JSObject result = new JSObject();
            result.put("devices", devices);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Unable to list paired Bluetooth devices", "BLUETOOTH_DEVICE_LIST_FAILED", error);
        }
    }

    private void connectInternal(PluginCall call, String address) {
        try {
            BluetoothAdapter adapter = getAdapter();
            if (adapter == null) {
                Log.e(TAG, "Bluetooth adapter unavailable");
                call.reject("This device does not support Bluetooth", "BLUETOOTH_UNAVAILABLE");
                return;
            }

            Log.i(TAG, "Connection requested: address=" + address + ", enabled=" + adapter.isEnabled() + ", discovering=" + adapter.isDiscovering());
            BluetoothManager manager = BluetoothManager.getInstance(getActivity());
            BluetoothDevice device = manager.getBluetoothDeviceFromAddress(address);
            if (device == null) {
                Log.e(TAG, "Paired device not found for address=" + address);
                call.reject("Select a paired Bluetooth device", "DEVICE_NOT_PAIRED");
                return;
            }

            Log.i(TAG, "Paired device resolved: name=" + safeDeviceName(device) + ", address=" + device.getAddress() + ", bondState=" + device.getBondState());
            if (isSocketConnected() && address.equals(connectedAddress)) {
                Log.i(TAG, "Connection already active; reusing socket for address=" + address);
                call.resolve(connectionState(true));
                return;
            }
            if (isSocketConnected()) {
                Log.i(TAG, "Replacing active connection: previousAddress=" + connectedAddress + ", newAddress=" + address);
            }
            disconnectInternal();
            bluetoothManager = manager;
            adapter.cancelDiscovery();
            Log.i(TAG, "Calling manufacturer BluetoothManager.connectToDevice; uuid=00001101-0000-1000-8000-00805F9B34FB");
            Log.i(TAG, "Connection started: address=" + address);
            dispatchSdkConnect(manager, device);
            Log.i(TAG, "Manufacturer SDK connection request dispatched");

            long deadline = SystemClock.elapsedRealtime() + CONNECTION_TIMEOUT_MS;
            while (SystemClock.elapsedRealtime() < deadline && !destroyed) {
                BluetoothSocket socket = bluetoothManager.getBluetoothSocket();
                if (socket != null) Log.i(TAG, "Socket created: connected=" + socket.isConnected());
                if (socket != null && socket.isConnected()) {
                    connectedSocket = socket;
                    connectedAddress = address;
                    connectedDeviceName = safeDeviceName(device);
                    Log.i(TAG, "Connection established: address=" + address + ", socketId=" + socketIdentity(socket) + ", sdkSocketSame=" + (socket == bluetoothManager.getBluetoothSocket()));
                    call.resolve(connectionState(true));
                    return;
                }
                SystemClock.sleep(100L);
            }

            Log.e(TAG, "Connection timed out: sdkSocket=" + (bluetoothManager.getBluetoothSocket() != null) + ", adapterDiscovering=" + adapter.isDiscovering() + ". The SDK swallows its internal IOException; inspect Logcat tag BluetoothManager for the underlying cause.");
            disconnectInternal();
            call.reject("The PSF20 connection timed out. The manufacturer SDK hides its internal exception; inspect Logcat tags PSF20Printer and BluetoothManager.", "BLUETOOTH_CONNECTION_TIMEOUT");
        } catch (SecurityException error) {
            Log.e(TAG, "Bluetooth permission failure", error);
            call.reject("Bluetooth permission is required", "BLUETOOTH_PERMISSION_DENIED", error);
        } catch (Exception error) {
            Log.e(TAG, "Connection failed: " + error.getClass().getSimpleName() + ": " + error.getMessage(), error);
            disconnectInternal();
            call.reject("Unable to connect to the paired Bluetooth device: " + safeErrorMessage(error), "BLUETOOTH_CONNECTION_FAILED", error);
        } finally {
            synchronized (this) {
                connectionInProgress = false;
            }
        }
    }

    private String safeDeviceName(BluetoothDevice device) {
        try {
            return device.getName() == null ? "Unknown device" : device.getName();
        } catch (SecurityException error) {
            return "Name unavailable";
        }
    }

    private String safeErrorMessage(Exception error) {
        String message = error.getMessage();
        return message == null || message.trim().isEmpty() ? error.getClass().getSimpleName() : message;
    }

    private void dispatchSdkConnect(BluetoothManager manager, BluetoothDevice device) throws Exception {
        CountDownLatch dispatched = new CountDownLatch(1);
        AtomicReference<Throwable> failure = new AtomicReference<>();

        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                manager.connectToDevice(device);
            } catch (Throwable error) {
                failure.set(error);
            } finally {
                dispatched.countDown();
            }
        });

        if (!dispatched.await(2, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Timed out dispatching the SDK connection request");
        }

        Throwable error = failure.get();
        if (error == null) return;
        if (error instanceof Exception) throw (Exception) error;
        throw new RuntimeException(error);
    }

    private void printTextInternal(PluginCall call) {
        synchronized (this) {
            if (printInProgress) {
                call.reject("Another print job is already in progress", "PRINT_IN_PROGRESS");
                return;
            }
            printInProgress = true;
        }

        try {
            BluetoothSocket socket = connectedSocket;
            Log.i(TAG, "Print job started: type=text, state=" + connectionStateLabel());
            if (socket == null || !socket.isConnected()) {
                call.reject("Connect to the PSF20 printer before printing", "PRINTER_NOT_CONNECTED");
                return;
            }

            String text = call.getString("text");
            if (text == null || text.isEmpty()) {
                call.reject("Text to print is required", "INVALID_PRINT_TEXT");
                return;
            }

            String normalizedText = text.replace("\r\n", "\n").replace('\r', '\n');
            String[] lines = normalizedText.split("\n", -1);
            int printedLines = 0;
            OutputStream output = socket.getOutputStream();
            int requestedBytes = 0;
            int writtenBytes = 0;

            for (int index = 0; index < lines.length; index += 1) {
                if (!socket.isConnected()) {
                    throw new IllegalStateException("The printer disconnected during printing");
                }
                byte[] line = lines[index].getBytes(StandardCharsets.UTF_8);
                output.write(line);
                writtenBytes += line.length;
                requestedBytes += line.length;
                output.write(PrinterCommands.FEED_LINE);
                writtenBytes += PrinterCommands.FEED_LINE.length;
                requestedBytes += PrinterCommands.FEED_LINE.length;
                printedLines += 1;
            }
            output.flush();

            JSObject result = new JSObject();
            result.put("printed", true);
            result.put("lineCount", printedLines);
            result.put("characterCount", text.length());
            result.put("bytesRequested", requestedBytes);
            result.put("bytesWritten", writtenBytes);
            result.put("flushCompleted", true);
            result.put("address", connectedAddress);
            Log.i(TAG, "Text transmission completed: bytesRequested=" + requestedBytes + ", bytesWritten=" + writtenBytes + ", flushCompleted=true, socketConnected=" + socket.isConnected() + ", socketId=" + socketIdentity(socket));
            Log.i(TAG, "Print job completed: type=text, lines=" + printedLines + ", transmission=success, physicalConfirmation=unavailable, state=" + connectionStateLabel());
            call.resolve(result);
        } catch (SecurityException error) {
            call.reject("Bluetooth permission is required", "BLUETOOTH_PERMISSION_DENIED", error);
        } catch (Exception error) {
            handlePrintFailure("text", error);
            call.reject("Unable to print text to the PSF20 printer", "PRINT_FAILED", error);
        } finally {
            synchronized (this) {
                printInProgress = false;
            }
        }
    }

    private void printImageInternal(PluginCall call, String imageData, int copies) {
        String printJobId = UUID.randomUUID().toString();
        String productId = call.getString("productId", "unknown");
        String sku = call.getString("sku", "");
        boolean diagnostic = call.getBoolean("diagnostic", false);
        synchronized (this) {
            if (printInProgress) {
                call.reject("Another print job is already in progress", "PRINT_IN_PROGRESS");
                return;
            }
            printInProgress = true;
        }

        Bitmap source = null;
        Bitmap resized = null;
        Bitmap processed = null;
        try {
            BluetoothSocket socket = connectedSocket;
            boolean socketBefore = socket != null && socket.isConnected();
            Log.i(TAG, "[PSF20_PRINT] jobStarted jobId=" + printJobId + ", diagnostic=" + diagnostic + ", productId=" + productId + ", sku=" + sku + ", printerName=" + connectedDeviceName + ", address=" + connectedAddress + ", copies=" + copies + ", targetMm=50x25, socketBefore=" + socketBefore);
            if (socket == null || !socket.isConnected()) {
                call.reject("Connect to the PSF20 printer before printing", "PRINTER_NOT_CONNECTED");
                return;
            }

            source = decodeBitmap(imageData);
            Log.i(TAG, "[PSF20_PRINT] bitmapDecoded jobId=" + printJobId + ", pngBytes=" + encodedPayloadLength(imageData) + ", width=" + source.getWidth() + ", height=" + source.getHeight());
            PrinterSDK printer = new PrinterSDK(socket);
            resized = printer.resizeBitmap(source);
            Log.i(TAG, "[PSF20_PRINT] bitmapResized jobId=" + printJobId + ", width=" + resized.getWidth() + ", height=" + resized.getHeight());
            processed = printer.prepareImageForPrint(resized);
            Log.i(TAG, "[PSF20_PRINT] bitmapProcessed jobId=" + printJobId + ", width=" + processed.getWidth() + ", height=" + processed.getHeight());
            Log.i(TAG, "[PSF20_PRINT] bitmapBounds jobId=" + printJobId + ", originalWidth=" + source.getWidth() + ", originalHeight=" + source.getHeight() + ", originalFirstNonWhiteRow=" + firstNonWhiteRow(source) + ", originalLastNonWhiteRow=" + lastNonWhiteRow(source) + ", processedFirstNonWhiteRow=" + firstNonWhiteRow(processed) + ", processedLastNonWhiteRow=" + lastNonWhiteRow(processed));
            byte[] command = Utils.decodeBitmap(processed);
            if (command == null || command.length == 0) {
                throw new IllegalArgumentException("The bitmap could not be converted to printer commands");
            }
            int rowBytes = (processed.getWidth() + 7) / 8;
            Log.i(TAG, "[PSF20_PRINT] rasterEncoded jobId=" + printJobId + ", commandBytes=" + command.length + ", rowBytes=" + rowBytes + ", rowCount=" + processed.getHeight());

            int requestedBytes = command.length * copies;
            Log.i(TAG, "[PSF20_PRINT] transmissionStarted jobId=" + printJobId + ", rasterCommandBytes=" + command.length + ", requestedBytes=" + requestedBytes + ", feedBytesPerCopy=0, socketId=" + socketIdentity(socket));
            int writtenBytes = transmitImageCommand(socket, command, copies, printJobId);
            boolean socketAfter = socket.isConnected();
            Log.i(TAG, "[PSF20_PRINT] transmissionCompleted jobId=" + printJobId + ", bytesWritten=" + writtenBytes + ", flushCompleted=true, socketAfter=" + socketAfter);

            JSObject result = new JSObject();
            result.put("transmitted", true);
            result.put("printJobId", printJobId);
            result.put("physicalConfirmation", false);
            result.put("copies", copies);
            result.put("width", processed.getWidth());
            result.put("height", processed.getHeight());
            result.put("byteCount", command.length);
            result.put("bytesRequested", requestedBytes);
            result.put("bytesWritten", writtenBytes);
            result.put("flushCompleted", true);
            result.put("address", connectedAddress);
            Log.i(TAG, "[PSF20_PRINT] jobCompleted jobId=" + printJobId + ", copies=" + copies + ", transmission=success, physicalConfirmation=unavailable, socketAfter=" + socketAfter);
            call.resolve(result);
        } catch (SecurityException error) {
            call.reject("Bluetooth permission is required", "BLUETOOTH_PERMISSION_DENIED", error);
        } catch (Exception error) {
            Log.e(TAG, "[PSF20_PRINT] jobFailed jobId=" + printJobId + ", productId=" + productId + ", error=" + error.getClass().getSimpleName() + ": " + error.getMessage(), error);
            handlePrintFailure("image", error);
            call.reject("Unable to print the label image: " + safeErrorMessage(error), "PRINT_IMAGE_FAILED", error);
        } finally {
            recycleBitmap(processed, source, resized);
            synchronized (this) {
                printInProgress = false;
            }
        }
    }

    private Bitmap decodeBitmap(String imageData) {
        String value = imageData == null ? "" : imageData.trim();
        int separator = value.indexOf(",");
        if (!value.startsWith("data:image/") || separator < 0) {
            throw new IllegalArgumentException("The label image must be a base64 data URL");
        }
        byte[] encoded;
        try {
            encoded = Base64.decode(value.substring(separator + 1), Base64.DEFAULT);
        } catch (IllegalArgumentException error) {
            throw new IllegalArgumentException("The label image is not valid base64", error);
        }
        Bitmap bitmap = BitmapFactory.decodeByteArray(encoded, 0, encoded.length);
        if (bitmap == null || bitmap.getWidth() < 1 || bitmap.getHeight() < 1) {
            throw new IllegalArgumentException("The label image could not be decoded");
        }
        return bitmap;
    }

    private int encodedPayloadLength(String imageData) {
        String value = imageData == null ? "" : imageData.trim();
        int separator = value.indexOf(",");
        if (separator < 0) return 0;
        try {
            return Base64.decode(value.substring(separator + 1), Base64.DEFAULT).length;
        } catch (IllegalArgumentException error) {
            return 0;
        }
    }

    private int firstNonWhiteRow(Bitmap bitmap) {
        for (int row = 0; row < bitmap.getHeight(); row += 1) {
            for (int column = 0; column < bitmap.getWidth(); column += 1) {
                if (isNonWhite(bitmap.getPixel(column, row))) return row;
            }
        }
        return -1;
    }

    private int lastNonWhiteRow(Bitmap bitmap) {
        for (int row = bitmap.getHeight() - 1; row >= 0; row -= 1) {
            for (int column = 0; column < bitmap.getWidth(); column += 1) {
                if (isNonWhite(bitmap.getPixel(column, row))) return row;
            }
        }
        return -1;
    }

    private boolean isNonWhite(int pixel) {
        return Color.alpha(pixel) > 0 && (Color.red(pixel) < 245 || Color.green(pixel) < 245 || Color.blue(pixel) < 245);
    }

    private int transmitImageCommand(BluetoothSocket socket, byte[] command, int copies, String printJobId) throws IOException {
        OutputStream output = socket.getOutputStream();
        Log.i(TAG, "[PSF20_PRINT] writeStarted jobId=" + printJobId + ", socketId=" + socketIdentity(socket) + ", connected=" + socket.isConnected() + ", bytesPerCopy=" + command.length);
        int writtenBytes = 0;
        for (int copy = 0; copy < copies; copy += 1) {
            if (!socket.isConnected()) {
                throw new IOException("The printer disconnected before image transmission");
            }
            output.write(command);
            writtenBytes += command.length;
            // GS v 0 already advances by the raster height. Extra LF bytes
            // advance die-cut label media and can push one label onto two.
            output.flush();
            Log.i(TAG, "[PSF20_PRINT] copyCompleted jobId=" + printJobId + ", copy=" + (copy + 1) + "/" + copies + ", bytes=" + command.length + ", flushCompleted=true, socketConnected=" + socket.isConnected());
        }
        return writtenBytes;
    }

    private void handlePrintFailure(String type, Exception error) {
        BluetoothSocket socket = connectedSocket;
        if (socket != null && socket.isConnected()) {
            Log.w(TAG, "Print job failed but socket remains connected; preserving connection: type=" + type + ", error=" + safeErrorMessage(error));
        } else {
            Log.w(TAG, "Connection lost unexpectedly during print: type=" + type + ", error=" + safeErrorMessage(error));
            disconnectInternal();
        }
    }

    private String socketIdentity(BluetoothSocket socket) {
        return socket == null ? "none" : Integer.toHexString(System.identityHashCode(socket));
    }

    private void recycleBitmap(Bitmap bitmap, Bitmap source, Bitmap resized) {
        if (bitmap != null && bitmap != source && bitmap != resized && !bitmap.isRecycled()) bitmap.recycle();
        if (resized != null && resized != source && !resized.isRecycled()) resized.recycle();
        if (source != null && !source.isRecycled()) source.recycle();
    }

    private BluetoothAdapter getAdapter() {
        return BluetoothAdapter.getDefaultAdapter();
    }

    private boolean isSocketConnected() {
        boolean connected = connectedSocket != null && connectedSocket.isConnected();
        if (!connected && connectedSocket != null) {
            Log.w(TAG, "Connection lost unexpectedly: tracked socket is no longer connected");
        }
        return connected;
    }

    private String connectionStateLabel() {
        return isSocketConnected() ? "connected" : "disconnected";
    }

    private JSObject connectionState(boolean connected) {
        JSObject result = new JSObject();
        result.put("connected", connected);
        result.put("socketConnected", connected);
        if (connectedDeviceName != null) result.put("printerName", connectedDeviceName);
        if (connectedAddress != null) result.put("address", connectedAddress);
        return result;
    }

    private void disconnectInternal() {
        Log.i(TAG, "Cleanup started: state=" + connectionStateLabel());
        BluetoothSocket socket = connectedSocket;
        BluetoothSocket sdkSocket = bluetoothManager == null ? null : bluetoothManager.getBluetoothSocket();
        connectedSocket = null;
        connectedAddress = null;
        connectedDeviceName = null;

        if (socket != null) {
            closeSocket(socket, "tracked socket");
        } else if (sdkSocket != null) {
            closeSocket(sdkSocket, "SDK socket");
        }

        if (bluetoothManager != null) {
            if (sdkReceiverRegistered) {
                try {
                    bluetoothManager.cleanUp();
                } catch (Exception error) {
                    Log.w(TAG, "Manufacturer SDK cleanup failed", error);
                }
            } else {
                Log.i(TAG, "Skipping manufacturer SDK cleanUp; initialize() was not called and no receiver was registered");
            }
            bluetoothManager = null;
            sdkReceiverRegistered = false;
        }
        Log.i(TAG, "Cleanup completed: state=disconnected");
    }

    private void closeSocket(BluetoothSocket socket, String label) {
        try {
            socket.close();
            Log.i(TAG, "Socket closed: " + label);
        } catch (Exception error) {
            Log.w(TAG, "Failed to close " + label, error);
        }
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        executor.execute(this::disconnectInternal);
        executor.shutdown();
        try {
            executor.awaitTermination(2, TimeUnit.SECONDS);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        }
        super.handleOnDestroy();
    }
}
