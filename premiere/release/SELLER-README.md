# Bonk release files for chiragvenkatesh.com

The customer downloads are in `release/downloads/`:

- `Bonk-<version>-Windows-Setup.exe`: Windows x64 graphical setup. It verifies its embedded signed ZXP and invokes Adobe Creative Cloud's installed UPIA tool. It does not alter Adobe's unsigned-extension settings.
- `Bonk-<version>-macOS.zip`: signed macOS ZXP, executable install script, and instructions. Includes Intel and Apple Silicon Node runtimes. The script invokes Adobe's installed UPIA tool.
- The separate `.zxp` files are alternatives for customers who use an extension installer.
- `SHA256SUMS.txt` allows checking the delivered files.

Scope: Premiere Pro **2026 / 26.x** with CEP support. Do not describe this release as supporting every Premiere version or Windows ARM. Creative Cloud desktop and internet connectivity are prerequisites. The extension includes Node; it downloads FFmpeg and yt-dlp directly from their upstream releases. Some sites require the customer's own browser cookies.

## Before accepting payments

These are release-candidate artifacts. The automated code checks, package signatures, bundled Windows runtime, and installer payload can be verified here. A live clean-machine installation and media download/import in Premiere are still needed on Windows, Intel Mac, and Apple Silicon Mac. Include a cancellation, a playlist/batch, a project switch, and an import retry in that acceptance test.

The Adobe ZXP is signed with a locally generated publisher certificate and a trusted timestamp. That is distinct from OS-level publisher identity verification. The Windows EXE is not Authenticode-signed; obtain a code-signing certificate or signing service before a polished public launch. A notarized Mac app/PKG wrapper would require a Mac build environment and your Apple Developer credentials. The current Mac deliverable uses Adobe's signed-extension installation route and a shell helper; it is not a notarized PKG.

The installer does not yet enforce license keys, payments, or customer download authorization. A license-key check for Lemon Squeezy is ready in `src/lib/license.ts` but is not wired into the panel. Deliver it using your site's existing paid-download system. This work does not change or publish chiragvenkatesh.com. Bonk's existing MIT license is included and permits redistribution under its terms; charging for the download does not revoke those permissions.

Only upload customer artifacts from `release/downloads/`. Never upload `.release-private/`, `release/cache/`, staging directories, cookies, or this repository wholesale. Keep the publisher certificate and `signing.json` backed up privately for future signed updates.

## Rebuild

To cut a new version, bump `ExtensionBundleVersion` (and the extension `Version`) in `premiere/panel/CSXS/manifest.xml`. The builder, buyer README, Mac script, Windows setup and `verify.py` all read it from there. `release/downloads/` is cleared at the start of every build.

On this Windows build machine, with Node, npm dependencies, Python, Windows tar, .NET Framework C# compiler, and Git's OpenSSL installed:

```sh
npm run premiere:release
```

The builder downloads Adobe's ZXPSignCmd, resolves the current Node 24 LTS, verifies Node archive hashes against the official SHASUMS file, generates platform media-runtime manifests, signs and verifies both ZXPs, builds the Windows wrapper, and writes checksums. No secrets are embedded. Tool and dependency versions/hashes are recorded in `release/build-inventory.json`. Each build gets a fresh staging directory; caches are reused. Set `BONK_OPENSSL` to override the OpenSSL path.

After applying Windows Authenticode signing, recompute the EXE's SHA256 and update `SHA256SUMS.txt` before upload. The certificate used to sign the ZXP is not a trusted Windows signing certificate.

References: [Adobe CEP signing and distribution](https://github.com/Adobe-CEP/Getting-Started-guides/blob/master/Package%20Distribute%20Install/readme.md), [Adobe UPIA installation](https://helpx.adobe.com/creative-cloud/apps/integration-with-other-apps/manage-plugins/install-plugins-using-upia-tool.html), [Node licenses](https://github.com/nodejs/node/blob/main/LICENSE), [FFmpeg distribution requirements](https://ffmpeg.org/legal.html).
