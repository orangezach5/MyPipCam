'use strict';

const path = require('path');
const { BrowserWindow, ipcMain, dialog, shell } = require('electron');

let win = null;
let boundStore = null;
let boundExtensionOpener = null;
let boundSettings = null;
let handlersRegistered = false;

function registerHandlersOnce() {
  if (handlersRegistered) return;
  handlersRegistered = true;

  ipcMain.handle('library:list', () => {
    if (!boundStore) return [];
    return boundStore.scanRecordings().map(toRendererRecording);
  });

  ipcMain.handle('library:rename', (_e, { id, title }) => {
    boundStore.renameRecording(id, title);
    return true;
  });

  ipcMain.handle('library:delete', async (_e, { id }) => {
    const choice = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Delete', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: 'Delete this recording?',
      detail: 'This removes the recording folder from disk. This cannot be undone.'
    });
    if (choice.response !== 0) return false;
    boundStore.deleteRecording(id);
    return true;
  });

  ipcMain.handle('library:reveal', (_e, { id }) => {
    boundStore.revealRecordingInExplorer(id);
    return true;
  });

  ipcMain.handle('library:reveal-root', () => {
    boundStore.revealLibraryInExplorer();
    return true;
  });

  ipcMain.handle('library:choose-folder', async () => {
    const chose = await boundStore.chooseFolder(win);
    return { chose, path: boundStore.folderPath };
  });

  ipcMain.handle('library:get-folder', () => ({
    hasLibrary: boundStore.hasLibrary,
    path: boundStore.folderPath
  }));

  ipcMain.handle('library:open-in-chrome', () => {
    boundExtensionOpener.openRecordingLibrary(boundSettings.get('chromeExtensionId') || undefined);
    return true;
  });

  ipcMain.handle('library:video-url', (_e, { id }) => {
    // file:// URL is safe here because id is validated against the UUID
    // shape and resolved strictly under the library root before use.
    const { LibraryFolderStore } = require('../lib/libraryFolderStore');
    if (!LibraryFolderStore.isSafeRecordingId(id)) return null;
    const recordings = boundStore.scanRecordings();
    const rec = recordings.find((r) => r.id === id);
    if (!rec) return null;
    return `file://${rec.videoPath.replace(/\\/g, '/')}`;
  });
}

function toRendererRecording(rec) {
  return {
    id: rec.id,
    title: rec.title,
    createdAt: rec.createdAt,
    durationMs: rec.durationMs,
    mimeType: rec.mimeType,
    sizeBytes: rec.sizeBytes,
    source: rec.source
  };
}

function openLibraryWindow({ libraryStore, extensionOpener, settings }) {
  boundStore = libraryStore;
  boundExtensionOpener = extensionOpener;
  boundSettings = settings;
  registerHandlersOnce();

  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    win.webContents.send('library:refresh');
    return win;
  }

  win = new BrowserWindow({
    width: 860,
    height: 600,
    minWidth: 560,
    minHeight: 400,
    title: 'MyPipCam Library',
    backgroundColor: '#14161c',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', '..', 'renderer', 'library', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'library', 'index.html'));
  win.on('closed', () => {
    win = null;
  });
  return win;
}

module.exports = { openLibraryWindow };
