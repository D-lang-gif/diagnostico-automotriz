package mx.rmv.diagnostico;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.util.Base64;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.hoho.android.usbserial.driver.UsbSerialDriver;
import com.hoho.android.usbserial.driver.UsbSerialPort;
import com.hoho.android.usbserial.driver.UsbSerialProber;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;

@CapacitorPlugin(
    name = "DiagTransport",
    permissions = {
        @Permission(alias = "bluetooth", strings = {
            Manifest.permission.BLUETOOTH_CONNECT,
            Manifest.permission.BLUETOOTH_SCAN,
            Manifest.permission.ACCESS_FINE_LOCATION
        })
    }
)
public class DiagTransportPlugin extends Plugin {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final String ACTION_USB = "mx.rmv.diagnostico.USB_PERMISSION";

    private final ConcurrentLinkedQueue<Byte> rx = new ConcurrentLinkedQueue<>();
    private Thread reader;
    private volatile boolean reading;

    private UsbSerialPort usbPort;
    private BluetoothSocket sppSocket;
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic bleNotifyChar;
    private BluetoothGattCharacteristic bleWriteChar;
    private Socket wifiSocket;
    private OutputStream out;

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        String transport = call.getString("transport", "");
        if ("usb-otg".equals(transport) || "wifi-tcp".equals(transport)) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("detail", "sin permiso de ejecución adicional");
            call.resolve(ret);
            return;
        }
        if (Build.VERSION.SDK_INT >= 31) {
            if (ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
                || ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                requestPermissionForAlias("bluetooth", call, "permissionsCallback");
                return;
            }
        } else if (ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("bluetooth", call, "permissionsCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", true);
        ret.put("detail", "permisos concedidos");
        call.resolve(ret);
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void permissionsCallback(PluginCall call) {
        boolean granted = true;
        if (Build.VERSION.SDK_INT >= 31) {
            granted = ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("detail", granted ? "permisos concedidos" : "permiso Bluetooth denegado");
        call.resolve(ret);
    }

    @PluginMethod
    public void listDevices(PluginCall call) {
        String transport = call.getString("transport", "");
        try {
            if ("usb-otg".equals(transport)) call.resolve(listUsb());
            else if ("spp".equals(transport)) call.resolve(listSpp());
            else if ("ble-native".equals(transport)) scanBle(call);
            else call.resolve(emptyDevices());
        } catch (SecurityException ex) {
            call.reject("Permiso insuficiente: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String transport = call.getString("transport", "");
        new Thread(() -> {
            try {
                disconnectInternal();
                if ("usb-otg".equals(transport)) connectUsb(call);
                else if ("spp".equals(transport)) connectSpp(call);
                else if ("ble-native".equals(transport)) connectBle(call);
                else if ("wifi-tcp".equals(transport)) connectWifi(call);
                else call.reject("Transporte no soportado");
            } catch (Exception ex) {
                call.reject(ex.getMessage() == null ? "fallo de conexión" : ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        disconnectInternal();
        call.resolve();
    }

    @PluginMethod
    public void write(PluginCall call) {
        try {
            String data = call.getString("data", "");
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            if (usbPort != null) usbPort.write(bytes, 1000);
            else if (bleWriteChar != null && gatt != null) {
                bleWriteChar.setValue(bytes);
                gatt.writeCharacteristic(bleWriteChar);
            } else if (out != null) {
                out.write(bytes);
                out.flush();
            } else {
                call.reject("No hay transporte abierto");
                return;
            }
            call.resolve();
        } catch (Exception ex) {
            call.reject(ex.getMessage());
        }
    }

    @PluginMethod
    public void read(PluginCall call) {
        int timeout = call.getInt("timeoutMs", 200);
        long end = System.currentTimeMillis() + Math.min(Math.max(timeout, 20), 500);
        while (rx.isEmpty() && System.currentTimeMillis() < end) {
            try { Thread.sleep(10); } catch (InterruptedException ignored) { break; }
        }
        byte[] buf = drain();
        JSObject ret = new JSObject();
        ret.put("data", Base64.encodeToString(buf, Base64.NO_WRAP));
        call.resolve(ret);
    }

    @PluginMethod
    public void networkInfo(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            WifiInfo info = wifi == null ? null : wifi.getConnectionInfo();
            String ssid = info == null || info.getSSID() == null ? "" : info.getSSID().replace("\"", "");
            int ipInt = info == null ? 0 : info.getIpAddress();
            String ip = String.format("%d.%d.%d.%d", ipInt & 0xff, (ipInt >> 8) & 0xff, (ipInt >> 16) & 0xff, (ipInt >> 24) & 0xff);
            boolean likely = ip.startsWith("192.168.0.") || ip.startsWith("192.168.4.") || ssid.toUpperCase().contains("OBD") || ssid.toUpperCase().contains("ELM") || ssid.toUpperCase().contains("V-LINK");
            ret.put("connected", ipInt != 0);
            ret.put("ssid", ssid);
            ret.put("ip", ipInt == 0 ? "" : ip);
            ret.put("likelyElmWifi", likely);
            ret.put("suggestedHost", ip.startsWith("192.168.4.") ? "192.168.4.1" : "192.168.0.10");
            ret.put("suggestedPort", 35000);
        } catch (Exception ex) {
            ret.put("connected", false);
            ret.put("ssid", "");
            ret.put("ip", "");
            ret.put("likelyElmWifi", false);
            ret.put("suggestedHost", "192.168.0.10");
            ret.put("suggestedPort", 35000);
        }
        call.resolve(ret);
    }

    private JSObject listUsb() {
        UsbManager manager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        JSArray devices = new JSArray();
        for (UsbSerialDriver driver : UsbSerialProber.getDefaultProber().findAllDrivers(manager)) {
            UsbDevice device = driver.getDevice();
            JSObject item = new JSObject();
            item.put("id", String.valueOf(device.getDeviceId()));
            item.put("name", device.getProductName() == null ? driver.getClass().getSimpleName() : device.getProductName());
            item.put("transport", "usb-otg");
            item.put("detail", String.format("VID %04X PID %04X %s", device.getVendorId(), device.getProductId(), driver.getClass().getSimpleName()));
            devices.put(item);
        }
        JSObject ret = new JSObject();
        ret.put("devices", devices);
        return ret;
    }

    @SuppressLint("MissingPermission")
    private JSObject listSpp() {
        JSArray devices = new JSArray();
        BluetoothAdapter adapter = adapter();
        if (adapter != null) {
            for (BluetoothDevice device : adapter.getBondedDevices()) {
                JSObject item = new JSObject();
                item.put("id", device.getAddress());
                item.put("name", device.getName() == null ? device.getAddress() : device.getName());
                item.put("transport", "spp");
                item.put("detail", "Bluetooth Classic emparejado");
                devices.put(item);
            }
        }
        JSObject ret = new JSObject();
        ret.put("devices", devices);
        return ret;
    }

    @SuppressLint("MissingPermission")
    private void scanBle(PluginCall call) {
        BluetoothAdapter adapter = adapter();
        if (adapter == null || adapter.getBluetoothLeScanner() == null) {
            call.resolve(emptyDevices());
            return;
        }
        BluetoothLeScanner scanner = adapter.getBluetoothLeScanner();
        List<JSObject> found = new ArrayList<>();
        ScanCallback cb = new ScanCallback() {
            @Override
            public void onScanResult(int callbackType, ScanResult result) {
                BluetoothDevice device = result.getDevice();
                String address = device.getAddress();
                for (JSObject existing : found) {
                    if (address.equals(existing.getString("id"))) return;
                }
                JSObject item = new JSObject();
                item.put("id", address);
                String name = result.getScanRecord() != null ? result.getScanRecord().getDeviceName() : device.getName();
                item.put("name", name == null ? address : name);
                item.put("transport", "ble-native");
                item.put("detail", "BLE RSSI " + result.getRssi());
                found.add(item);
            }
        };
        scanner.startScan(cb);
        getActivity().getWindow().getDecorView().postDelayed(() -> {
            try { scanner.stopScan(cb); } catch (Exception ignored) {}
            JSArray devices = new JSArray();
            for (JSObject item : found) devices.put(item);
            JSObject ret = new JSObject();
            ret.put("devices", devices);
            call.resolve(ret);
        }, 4000);
    }

    private void connectUsb(PluginCall call) throws Exception {
        UsbManager manager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        int wanted = Integer.parseInt(call.getString("deviceId", "-1"));
        UsbSerialDriver chosen = null;
        for (UsbSerialDriver driver : UsbSerialProber.getDefaultProber().findAllDrivers(manager)) {
            if (driver.getDevice().getDeviceId() == wanted) chosen = driver;
        }
        if (chosen == null) throw new Exception("Adaptador USB no encontrado");
        UsbDevice device = chosen.getDevice();
        if (!manager.hasPermission(device)) {
            requestUsbPermission(manager, device);
        }
        if (!manager.hasPermission(device)) throw new Exception("Permiso USB denegado");
        UsbDeviceConnection connection = manager.openDevice(device);
        if (connection == null) throw new Exception("No se pudo abrir el USB");
        usbPort = chosen.getPorts().get(0);
        usbPort.open(connection);
        usbPort.setParameters(38400, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE);
        startUsbReader();
        JSObject ret = new JSObject();
        ret.put("label", "USB OTG " + device.getDeviceName());
        call.resolve(ret);
    }

    private void requestUsbPermission(UsbManager manager, UsbDevice device) throws InterruptedException {
        final Object lock = new Object();
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                synchronized (lock) { lock.notifyAll(); }
            }
        };
        IntentFilter filter = new IntentFilter(ACTION_USB);
        if (Build.VERSION.SDK_INT >= 33) getContext().registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else getContext().registerReceiver(receiver, filter);
        int flags = Build.VERSION.SDK_INT >= 31 ? android.app.PendingIntent.FLAG_MUTABLE : 0;
        android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(getContext(), 0, new Intent(ACTION_USB), flags);
        manager.requestPermission(device, pi);
        synchronized (lock) { lock.wait(15000); }
        try { getContext().unregisterReceiver(receiver); } catch (Exception ignored) {}
    }

    @SuppressLint("MissingPermission")
    private void connectSpp(PluginCall call) throws Exception {
        BluetoothAdapter adapter = adapter();
        if (adapter == null) throw new Exception("Bluetooth no disponible");
        BluetoothDevice device = adapter.getRemoteDevice(call.getString("deviceId", ""));
        adapter.cancelDiscovery();
        sppSocket = device.createRfcommSocketToServiceRecord(SPP_UUID);
        sppSocket.connect();
        out = sppSocket.getOutputStream();
        startStreamReader(sppSocket.getInputStream());
        JSObject ret = new JSObject();
        ret.put("label", "SPP " + device.getAddress());
        call.resolve(ret);
    }

    @SuppressLint("MissingPermission")
    private void connectBle(PluginCall call) throws Exception {
        BluetoothAdapter adapter = adapter();
        if (adapter == null) throw new Exception("Bluetooth no disponible");
        BluetoothDevice device = adapter.getRemoteDevice(call.getString("deviceId", ""));
        final Object lock = new Object();
        final Exception[] error = new Exception[1];
        gatt = device.connectGatt(getContext(), false, new BluetoothGattCallback() {
            @Override
            public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
                if (newState == BluetoothProfile.STATE_CONNECTED) g.discoverServices();
                else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    error[0] = new Exception("BLE desconectado");
                    synchronized (lock) { lock.notifyAll(); }
                }
            }

            @Override
            public void onServicesDiscovered(BluetoothGatt g, int status) {
                for (android.bluetooth.BluetoothGattService service : g.getServices()) {
                    for (BluetoothGattCharacteristic ch : service.getCharacteristics()) {
                        int props = ch.getProperties();
                        if ((props & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0 || (props & BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0) {
                            bleNotifyChar = ch;
                            g.setCharacteristicNotification(ch, true);
                            BluetoothGattDescriptor ccc = ch.getDescriptor(UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"));
                            if (ccc != null) {
                                ccc.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                                g.writeDescriptor(ccc);
                            }
                        }
                        if ((props & (BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)) != 0) {
                            if (bleWriteChar == null) bleWriteChar = ch;
                        }
                    }
                }
                synchronized (lock) { lock.notifyAll(); }
            }

            @Override
            public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic characteristic) {
                byte[] value = characteristic.getValue();
                if (value != null) for (byte b : value) rx.add(b);
            }
        });
        synchronized (lock) { lock.wait(8000); }
        if (bleNotifyChar == null) throw new Exception("El adaptador BLE no expuso una característica de notificación");
        if (bleWriteChar == null) throw new Exception("El adaptador BLE no expuso una característica de escritura");
        JSObject ret = new JSObject();
        ret.put("label", "BLE " + device.getAddress());
        call.resolve(ret);
    }

    private void connectWifi(PluginCall call) throws Exception {
        String host = call.getString("host", "192.168.0.10");
        int port = call.getInt("port", 35000);
        wifiSocket = new Socket();
        wifiSocket.connect(new InetSocketAddress(host, port), 4000);
        out = wifiSocket.getOutputStream();
        startStreamReader(wifiSocket.getInputStream());
        JSObject ret = new JSObject();
        ret.put("label", "Wi-Fi " + host + ":" + port);
        call.resolve(ret);
    }

    private void startUsbReader() {
        reading = true;
        reader = new Thread(() -> {
            byte[] buf = new byte[256];
            while (reading && usbPort != null) {
                try {
                    int n = usbPort.read(buf, 200);
                    for (int i = 0; i < n; i++) rx.add(buf[i]);
                } catch (Exception ex) {
                    break;
                }
            }
        });
        reader.start();
    }

    private void startStreamReader(InputStream in) {
        reading = true;
        reader = new Thread(() -> {
            byte[] buf = new byte[256];
            while (reading) {
                try {
                    int n = in.read(buf);
                    if (n < 0) break;
                    for (int i = 0; i < n; i++) rx.add(buf[i]);
                } catch (Exception ex) {
                    break;
                }
            }
        });
        reader.start();
    }

    private byte[] drain() {
        byte[] outBytes = new byte[rx.size()];
        int i = 0;
        Byte b;
        while ((b = rx.poll()) != null && i < outBytes.length) outBytes[i++] = b;
        if (i == outBytes.length) return outBytes;
        byte[] slim = new byte[i];
        System.arraycopy(outBytes, 0, slim, 0, i);
        return slim;
    }

    private void disconnectInternal() {
        reading = false;
        try { if (usbPort != null) usbPort.close(); } catch (Exception ignored) {}
        try { if (sppSocket != null) sppSocket.close(); } catch (Exception ignored) {}
        try { if (gatt != null) gatt.close(); } catch (Exception ignored) {}
        try { if (wifiSocket != null) wifiSocket.close(); } catch (Exception ignored) {}
        usbPort = null;
        sppSocket = null;
        gatt = null;
        bleNotifyChar = null;
        bleWriteChar = null;
        wifiSocket = null;
        out = null;
        rx.clear();
    }

    private BluetoothAdapter adapter() {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    private JSObject emptyDevices() {
        JSObject ret = new JSObject();
        ret.put("devices", new JSArray());
        return ret;
    }
}
