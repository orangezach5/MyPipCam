'use strict';

const path = require('path');
const { app, Tray, Menu, session, ipcMain, nativeImage } = require('electron');

const { SettingsStore } = require('./lib/settingsStore');
const { LibraryFolderStore } = require('./lib/libraryFolderStore');
const { LoginItemManager } = require('./lib/loginItem');
const { ExtensionOpener } = require('./lib/extensionOpener');
const { BubbleWindowController } = require('./windows/bubbleWindow');
const { openLibraryWindow } = require('./windows/libraryWindow');
const { openRecordWindow, isOpen: isRecordWindowOpen } = require('./windows/recordWindow');

// Single instance — a second launch just shows the existing bubble.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let tray = null;
  let settings = null;
  let libraryStore = null;
  let loginItem = null;
  let extensionOpener = null;
  let bubbleController = null;

  app.on('second-instance', () => {
    if (bubbleController) bubbleController.show();
  });

  app.whenReady().then(() => {
    // Grant camera/mic/screen permission requests automatically — this is a
    // trusted first-party desktop app, the OS-level camera/mic privacy
    // prompt (Settings > Privacy > Camera/Microphone) is the real gate on
    // Windows.
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(true));
    session.defaultSession.setDisplayMediaRequestHandler?.((_request, callback) => {
      // Desktop capture is driven explicitly via desktopCapturer + a chosen
      // sourceId in the record-setup renderer, not the getDisplayMedia
      // picker — deny generic getDisplayMedia calls.
      callback({});
    });

    settings = new SettingsStore();
    libraryStore = new LibraryFolderStore(settings);
    loginItem = new LoginItemManager();
    extensionOpener = new ExtensionOpener(settings);

    bubbleController = new BubbleWindowController({
      settings,
      libraryStore,
      extensionOpener,
      loginItem,
      onRecordRequested: () => handleRecordRequested(),
      onQuit: () => app.quit()
    });

    registerIpc();
    createTray();
    bubbleController.show();

    app.on('activate', () => {
      if (bubbleController) bubbleController.show();
    });
  });

  app.on('window-all-closed', (event) => {
    // Keep running in the tray — this mirrors the macOS app (menu-bar-only,
    // no Dock icon, LSUIElement-style background app).
    event.preventDefault();
  });

  app.on('before-quit', () => {
    if (bubbleController) bubbleController.destroy();
    if (tray) tray.destroy();
  });

  function registerIpc() {
    ipcMain.handle('bubble:get-state', () => buildBubbleState());

    ipcMain.on('bubble:devices', (_e, devices) => {
      bubbleController.updateDevices(devices || { cameras: [], microphones: [] });
    });

    ipcMain.on('bubble:context-menu', () => bubbleController.showContextMenu());
    ipcMain.on('bubble:resize', (_e, deltaSteps) => bubbleController.resizeBySteps(deltaSteps));
    ipcMain.on('bubble:hide', () => bubbleController.hide());
    ipcMain.on('bubble:open-library', () => bubbleController.openLibrary(true));
    ipcMain.on('bubble:toggle-record', () => handleRecordRequested());
  }

  function buildBubbleState() {
    return {
      settings: settings.getAll(),
      resolvedBorderColor: settings.resolvedBorderColor(),
      effectiveBorderWidth: settings.effectiveBorderWidth(),
      effectiveBubbleOpacity: settings.effectiveBubbleOpacity(),
      contentSize: settings.contentSize(),
      cornerRadius:
        settings.get('bubbleShape') === 'square' ? settings.cornerRadius(settings.contentSize()) : null,
      recording: bubbleController.recordingState
    };
  }

  function handleRecordRequested() {
    if (isRecordWindowOpen() && bubbleController.recordingState.isRecording) {
      // A recording is in progress — let the HUD's Stop button handle it;
      // just bring the window forward.
      openRecordWindow(recordDeps());
      return;
    }
    openRecordWindow(recordDeps());
  }

  function recordDeps() {
    return {
      libraryStore,
      settings,
      extensionOpener,
      bubbleController,
      onRecordingStateChange: (state) => bubbleController.updateRecordingState(state)
    };
  }

  function createTray() {
    const iconPath = path.join(__dirname, '..', 'assets', 'tray-icon.png');
    let image = nativeImage.createFromPath(iconPath);
    if (process.platform === 'win32' && !image.isEmpty()) {
      image = image.resize({ width: 16, height: 16 });
    }
    tray = new Tray(image);
    tray.setToolTip('MyPipCam');
    tray.on('click', () => {
      tray.popUpContextMenu(bubbleController.buildMenu({ includeShowHide: true }));
    });
    tray.on('right-click', () => {
      tray.popUpContextMenu(bubbleController.buildMenu({ includeShowHide: true }));
    });
    // Rebuild the menu just-in-time so device lists / recording state stay fresh
    // (mirrors StatusItemController's `menuWillOpen` refresh on macOS).
  }

  // Windows has no application menu bar for a tray-only app; keep default off.
  Menu.setApplicationMenu(null);
}
