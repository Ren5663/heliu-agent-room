import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif
func digest(_ data: Data) -> Data {
    #if canImport(CryptoKit)
    return Data(SHA256.hash(data:data))
    #else
    let p = Process(), from = Pipe(), to = Pipe()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/openssl")
    p.arguments = ["dgst","-sha256","-binary"]
    p.standardInput = from
    p.standardOutput = to
    try! p.run()
    from.fileHandleForWriting.write(data)
    try! from.fileHandleForWriting.close()
    p.waitUntilExit()
    precondition(p.terminationStatus == 0)
    return to.fileHandleForReading.readDataToEndOfFile()
    #endif
}
@main struct Check {
    @MainActor static func main() async throws {
        for art in ["glass","pixel","hills","bau","space","flora","deco"] {
            let pref = ["language":"en","art":art,"theme":"dark"]
            precondition(DisplaySettings.checked(pref) == pref)
            precondition(DisplaySettings.checked(pref.merging(["input":"user message"]) {_,b in b}) == nil)
        }
        precondition(DisplaySettings.checked(["language":"zh","art":"unknown","theme":"light"]) == nil)
        precondition(DisplaySettings.checked(["language":"en\nHost: test","art":"pixel","theme":"dark"]) == nil)
        // The standalone test executable uses its own UserDefaults domain.
        let previous = UserDefaults.standard.object(forKey:DisplaySettings.key)
        UserDefaults.standard.removeObject(forKey:DisplaySettings.key)
        precondition(DisplaySettings.initial(false)["art"] == "glass")
        precondition(DisplaySettings.initial(true)["art"] == "glass")
        UserDefaults.standard.removeObject(forKey:DisplaySettings.key)
        precondition(DisplaySettings.initial(true)["art"] == "pixel")
        let earlier = ["language":"zh","art":"deco","theme":"dark"]
        precondition(DisplaySettings.save(earlier))
        precondition(DisplaySettings.initial(false) == earlier)
        UserDefaults.standard.set(previous,forKey:DisplaySettings.key)
        AppCopy.select("en")
        precondition(AppCopy.header == "en-US" && AppCopy.text("中文", "English") == "English")
        AppCopy.select("zh")
        precondition(AppCopy.header == "zh-CN" && AppCopy.text("中文", "English") == "中文")

        let data = try Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))
        let v = try JSONDecoder().decode([String:String].self,from:data)
        let folder = URL(fileURLWithPath:CommandLine.arguments[1]).deletingLastPathComponent()
        let release = try Data(contentsOf:folder.appendingPathComponent("release.json"))
        let pub = try Data(contentsOf:folder.appendingPathComponent("release.pub"))
        let found = try UpdatePolicy.offer(release,tag:"27.10.1") { payload,signature in
            #if canImport(CryptoKit)
            return try P256.Signing.PublicKey(derRepresentation:pub).isValidSignature(
                P256.Signing.ECDSASignature(derRepresentation:signature),for:payload)
            #else
            let sig = folder.appendingPathComponent("release.sig")
            try signature.write(to:sig)
            let input = folder.appendingPathComponent("release.data")
            try payload.write(to:input)
            let p = Process()
            p.executableURL = URL(fileURLWithPath:"/usr/bin/openssl")
            p.arguments = ["dgst","-sha256","-verify",folder.appendingPathComponent("release.pub").path,
                           "-keyform","DER","-signature",sig.path,input.path]
            try p.run();p.waitUntilExit()
            return p.terminationStatus == 0 && !pub.isEmpty
            #endif
        }
        precondition(found["file"] as? String == "Heliu-iOS-Xcode.zip")
        precondition(found["notesEn"] as? [String] == ["Sample release"])
        precondition((try? UpdatePolicy.offer(release,tag:nil,verify:{_,_ in false})) == nil)
        precondition((try? UpdatePolicy.offer(release,tag:"1.0.0",verify:{_,_ in true})) == nil)
        let tag = Profile.RELEASES+"/download/v1.3.0/"+Profile.MANIFEST
        precondition(UpdatePolicy.redirect(URL(string:tag)!,0))
        precondition(!UpdatePolicy.redirect(URL(string:tag.replacingOccurrences(of:"github.com",with:"github.com.example"))!,0))
        precondition(!UpdatePolicy.redirect(URL(string:tag+"?x")!,0))
        precondition(!UpdatePolicy.redirect(URL(string:"https://127.0.0.1/test")!,1))
        precondition(UpdatePolicy.redirect(URL(string:"https://release-assets.githubusercontent.com/github-production-release-asset/1/a")!,1))
        let first = try Peer.pairing(v["first"]!,digest:digest)
        precondition(first.secret == v["a"] && first.host == "100.75.13.2" && first.port == 47831)
        precondition(first.pin.replacingOccurrences(of:":",with:"") == v["pin"])
        for bad in ["corrupt","publicHost","expired"] {
            precondition((try? Peer.pairing(v[bad]!,digest:digest)) == nil)
        }
        var serial = 0
        var store = Directory()
        var api = [String]()
        var names = [String]()
        var failSave = true
        var draftHosts:[String:String] = [:]
        var expired = false
        let bridge = RoomBridge(read:{store},write:{
            if failSave { throw RoomError.invalid("Test Keychain locked") }
            store = $0
        },send:{ peer,path,_,body,done in
            api.append(path)
            if path == "session" {
                let first = peer.secret == v["a"]
                precondition(!body.contains("HL1-"))
                done(.success((200, Data(try jsonText(["key":v[first ? "key1" : "key2"]!, "expires":expired ? 1 : 2212434112000,"viewer":first]).utf8))))
            } else if path == "logout" { done(.success((200,Data("{}".utf8)))) }
            else if path.contains("/download") { done(.success((200,Data("output".utf8)))) }
            else { done(.success((200,Data("[]".utf8)))) }
            return {}
        },digest:digest,save:{ name,_ in names.append(name) },scan:{ $0(v["first"]) },update:{ _,done in done(200,try jsonText(found)) }, drafts:{ h,request in
            if request["action"] as? String == "clear" { draftHosts.removeValue(forKey:h.id); return "{}" }
            precondition(!h.viewer)
            if let text = request["text"] as? String { draftHosts[h.id] = text }
            return try jsonText(["text":draftHosts[h.id] ?? ""])
        })
        var scope = ""
        func packet(_ path:String,_ body:[String:Any]?=nil) throws -> Packet {
            serial += 1
            let text = try jsonText(["id":String(serial),"key":String(repeating:"a",count:32),"path":path,
                                     "body":try body.map(jsonText) ?? "", "scope":scope, "lang":"zh"])
            return try Packet.decode(text)
        }
        for p in ["stop","link","devices","local/share","local/cli","local/stop","https://invalid","info\n","rooms/../../link",
                  "assistant?after=-1","assistant?after=0&before=1","assistant?before=1234567890123456","assistant/other"] {
            precondition((try? packet(p)) == nil)
            precondition((try? packet(p,[:])) == nil)
        }
        func request(_ path:String, _ body:[String:Any]?=nil, expected:Int=200) async throws -> String {
            let p = try packet(path,body)
            let reply:(Int,String) = await withCheckedContinuation { next in
                bridge.handle(p){ status,text in next.resume(returning:(status,text)) }
            }
            precondition(reply.0 == expected, "\(path) got \(reply.0)")
            precondition(!reply.1.contains(v["key1"]!) && !reply.1.contains(v["key2"]!))
            return reply.1
        }
        func directory() async throws -> [String:Any] {
            let d = try object(await request("local/hosts"))
            scope = d["scope"] as! String
            return d
        }
        let start = try await directory()
        precondition(start["updates"] as? Bool == true)
        let app = try object(await request("local/update", ["action":"check"]))
        precondition(app["version"] as? String == "27.10.1" && api.isEmpty)
        print("iOS signed update manifest, URL policy, and isolated bridge passed")
        _ = try await request("session",["ticket":v["first"]!,"alias":"电脑"],expected:503)
        precondition(store.hosts.isEmpty && api == ["session","logout"])
        failSave = false
        _ = try await request("session",["ticket":v["first"]!,"alias":"电脑"])
        let view = try await directory()
        let id = view["active"] as! String
        precondition(store.current?.viewer == true && store.hosts.count == 1)
        _ = try await request("local/drafts",["action":"read"],expected:503)
        precondition((try? packet("local/drafts")) == nil)
        _ = try await request("session",["ticket":v["second"]!,"alias":"VPS"])
        _ = try await request("rooms",[:],expected:409)
        _ = try await request("assistant",["text":"过期主机"],expected:409)
        _ = try await directory()
        precondition(store.current?.viewer == false && store.hosts.count == 2)
        let privateHost = store.current!.id
        let beforeDraft = api
        let draftBody = String(repeating:"本机草稿",count:460)
        _ = try await request("local/drafts",["action":"write","text":draftBody])
        let latestDraft = try object(await request("local/drafts",["action":"read"]))
        precondition(latestDraft["text"] as? String == draftBody && api == beforeDraft)
        _ = try await request("studio",["op":"search","query":"提交"])
        precondition(api.last == "studio")
        let routes = ["studio","assistant","assistant?before=15","assistant?after=3"]
        for route in routes {
            _ = try await request(route)
            precondition(api.last == route)
        }
        precondition((try? packet("assistant?before=15",[:])) == nil)
        _ = try await request("assistant",["text":"我想用三个 Codex 会话"])
        precondition(api.last == "assistant")
        _ = try await request("local/select",["id":id])
        _ = try await directory()
        _ = try await request("local/rename",["id":id,"name":"家里的 Mac"])
        _ = try await request("rooms/12345678-1234-1234-1234-123456789000/download?type=files")
        precondition(store.current?.name == "家里的 Mac" && names == ["heliu-12345678-files.zip"])
        _ = try await request("local/forget",["id":id,"revoke":true])
        precondition(store.hosts.count == 1 && store.active.isEmpty && api.last == "logout")
        _ = try await directory()
        precondition(draftHosts[privateHost] != nil)
        let stored = try JSONDecoder().decode(Directory.self,from:try JSONEncoder().encode(store))
        _ = try await request("local/forget",["id":privateHost])
        precondition(draftHosts.isEmpty)
        expired = true
        _ = try await directory()
        _ = try await request("session",["ticket":v["second"]!,"alias":"测试连接"])
        _ = try await directory()
        _ = try await request("local/drafts",["action":"read"],expected:503)
        _ = try await request("local/drafts",["action":"write","text":draftBody],expected:503)
        precondition(draftHosts.isEmpty)
        print("iOS draft isolation, local-only payload, expiry, viewer restrictions and deletion on forget passed")
        try stored.validate()
        print("iOS Swift · pairing, negative vectors, native scope, Keychain payload, switching, viewer, rename, export and revoke passed")
    }
}
