import Capacitor
import Security
import UIKit

/// What Rolla's interface asks of the iPhone (the RollaNative interface in mobile/src/main.ts).
@objc(RollaNative)
class RollaNative: CAPPlugin, CAPBridgedPlugin {
    let identifier = "RollaNative"
    let jsName = "RollaNative"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "deviceName", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loadPairing", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "savePairing", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keepAwake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fullScreen", returnType: CAPPluginReturnPromise)
    ]

    override func load() {
        // The Keychain outlives the app. Installed again, Rolla starts unpaired, as people expect.
        let installed = "rolla-installed"
        if !UserDefaults.standard.bool(forKey: installed) {
            SecItemDelete(pairingItem as CFDictionary)
            UserDefaults.standard.set(true, forKey: installed)
        }
    }

    @objc func deviceName(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["name": UIDevice.current.name]) }
    }

    // MARK: The pairing, in the Keychain

    /// On this iPhone only: not in backups that are restored to another one, nor in iCloud.
    private let pairingItem: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "one.rolla.app",
        kSecAttrAccount as String: "pairing"
    ]

    @objc func loadPairing(_ call: CAPPluginCall) {
        var query = pairingItem
        query[kSecReturnData as String] = true
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data, let value = String(data: data, encoding: .utf8) else {
            call.resolve(["value": NSNull()])
            return
        }
        call.resolve(["value": value])
    }

    @objc func savePairing(_ call: CAPPluginCall) {
        SecItemDelete(pairingItem as CFDictionary)
        guard let value = call.getString("value") else {
            call.resolve()
            return
        }
        var item = pairingItem
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        if status == errSecSuccess { call.resolve() } else { call.reject("The pairing couldn't be saved on this iPhone (\(status)).") }
    }

    // MARK: The camera and the screen

    @objc func scan(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let screen = self.bridge?.viewController else {
                call.reject("The camera didn't open. Type the code instead.")
                return
            }
            ScannerViewController.open(over: screen) { result in
                switch result {
                case .found(let text): call.resolve(["text": text])
                case .cancelled: call.resolve(["cancelled": true])
                case .failed(let message): call.reject(message)
                }
            }
        }
    }

    @objc func keepAwake(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve()
        }
    }

    @objc func fullScreen(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            (self.bridge?.viewController as? RollaViewController)?.setFullScreen(on)
            call.resolve()
        }
    }
}
