'use strict';
// Manual smoke test for the library folder store logic. Not part of the
// shipped app — run with: xvfb-run -a electron test/manual-library-test.js
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.whenReady().then(() => {
  const { SettingsStore } = require('../src/main/lib/settingsStore');
  const { LibraryFolderStore } = require('../src/main/lib/libraryFolderStore');

  // Use an isolated userData dir so we don't touch real settings.
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'mypipcam-test-')));

  const settings = new SettingsStore();
  const store = new LibraryFolderStore(settings);

  const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mypipcam-lib-'));
  settings.set('libraryFolderPath', testDir);

  console.log('hasLibrary before ensure:', store.hasLibrary);
  store.ensureLibraryStructure(testDir);
  console.log('hasLibrary after ensure:', store.hasLibrary);
  console.log('marker exists:', fs.existsSync(path.join(testDir, '.mypipcam-library')));

  // Fake a finished temp recording.
  const tempVideo = path.join(os.tmpdir(), 'fake-recording.webm');
  fs.writeFileSync(tempVideo, Buffer.from('fake webm bytes'));

  const saved = store.saveNewRecording({
    tempPath: tempVideo,
    durationMs: 12345,
    title: 'Test Recording',
    mimeType: 'video/webm'
  });
  console.log('saved recording:', JSON.stringify(saved, null, 2));

  const scanned = store.scanRecordings();
  console.log('scanned count:', scanned.length);
  console.log('scanned[0]:', JSON.stringify(scanned[0], null, 2));

  console.assert(scanned.length === 1, 'expected exactly 1 recording');
  console.assert(scanned[0].id === saved.id, 'scanned id should match saved id');
  console.assert(fs.existsSync(path.join(testDir, 'recordings', saved.id, 'video.webm')), 'video.webm should exist');
  console.assert(fs.existsSync(path.join(testDir, 'recordings', saved.id, 'meta.json')), 'meta.json should exist');

  store.renameRecording(saved.id, 'Renamed Title');
  const afterRename = store.scanRecordings();
  console.assert(afterRename[0].title === 'Renamed Title', 'rename should update title');
  console.log('after rename title:', afterRename[0].title);

  // Path traversal guard.
  let blocked = false;
  try {
    store.deleteRecording('../../etc/passwd');
  } catch (err) {
    blocked = true;
    console.log('path traversal correctly blocked:', err.message);
  }
  console.assert(blocked, 'path traversal id should throw');

  store.deleteRecording(saved.id);
  const afterDelete = store.scanRecordings();
  console.assert(afterDelete.length === 0, 'expected 0 recordings after delete');
  console.log('after delete count:', afterDelete.length);

  // Settings derived-value checks mirroring BubbleSettings computed props.
  settings.set('borderPreset', 'sky');
  console.assert(settings.resolvedBorderColor() === '#59ADFA', 'sky preset should resolve to #59ADFA');
  settings.set('borderPreset', 'transparent');
  console.assert(settings.resolvedBorderColor() === null, 'transparent preset should resolve to null');
  console.assert(settings.effectiveBorderWidth() === 0, 'transparent preset should have 0 effective width');

  const wide = settings.applyWidescreen ? (settings.applyWidescreen(), settings.contentSize({ width: 2000, height: 1000 })) : null;
  console.log('widescreen content size @2000x1000:', wide);
  console.assert(Math.abs(wide.width / wide.height - 16 / 9) < 0.02, 'widescreen aspect should be ~16:9');

  console.log('ALL CHECKS COMPLETE — see any console.assert failures above.');
  app.quit();
});
