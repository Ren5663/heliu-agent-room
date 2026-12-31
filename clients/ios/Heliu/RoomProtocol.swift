import Foundation

// Only three enumerated preferences survive WKWebView's ephemeral store.
// No cookies, conversation data, drafts or host IDs are stored here.
enum DisplaySettings {
    static let key = "heliu.display.v1"
    private static let allowed = [
        "art": ["glass", "pixel", "hills", "bau", "space", "flora", "deco"],
        "theme": ["light", "dark"], "language": ["auto", "zh", "en"]
    ]
    static func checked(_ raw: Any?) -> [String:String]? {
        guard let values = raw as? [String:String], values.count == allowed.count,
              values.allSatisfy({ allowed[$0.key]?.contains($0.value) == true }) else { return nil }
        return values
    }
    static func read() -> [String:String] {
        checked(UserDefaults.standard.dictionary(forKey:key)) ?? [:]
    }
    static func initial(_ prior: @autoclosure () -> Bool) -> [String:String] {
        let stored = read()
        if !stored.isEmpty { return stored }
        // The old implicit theme was never written to the ephemeral WebView.
        let values = ["art":prior() ? "pixel" : "glass","theme":"light","language":"auto"]
        _ = save(values)
        return values
    }
    static func save(_ raw: Any?) -> Bool {
        guard let values = checked(raw) else { return false }
        UserDefaults.standard.set(values, forKey:key)
        AppCopy.select(values["language"])
        return true
    }
}
enum AppCopy {
    private static let system = Locale.preferredLanguages.first?.lowercased().hasPrefix("zh") != true
    private static let lock = NSLock()
    private static var english = system
    static func select(_ choice: String?) {
        lock.lock(); defer { lock.unlock() }
        if choice == "auto" { english = system }
        if choice == "zh" || choice == "en" { english = choice == "en" }
    }
    static func text(_ zh:String, _ en:String) -> String {
        lock.lock(); defer { lock.unlock() }
        return english ? en : zh
    }
    static var header: String { text("zh-CN", "en-US") }
}

enum RoomError: LocalizedError {
    case invalid(String)
    var errorDescription: String? {
        switch self { case .invalid(let value): return value }
    }
}

private extension String {
    func matches(_ pattern: String) -> Bool {
        range(of: "\\A(?:\(pattern))\\z", options: .regularExpression) != nil
    }
}

extension Data {
    var url64: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    var pinString: String { map { String(format: "%02X", $0) }.joined(separator: ":") }
}

func jsonText(_ object: Any) throws -> String {
    let data = try JSONSerialization.data(withJSONObject: object)
    return String(decoding: data, as: UTF8.self)
}
func object(_ text: String) throws -> [String: Any] {
    guard let d = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
        throw RoomError.invalid(AppCopy.text("无效的主机消息", "Invalid host message"))
    }
    return d
}

struct Packet: Decodable {
    let id: String
    let scope: String
    let path: String
    let key: String
    let body: String
    let lang: String?
    var post: Bool { !body.isEmpty }
    var control: Bool { ["session", "logout", "local/select", "local/rename", "local/forget", "local/scan", "local/update"].contains(path) }
    var download: Bool { path.contains("/download?type=") }
    static func decode(_ text: String) throws -> Packet {
        guard text.utf8.count <= 24*1024*1024 else { throw RoomError.invalid(AppCopy.text("请求过大", "Request too large")) }
        let p = try JSONDecoder().decode(Packet.self, from: Data(text.utf8))
        guard p.lang == nil || p.lang == "en" || p.lang == "zh", p.id.matches("[0-9]{1,15}"), p.key.matches("[a-f0-9]{32}"), p.scope.count <= 64,
              p.path.utf8.count <= 220, p.body.utf8.count <= (p.path == "local/drafts" ? 6*1024*1024 : (p.control ? 2048 : 20*1024*1024)),
              (p.path == "local/hosts" && !p.post) || (p.path == "local/drafts" && p.post) || (p.control && p.post)
                || p.path.matches(p.post ? Profile.POST : Profile.GET)
        else { throw RoomError.invalid(AppCopy.text("未允许的操作", "This action isn’t allowed.")) }
        return p
    }
    var suggestedFilename: String? {
        guard download, path.matches(Profile.GET), let kind = path.components(separatedBy: "type=").last?.split(separator: "&").first else { return nil }
        let ext = ["report":"md", "json":"json", "patch":"patch"][String(kind)] ?? "zip"
        return "heliu-\(path.dropFirst(6).prefix(8))-\(kind).\(ext)"
    }
}

struct Peer: Codable, Equatable {
    let host: String
    let port: Int
    let pin: String
    let secret: String
    var address: String { "\(host):\(port)" }
    var endpoint: String { "https://\(address)/api/" }

    func validate(pairing: Bool = false) throws {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4, parts[0] == "100",
              parts.allSatisfy({ part in UInt8(part).map { String($0) == String(part) } ?? false }),
              let b = Int(parts[1]), (64...127).contains(b), (1024...65535).contains(port),
              pin.matches("(?:[A-F0-9]{2}:){31}[A-F0-9]{2}"),
              secret.matches(pairing ? "[A-Za-z0-9_-]{27}" : "[A-Za-z0-9_-]{43}")
        else { throw RoomError.invalid(AppCopy.text("只允许已固定证书的 Tailscale 主机", "Use a Tailscale host with a pinned certificate.")) }
    }

    static func pairing(_ code: String, digest: (Data) -> Data, now: Date = Date()) throws -> Peer {
        let b64 = code.dropFirst(4).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        guard code.matches("HL1-[A-Za-z0-9_-]{88}"), let bytes = Data(base64Encoded: b64), bytes.count == 66,
              digest(bytes.prefix(62)).prefix(4).elementsEqual(bytes.suffix(4)) else {
            throw RoomError.invalid(AppCopy.text("配对码校验失败，请从主机重新获取。", "Couldn’t verify the pairing code. Get a new code from the host."))
        }
        let expires = bytes[6..<10].reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
        guard Double(expires) >= now.timeIntervalSince1970 - 15 else { throw RoomError.invalid(AppCopy.text("配对码已过期，请核对设备时钟并重新生成。", "The pairing code has expired. Check the device clock and request a new code.")) }
        let peer = Peer(host: bytes.prefix(4).map(String.init).joined(separator: "."),
                        port: (Int(bytes[4]) << 8) | Int(bytes[5]), pin: bytes[10..<42].pinString,
                        secret: bytes[42..<62].url64)
        try peer.validate(pairing: true)
        return peer
    }
}

struct SavedHost: Codable {
    var id: String
    var name: String
    let peer: Peer
    let viewer: Bool
    let expires: Int64
    var publicInfo: [String: Any] {
        ["id":id, "name":name, "address":peer.address, "pin":peer.pin, "viewer":viewer, "expires":expires]
    }
}

struct Directory: Codable {
    var active = ""
    var hosts = [SavedHost]()
    var current: SavedHost? { hosts.first { $0.id == active } }

    func validate() throws {
        guard hosts.count <= 12, active.isEmpty || current != nil, Set(hosts.map(\.id)).count == hosts.count
        else { throw RoomError.invalid(AppCopy.text("主机列表无效", "Invalid host list")) }
        for h in hosts {
            guard UUID(uuidString: h.id) != nil else { throw RoomError.invalid(AppCopy.text("主机 ID 无效", "Invalid host ID")) }
            try h.peer.validate()
            _ = try Self.label(h.name)
        }
    }
    func publicInfo(scope: String) -> [String: Any] {
        ["platform":"iOS", "scope":scope, "active":active, "hosts":hosts.map(\.publicInfo), "vault":true]
    }
    static func label(_ value: String) throws -> String {
        let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...32).contains(text.utf16.count), text != "本机", text != "这台电脑", !["local", "this computer"].contains(text.lowercased()),
              !text.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) || (0x202a...0x202e).contains($0.value) || (0x2066...0x2069).contains($0.value) })
        else { throw RoomError.invalid(AppCopy.text("请使用 1 到 32 字的主机别名", "Choose a host name between 1 and 32 characters.")) }
        return text
    }
    func index(_ id: String) throws -> Int {
        guard let i = hosts.firstIndex(where: { $0.id == id }) else { throw RoomError.invalid(AppCopy.text("未找到这台主机", "Host not found")) }
        return i
    }
    mutating func select(_ id: String) throws { _ = try index(id); active = id }
    mutating func rename(_ id: String, name: String) throws {
        let i = try index(id)
        hosts[i].name = try Self.label(name)
    }
    mutating func forget(_ id: String) {
        hosts.removeAll { $0.id == id }
        if active == id { active = "" }
    }
    func previous(_ peer: Peer) -> SavedHost? { hosts.first { $0.peer.address == peer.address && $0.peer.pin == peer.pin } }
    mutating func pair(_ invite: Peer, alias: String, response: Data) throws {
        struct Grant: Decodable { let key: String; let viewer: Bool; let expires: Int64 }
        let grant = try JSONDecoder().decode(Grant.self, from: response)
        let peer = Peer(host: invite.host, port: invite.port, pin: invite.pin, secret: grant.key)
        try peer.validate()
        let old = previous(peer)
        guard hosts.count < 12 || old != nil else { throw RoomError.invalid(AppCopy.text("最多保存 12 台主机", "You can save up to 12 hosts.")) }
        let name = try Self.label(alias.isEmpty ? old?.name ?? peer.address : alias)
        let id = old?.id ?? UUID().uuidString.lowercased()
        forget(id)
        hosts.insert(SavedHost(id:id, name:name, peer:peer, viewer:grant.viewer, expires:grant.expires),at:0)
        active = id
    }
}
