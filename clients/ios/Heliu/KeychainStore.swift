import Foundation
import Security

enum KeychainStore {
    private static var query: [String: Any] {
        [kSecClass as String:kSecClassGenericPassword,
         kSecAttrAccount as String:"paired-hosts-v1",
         kSecAttrService as String:(Bundle.main.bundleIdentifier ?? "dev.heliu.room") + ".devices",
         kSecAttrSynchronizable as String:false]
    }
    static func load() throws -> Directory {
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let result = SecItemCopyMatching(lookup as CFDictionary, &value)
        if result == errSecItemNotFound { return Directory() }
        guard result == errSecSuccess, let bytes = value as? Data, bytes.count <= 65536 else {
            throw RoomError.invalid("无法解锁主机列表，请解锁设备后重试。")
        }
        let book = try JSONDecoder().decode(Directory.self, from: bytes)
        try book.validate()
        return book
    }
    static func save(_ book: Directory) throws {
        try book.validate()
        if book.hosts.isEmpty {
            let result = SecItemDelete(query as CFDictionary)
            guard result == errSecSuccess || result == errSecItemNotFound else { throw RoomError.invalid("无法移除主机凭据。") }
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
            throw RoomError.invalid("钥匙串保存失败。若刚完成配对，请在主机上撤销该授权。")
        }
    }
}
