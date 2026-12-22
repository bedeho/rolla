import AVFoundation
import UIKit

/// The camera, looking for one QR code: the one in Rolla's Phone window on the computer.
class ScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    enum Result {
        case found(String)
        case cancelled
        case failed(String)
    }

    /// Opens the scanner once the person allows the camera, and says how it went, once.
    static func open(over parent: UIViewController, done: @escaping (Result) -> Void) {
        guard let camera = AVCaptureDevice.default(for: .video) else {
            done(.failed("There is no camera to scan with. Type the code instead."))
            return
        }
        AVCaptureDevice.requestAccess(for: .video) { allowed in
            DispatchQueue.main.async {
                guard allowed else {
                    done(.failed("Rolla may not use the camera. Allow it in Settings, Apps, Rolla, or type the code instead."))
                    return
                }
                guard let input = try? AVCaptureDeviceInput(device: camera) else {
                    done(.failed("The camera couldn't be opened. Type the code instead."))
                    return
                }
                let scanner = ScannerViewController(input: input, done: done)
                scanner.modalPresentationStyle = .fullScreen
                parent.present(scanner, animated: true)
            }
        }
    }

    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "one.rolla.app.scanner")
    private lazy var preview = AVCaptureVideoPreviewLayer(session: session)
    private var done: ((Result) -> Void)?

    private init(input: AVCaptureDeviceInput, done: @escaping (Result) -> Void) {
        self.done = done
        super.init(nibName: nil, bundle: nil)
        let output = AVCaptureMetadataOutput()
        guard session.canAddInput(input), session.canAddOutput(output) else { return }
        session.addInput(input)
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("Made in code only") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)

        let hint = UILabel()
        hint.text = "Point the camera at the code in Rolla on your computer: click Phone in the top bar."
        hint.font = .preferredFont(forTextStyle: .headline)
        hint.adjustsFontForContentSizeCategory = true
        hint.textColor = .white
        hint.textAlignment = .center
        hint.numberOfLines = 0
        hint.shadowColor = .black
        var style = UIButton.Configuration.filled()
        style.title = "Cancel"
        style.baseBackgroundColor = UIColor(white: 0.1, alpha: 0.8)
        style.baseForegroundColor = .white
        style.cornerStyle = .capsule
        let cancel = UIButton(configuration: style, primaryAction: UIAction { [weak self] _ in self?.finish(.cancelled) })

        let safe = view.safeAreaLayoutGuide
        for item in [hint, cancel] {
            item.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(item)
            item.centerXAnchor.constraint(equalTo: safe.centerXAnchor).isActive = true
        }
        NSLayoutConstraint.activate([
            hint.topAnchor.constraint(equalTo: safe.topAnchor, constant: 24),
            hint.widthAnchor.constraint(equalTo: safe.widthAnchor, constant: -48),
            cancel.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -24)
        ])
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = view.bounds
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        queue.async { self.session.startRunning() }
    }

    /// Upright only: the preview needs no turning, and the code is read at any angle.
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let text = objects.lazy.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first else { return }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        finish(.found(text))
    }

    private func finish(_ result: Result) {
        guard let done else { return }
        self.done = nil
        queue.async { self.session.stopRunning() }
        dismiss(animated: true) { done(result) }
    }
}
