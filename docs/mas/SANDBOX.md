# Mac App Store sandbox policy (Bit Jarvis)

MAS builds **must** enable App Sandbox. Direct-distribution DMG/ZIP builds keep the existing non-sandbox entitlements.

## Enabled in MAS

- App Sandbox
- Outbound network (`network.client`) for model providers / updates metadata
- Localhost network (`network.server`) for the embedded local agent server
- User-selected files via Powerbox (`files.user-selected.read-write`)
- Downloads folder read/write (`files.downloads.read-write`)
- JIT / unsigned executable memory (Electron / V8)

## Disabled or not shipped in MAS

- **computer-use** helper binaries (`dist-computer-use`) — not packaged
- Arbitrary filesystem traversal outside the sandbox container / user-selected bookmarks
- Hardened-Runtime Developer ID notarization path (MAS uses distribution signing + sandbox instead)

## Review notes implication

Reviewers can use the app with BYOK providers over HTTPS. Features that need unrestricted desktop control are Mac App Store–unavailable; GitHub/direct builds remain the full-capability channel.
