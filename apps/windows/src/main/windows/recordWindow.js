'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { BrowserWindow, ipcMain, screen, desktopCapturer, dialog } = require('electron');

const SETUP_SIZE = { width: 460, height: 620 };
const HUD_SIZE = { width: 220, height: 56 };

let win = null;
let mode = 'setup'; // 'setup' | 'recording'
let deps = null; // { libraryStore, settings, bubbleController, onRecordingStateChange }
let handlersRegistered = false;

function registerHandlersOnce() {
  if (handlersRegistered) return;
  handlersRegistered = true;

  ipcMain.handle('recording:get-sources', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180},
      fetchWindowIcons: true
    });
    return sources
      .filter((s) => !win || s.id !== `window:${win.getMediaSourceId ? win.getMediaSourceId() : ''}`)
      .map((s) => ({
        id: s.id,
        name: s.name,
        kind: s.id.startsWith('screen:') ? 'screen' : 'window',
        thumbnailDataUrl: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null
      }));
  });

  ipcMain.handle('recording:get-devices', () => {
    return deps.bubbleController.devices;
  });

  ipcMain.on('recording:set-hud-mode', () => setHudMode());
  ipcMain.on('recording:set-setup-mode', () => setSetupMode());

  ipcMain.on('recording:elapsed', (_e, seconds) => {
    deps.onRecordingStateChange({ isRecording: true, elapsedSeconds: seconds });
  });

  ipcMain.handle('recording:cancel', () => {
    deps.onRecordingStateChange({ isRecording: false, elapsedSeconds: 0 });
    closeWindow();
    return true;
  });

  ipcMain.handle('recording:save', async (_e, { buffer, mimeType, durationMs }) => {
    deps.onRecordingStateChange({ isRecording: false, elapsedSeconds: 0 });
    try {
      const tmpDir = os.tmpdir();
      const ext = mimeType && mimeType.includes('mp4') ? 'mp4' : 'webm';
      const tempPath = path.join(tmpDir, `mypipcam-${crypto.randomUUID()}.${ext}`);
      fs.writeFileSync(tempPath, Buffer.from(buffer));

      const title = defaultTitle(new Date());
      const saved = deps.libraryStore.saveNewRecording({
        tempPath,
        durationMs,
        title,
        mimeType: ext === 'mp4' ? 'video/mp4' : 'video/webm'
      });

      closeWindow();

      const { openLibraryWindow } = require('./libraryWindow');
      const choice = await dialog.showMessageBox({
        type: 'info',
        title: 'Recording Saved',
        message: `Saved "${saved.title}" to your MyPipCam library.`,
        detail:
          `Path: ${deps.libraryStore.folderPath}\n\n` +
          'Google Drive upload still runs through the Chrome extension when Connect Google + ' +
          'auto-upload are enabled — open Library in Chrome to sync.',
        buttons: ['Open Library', 'Open in Chrome', 'Reveal in Explorer', 'OK'],
        defaultId: 0
      });

      if (choice.response === 0) {
        openLibraryWindow({
          libraryStore: deps.libraryStore,
          extensionOpener: deps.extensionOpener,
          settings: deps.settings
        });
      } else if (choice.response === 1) {
        deps.extensionOpener.openRecordingLibrary(deps.settings.get('chromeExtensionId') || undefined);
      } else if (choice.response === 2) {
        deps.libraryStore.revealRecordingInExplorer(saved.id);
      }

      return { ok: true, recording: saved };
    } catch (err) {
      console.error('[recordWindow] save failed', err);
      dialog.showErrorBox('Recording Failed', err.message || String(err));
      closeWindow();
      return { ok: false, error: String(err) };
    }
  });
}

function defaultTitle(date) {
  const opts = { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' };
  return `Desktop ${date.toLocaleString(undefined, opts)}`;
}

function openRecordWindow(dependencies) {
  deps = dependencies;
  registerHandlersOnce();

  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    return win;
  }

  win = new BrowserWindow({
    ...SETUP_SIZE,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: 'Record',
    alwaysOnTop: true,
    backgroundColor: '#14161c',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', '..', 'renderer', 'record-setup', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenuBarVisibility(false);
  mode = 'setup';
  win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'record-setup', 'index.html'));
  win.on('closed', () => {
    win = null;
    mode = 'setup';
  });
  centerSetup();
  return win;
}

function centerSetup() {
  if (!win || win.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const work = display.workArea;
  const x = Math.round(work.x + (work.width - SETUP_SIZE.width) / 2);
  const y = Math.round(work.y + (work.height - SETUP_SIZE.height) / 2);
  win.setBounds({ x, y, width: SETUP_SIZE.width, height: SETUP_SIZE.height });
}

function setHudMode() {
  if (!win || win.isDestroyed()) return;
  mode = 'recording';
  const display = screen.getPrimaryDisplay();
  const work = display.workArea;
  const x = Math.round(work.x + (work.width - HUD_SIZE.width) / 2);
  const y = work.y + 16;
  win.setResizable(true);
  win.setBounds({ x, y, width: HUD_SIZE.width, height: HUD_SIZE.height });
  win.setResizable(false);
  win.setAlwaysOnTop(true, 'screen-saver');
}

function setSetupMode() {
  mode = 'setup';
  centerSetup();
}

function closeWindow() {
  if (win && !win.isDestroyed()) win.close();
  win = null;
}

function isOpen() {
  return !!win && !win.isDestroyed();
}

module.exports = { openRecordWindow, closeWindow, isOpen };
