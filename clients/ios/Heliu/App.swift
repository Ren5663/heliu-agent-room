import UIKit
import WebKit
import CryptoKit
import Vision
import VisionKit
import AVFoundation

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name:"Main", sessionRole:connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var cover: UIView?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene:scene)
        w.rootViewController = RoomController()
        w.makeKeyAndVisible()
        window = w
    }
    func sceneWillResignActive(_ scene: UIScene) {
        guard let window, cover == nil else { return }
        let shade = UIView(frame:window.bounds)
        shade.backgroundColor = .systemBackground
        shade.autoresizingMask = [.flexibleWidth,.flexibleHeight]
        window.addSubview(shade)
        cover = shade
    }
    func sceneDidBecomeActive(_ scene: UIScene) { cover?.removeFromSuperview(); cover = nil }
}

private let pageAddress = "heliu-ios://app/index.html"
private let appScheme = "heliu-ios"

// The scheme accepts only literal bundle resources. It cannot read arbitrary local files.
final class Resources: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let known = ["index.html":"text/html; charset=utf-8", "app.js":"text/javascript; charset=utf-8",
                     "app.css":"text/css; charset=utf-8","icon.svg":"image/svg+xml"]
        guard let url = task.request.url, task.request.httpMethod == "GET", let mime = known[url.lastPathComponent],
              url.absoluteString == "heliu-ios://app/" + url.lastPathComponent,
              let local = Bundle.main.url(forResource:url.lastPathComponent,withExtension:nil,subdirectory:"Web"),
              let data = try? Data(contentsOf:local),
              let response = HTTPURLResponse(url:url,statusCode:200,httpVersion:"HTTP/1.1",headerFields:[
                "Content-Type":mime,"Content-Security-Policy":Profile.CSP,"X-Content-Type-Options":"nosniff",
                "Cache-Control":"no-store","Referrer-Policy":"no-referrer"])
        else { task.didFailWithError(URLError(.noPermissionsToReadFile)); return }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class RoomController: UIViewController, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate, DataScannerViewControllerDelegate {
    private var web: WKWebView!
    private var exportFolder: URL?
    private weak var scanner: DataScannerViewController?
    private var scanned: ((String?) -> Void)?
    private let updates = Updates()
    override var preferredStatusBarStyle: UIStatusBarStyle {
        overrideUserInterfaceStyle == .dark ? .lightContent : .darkContent
    }
    private func appearance(_ settings: [String:String]) {
        overrideUserInterfaceStyle = settings["theme"] == "dark" ? .dark : .light
        setNeedsStatusBarAppearanceUpdate()
    }
    private lazy var bridge = RoomBridge(
        read:KeychainStore.load, write:KeychainStore.save,
        send:{ peer,path,key,body,done in
            let operation = try PinnedHTTP.send(peer:peer,path:path,key:key,body:body,completion:done)
            return { operation.cancel() }
        },
        digest:{ Data(SHA256.hash(data:$0)) },
        save:{ [weak self] name,data in
            guard let self else { throw RoomError.invalid(AppCopy.text("窗口已关闭。", "Window closed.")) }
            try self.export(name,data)
        },
        scan:{ [weak self] done in
            guard let self else { done(nil);return }
            self.startScan(done)
        },update:{ [weak self] data,done in
            guard let self else { done(409,"{}");return }
            try self.updates.run(data,done)
        },drafts:KeychainStore.drafts)
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let settings = DisplaySettings.initial(updates.hasSettings || KeychainStore.hasDirectory)
        AppCopy.select(settings["language"])
        appearance(settings)
        config.userContentController.addScriptMessageHandler(Port(self),contentWorld:.page,name:"heliuDisplay")
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.allowsInlineMediaPlayback = false
        config.setURLSchemeHandler(Resources(),forURLScheme:appScheme)
        config.userContentController.addScriptMessageHandler(Port(self),contentWorld:.page,name:"heliu")
        web = WKWebView(frame:.zero,configuration:config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsLinkPreview = false
        web.allowsBackForwardNavigationGestures = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.translatesAutoresizingMaskIntoConstraints = false
        if #available(iOS 16.4, *) { web.isInspectable = false }
        view.addSubview(web)
        // Let WebKit paint underneath the status bar. CSS reserves its safe
        // area for controls, while the keyboard still resizes the actual view.
        if #available(iOS 17.0, *) { view.keyboardLayoutGuide.usesBottomSafeArea = false }
        let bottom = web.bottomAnchor.constraint(equalTo:view.bottomAnchor)
        bottom.priority = .defaultHigh
        NSLayoutConstraint.activate([web.topAnchor.constraint(equalTo:view.topAnchor),web.leftAnchor.constraint(equalTo:view.leftAnchor),
            web.rightAnchor.constraint(equalTo:view.rightAnchor),bottom,web.bottomAnchor.constraint(lessThanOrEqualTo:view.keyboardLayoutGuide.topAnchor)])
        cleanup()
        web.load(URLRequest(url:URL(string:pageAddress)!))
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let allowed = navigationAction.request.url?.absoluteString == pageAddress && navigationAction.targetFrame?.isMainFrame == true
        decisionHandler(allowed ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url:URL(string:pageAddress)!))
    }
    private final class Port: NSObject, WKScriptMessageHandlerWithReply {
        weak var controller: RoomController?
        init(_ controller: RoomController) { self.controller = controller }
        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                                   replyHandler: @escaping @MainActor @Sendable (Any?,String?) -> Void) {
            guard let room = controller, message.webView === room.web, message.frameInfo.isMainFrame,
                  message.frameInfo.request.url?.absoluteString == pageAddress,
                  message.webView?.url?.absoluteString == pageAddress else { replyHandler(nil,"Invalid origin"); return }
            if message.name == "heliuDisplay" {
                if message.body as? String == "read" { replyHandler(DisplaySettings.read(),nil) }
                else {
                    let saved = DisplaySettings.save(message.body)
                    if saved { room.appearance(DisplaySettings.read()) }
                    replyHandler(saved,nil)
                }
                return
            }
            guard message.name == "heliu", let text = message.body as? String,
                  let packet = try? Packet.decode(text) else { replyHandler(nil,AppCopy.text("无效的应用请求", "Invalid app request"));return }
            room.bridge.handle(packet){ status,payload in
                replyHandler(["id":packet.id,"status":status,"text":payload],nil)
            }
        }
    }

    private func export(_ name: String,_ bytes: Data) throws {
        guard presentedViewController == nil else { throw RoomError.invalid(AppCopy.text("请先完成上一次保存。", "Finish the previous save first.")) }
        cleanup()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("HeliuDelivery",isDirectory:true)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        exportFolder = root
        let url = root.appendingPathComponent(name)
        try bytes.write(to:url,options:[.atomic,.completeFileProtection])
        let picker = UIDocumentPickerViewController(forExporting:[url],asCopy:true)
        picker.delegate = self
        present(picker,animated:true)
    }
    private func cleanup(){
        let root = exportFolder ?? FileManager.default.temporaryDirectory.appendingPathComponent("HeliuDelivery",isDirectory:true)
        try? FileManager.default.removeItem(at:root)
        exportFolder = nil
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { cleanup() }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { cleanup() }
    private func startScan(_ done: @escaping (String?) -> Void) {
        guard DataScannerViewController.isSupported, presentedViewController == nil, scanned == nil else { done(nil);return }
        scanned = done
        Task { @MainActor in
            let granted = await AVCaptureDevice.requestAccess(for:.video)
            guard granted, DataScannerViewController.isAvailable else { endScan(nil);return }
            let reader = DataScannerViewController(recognizedDataTypes:[.barcode(symbologies:[.qr])],
                qualityLevel:.balanced,recognizesMultipleItems:false,isGuidanceEnabled:true,isHighlightingEnabled:true)
            reader.title = AppCopy.text("扫描主机配对码", "Scan the pairing code")
            reader.delegate = self
            reader.navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem:.cancel,target:self,action:#selector(cancelScan))
            let nav = UINavigationController(rootViewController:reader)
            nav.modalPresentationStyle = .fullScreen
            scanner = reader
            present(nav,animated:true) {
                do { try reader.startScanning() } catch { self.endScan(nil) }
            }
        }
    }
    @objc private func cancelScan() { endScan(nil) }
    private func endScan(_ code: String?) {
        guard let callback = scanned else { return }
        scanned = nil
        if let reader = scanner {
            reader.stopScanning()
            reader.navigationController?.dismiss(animated:true)
        }
        scanner = nil
        callback(code)
    }
    func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
        for item in addedItems {
            if case .barcode(let b) = item, let value = b.payloadStringValue, value.hasPrefix("HL1-"), value.utf8.count == 92 {
                endScan(value)
                return
            }
        }
    }
    func dataScanner(_ dataScanner: DataScannerViewController, becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
        endScan(nil)
    }
}
