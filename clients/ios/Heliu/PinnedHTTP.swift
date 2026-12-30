import Foundation
import CryptoKit
import Security

// Each operation uses an ephemeral, single-origin session. All delegate callbacks are serialized.
final class PinnedHTTP: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    typealias Completion = (Result<(Int,Data),Error>) -> Void
    private let peer: Peer
    private let limit: Int
    private var result = Data()
    private var status = 0
    private var trusted = false
    private var failure: RoomError?
    private var complete: Completion?
    private var session: URLSession?

    private init(peer: Peer, limit: Int, completion: @escaping Completion) {
        self.peer = peer
        self.limit = limit
        self.complete = completion
    }
    static func send(peer: Peer, path: String, key: String, body: String, completion: @escaping Completion) throws -> PinnedHTTP {
        let pairing = path == "session"
        try peer.validate(pairing: pairing)
        let payload = Data(body.utf8)
        guard !path.isEmpty, let url = URL(string: peer.endpoint + path), url.scheme == "https",
              url.host == peer.host, url.port == peer.port, payload.count <= (pairing ? 2048 : 20*1024*1024) else {
            throw RoomError.invalid(AppCopy.text("主机地址或请求长度无效。", "Invalid host address or request size."))
        }
        var req = URLRequest(url:url, cachePolicy:.reloadIgnoringLocalCacheData, timeoutInterval:38)
        req.httpShouldHandleCookies = false
        req.setValue("1", forHTTPHeaderField:"X-Heliu-Client")
        req.setValue(AppCopy.header, forHTTPHeaderField:"Accept-Language")
        req.setValue("no-store", forHTTPHeaderField:"Cache-Control")
        req.setValue("identity", forHTTPHeaderField:"Accept-Encoding")
        if !pairing { req.setValue("Bearer " + peer.secret, forHTTPHeaderField:"Authorization") }
        if !body.isEmpty {
            req.httpMethod = "POST"
            req.httpBody = payload
            req.setValue("application/json", forHTTPHeaderField:"Content-Type")
            req.setValue(key, forHTTPHeaderField:"Idempotency-Key")
        }
        let operation = PinnedHTTP(peer:peer,limit:pairing ? 4096 : 28*1024*1024,completion:completion)
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.connectionProxyDictionary = [:]
        config.tlsMinimumSupportedProtocolVersion = .TLSv12
        config.timeoutIntervalForResource = 41
        config.waitsForConnectivity = false
        let q = OperationQueue()
        q.maxConcurrentOperationCount = 1
        q.qualityOfService = .userInitiated
        let s = URLSession(configuration:config,delegate:operation,delegateQueue:q)
        operation.session = s
        s.dataTask(with:req).resume()
        return operation
    }
    func cancel() { session?.invalidateAndCancel() }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              space.host == peer.host, space.port == peer.port, challenge.previousFailureCount == 0,
              let trust = space.serverTrust,
              SecTrustSetNetworkFetchAllowed(trust,false) == errSecSuccess,
              let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate], chain.count == 1,
              let leaf = chain.first, Data(SHA256.hash(data:SecCertificateCopyData(leaf) as Data)).pinString == peer.pin,
              SecTrustSetAnchorCertificates(trust,[leaf] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust,true) == errSecSuccess,
              SecTrustSetPolicies(trust,SecPolicyCreateSSL(true,peer.host as CFString)) == errSecSuccess,
              SecTrustEvaluateWithError(trust,nil)
        else {
            failure = .invalid(AppCopy.text("证书校验失败，连接已拒绝。请核对主机指纹、地址及设备时间。", "Connection refused. Certificate check failed. Check the host fingerprint, address and device clock."))
            completionHandler(.cancelAuthenticationChallenge,nil)
            return
        }
        trusted = true
        completionHandler(.useCredential,URLCredential(trust:trust))
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        failure = .invalid(AppCopy.text("不接受主机重定向。", "Host redirects aren’t allowed."))
        completionHandler(nil)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard trusted, let http = response as? HTTPURLResponse, http.url?.host == peer.host,
              http.url?.port == peer.port, http.url?.scheme == "https", http.expectedContentLength <= Int64(limit),
              (200...599).contains(http.statusCode), !(300...399).contains(http.statusCode) else {
            failure = .invalid(AppCopy.text("主机响应不符合安全约束或体积过大。", "The host response is unsafe or too large."))
            completionHandler(.cancel)
            return
        }
        status = http.statusCode
        completionHandler(.allow)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        if data.count > limit - result.count {
            failure = .invalid(AppCopy.text("主机响应过大。", "The host response is too large."))
            dataTask.cancel()
        } else { result.append(data) }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { complete = nil; session.finishTasksAndInvalidate() }
        if let failure { complete?(.failure(failure)); return }
        guard error == nil, trusted, status > 0 else {
            complete?(.failure(RoomError.invalid(AppCopy.text("未能连接主机，请检查 Tailscale、主机和共享状态。", "Couldn’t connect. Check Tailscale, the host and sharing."))))
            return
        }
        complete?(.success((status,result)))
    }
}
