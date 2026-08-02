'use strict';

const path = require('path');
const { BrowserWindow, ipcMain } = require('electron');

let counter = 0;

/**
 * Small modal text-input dialog (Electron has no native equivalent of
 * NSAlert's `accessoryView` text field). Used for "Set Extension ID…" and
 * "Custom Hex" border color entry.
 *
 * Resolves to `{ button, value }` or `null` if the window was closed
 * without a button click.
 */
function promptForText({ parentWindow, title, detail, placeholder, defaultValue, buttons }) {
  return new Promise((resolve) => {
    const channel = `prompt-reply-${++counter}`;
    let settled = false;

    const win = new BrowserWindow({
      width: 440,
      height: 240,
      parent: parentWindow || undefined,
      modal: !!parentWindow,
      resizable: false,
      minimizable: false,
      maximizable: false,
      title: title || 'MyPipCam',
      backgroundColor: '#1c1e26',
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, '..', '..', 'renderer', 'prompt', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    win.setMenuBarVisibility(false);

    const finish = (result) => {
      if (settled) return;
      settled = true;
      ipcMain.removeAllListeners(channel);
      resolve(result);
      if (!win.isDestroyed()) win.close();
    };

    ipcMain.once(channel, (_event, result) => finish(result));
    win.on('closed', () => finish(null));

    win.webContents.on('did-finish-load', () => {
      win.webContents.send('prompt:init', {
        channel,
        title,
        detail,
        placeholder,
        defaultValue,
        buttons: buttons && buttons.length ? buttons : ['OK', 'Cancel']
      });
    });

    win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'prompt', 'index.html'));
  });
}

module.exports = { promptForText };
