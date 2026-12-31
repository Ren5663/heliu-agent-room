import Foundation
import Security
import CryptoKit

enum KeychainStore {
    private static var query: [String: Any] {
        [kSecClass as String:kSecClassGenericPassword,
         kSecAttrAccount as String:"paired-hosts-v1",
         kSecAttrService as String:(Bundle.main.bundleIdentifier ?? "dev.heliu.room") + ".devices",
         kSecAttrSynchronizable as String:false]
    }
    static var hasDirectory: Bool {
        // An existence check suffices for an upgrade. Do not read host data.
        var lookup = query
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        lookup[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUIFail
        return SecItemCopyMatching(lookup as CFDictionary, nil) != errSecItemNotFound
    }
    static func load() throws -> Directory {
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let result = SecItemCopyMatching(lookup as CFDictionary, &value)
        if result == errSecItemNotFound { return Directory() }
        guard result == errSecSuccess, let bytes = value as? Data, bytes.count <= 65536 else {
            throw RoomError.invalid(AppCopy.text("无法解锁主机列表，请解锁设备后重试。", "Unlock your device and try opening the host list again."))
        }
        let book = try JSONDecoder().decode(Directory.self, from: bytes)
        try book.validate()
        return book
    }
    static func save(_ book: Directory) throws {
        try book.validate()
        if book.hosts.isEmpty {
            let result = SecItemDelete(query as CFDictionary)
            guard result == errSecSuccess || result == errSecItemNotFound else { throw RoomError.invalid(AppCopy.text("无法移除主机凭据。", "Couldn’t remove the host credentials.")) }
            return
        }
        let replacement: [String: Any] = [
            kSecValueData as String:try JSONEncoder().encode(book),
            kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        var result = SecItemUpdate(query as CFDictionary, replacement as CFDictionary)
        if result == errSecItemNotFound {
            let insert = query.merging(replacement) { _, new in new }
            result = SecItemAdd(insert as CFDictionary, nil)
        }
        guard result == errSecSuccess else {
            throw RoomError.invalid(AppCopy.text("钥匙串保存失败。若刚完成配对，请在主机上撤销该授权。", "Couldn’t save to Keychain. If you just paired this device, revoke access on the host."))
        }
    }
}

// WKWebView stays ephemeral. Only encrypted draft content is stored outside
// the view. Keychain holds a device-only key per pairing, never the document.
extension KeychainStore {
    static func drafts(_ host: SavedHost, _ request: [String:Any]) throws -> String {
        guard UUID(uuidString: host.id) != nil else { throw RoomError.invalid(AppCopy.text("连接已变化", "The connection changed.")) }
        let manager = FileManager.default
        let base = try manager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor:nil, create:true)
        let file = base.appendingPathComponent("unsent-"+host.id)
        var key = query
        key[kSecAttrAccount as String] = "unsent-v1-" + host.id
        let action = request["action"] as? String
        if action == "clear" {
            let result = SecItemDelete(key as CFDictionary)
            guard result == errSecSuccess || result == errSecItemNotFound else { throw RoomError.invalid(AppCopy.text("无法清理草稿密钥。", "Couldn’t remove the draft key.")) }
            if manager.fileExists(atPath:file.path) { try manager.removeItem(at:file) }
            return "{}"
        }
        guard let scope = request["scope"] as? String, scope.matches("[a-f0-9]{64}"), action == "read" || action == "write" else {
            throw RoomError.invalid(AppCopy.text("无效的草稿操作。", "Invalid draft action."))
        }
        let context = Data(("heliu:unsent:v1:"+host.id+":"+scope).utf8)
        var lookup = key
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary,&found)
        let aes: SymmetricKey
        if status == errSecItemNotFound {
            if action == "read" { return "{}" }
            let fresh = SymmetricKey(size:.bits256)
            key[kSecValueData as String] = fresh.withUnsafeBytes { Data($0) }
            key[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            guard SecItemAdd(key as CFDictionary,nil) == errSecSuccess else { throw RoomError.invalid(AppCopy.text("无法创建草稿密钥。", "Couldn’t create the draft key.")) }
            aes = fresh
        } else {
            guard status == errSecSuccess, let bytes = found as? Data, bytes.count == 32 else { throw RoomError.invalid(AppCopy.text("请解锁设备。", "Unlock your device.")) }
            aes = SymmetricKey(data:bytes)
        }
        if action == "read" {
            guard manager.fileExists(atPath:file.path) else { return try jsonText(["text":"[]"]) }
            let attributes = try manager.attributesOfItem(atPath:file.path)
            guard let size = attributes[.size] as? NSNumber, size.intValue <= 5*1024*1024 else { throw RoomError.invalid(AppCopy.text("草稿超限。", "Draft too large.")) }
            if let modified = attributes[.modificationDate] as? Date, Date().timeIntervalSince(modified) >= 72*3600 {
                try manager.removeItem(at:file)
                return try jsonText(["text":"[]"])
            }
            let box = try AES.GCM.SealedBox(combined:Data(contentsOf:file))
            let decrypted = try AES.GCM.open(box,using:aes,authenticating:context)
            return try jsonText(["text":String(decoding:decrypted,as:UTF8.self)])
        }
        guard let text = request["text"] as? String, text.utf8.count <= 4*1024*1024,
              let sealed = try AES.GCM.seal(Data(text.utf8),using:aes,authenticating:context).combined else {
            throw RoomError.invalid(AppCopy.text("草稿未能写入。", "Couldn’t save the draft."))
        }
        try sealed.write(to:file,options:[.atomic,.completeFileProtection])
        return "{}"
    }
}
