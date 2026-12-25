import Capacitor
import UIKit

/// The app's one screen: the web view with Rolla's interface, and what only native code can set on it.
class RollaViewController: CAPBridgeViewController {
    private var isFullScreen = false
    private var windowButtons: CGFloat = 0
    private var pageLoading: NSKeyValueObservation?

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(RollaNative())
        // The interface keeps its own history: swiping from the edge goes back in it.
        webView?.allowsBackForwardNavigationGestures = true
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
        // A page that has just loaded knows nothing yet.
        pageLoading = webView?.observe(\.isLoading) { [weak self] webView, _ in
            if !webView.isLoading { self?.tellWindowButtons() }
        }
    }

    /// On an iPad the app is a window, and iPadOS puts its close and resize buttons over the top left
    /// corner, where the back arrow is. The page starts its header after them (--window-buttons in app.css).
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // An iPhone app calls itself a phone on an iPad too, except here. On an iPhone this region counts the screen's round corners.
        guard #available(iOS 26.0, *), UIDevice.current.model == "iPad" else { return }
        let width = view.edgeInsets(for: .safeArea(cornerAdaptation: .horizontal)).left - view.safeAreaInsets.left
        if width == windowButtons { return }
        windowButtons = width
        tellWindowButtons()
    }

    private func tellWindowButtons() {
        webView?.evaluateJavaScript("document.documentElement.style.setProperty('--window-buttons', '\(windowButtons)px')")
    }

    /// A video over the whole screen is sideways on an iPhone. Capacitor's SystemBars hides the bars (mobile/src/main.ts).
    func setFullScreen(_ on: Bool) {
        isFullScreen = on
        setNeedsUpdateOfSupportedInterfaceOrientations()
        // Leaving asks for upright by name: sideways is still allowed then, so iOS would stay there, and
        // sideways the page fills the screen. Where the system won't turn, the video fills it upright.
        view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: on ? .landscape : .portrait))
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        isFullScreen ? .landscape : .allButUpsideDown
    }
}
