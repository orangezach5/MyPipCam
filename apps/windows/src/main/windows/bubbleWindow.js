'use strict';

const path = require('path');
const { BrowserWindow, screen, Menu, app } = require('electron');
const { BORDER_PRESET_LABELS } = require('../lib/settingsStore');

// Extra room around the content square/rect so CSS drop-shadow isn't clipped.
const SHADOW_MARGIN = 40;

const SIZE_PRESETS = [
  { label: 'Small', value: 140 },
  { label: 'Medium', value: 220 },
  { label: 'Large', value: 300 },
  { label: 'X-Large', value: 380 }
];

/**
 * Owns the floating always-on-top camera bubble window — the Windows
 * analog of `CameraBubbleController.swift` + `CameraBubbleView.swift`.
 */
class BubbleWindowController {
  constructor({ settings, libraryStore, extensionOpener, loginItem, onRecordRequested, onQuit }) {
    this.settings = settings;
    this.libraryStore = libraryStore;
    this.extensionOpener = extensionOpener;
    this.loginItem = loginItem;
    this.onRecordRequested = onRecordRequested;
    this.onQuit = onQuit;

    this.win = null;
    this.devices = { cameras: [], microphones: [] };
    this.recordingState = { isRecording: false, elapsedSeconds: 0 };
  }

  get isVisible() {
    return !!this.win && !this.win.isDestroyed() && this.win.isVisible();
  }

  create() {
    if (this.win && !this.win.isDestroyed()) return this.win;

    const contentSize = this._contentSize();
    const winSize = {
      width: contentSize.width + SHADOW_MARGIN * 2,
      height: contentSize.height + SHADOW_MARGIN * 2
    };

    const savedPos = this.settings.get('bubblePosition');
    const bounds = this._boundsFor(winSize, savedPos);

    const win = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: true,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, '..', '..', 'renderer', 'bubble', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    });

    win.setAlwaysOnTop(true, 'screen-saver');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.setMenuBarVisibility(false);

    win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'bubble', 'index.html'));

    win.on('moved', () => {
      if (win.isDestroyed()) return;
      const [x, y] = win.getPosition();
      this.settings.set('bubblePosition', { x, y });
    });

    win.on('closed', () => {
      this.win = null;
    });

    this.win = win;
    this._bindSettingsSync();
    return win;
  }

  show() {
    this.create();
    this.win.show();
  }

  hide() {
    if (this.win && !this.win.isDestroyed()) this.win.hide();
  }

  toggle() {
    if (this.isVisible) this.hide();
    else this.show();
  }

  destroy() {
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
  }

  sendState() {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents.send('bubble:state', {
      settings: this.settings.getAll(),
      resolvedBorderColor: this.settings.resolvedBorderColor(),
      effectiveBorderWidth: this.settings.effectiveBorderWidth(),
      effectiveBubbleOpacity: this.settings.effectiveBubbleOpacity(),
      contentSize: this._contentSize(),
      cornerRadius:
        this.settings.get('bubbleShape') === 'square'
          ? this.settings.cornerRadius(this._contentSize())
          : null,
      recording: this.recordingState
    });
  }

  updateRecordingState(state) {
    this.recordingState = { ...this.recordingState, ...state };
    this.sendState();
  }

  updateDevices(devices) {
    this.devices = devices;
  }

  /** Re-applies size/position/appearance after a settings change. */
  applyGeometry() {
    if (!this.win || this.win.isDestroyed()) return;
    const contentSize = this._contentSize();
    const winSize = {
      width: contentSize.width + SHADOW_MARGIN * 2,
      height: contentSize.height + SHADOW_MARGIN * 2
    };
    const [curX, curY] = this.win.getPosition();
    const [curW, curH] = this.win.getSize();
    // Keep the bubble's center fixed while resizing.
    const centerX = curX + curW / 2;
    const centerY = curY + curH / 2;
    const nextX = Math.round(centerX - winSize.width / 2);
    const nextY = Math.round(centerY - winSize.height / 2);
    this.win.setBounds({ x: nextX, y: nextY, width: winSize.width, height: winSize.height });
    this.sendState();
  }

  resizeBySteps(deltaSteps) {
    if (this.settings.get('useWidescreen')) return; // widescreen size is derived from the screen
    const current = Number(this.settings.get('bubbleSize')) || 220;
    const next = Math.min(420, Math.max(100, current + deltaSteps * 12));
    this.settings.set('bubbleSize', Math.round(next));
    this.applyGeometry();
  }

  _bindSettingsSync() {
    const keys = [
      'borderPreset',
      'customBorderHex',
      'borderWidth',
      'showShadow',
      'mirrorCamera',
      'bubbleSize',
      'useWidescreen',
      'bubbleShape',
      'bubbleOpacity',
      'selectedCameraId'
    ];
    for (const key of keys) {
      this.settings.on(`change:${key}`, () => {
        if (key === 'bubbleSize' || key === 'useWidescreen' || key === 'bubbleShape') {
          this.applyGeometry();
        } else {
          this.sendState();
        }
      });
    }
  }

  _contentSize() {
    const display = this._activeDisplay();
    return this.settings.contentSize(display.workArea);
  }

  _activeDisplay() {
    if (this.win && !this.win.isDestroyed()) {
      return screen.getDisplayMatching(this.win.getBounds());
    }
    return screen.getPrimaryDisplay();
  }

  _boundsFor(winSize, savedPos) {
    const display = screen.getPrimaryDisplay();
    const work = display.workArea;
    if (savedPos && Number.isFinite(savedPos.x) && Number.isFinite(savedPos.y)) {
      return { x: savedPos.x, y: savedPos.y, width: winSize.width, height: winSize.height };
    }
    // Default: bottom-right, mirroring the mac app's initial placement.
    const x = work.x + work.width - winSize.width - 24;
    const y = work.y + work.height - winSize.height - 24;
    return { x, y, width: winSize.width, height: winSize.height };
  }

  // --- Context menu (right-click on the bubble) --------------------------

  showContextMenu() {
    const menu = this.buildMenu({ includeShowHide: false });
    menu.popup({ window: this.win });
  }

  /** Shared menu builder — used for both the bubble's right-click menu and the tray menu. */
  buildMenu({ includeShowHide = true } = {}) {
    const s = this.settings;
    const template = [];

    if (includeShowHide) {
      template.push({
        label: this.isVisible ? 'Hide Bubble' : 'Show Bubble',
        click: () => this.toggle()
      });
      template.push({ type: 'separator' });
    }

    template.push({
      label: this.recordingState.isRecording
        ? `Stop Recording (${this._formatElapsed()})`
        : 'Record…',
      click: () => this.onRecordRequested()
    });

    template.push({ type: 'separator' });

    template.push({
      label: 'Camera',
      submenu:
        this.devices.cameras.length === 0
          ? [{ label: 'No cameras found', enabled: false }]
          : this.devices.cameras.map((d) => ({
              label: d.label || 'Camera',
              type: 'radio',
              checked: d.id === s.get('selectedCameraId'),
              click: () => s.set('selectedCameraId', d.id)
            }))
    });

    template.push({
      label: 'Microphone',
      submenu:
        this.devices.microphones.length === 0
          ? [{ label: 'No microphones found', enabled: false }]
          : this.devices.microphones.map((d) => ({
              label: d.label || 'Microphone',
              type: 'radio',
              checked: d.id === s.get('selectedMicrophoneId'),
              click: () => s.set('selectedMicrophoneId', d.id)
            }))
    });

    template.push({
      label: 'Mirror Camera',
      type: 'checkbox',
      checked: !!s.get('mirrorCamera'),
      click: (item) => s.set('mirrorCamera', item.checked)
    });

    template.push({ type: 'separator' });

    template.push({
      label: 'Shape',
      submenu: [
        {
          label: 'Circle',
          type: 'radio',
          checked: s.get('bubbleShape') === 'circle' && !s.get('useWidescreen'),
          click: () => s.setMany({ bubbleShape: 'circle', useWidescreen: false })
        },
        {
          label: 'Square',
          type: 'radio',
          checked: s.get('bubbleShape') === 'square' && !s.get('useWidescreen'),
          click: () => s.setMany({ bubbleShape: 'square', useWidescreen: false })
        },
        {
          label: 'Widescreen 16:9',
          type: 'radio',
          checked: !!s.get('useWidescreen'),
          click: () => s.applyWidescreen()
        }
      ]
    });

    template.push({
      label: 'Size',
      submenu: SIZE_PRESETS.map((preset) => ({
        label: preset.label,
        type: 'radio',
        checked: !s.get('useWidescreen') && Number(s.get('bubbleSize')) === preset.value,
        click: () => s.applySquareSize(preset.value)
      }))
    });

    template.push({
      label: 'Border Color',
      submenu: [
        ...Object.keys(BORDER_PRESET_LABELS)
          .filter((key) => key !== 'custom')
          .map((key) => ({
            label: BORDER_PRESET_LABELS[key],
            type: 'radio',
            checked: s.get('borderPreset') === key,
            click: () => s.applyPreset(key)
          })),
        { type: 'separator' },
        {
          label: 'Custom Hex…',
          type: 'radio',
          checked: s.get('borderPreset') === 'custom',
          click: () => this._promptCustomHex()
        }
      ]
    });

    template.push({
      label: 'Shadow',
      type: 'checkbox',
      checked: !!s.get('showShadow'),
      click: (item) => s.set('showShadow', item.checked)
    });

    template.push({ type: 'separator' });

    template.push({
      label: 'Open Recording Library',
      click: () => this.openLibrary(true)
    });
    template.push({
      label: 'Choose Recording Library…',
      click: () => this.chooseLibrary()
    });
    template.push({
      label: 'Reveal Library in Explorer',
      enabled: this.libraryStore.hasLibrary,
      click: () => this.libraryStore.revealLibraryInExplorer()
    });

    template.push({ type: 'separator' });

    template.push({
      label: 'Open in Chrome…',
      click: () => this.extensionOpener.openRecordingLibrary(this.settings.get('chromeExtensionId') || undefined)
    });
    template.push({
      label: 'Set Extension ID…',
      click: () => this.extensionOpener.promptForExtensionId({ reason: 'manual', thenOpen: true, parentWindow: this.win })
    });
    template.push({
      label: 'Install Chrome Extension…',
      click: () => this.extensionOpener.showInstallChromeExtensionHelp()
    });

    template.push({ type: 'separator' });

    template.push({
      label: 'Open at Login',
      type: 'checkbox',
      checked: this.loginItem.isEnabled,
      click: (item) => this.loginItem.setEnabled(item.checked)
    });

    template.push({ type: 'separator' });
    template.push({ label: 'Quit MyPipCam', click: () => this.onQuit() });

    return Menu.buildFromTemplate(template);
  }

  async _promptCustomHex() {
    const { promptForText } = require('./promptWindow');
    const result = await promptForText({
      parentWindow: this.win,
      title: 'Custom Border Color',
      detail: 'Enter a hex color (e.g. #59ADFA).',
      placeholder: '#RRGGBB',
      defaultValue: this.settings.get('customBorderHex') || '#FFFFFF',
      buttons: ['Apply', 'Cancel']
    });
    if (result && result.button === 'Apply') {
      const ok = this.settings.applyCustomHex(result.value);
      if (!ok) {
        const { dialog } = require('electron');
        dialog.showErrorBox('Invalid Color', `"${result.value}" is not a valid hex color.`);
      }
    }
  }

  async openLibrary(chooseIfNeeded) {
    const { openLibraryWindow } = require('./libraryWindow');
    if (!this.libraryStore.hasLibrary && chooseIfNeeded) {
      const chose = this.libraryStore.ensureDefaultLibrary() || (await this.libraryStore.chooseFolder(this.win));
      if (!chose) return;
    }
    openLibraryWindow({ libraryStore: this.libraryStore, extensionOpener: this.extensionOpener, settings: this.settings });
  }

  async chooseLibrary() {
    const chose = await this.libraryStore.chooseFolder(this.win);
    if (chose) await this.openLibrary(false);
  }

  _formatElapsed() {
    const total = Math.max(0, Math.round(this.recordingState.elapsedSeconds || 0));
    const m = Math.floor(total / 60);
    const sec = total % 60;
    return `${m}:${String(sec).padStart(2, '0')}`;
  }
}

module.exports = { BubbleWindowController, SIZE_PRESETS };
