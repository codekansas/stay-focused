import Foundation
import NetworkExtension
import StayFocusedPlatform

let policySnapshotListenerDelegate = PolicySnapshotXPCListenerDelegate()
let policySnapshotListener = NSXPCListener(
    machServiceName: PolicySnapshotXPC.machServiceName
)
policySnapshotListener.delegate = policySnapshotListenerDelegate
policySnapshotListener.resume()

NEProvider.startSystemExtensionMode()

dispatchMain()
