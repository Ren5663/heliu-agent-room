import Foundation

// Keep parsing and the redirect allowlist independent of UIKit for offline tests.
enum UpdatePolicy {
    private struct Envelope: Decodable { let payload: Data; let signature: Data }
    private struct File: Decodable { let size: Int; let sha256: String }
    private struct Payload: Decodable {
        let project: String, version: String, schema: Int
        let notes: [String], notesEn: [String]?, files: [String:File]
    }
    static let file = "Heliu-iOS-Xcode.zip"
    static let limit = 32768
    static func version(_ s: String) -> Bool {
        s.range(of:"\\A\(Profile.VERSION_PATTERN)\\z",options:.regularExpression) != nil
    }
    static func tag(_ url: URL) -> String? {
        guard let u = URLComponents(url:url,resolvingAgainstBaseURL:false),
              u.query == nil, u.fragment == nil, u.user == nil, u.password == nil,
              u.port == nil, u.host == "github.com", u.scheme == "https" else { return nil }
        let parts = u.percentEncodedPath.components(separatedBy:"/")
        guard parts.count == 7, parts[5].hasPrefix("v") else { return nil }
        let v = String(parts[5].dropFirst())
        return version(v) && url.absoluteString == Profile.RELEASES + "/download/v" + v + "/" + Profile.MANIFEST ? v : nil
    }
    static func redirect(_ url: URL, _ step: Int) -> Bool {
        guard let u = URLComponents(url:url,resolvingAgainstBaseURL:false),
              u.scheme == "https", u.port == nil, u.user == nil, u.password == nil, u.fragment == nil, step < 2 else { return false }
        if u.host == "github.com" { return step == 0 && tag(url) != nil }
        return ["release-assets.githubusercontent.com","objects.githubusercontent.com"].contains(u.host ?? "")
            && (u.percentEncodedPath.hasPrefix("/github-production-release-asset/") ||
                u.percentEncodedPath.hasPrefix("/github-production-release-asset-"))
    }
    static func offer(_ bytes: Data, tag: String?, verify: (Data,Data) throws -> Bool) throws -> [String:Any] {
        let fail = RoomError.invalid(AppCopy.text("更新签名或版本校验失败。", "Couldn’t verify the update signature or version."))
        guard bytes.count <= limit else { throw fail }
        let envelope = try JSONDecoder().decode(Envelope.self,from:bytes)
        guard try verify(envelope.payload,envelope.signature) else { throw fail }
        let r = try JSONDecoder().decode(Payload.self,from:envelope.payload)
        guard r.schema == 1, r.project == Profile.PROJECT, version(r.version), tag == nil || tag == r.version,
              let f = r.files[file], f.size > 0, f.size <= 512*1024*1024,
              f.sha256.range(of:"\\A[a-f0-9]{64}\\z",options:.regularExpression) != nil,
              validNotes(r.notes), r.notesEn.map(validNotes) ?? true else { throw fail }
        var offer: [String:Any] = ["version":r.version,"notes":r.notes,"file":file,"size":f.size,"sha256":f.sha256]
        if let notes = r.notesEn { offer["notesEn"] = notes }
        return offer
    }
    private static func validNotes(_ notes: [String]) -> Bool {
        (1...8).contains(notes.count) && notes.allSatisfy({ note in
            (1...200).contains(note.utf16.count) && !note.unicodeScalars.contains {
                CharacterSet.controlCharacters.contains($0) || (0x202a...0x202e).contains($0.value) || (0x2066...0x2069).contains($0.value)
            }
        })
    }
}
