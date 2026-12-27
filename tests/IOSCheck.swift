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
        let data = try Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))
        let v = try JSONDecoder().decode([String:String].self,from:data)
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
        let bridge = RoomBridge(read:{store},write:{
            if failSave { throw RoomError.invalid("Test Keychain locked") }
            store = $0
        },send:{ peer,path,_,body,done in
            api.append(path)
            if path == "session" {
                let first = peer.secret == v["a"]
                precondition(!body.contains("HL1-"))
                done(.success((200, Data(try jsonText(["key":v[first ? "key1" : "key2"]!, "expires":2212434112000,"viewer":first]).utf8))))
            } else if path == "logout" { done(.success((200,Data("{}".utf8)))) }
            else if path.contains("/download") { done(.success((200,Data("output".utf8)))) }
            else { done(.success((200,Data("[]".utf8)))) }
            return {}
        },digest:digest,save:{ name,_ in names.append(name) },scan:{ $0(v["first"]) })
        var scope = ""
        func packet(_ path:String,_ body:[String:Any]?=nil) throws -> Packet {
            serial += 1
            let text = try jsonText(["id":String(serial),"key":String(repeating:"a",count:32),"path":path,
                                     "body":try body.map(jsonText) ?? "", "scope":scope])
            return try Packet.decode(text)
        }
        for p in ["stop","link","devices","local/share","local/cli","local/stop","https://invalid","info\n","rooms/../../link"] {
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
        _ = try await directory()
        _ = try await request("session",["ticket":v["first"]!,"alias":"电脑"],expected:503)
        precondition(store.hosts.isEmpty && api == ["session","logout"])
        failSave = false
        _ = try await request("session",["ticket":v["first"]!,"alias":"电脑"])
        let view = try await directory()
        let id = view["active"] as! String
        precondition(store.current?.viewer == true && store.hosts.count == 1)
        _ = try await request("session",["ticket":v["second"]!,"alias":"VPS"])
        _ = try await request("rooms",[:],expected:409)
        _ = try await directory()
        precondition(store.current?.viewer == false && store.hosts.count == 2)
        _ = try await request("local/select",["id":id])
        _ = try await directory()
        _ = try await request("local/rename",["id":id,"name":"家里的 Mac"])
        _ = try await request("rooms/12345678-1234-1234-1234-123456789000/download?type=files")
        precondition(store.current?.name == "家里的 Mac" && names == ["heliu-12345678-files.zip"])
        _ = try await request("local/forget",["id":id,"revoke":true])
        precondition(store.hosts.count == 1 && store.active.isEmpty && api.last == "logout")
        let stored = try JSONDecoder().decode(Directory.self,from:try JSONEncoder().encode(store))
        try stored.validate()
        print("iOS Swift · pairing, negative vectors, native scope, Keychain payload, switching, viewer, rename, export and revoke passed")
    }
}
