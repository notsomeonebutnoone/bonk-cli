# Bonk inside Premiere Pro 2026 / 2027

A dockable CEP panel that runs Bonk in the background, then imports the finished file into a Premiere project bin. No terminal is needed after setup. Uses the existing yt-dlp, cookies, and H.264/AAC conversion pipeline.

## Local installation

From this checkout, with Node.js 18+ and dependencies installed:

```sh
npm install
npm run premiere:install
```

The installer copies the panel to your user Adobe CEP extensions directory and enables **unsigned CEP extensions** with the user-level `CSXS.12` `PlayerDebugMode=1` setting. This is a development installation, not a signed Marketplace/ZXP package. Keep this repository, its dependencies, and Node installed at their current locations. After moving them, rerun the installer.

Restart Premiere Pro 2026 or 2027 and open **Window > Extensions > Bonk**. Dock it wherever you like. The manifest allows 26.x and 27.x hosts with CEP 12; a live download/import check is still required for each Premiere version.

If Bonk is missing from that menu after a Premiere update, rerun `npm run premiere:install` and fully restart Premiere. This refreshes the installed manifest and restores the unsigned-panel setting. Older local copies restricted the host to 26.x and were hidden by Premiere 27.x.

1. Open and save a project.
2. Open/select a bin in Premiere's Project panel, then click the bin name beside **PREMIERE** in Bonk. The displayed bin is the import destination; it stays fixed during the download.
3. Paste links and press **BONK ↗** or Enter. Pasting adds another input line, as in the CLI. Multiple links start downloading straight away into a dated batch folder (`bonk-<date>`). Playlist links offer **download all clips** or a single clip; playlists within batches expand to all clips.
4. Bonk automatically selects the highest available video resolution and best audio, then downloads, prepares, and imports each completed file. There is no quality picker or resolution cap. When two formats tie on resolution and frame rate, H.264/AAC wins, so most clips (YouTube up to 1080p, social sites) are copied into the MP4 with no re-encode. VP9/AV1 is only picked when it is the only way to get the top resolution (YouTube 1440p/4K/8K); it is then converted to H.264 with the GPU encoder when one is available (NVENC, Quick Sync, AMF, VideoToolbox), falling back to x264. Audio-only sources become MP3.

   **Speed:** up to 4 clips download at once (`BONK_CONCURRENCY`, 1 to 8), each clip's video and audio streams download side by side, every link is read only once, and each finished file is imported while the rest keep going. One ffmpeg pass writes the final MP4. If a clip fails, the others still finish and the panel says which failed. `BONK_ENCODER=libx264` forces software encoding.

The panel shares the CLI's dark/light/purple palettes, block logo, history, and remembered download location. Files use the CLI's saved download folder (`~/Downloads` by default), rather than the earlier panel's project-relative folder. Click the folder footer or press **Ctrl+L** to choose and remember another location for both interfaces. A named batch creates a subfolder without changing that preference.

Press **Ctrl+T** to cycle skins, **↑/↓** to navigate choices, **Enter** to select, and **Esc** to go back or cancel. **Tab** in an empty link field pastes the clipboard, and **↑** recalls a recent link. The completion screen offers **hit another**. Keyboard shortcuts apply while the panel has focus; closing the panel stops its worker.

A project bin is a logical folder; the actual media remains on disk. Keep that media with your project. The panel imports into the bin, without adding clips to a sequence or saving the project automatically.

If the project changes or the bin is deleted during download, completed files stay on disk. Return to the correct project, select a bin, and click **retry import into selected bin**. Already imported files are not imported again. Cancel stops the worker through an abort signal; completed media is retained. Closing the panel also requests cancellation.

Cookies follow the CLI's existing behavior: use `cookies.txt` in this checkout or `~/.bonk/cookies.txt`, with browser-cookie recovery when needed. The first download can install yt-dlp. Authentication and network failures appear in the panel.

## Validation and distribution

For customer installers that bundle Node and use signed ZXP installation, see
[release packaging and seller notes](release/SELLER-README.md). The local developer
installer above remains separate from the customer distribution flow.

```sh
npm run typecheck
npm test
npm run premiere:test
npm run build
```

Host tests simulate Premiere's scripting API; they do not replace a live Premiere check. Before distribution, verify an actual download/import, nested bins, switching projects during download, cancellation, and retry in Premiere 2026. A public standalone release still needs a bundled runtime/dependencies and signing/packaging.

To remove the panel, close Premiere and remove only `com.bonk.premiere` from `%APPDATA%/Adobe/CEP/extensions` (Windows) or `~/Library/Application Support/Adobe/CEP/extensions` (macOS). To disable unsigned panels, set `PlayerDebugMode` to `0` under `HKCU\Software\Adobe\CSXS.12`, or run `defaults write com.adobe.CSXS.12 PlayerDebugMode -string 0` on macOS. Other unsigned CEP panels also depend on that setting.

References: [Adobe CEP 12 documentation](https://github.com/Adobe-CEP/CEP-Resources/tree/master/CEP_12.x), [Adobe Premiere panel sample](https://github.com/Adobe-CEP/Samples/tree/master/PProPanel).
