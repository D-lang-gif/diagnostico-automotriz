import Foundation
import Capacitor
import CoreBluetooth
import Network

@objc(DiagTransportPlugin)
public class DiagTransportPlugin: CAPPlugin, CAPBridgedPlugin, CBCentralManagerDelegate, CBPeripheralDelegate {
    public let identifier = "DiagTransportPlugin"
    public let jsName = "DiagTransport"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "listDevices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "connect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disconnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "networkInfo", returnType: CAPPluginReturnPromise)
    ]

    private var central: CBCentralManager?
    private var peripherals: [String: CBPeripheral] = [:]
    private var connected: CBPeripheral?
    private var writeChar: CBCharacteristic?
    private var rx = Data()
    private let lock = NSLock()
    private var connection: NWConnection?
    private var scanCall: CAPPluginCall?
    private var connectCall: CAPPluginCall?

    @objc func requestPermissions(_ call: CAPPluginCall) {
        call.resolve(["granted": true, "detail": "iOS pide Bluetooth al escanear"])
    }

    @objc func listDevices(_ call: CAPPluginCall) {
        let transport = call.getString("transport") ?? ""
        if transport != "ble-native" {
            call.resolve(["devices": []])
            return
        }
        scanCall = call
        if central == nil {
            central = CBCentralManager(delegate: self, queue: nil)
        } else if central?.state == .poweredOn {
            startScan()
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        let transport = call.getString("transport") ?? ""
        disconnectInternal()
        if transport == "wifi-tcp" {
            connectWifi(call)
            return
        }
        if transport == "ble-native" {
            guard let id = call.getString("deviceId"), let peripheral = peripherals[id] else {
                call.reject("Adaptador BLE no encontrado. Busca de nuevo.")
                return
            }
            connectCall = call
            connected = peripheral
            peripheral.delegate = self
            central?.connect(peripheral, options: nil)
            return
        }
        call.reject("En iOS solo están BLE y Wi-Fi TCP. USB genérico y Bluetooth Classic SPP no están disponibles.")
    }

    @objc func disconnect(_ call: CAPPluginCall) {
        disconnectInternal()
        call.resolve()
    }

    @objc func write(_ call: CAPPluginCall) {
        guard let b64 = call.getString("data"), let data = Data(base64Encoded: b64) else {
            call.reject("Datos inválidos")
            return
        }
        if let peripheral = connected, let characteristic = writeChar {
            let type: CBCharacteristicWriteType = characteristic.properties.contains(.writeWithoutResponse) ? .withoutResponse : .withResponse
            peripheral.writeValue(data, for: characteristic, type: type)
            call.resolve()
            return
        }
        if let connection = connection {
            connection.send(content: data, completion: .contentProcessed { error in
                if let error = error { call.reject(error.localizedDescription) }
                else { call.resolve() }
            })
            return
        }
        call.reject("No hay transporte abierto")
    }

    @objc func read(_ call: CAPPluginCall) {
        let timeout = min(max(call.getInt("timeoutMs") ?? 200, 20), 500)
        DispatchQueue.global().async {
            let end = Date().addingTimeInterval(Double(timeout) / 1000.0)
            while Date() < end {
                self.lock.lock()
                let empty = self.rx.isEmpty
                self.lock.unlock()
                if !empty { break }
                Thread.sleep(forTimeInterval: 0.01)
            }
            self.lock.lock()
            let chunk = self.rx
            self.rx.removeAll()
            self.lock.unlock()
            call.resolve(["data": chunk.base64EncodedString()])
        }
    }

    @objc func networkInfo(_ call: CAPPluginCall) {
        call.resolve([
            "connected": true,
            "ssid": "",
            "ip": "",
            "likelyElmWifi": false,
            "suggestedHost": "192.168.0.10",
            "suggestedPort": 35000
        ])
    }

    public func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn, scanCall != nil {
            startScan()
        }
    }

    public func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        peripherals[peripheral.identifier.uuidString] = peripheral
    }

    public func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices(nil)
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        peripheral.services?.forEach { peripheral.discoverCharacteristics(nil, for: $0) }
    }

    public func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        service.characteristics?.forEach { characteristic in
            if characteristic.properties.contains(.notify) || characteristic.properties.contains(.indicate) {
                peripheral.setNotifyValue(true, for: characteristic)
            }
            if characteristic.properties.contains(.write) || characteristic.properties.contains(.writeWithoutResponse) {
                writeChar = characteristic
            }
        }
        if writeChar != nil {
            connectCall?.resolve(["label": "BLE \(peripheral.identifier.uuidString)"])
            connectCall = nil
        }
    }

    public func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard let value = characteristic.value else { return }
        lock.lock()
        rx.append(value)
        lock.unlock()
    }

    private func startScan() {
        peripherals.removeAll()
        central?.scanForPeripherals(withServices: nil, options: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
            self.central?.stopScan()
            var devices: [[String: String]] = []
            for (id, peripheral) in self.peripherals {
                devices.append([
                    "id": id,
                    "name": peripheral.name ?? id,
                    "transport": "ble-native",
                    "detail": "BLE"
                ])
            }
            self.scanCall?.resolve(["devices": devices])
            self.scanCall = nil
        }
    }

    private func connectWifi(_ call: CAPPluginCall) {
        let host = call.getString("host") ?? "192.168.0.10"
        let port = UInt16(call.getInt("port") ?? 35000)
        let conn = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port) ?? 35000, using: .tcp)
        connection = conn
        conn.stateUpdateHandler = { state in
            if case .ready = state {
                self.receiveLoop(conn)
                call.resolve(["label": "Wi-Fi \(host):\(port)"])
            } else if case .failed(let error) = state {
                call.reject(error.localizedDescription)
            }
        }
        conn.start(queue: .global())
    }

    private func receiveLoop(_ conn: NWConnection) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 512) { data, _, isComplete, error in
            if let data = data {
                self.lock.lock()
                self.rx.append(data)
                self.lock.unlock()
            }
            if error == nil && !isComplete {
                self.receiveLoop(conn)
            }
        }
    }

    private func disconnectInternal() {
        if let peripheral = connected {
            central?.cancelPeripheralConnection(peripheral)
        }
        connection?.cancel()
        connected = nil
        writeChar = nil
        connection = nil
        lock.lock()
        rx.removeAll()
        lock.unlock()
    }
}
