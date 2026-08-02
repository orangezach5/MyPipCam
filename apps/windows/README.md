# MyPipCam — Windows companion

A Loom-style floating always-on-top camera bubble for Windows, plus screen/window
recording that shares an on-disk recording library with the
[Chrome extension](../extension) and the [macOS app](../macos).

This is the Windows analog of `apps/macos` (SwiftUI + AVFoundation +
ScreenCaptureKit) — same feature set, built with Electron so it can actually
run on Windows: floating circular/square camera bubble, camera + microphone
picker, border color presets, shadow, mirror toggle, size presets, a
widescreen 16:9 mode, screen/window recording with the bubble composited in
automatically (no manual PiP compositing needed — see
[How recording works](#how-recording-works)), a native Recording Library
window, and a system tray menu with the same actions as the macOS menu bar
item.

## Requirements

- Windows 10 (2004+) or Windows 11
- Node.js 20+ (only needed to build from source; end users just run the
  installer)

## Quick start (run from source)

```powershell
cd apps\windows
npm install
npm start
```

The app has no visible main window at launch — look for the camera icon in
the system tray. Left- or right-click it for the full menu (same items as
right-clicking the bubble itself).

## Build a Windows installer

electron-builder's NSIS target needs Wine to cross-build from Linux/macOS, so
building a real `.exe` has to happen on Windows itself (or via CI):

```powershell
cd apps\windows
npm install
npm run dist:win
```

Outputs land in `apps\windows\dist\`:

- `MyPipCam Setup <version>.exe` — NSIS installer (Start Menu + optional
  desktop shortcut, uninstaller)
- `MyPipCam <version>.exe` — portable, no install required

**GitHub Actions:** [`.github/workflows/windows-app-build.yml`](../../.github/workflows/windows-app-build.yml)
builds both on a `windows-latest` runner on every push/PR that touches
`apps/windows/**`, and uploads them as a workflow artifact — use this if you
don't have a Windows machine handy.

## Shared recording library folder

Same on-disk layout as the Chrome extension and macOS app — see the
[root README](../../README.md#shared-recording-library-folder):

```text
<LibraryRoot>/
  .mypipcam-library
  recordings/
    <uuid>/
      meta.json
      video.webm   # or video.mp4
      thumb.jpg        # optional
      transcript.json  # optional
```

Default suggested folder: `%USERPROFILE%\Videos\MyPipCam` (the Windows
analog of `~/Movies/MyPipCam` on macOS). Choose the **same** folder in the
Chrome extension's Library → Settings so recordings show up in both places.
Recordings saved from this app are tagged `"source": "windows-desktop"` in
`meta.json` (macOS uses `"macos-desktop"`).

## How recording works

The macOS app doesn't composite the camera bubble into the recording pixel
buffer — it just makes sure the real bubble *window* stays on screen and
isn't excluded from the ScreenCaptureKit capture filter, so the OS-level
screen capture picks it up naturally, the same way it would if you were
watching over someone's shoulder.

This app takes the same approach: the bubble is a real always-on-top Windows
window, so Chromium's desktop capture (`desktopCapturer` + `getUserMedia`)
includes it automatically in whatever screen or window you record — no
canvas/software compositing step, no extra encode pass. Record → pick
**Screen** or a specific **Window** → optionally include your microphone
and/or system audio → **Start Recording**. A small pill-shaped HUD (timer +
Stop) floats at the top of the screen while recording, mirroring the macOS
app's recording HUD panel.

Recordings are saved as WebM (`video/webm;codecs=vp9,opus` when available) —
the same default format the Chrome extension itself produces, and one the
shared library format has always supported (`findVideo()` in both the
extension and the macOS app accept `video.webm` *or* `video.mp4`). There's no
MP4 transcode step, which keeps this app dependency-free (no bundled ffmpeg
binary to ship/sign) — happy to add an optional ffmpeg-based MP4 transcode
later if that's wanted.

**System audio capture** uses Chromium's desktop-loopback trick
(`chromeMediaSource: 'desktop'` for the audio track) — supported on Windows
10 2004+ and Windows 11. If a recording's system audio is silent, updating
Windows usually resolves it.

## Architecture

```text
src/
  main/
    main.js                 App entry: tray, permission handling, IPC wiring
    lib/
      settingsStore.js       JSON-file settings (Windows analog of BubbleSettings/@AppStorage)
      libraryFolderStore.js  Recording library read/write (Windows analog of LibraryFolderStore.swift)
      loginItem.js           "Open at Login" (wraps app.setLoginItemSettings)
      extensionOpener.js     "Open in Chrome…" / extension ID detection & prompts
    windows/
      bubbleWindow.js         Floating camera bubble BrowserWindow + its context/tray menu
      libraryWindow.js        Native Recording Library window (IPC handlers)
      recordWindow.js          Record setup dialog + recording HUD (one window, two modes)
      promptWindow.js          Small modal text-input dialog (Electron has no native equivalent)
  renderer/
    bubble/                  Camera preview, drag/resize, hover dock, right-click menu trigger
    library/                 Recording grid: play / rename / delete / reveal / choose folder
    record-setup/            Source picker + mic/system-audio toggles; becomes the HUD in place
    prompt/                  Generic text-input dialog UI (extension ID, custom hex color)
```

Settings persist to `settings.json` under Electron's per-user `userData`
directory (`%APPDATA%\MyPipCam` once packaged). Property names intentionally
mirror `BubbleSettings.swift`'s `@AppStorage` keys so the two apps are easy
to compare side by side.

## Feature parity with the macOS app

| macOS (`apps/macos`) | Windows (this app) | Notes |
| --- | --- | --- |
| Circular/square always-on-top bubble | ✅ | Frameless transparent `BrowserWindow`; shape, size presets, widescreen 16:9 |
| Drag to move / scroll to resize | ✅ | CSS `-webkit-app-region: drag`; wheel event steps `bubbleSize` |
| Camera + microphone picker | ✅ | Right-click / tray menu submenus, built from live `enumerateDevices()` |
| Border presets + custom hex, shadow, mirror | ✅ | Same preset palette (Transparent/White/Soft Gray/Black/Coral/Sky/Mint/Gold/Custom) |
| Record… (screen/window + mic + system audio) | ✅ | `desktopCapturer` + `getUserMedia`; bubble included automatically (see above) |
| Recording HUD (timer + Stop) | ✅ | Same window as Record setup, resized into a pill |
| Shared recording library folder | ✅ | Same on-disk layout; `source: "windows-desktop"` in `meta.json` |
| Native Recording Library window | ✅ | Play / rename / delete / reveal in Explorer |
| Open in Chrome… / Set Extension ID… / Install Chrome Extension… | ✅ | Same stable extension ID default; scans Chrome/Edge/Brave/Vivaldi profiles under `%LOCALAPPDATA%` |
| Open at Login | ✅ | `app.setLoginItemSettings` (no Windows equivalent of macOS's "needs approval" state) |
| Menu bar icon (no Dock icon) | ✅ | System tray icon; `skipTaskbar: true` on the bubble window |
| Tab capture | ❌ (macOS also marks this unavailable) | Out of scope on both apps — use the Chrome extension for tab recording |
| Google Drive upload / share links | ❌ (delegated to the Chrome extension on macOS too) | Open Library in Chrome for Drive upload/share, same as macOS |

## Known limitations / follow-ups

- No MP4 transcode (see [How recording works](#how-recording-works)) —
  recordings save as WebM, same as the Chrome extension's default.
- "Open at Login" has no Windows equivalent of macOS's `SMAppService`
  approval-needed state — Windows just enables/disables the login item
  directly.
- Extension-ID auto-detection only scans the standard per-user Chromium
  profile locations under `%LOCALAPPDATA%`; a portable/custom Chrome profile
  path won't be found automatically (use **Set Extension ID…**).
- Not code-signed. Windows SmartScreen will show an "unknown publisher"
  warning on first run of the installer until this project has a code
  signing certificate.

## Manual smoke tests

There's no full UI test harness (Electron + a real camera/screen isn't
practical to unit test), but `test/` has a few Node scripts that exercise
the non-UI logic and, for the recording pipeline, drive the actual renderer
end-to-end via Chromium's fake media devices:

```powershell
npm run test:library       # settings + library folder store: save/scan/rename/delete, path-traversal guard
npm run test:sources       # desktopCapturer source enumeration
npm run test:record-flow   # full record → stop → save pipeline using --use-fake-device-for-media-stream
```
