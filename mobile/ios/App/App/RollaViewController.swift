import Capacitor
import UIKit

/// The app's one screen: the web view with Rolla's interface, and what only native code can set on it.
class RollaViewController: CAPBridgeViewController {
    private var isFullScreen = false

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(RollaNative())
        // The interface keeps its own history: swiping from the edge goes back in it.
        webView?.allowsBackForwardNavigationGestures = true
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
    }

    /// A video over the whole screen is sideways on an iPhone. Capacitor's SystemBars hides the bars (mobile/src/main.ts).
    func setFullScreen(_ on: Bool) {
        isFullScreen = on
        guard UIDevice.current.userInterfaceIdiom == .phone else { return }
        setNeedsUpdateOfSupportedInterfaceOrientations()
        // Leaving asks for upright by name: sideways is still allowed then, so iOS would stay there, and
        // sideways the page fills the screen. Where the system won't turn, the video fills it upright.
        view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: on ? .landscape : .portrait))
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        guard UIDevice.current.userInterfaceIdiom == .phone else { return .all }
        return isFullScreen ? .landscape : .allButUpsideDown
    }
}
