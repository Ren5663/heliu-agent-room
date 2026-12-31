import Foundation
import CryptoKit
import UIKit

@MainActor
final class Updates {
    private var busy = false
    private var verified: String?
    private struct Settings: Codable {
        let auto: Bool
        let skip, later, seen: String
        let last, until, retry: Int64
    }
    private func settingsURL() throws -> URL {
        let folder = try FileManager.default.url(for:.applicationSupportDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
        return folder.appendingPathComponent("update-preferences.json")
    }
    var hasSettings: Bool {
        guard let url = try? settingsURL() else { return false }
        return FileManager.default.fileExists(atPath:url.path)
    }
    func run(_ request: [String:Any], _ done: @escaping RoomBridge.Done) throws {
        let invalid = RoomError.invalid(AppCopy.text("更新请求无效。", "Invalid update request."))
        guard request.keys.allSatisfy({ ["action","version","prefs"].contains($0) }),
              let action = request["action"] as? String else { throw invalid }
        switch action {
        case "prefs":
            let path = try settingsURL()
            guard FileManager.default.fileExists(atPath:path.path) else { done(200,"{}");return }
            let settings = try JSONDecoder().decode(Settings.self,from:Data(contentsOf:path))
            done(200,String(decoding:try JSONEncoder().encode(settings),as:UTF8.self))
        case "save":
            guard let prefs = request["prefs"] as? [String:Any] else { throw invalid }
            let s = try JSONDecoder().decode(Settings.self,from:JSONSerialization.data(withJSONObject:prefs))
            guard [s.skip,s.later,s.seen].allSatisfy({$0.isEmpty || UpdatePolicy.version($0)}) else { throw invalid }
            try JSONEncoder().encode(s).write(to:settingsURL(),options:[.atomic,.completeFileProtection])
            done(200,"{}")
        case "page":
            var suffix = "/latest"
            if let version = request["version"] as? String {
                guard version == verified, UpdatePolicy.version(version) else { throw invalid }
                suffix = "/tag/v" + version
            }
            guard let url = URL(string:Profile.RELEASES+suffix) else { throw invalid }
            UIApplication.shared.open(url,options:[:]) { ok in
                done(ok ? 200 : 503,ok ? "{}" : AppCopy.text("{\"error\":\"请用浏览器访问合流的 GitHub 发布页。\"}", "{\"error\":\"Open Heliu Releases on GitHub in your browser.\"}"))
            }
        case "check":
            guard !busy else { throw RoomError.invalid(AppCopy.text("正在检查更新。", "Checking for updates…")) }
            busy = true
            ManifestDownload().start { [weak self] bytes,tag in
                self?.busy = false
                guard let bytes else { done(503,AppCopy.text("{\"error\":\"无法从 GitHub 获取更新，请检查网络后重试。\"}", "{\"error\":\"Couldn’t reach GitHub. Check your connection and try again.\"}"));return }
                do {
                    let offer = try UpdatePolicy.offer(bytes,tag:tag) { payload,der in
                        guard let data = Data(base64Encoded:Profile.UPDATE_KEY) else { return false }
                        let publicKey = try P256.Signing.PublicKey(derRepresentation:data)
                        let signature = try P256.Signing.ECDSASignature(derRepresentation:der)
                        return publicKey.isValidSignature(signature,for:payload)
                    }
                    self?.verified = offer["version"] as? String
                    done(200,try jsonText(offer))
                } catch { done(400,AppCopy.text("{\"error\":\"更新签名或版本校验失败，已停止更新。\"}", "{\"error\":\"Update stopped. Couldn’t verify the signature or version.\"}")) }
            }
        default: throw invalid
        }
    }
}

// A fresh, ephemeral URLSession per check. Only the signed public manifest is
// fetched here. The paired host's pinned session is never reused.
private final class ManifestDownload: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private var bytes = Data()
    private var hops = 0
    private var tag: String?
    private var finished: (@MainActor (Data?,String?) -> Void)?
    func start(_ done: @escaping @MainActor (Data?,String?) -> Void) {
        finished = done
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForResource = 18
        let session = URLSession(configuration:config,delegate:self,delegateQueue:.main)
        var request = URLRequest(url:URL(string:Profile.RELEASES+"/latest/download/"+Profile.MANIFEST)!,
                                 cachePolicy:.reloadIgnoringLocalCacheData,timeoutInterval:12)
        request.httpShouldHandleCookies = false
        request.setValue("Heliu-Updater",forHTTPHeaderField:"User-Agent")
        request.setValue("identity",forHTTPHeaderField:"Accept-Encoding")
        request.setValue("application/octet-stream",forHTTPHeaderField:"Accept")
        session.dataTask(with:request).resume()
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard response.url?.host == "github.com", let url = request.url, UpdatePolicy.redirect(url,hops) else {
            completionHandler(nil);return
        }
        if let v = UpdatePolicy.tag(url) { tag = v }
        hops += 1
        completionHandler(request)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        let valid = (response as? HTTPURLResponse)?.statusCode == 200 && response.expectedContentLength <= Int64(UpdatePolicy.limit)
        completionHandler(valid ? .allow : .cancel)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard data.count <= UpdatePolicy.limit - bytes.count else { dataTask.cancel();return }
        bytes.append(data)
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { finished = nil; session.finishTasksAndInvalidate() }
        let result = error == nil ? bytes : nil
        let version = tag
        if let done = finished { DispatchQueue.main.async { done(result,version) } }
    }
}
