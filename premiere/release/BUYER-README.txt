BONK FOR PREMIERE PRO 2026 — __VERSION__
chiragvenkatesh.com

Requirements
- Adobe Premiere Pro 2026 (26.x), with CEP extension support.
- Adobe Creative Cloud desktop installed and signed in.
- Windows 10/11 x64, or a macOS version supported by Premiere Pro 2026.
- macOS package includes Intel and Apple Silicon runtimes.
- Internet access for first-use media tools and online media downloads.

Windows
1. Close Premiere Pro.
2. Run Bonk-__VERSION__-Windows-Setup.exe and click Install.
3. Reopen Premiere > Window > Extensions > Bonk.

macOS
1. Keep Install-Bonk.command beside Bonk-__VERSION__-macos.zxp.
2. Close Premiere Pro and open Install-Bonk.command.
   If macOS prevents the script from opening, use Adobe's UPIA installer or a
   ZXP installer you already trust with Bonk-__VERSION__-macos.zxp.
3. Reopen Premiere > Window > Extensions > Bonk.

The ZXP package is signed for Adobe CEP. The Windows setup wrapper does not yet
have a trusted Windows publisher signature. A notarized macOS app/PKG wrapper
is not included. This release candidate needs live installation and download
testing on both platforms before a paid public launch.

Usage
Save a project, select a project bin, and click the bin name beside PREMIERE.
Paste a media link and press BONK. Bonk picks the best available quality and
imports the finished file into that bin. Playlists and batches work too.
Ctrl+T changes themes; Ctrl+L changes the saved download folder.
The default download folder is ~/Downloads. Keep downloaded files in place
because Premiere references them rather than copying them inside the project.

No separate Node/npm installation, developer mode, or source checkout is needed.
The first download installs media tools in ~/.bonk. Allow time for that download.
Some sites require a browser session. Bonk follows the existing CLI's browser
cookie recovery behavior; if it fails, provide your own Netscape-format cookie
export at ~/.bonk/cookies.txt. Never share that file with anyone.

Download only media you are entitled to access and copy. This extension does not
grant rights in third-party media or guarantee ongoing support for every site.

Uninstall
Use Creative Cloud's plugin management if Bonk appears there, or Adobe UPIA's
remove command for com.bonk.premiere. Your downloaded media and ~/.bonk data are
retained. Do not remove your media files if existing projects still reference them.

Support and download source: https://chiragvenkatesh.com
Licenses and third-party notices are included inside the extension package.
