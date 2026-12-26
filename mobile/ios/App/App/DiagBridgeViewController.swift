import UIKit
import Capacitor

class DiagBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DiagTransportPlugin())
    }
}
