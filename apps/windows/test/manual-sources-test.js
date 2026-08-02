'use strict';
// Manual smoke test for desktopCapturer source enumeration.
const { app, desktopCapturer } = require('electron');

app.whenReady().then(async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
  console.log('source count:', sources.length);
  for (const s of sources) {
    console.log('-', s.id, '|', s.name, '| thumbnail empty:', s.thumbnail.isEmpty());
  }
  app.quit();
});
