import Foundation

@MainActor
final class RoomBridge {
    typealias Done = (Int, String) -> Void
    typealias Send = (Peer, String, String, String, @escaping (Result<(Int,Data),Error>) -> Void) throws -> (() -> Void)
    typealias Scan = (@escaping (String?) -> Void) -> Void
    private let read: () throws -> Directory
    private let write: (Directory) throws -> Void
    private let send: Send
    private let digest: (Data) -> Data
    private let save: (String,Data) throws -> Void
    typealias Update = ([String:Any], @escaping Done) throws -> Void
    private let update: Update?
    typealias Drafts = (SavedHost, [String:Any]) throws -> String
    private let drafts: Drafts?
    private let scan: Scan
    private var book: Directory?
    private var scope = UUID().uuidString
    private var calls = [String:() -> Void]()
    private var writes = Set<String>()
    private var switching = false

    init(read: @escaping () throws -> Directory, write: @escaping (Directory) throws -> Void,
         send: @escaping Send, digest: @escaping (Data) -> Data, save: @escaping (String,Data) throws -> Void, scan: @escaping Scan, update: Update? = nil, drafts: Drafts? = nil) {
        self.drafts = drafts
        self.update = update
        self.read = read; self.write = write; self.send = send; self.digest = digest; self.save = save; self.scan = scan
    }
    private func commit(_ next: Directory, rotate: Bool) throws {
        try write(next)
        for saved in book?.hosts ?? [] where !next.hosts.contains(where:{ $0.id == saved.id && $0.peer == saved.peer }) {
            _ = try? drafts?(saved,["action":"clear"])
        }
        book = next
        if rotate {
            scope = UUID().uuidString
            let previous = Array(calls.values)
            previous.forEach { $0() }
        }
    }
    private func failure(_ e: Error, _ done: Done) {
        let reason = (e as? RoomError)?.errorDescription ?? AppCopy.text("主机响应无效，或无法访问钥匙串。", "Invalid host response or Keychain unavailable.")
        done(503, (try? jsonText(["error": reason])) ?? "{}")
    }
    func handle(_ packet: Packet, done: @escaping Done) {
        AppCopy.select(packet.lang)
        do {
            if book == nil { book = try read() }
            guard var current = book else { throw RoomError.invalid(AppCopy.text("请先解锁设备。", "Unlock this device first.")) }
            let path = packet.path
            if path == "local/hosts" {
                var info = current.publicInfo(scope:scope)
                info["updates"] = update != nil
                done(200, try jsonText(info))
                return
            }
            guard packet.scope == scope, !switching, calls.count < 20, calls[packet.id] == nil,
                  !packet.control || writes.isEmpty else {
                done(409,AppCopy.text("{\"error\":\"连接已切换或正在提交其他操作。\"}", "{\"error\":\"The connection changed or another action is in progress.\"}"))
                return
            }
            if path == "local/drafts" {
                guard let drafts, let active = current.current, !active.viewer,
                      active.expires > Int64(Date().timeIntervalSince1970 * 1000) else { throw RoomError.invalid(AppCopy.text("请先连接授权有效、可控制的主机。", "Connect to a host you’re authorized to control.")) }
                done(200,try drafts(active,object(packet.body)))
                return
            }
            let data: [String: Any] = packet.control ? try object(packet.body) : [:]
            if path == "local/update" {
                guard let update, packet.body.utf8.count <= 512 else { throw RoomError.invalid(AppCopy.text("不支持此更新请求。", "Unsupported update request.")) }
                try update(data) { status,result in
                    guard self.scope == packet.scope else { done(409,"{}");return }
                    done(status,result)
                }
                return
            }
            let targetID = data["id"] as? String ?? ""
            if path == "local/scan" {
                switching = true
                scan { code in
                    self.switching = false
                    if let code { done(200,(try? jsonText(["code":code])) ?? "{}") }
                    else { done(400,AppCopy.text("{\"error\":\"未读取配对码，可从图片识别或粘贴。\"}", "{\"error\":\"No code detected. Use an image or paste the pairing code.\"}")) }
                }
                return
            }
            if path == "local/select" {
                try current.select(targetID)
                try commit(current,rotate:true)
                done(200,"{}")
                return
            }
            if path == "local/rename" {
                try current.rename(targetID,name:data["name"] as? String ?? "")
                try commit(current,rotate:false)
                done(200,"{}")
                return
            }
            var remote = current.current
            var urlPath = path
            var body = packet.body
            if path == "local/forget" {
                let i = try current.index(targetID)
                if data["revoke"] as? Bool != true {
                    let rotate = current.active == targetID
                    current.forget(targetID)
                    try commit(current,rotate:rotate)
                    done(200,"{}")
                    return
                }
                remote = current.hosts[i]
                urlPath = "logout"
                body = "{}"
            }
            let alias = data["alias"] as? String ?? ""
            let peer: Peer
            if path == "session" {
                if !alias.isEmpty { _ = try Directory.label(alias) }
                peer = try Peer.pairing(data["ticket"] as? String ?? "", digest:digest)
                guard current.hosts.count < 12 || current.previous(peer) != nil else {
                    throw RoomError.invalid(AppCopy.text("最多保存 12 台主机，请先移除不用的连接。", "You can save up to 12 hosts. Remove an unused connection first."))
                }
                body = try jsonText(["ticket":peer.secret,"name":AppCopy.text("iOS 客户端", "iOS app"),"persist":true])
            } else {
                guard let host = remote else { done(401,"{}");return }
                peer = host.peer
            }
            guard !urlPath.hasPrefix("local/") else { throw RoomError.invalid(AppCopy.text("无效的设备操作。", "Invalid device action.")) }
            let id = packet.id
            if packet.post || packet.download { writes.insert(id) }
            if packet.control { switching = true }
            let action = urlPath
            let target = remote?.id
            do {
                calls[id] = try send(peer,action,packet.key,body) { result in
                    DispatchQueue.main.async {
                        self.calls.removeValue(forKey:id)
                        self.writes.remove(id)
                        if packet.control { self.switching = false }
                        guard packet.scope == self.scope, var fresh = self.book else {
                            done(409,AppCopy.text("{\"error\":\"主机已切换，本次响应已忽略。\"}", "{\"error\":\"Host changed. This response was ignored.\"}"))
                            return
                        }
                        do {
                            let (status,response) = try result.get()
                            if action == "session" {
                                guard status == 200 else {
                                    done(status,status == 429 ? AppCopy.text("{\"error\":\"尝试次数过多，请稍后再试。\"}", "{\"error\":\"Too many attempts. Try again shortly.\"}") : AppCopy.text("{\"error\":\"配对码无效、已过期或设备不匹配。\"}", "{\"error\":\"The code is invalid, has expired or belongs to another device.\"}"))
                                    return
                                }
                                let old = fresh.previous(peer)
                                try fresh.pair(peer,alias:alias,response:response)
                                do {
                                    try self.commit(fresh,rotate:true)
                                } catch {
                                    if let orphan = fresh.current {
                                        _ = try? self.send(orphan.peer,"logout",packet.key,"{}") { _ in }
                                    }
                                    throw RoomError.invalid(AppCopy.text("钥匙串保存失败。请在主机检查并撤销未使用的设备授权。", "Couldn’t save to Keychain. Review devices on the host and revoke any unused access."))
                                }
                                if let old { _ = try? self.send(old.peer,"logout",packet.key,"{}") { _ in } }
                                done(200,"{}")
                                return
                            }
                            if let target, status == 401 || (action == "logout" && status == 200) {
                                let rotate = fresh.active == target
                                fresh.forget(target)
                                try self.commit(fresh,rotate:rotate)
                                done(action == "logout" ? 200 : 401,"{}")
                                return
                            }
                            if let name = packet.suggestedFilename, status == 200 {
                                try self.save(name,response)
                                done(200,"{}")
                                return
                            }
                            done(status,String(decoding:response,as:UTF8.self))
                        } catch { self.failure(error,done) }
                    }
                }
            } catch {
                writes.remove(id)
                if packet.control { switching = false }
                throw error
            }
        } catch { failure(error,done) }
    }
}
