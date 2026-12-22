import Capacitor
import Foundation
import Security

/// Where the viewer keeps a sign-in on an iPhone or iPad: in the Keychain, for this device only and
/// for this install only. The viewer's half is viewer-react/src/memory/nativeKeychain.ts, and
/// Android's is AtlasKeychainPlugin.java.
///
/// Its name, its answers and the way it files items are those of capacitor-secure-storage-plugin,
/// which the app used before, so a sign-in saved then still opens.
@objc(AtlasKeychainPlugin)
final class AtlasKeychainPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "AtlasKeychainPlugin"
    let jsName = "SecureStoragePlugin"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise)
    ]

    /// Everything Atlas keeps in the Keychain.
    private let items: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "cap_sec"]
    /// Readable from the first unlock after a restart, and never on another device.
    private let access: [CFString: Any] = [kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]

    override func load() {
        forgetEarlierInstall()
        // The other plugin's items could move to a new device with a backup.
        SecItemUpdate(items as CFDictionary, access as CFDictionary)
    }

    /// The Keychain keeps the items of a deleted app, and hands them to the next install. A file goes
    /// with the app, so where this one is missing, the app is new here.
    private func forgetEarlierInstall() {
        guard let folder = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                        appropriateFor: nil, create: true) else { return }
        let marker = folder.appendingPathComponent("atlas-installed").path
        if FileManager.default.fileExists(atPath: marker) { return }
        // Written first: without it, every start would sign the person out.
        guard FileManager.default.createFile(atPath: marker, contents: nil) else { return }
        // An app updated from a version without the marker isn't new. Capacitor has noted that one's build.
        if KeyValueStore.standard["lastBinaryVersionCode", as: String.self] == nil {
            SecItemDelete(items as CFDictionary)
        }
    }

    @objc func get(_ call: CAPPluginCall) {
        guard var query = item(call) else { return }
        query[kSecReturnData] = true
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecItemNotFound {
            call.reject("Item with given key does not exist")
        } else if let data = found as? Data, let value = String(data: data, encoding: .utf8) {
            call.resolve(["value": value])
        } else {
            call.reject("The Keychain couldn’t be read (\(status)).")
        }
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let query = item(call) else { return }
        let contents = access.merging([kSecValueData: Data(call.getString("value", "").utf8)]) { $1 }
        var status = SecItemUpdate(query as CFDictionary, contents as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(contents) { $1 } as CFDictionary, nil)
        }
        if status == errSecSuccess {
            call.resolve(["value": true])
        } else {
            call.reject("The Keychain couldn’t be written (\(status)).")
        }
    }

    /// Removes the value under a key. There being none is not an error.
    @objc func remove(_ call: CAPPluginCall) {
        guard let query = item(call) else { return }
        let status = SecItemDelete(query as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound {
            call.resolve(["value": true])
        } else {
            call.reject("The Keychain couldn’t be cleared (\(status)).")
        }
    }

    /// The query for the item a call is about. Rejects the call when it names none.
    private func item(_ call: CAPPluginCall) -> [CFString: Any]? {
        guard let key = call.getString("key") else {
            call.reject("A key is needed.")
            return nil
        }
        return items.merging([kSecAttrAccount: Data(key.utf8)]) { $1 }
    }
}
