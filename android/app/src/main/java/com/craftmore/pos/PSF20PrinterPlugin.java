package com.craftmore.pos;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.os.Build;
import android.os.SystemClock;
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
import com.microlan.printersdk2.PrinterSDK;

import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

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
    private BluetoothSocket connectedSocket;
    private String connectedAddress;
    private boolean connectionInProgress;
    private boolean printInProgress;
    private boolean destroyed;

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
        } else {
            executor.execute(() -> listPairedDevices(call));
        }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        executor.execute(() -> {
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
        call.unavailable("Image printing will be enabled after Stage 1 connection verification.");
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
            disconnectInternal();
            bluetoothManager = manager;
            adapter.cancelDiscovery();
            Log.i(TAG, "Calling manufacturer BluetoothManager.connectToDevice; uuid=00001101-0000-1000-8000-00805F9B34FB");
            bluetoothManager.connectToDevice(device);
            Log.i(TAG, "Manufacturer SDK connection request dispatched");

            long deadline = SystemClock.elapsedRealtime() + CONNECTION_TIMEOUT_MS;
            while (SystemClock.elapsedRealtime() < deadline && !destroyed) {
                BluetoothSocket socket = bluetoothManager.getBluetoothSocket();
                if (socket != null && socket.isConnected()) {
                    connectedSocket = socket;
                    connectedAddress = address;
                    Log.i(TAG, "Connection established: address=" + address);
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
            PrinterSDK printer = new PrinterSDK(socket);
            int printedLines = 0;

            for (int index = 0; index < lines.length; index += 1) {
                if (!socket.isConnected()) {
                    throw new IllegalStateException("The printer disconnected during printing");
                }
                if (!lines[index].isEmpty()) printer.printText(lines[index]);
                if (index < lines.length - 1) printer.printNewLine();
                printedLines += 1;
            }

            JSObject result = new JSObject();
            result.put("printed", true);
            result.put("lineCount", printedLines);
            result.put("characterCount", text.length());
            result.put("address", connectedAddress);
            call.resolve(result);
        } catch (SecurityException error) {
            call.reject("Bluetooth permission is required", "BLUETOOTH_PERMISSION_DENIED", error);
        } catch (Exception error) {
            disconnectInternal();
            call.reject("Unable to print text to the PSF20 printer", "PRINT_FAILED", error);
        } finally {
            synchronized (this) {
                printInProgress = false;
            }
        }
    }

    private BluetoothAdapter getAdapter() {
        return BluetoothAdapter.getDefaultAdapter();
    }

    private boolean isSocketConnected() {
        return connectedSocket != null && connectedSocket.isConnected();
    }

    private JSObject connectionState(boolean connected) {
        JSObject result = new JSObject();
        result.put("connected", connected);
        if (connectedAddress != null) result.put("address", connectedAddress);
        return result;
    }

    private void disconnectInternal() {
        connectedSocket = null;
        connectedAddress = null;
        if (bluetoothManager != null) {
            bluetoothManager.cleanUp();
            bluetoothManager = null;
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
