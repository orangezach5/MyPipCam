'use strict';
// End-to-end smoke test: open the record-setup window, drive it through
// CDP exactly like a user would (pick a source, start, stop), and confirm
// a recording lands in the library folder with a valid meta.json.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, dialog } = require('electron');

// Headless test environment (Xvfb, no window manager) — native message
// boxes can hang waiting for a compositor that doesn't exist here. Stub
// them so the save flow (the part under test) isn't gated on GTK dialogs.
dialog.showMessageBox = async (...args) => {
  console.log('[stub] dialog.showMessageBox called with:', JSON.stringify(args[0] || args[1]).slice(0, 200));
  return { response: 3 }; // "OK"
};
dialog.showErrorBox = (title, content) => {
  console.log('[stub] dialog.showErrorBox:', title, content);
};

// Mirror main.js: don't let Electron's default "quit when all windows
// close" behavior tear down the app when recordWindow closes itself after
// saving — we still have cleanup/assertions to run afterward.
app.on('window-all-closed', (event) => event.preventDefault());

app.whenReady().then(async () => {
  const { SettingsStore } = require('../src/main/lib/settingsStore');
  const { LibraryFolderStore } = require('../src/main/lib/libraryFolderStore');
  const { ExtensionOpener } = require('../src/main/lib/extensionOpener');
  const { openRecordWindow } = require('../src/main/windows/recordWindow');

  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'mypipcam-test-')));
  const settings = new SettingsStore();
  const store = new LibraryFolderStore(settings);
  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mypipcam-lib-'));
  settings.set('libraryFolderPath', testDir);
  store.ensureLibraryStructure(testDir);

  const extensionOpener = new ExtensionOpener(settings);
  const fakeBubbleController = {
    devices: { cameras: [], microphones: [{ id: '', label: 'Fake Microphone' }] },
    recordingState: { isRecording: false, elapsedSeconds: 0 }
  };

  let resolveState;
  const stateChanged = new Promise((resolve) => {
    resolveState = resolve;
  });
  let lastState = null;

  const win = openRecordWindow({
    libraryStore: store,
    settings,
    extensionOpener,
    bubbleController: fakeBubbleController,
    onRecordingStateChange: (state) => {
      lastState = state;
      if (!state.isRecording) resolveState(state);
    }
  });

  win.webContents.once('did-finish-load', async () => {
    await new Promise((r) => setTimeout(r, 1200)); // let sources/devices load

    console.log('--- driving renderer via executeJavaScript ---');
    const sourceInfo = await win.webContents.executeJavaScript(
      'window.recordApi.getSources().then(s => ({count: s.length, first: s[0] || null}))'
    );
    console.log('sources:', JSON.stringify(sourceInfo));

    // Uncheck mic/system audio to keep this deterministic in a headless
    // box with only fake devices, then click Start.
    await win.webContents.executeJavaScript(`
      (function() {
        document.getElementById('chkSystemAudio').checked = false;
        document.getElementById('chkMic').checked = false;
        document.getElementById('btnStart').click();
        return true;
      })();
    `);

    await new Promise((r) => setTimeout(r, 2500)); // record for ~2.5s

    const hudVisible = await win.webContents.executeJavaScript(
      "document.getElementById('hudView').hidden === false"
    );
    console.log('HUD visible after start:', hudVisible);

    await win.webContents.executeJavaScript(`
      (function() { document.getElementById('btnStop').click(); return true; })();
    `);
  });

  const finalState = await Promise.race([
    stateChanged,
    new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 15000))
  ]);
  console.log('final recording state event:', JSON.stringify(finalState));

  await new Promise((r) => setTimeout(r, 1500)); // let save + dialog settle

  const recordings = store.scanRecordings();
  console.log('recordings in library after stop:', JSON.stringify(recordings, null, 2));
  console.assert(recordings.length === 1, 'expected exactly 1 saved recording');
  if (recordings.length === 1) {
    const rec = recordings[0];
    console.assert(fs.existsSync(rec.videoPath), 'video file should exist on disk');
    console.assert(fs.statSync(rec.videoPath).size > 0, 'video file should be non-empty');
    console.assert(rec.source === 'windows-desktop', 'meta.source should be windows-desktop');
    console.assert(rec.durationMs > 500, 'durationMs should reflect the ~2.5s recording');
    console.log('video file size bytes:', fs.statSync(rec.videoPath).size);
  }

  console.log('RECORD FLOW TEST COMPLETE — see any console.assert failures above.');
  // The "Recording Saved" dialog opened by recordWindow.js is modal and has
  // no automated clicker here, so force-exit rather than wait on app.quit().
  setTimeout(() => process.exit(0), 500);
});
