'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { EventEmitter } = require('events');

/**
 * Simple JSON-file-backed settings store — the Windows analog of the macOS
 * app's `BubbleSettings` (`@AppStorage` / UserDefaults). Keys deliberately
 * mirror the Swift property names so the two apps stay easy to compare.
 */
const DEFAULTS = {
  borderPreset: 'white', // transparent | white | softGray | black | loomCoral | sky | mint | gold | custom
  customBorderHex: '#FFFFFF',
  borderWidth: 4, // 1..12, ignored when preset === 'transparent'
  showShadow: true,
  mirrorCamera: true,
  bubbleSize: 220, // px, square/circle side length
  useWidescreen: false, // 16:9 mode at ~80% of the screen
  bubbleShape: 'circle', // circle | square
  bubbleOpacity: 1.0, // 0.3..1.0
  chromeExtensionId: '', // override for "Open in Chrome…"
  chromeExtensionDistPath: '', // override for "Install Chrome Extension…"
  libraryFolderPath: '', // shared recording library folder (absolute path)
  selectedCameraId: '',
  selectedMicrophoneId: '',
  bubblePosition: null, // { x, y } — remembered window position
  launchAtLogin: false,
  hasShownLibraryExtensionTip: false
};

const BORDER_PRESETS = {
  transparent: null,
  white: '#FFFFFF',
  softGray: '#D9DEE6',
  black: '#14161C',
  loomCoral: '#FA5959',
  sky: '#59ADFA',
  mint: '#59D1AD',
  gold: '#F2C24D',
  custom: null
};

const BORDER_PRESET_LABELS = {
  transparent: 'Transparent',
  white: 'White',
  softGray: 'Soft Gray',
  black: 'Black',
  loomCoral: 'Coral',
  sky: 'Sky',
  mint: 'Mint',
  gold: 'Gold',
  custom: 'Custom Hex'
};

const WIDESCREEN_SCREEN_FRACTION = 0.8;
const WIDESCREEN_ASPECT = 16 / 9;
const SQUARE_CORNER_FRACTION = 0.14;

class SettingsStore extends EventEmitter {
  constructor() {
    super();
    this.filePath = path.join(app.getPath('userData'), 'settings.json');
    this.data = { ...DEFAULTS, ...this._load() };
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error('[settingsStore] failed to save', err);
    }
  }

  get(key) {
    return this.data[key];
  }

  getAll() {
    return { ...this.data };
  }

  set(key, value) {
    this.data[key] = value;
    this._save();
    this.emit('change', key, value);
    this.emit(`change:${key}`, value);
  }

  setMany(patch) {
    Object.assign(this.data, patch);
    this._save();
    for (const key of Object.keys(patch)) {
      this.emit('change', key, this.data[key]);
      this.emit(`change:${key}`, this.data[key]);
    }
  }

  // --- Derived / computed helpers (mirrors BubbleSettings computed props) ---

  resolvedBorderColor() {
    const preset = this.data.borderPreset;
    if (preset === 'transparent') return null;
    if (preset === 'custom') return this.data.customBorderHex || '#FFFFFF';
    return BORDER_PRESETS[preset] || '#FFFFFF';
  }

  effectiveBorderWidth() {
    if (this.data.borderPreset === 'transparent') return 0;
    return Math.min(12, Math.max(1, Number(this.data.borderWidth) || 4));
  }

  effectiveBubbleOpacity() {
    return Math.min(1, Math.max(0.3, Number(this.data.bubbleOpacity) || 1));
  }

  contentSize(screenWorkArea) {
    if (this.data.useWidescreen) {
      return SettingsStore.widescreenContentSize(screenWorkArea);
    }
    const side = Math.round(Number(this.data.bubbleSize) || 220);
    return { width: side, height: side };
  }

  static widescreenContentSize(workArea) {
    const area = workArea || { width: 1440, height: 900 };
    const maxWidth = area.width * WIDESCREEN_SCREEN_FRACTION;
    const maxHeight = area.height * WIDESCREEN_SCREEN_FRACTION;
    if (maxWidth / maxHeight > WIDESCREEN_ASPECT) {
      const height = maxHeight;
      return { width: Math.round(height * WIDESCREEN_ASPECT), height: Math.round(height) };
    }
    const width = maxWidth;
    return { width: Math.round(width), height: Math.round(width / WIDESCREEN_ASPECT) };
  }

  cornerRadius(contentSize) {
    return Math.round(Math.min(contentSize.width, contentSize.height) * SQUARE_CORNER_FRACTION);
  }

  applyPreset(preset) {
    const patch = { borderPreset: preset };
    if (BORDER_PRESETS[preset]) {
      patch.customBorderHex = BORDER_PRESETS[preset];
    }
    this.setMany(patch);
  }

  applyCustomHex(hex) {
    const normalized = SettingsStore.normalizeHex(hex);
    if (!normalized) return false;
    this.setMany({ customBorderHex: normalized, borderPreset: 'custom' });
    return true;
  }

  applySquareSize(size) {
    this.setMany({ useWidescreen: false, bubbleSize: size });
  }

  applyWidescreen() {
    this.setMany({ bubbleShape: 'square', useWidescreen: true });
  }

  static normalizeHex(hex) {
    let cleaned = String(hex || '').trim().toUpperCase();
    if (cleaned.startsWith('#')) cleaned = cleaned.slice(1);
    if (!/^[0-9A-F]{6}([0-9A-F]{2})?$/.test(cleaned)) return null;
    return `#${cleaned}`;
  }
}

module.exports = {
  SettingsStore,
  DEFAULTS,
  BORDER_PRESETS,
  BORDER_PRESET_LABELS
};
