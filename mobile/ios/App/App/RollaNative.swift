import Capacitor
import Security
import UIKit
import UserNotifications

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
        CAPPluginMethod(name: "fullScreen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alertsPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "askForAlerts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alertsAddress", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopAlerts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAlertSettings", returnType: CAPPluginReturnPromise)
    ]

    override func load() {
        // The Keychain outlives the app. Installed again, Rolla starts unpaired, as people expect.
        let installed = "rolla-installed"
        if !UserDefaults.standard.bool(forKey: installed) {
            SecItemDelete(pairingItem as CFDictionary)
            UserDefaults.standard.set(true, forKey: installed)
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(gotAddress), name: .capacitorDidRegisterForRemoteNotifications, object: nil)
        center.addObserver(self, selector: #selector(gotNoAddress), name: .capacitorDidFailToRegisterForRemoteNotifications, object: nil)
        center.addObserver(self, selector: #selector(opened), name: UIApplication.didBecomeActiveNotification, object: nil)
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

    // MARK: Alerts, which the phone server sends through Apple (phone/src/alerts.ts)

    /// Waiting for what Apple calls Rolla on this iPhone. Only touched on the main queue.
    private var addressCalls: [CAPPluginCall] = []
    /// Without internet, Apple answers only once there is some.
    private let addressWait: TimeInterval = 15

    @objc func alertsPermission(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .notDetermined: call.resolve(["state": "ask"])
            case .denied: call.resolve(["state": "blocked"])
            default: call.resolve(["state": "allowed"])
            }
        }
    }

    @objc func askForAlerts(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { allowed, _ in call.resolve(["allowed": allowed]) }
    }

    @objc func alertsAddress(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.addressCalls.append(call)
            UIApplication.shared.registerForRemoteNotifications()
            DispatchQueue.main.asyncAfter(deadline: .now() + self.addressWait) {
                guard let index = self.addressCalls.firstIndex(where: { $0 === call }) else { return }
                self.addressCalls.remove(at: index).reject("Apple didn't answer.")
            }
        }
    }

    @objc private func gotAddress(_ notification: Notification) {
        guard let token = notification.object as? Data else { return }
        let address = token.map { String(format: "%02x", $0) }.joined()
        DispatchQueue.main.async { self.answerAddressCalls { $0.resolve(["token": address]) } }
    }

    @objc private func gotNoAddress(_ notification: Notification) {
        let message = (notification.object as? Error)?.localizedDescription ?? "Apple gave no address."
        DispatchQueue.main.async { self.answerAddressCalls { $0.reject(message) } }
    }

    private func answerAddressCalls(_ answer: (CAPPluginCall) -> Void) {
        let calls = addressCalls
        addressCalls = []
        calls.forEach(answer)
    }

    @objc func stopAlerts(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.unregisterForRemoteNotifications()
            call.resolve()
        }
    }

    @objc func openAlertSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    /// Rolla itself now shows how the computer stands.
    @objc private func opened() {
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
    }
}
