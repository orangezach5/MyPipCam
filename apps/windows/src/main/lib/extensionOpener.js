'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { shell, dialog } = require('electron');

const DEFAULT_EXTENSION_ID = 'akpchobfndfddajiihkkdpnihihdicjc';
const LIBRARY_PATH = 'src/library/index.html';
const EXTENSION_DISPLAY_NAME = 'MyPipCam';
const EXTENSION_ID_RE = /^[a-p]{32}$/;

/**
 * Opens the Chrome extension's Library/editor and helps install the
 * unpacked extension — the Windows analog of `ExtensionLibraryOpener.swift`.
 */
class ExtensionOpener {
  constructor(settingsStore) {
    this.settings = settingsStore;
  }

  static sanitizeId(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z]/g, '');
  }

  static isValidId(id) {
    return EXTENSION_ID_RE.test(ExtensionOpener.sanitizeId(id));
  }

  libraryUrl(extensionId) {
    const id = ExtensionOpener.sanitizeId(extensionId);
    if (!ExtensionOpener.isValidId(id)) return null;
    return `chrome-extension://${id}/${LIBRARY_PATH}`;
  }

  /** override -> auto-detected install -> stable packed-manifest-key default */
  resolveExtensionId(preferred) {
    const trimmedPreferred = ExtensionOpener.sanitizeId(preferred);
    if (trimmedPreferred && ExtensionOpener.isValidId(trimmedPreferred)) return trimmedPreferred;

    const stored = ExtensionOpener.sanitizeId(this.settings.get('chromeExtensionId'));
    if (stored && ExtensionOpener.isValidId(stored)) return stored;

    const detected = this.detectInstalledExtensionId();
    if (detected) return detected;

    return DEFAULT_EXTENSION_ID;
  }

  openRecordingLibrary(extensionId) {
    const id = this.resolveExtensionId(extensionId);
    const url = this.libraryUrl(id);
    if (!url) {
      this.promptForExtensionId({ reason: 'invalidOrMissing', thenOpen: true });
      return;
    }
    this._openInChromiumBrowser(url);

    if (!this.settings.get('hasShownLibraryExtensionTip')) {
      this.settings.set('hasShownLibraryExtensionTip', true);
      dialog.showMessageBox({
        type: 'info',
        title: 'Opened Recording Library',
        message: 'Opened MyPipCam Library in your browser.',
        detail:
          `${url}\n\n` +
          'If the page shows "extension not found", your install may use a different ' +
          'extension ID (common for unpacked loads). Use Set Extension ID… and paste the ' +
          'ID from chrome://extensions.'
      });
    }
  }

  /** Modal prompt to paste an extension ID from chrome://extensions. */
  async promptForExtensionId({ reason = 'manual', thenOpen = true, parentWindow } = {}) {
    // Electron has no native text-input dialog, so this is handled by a
    // small renderer window (see windows/promptWindow.js) that resolves
    // with the typed value; falls back to null if canceled.
    const { promptForText } = require('../windows/promptWindow');
    const detected = this.detectInstalledExtensionId();
    const current = this.settings.get('chromeExtensionId') || detected || DEFAULT_EXTENSION_ID;

    const messages = {
      manual: {
        title: 'Set Chrome Extension ID',
        detail:
          'If Open Recording Library shows a blank/error page, your unpacked extension ID ' +
          'may differ from the default.\n\n1. Open chrome://extensions\n2. Enable Developer mode\n' +
          '3. Under MyPipCam, copy the ID (32 letters)\n4. Paste it below'
      },
      invalidOrMissing: {
        title: 'Extension ID Needed',
        detail: 'Paste your MyPipCam extension ID from chrome://extensions (Developer mode → copy ID).'
      },
      pageDidNotLoad: {
        title: 'Library Didn\u2019t Load?',
        detail:
          'Your Chrome extension may be installed under a different ID (common if it was ' +
          'loaded unpacked before the stable key was added).\n\nPaste the ID from chrome://extensions.'
      }
    };
    const copy = messages[reason] || messages.manual;

    const result = await promptForText({
      parentWindow,
      title: copy.title,
      detail: copy.detail,
      placeholder: `e.g. ${DEFAULT_EXTENSION_ID}`,
      defaultValue: current,
      buttons: ['Save & Open Library', 'Cancel', 'Use Default ID']
    });

    if (!result) return;
    if (result.button === 'Use Default ID') {
      this.settings.set('chromeExtensionId', '');
      if (thenOpen) this.openRecordingLibrary(DEFAULT_EXTENSION_ID);
      return;
    }
    if (result.button !== 'Save & Open Library') return;

    const id = ExtensionOpener.sanitizeId(result.value);
    if (!ExtensionOpener.isValidId(id)) {
      dialog.showErrorBox(
        'Invalid Extension ID',
        `"${result.value}" doesn't look like a Chrome extension ID.\n\n` +
          'IDs are 32 lowercase letters (a\u2013p), shown under the extension on chrome://extensions ' +
          'when Developer mode is on.'
      );
      return;
    }
    this.settings.set('chromeExtensionId', id);
    if (thenOpen) this.openRecordingLibrary(id);
  }

  async showInstallChromeExtensionHelp() {
    this._openChromeExtensionsPage();
    const dist = this.resolveExtensionDistDirectory();
    if (dist) shell.showItemInFolder(dist);

    const detected = this.detectInstalledExtensionId();
    const idLine = detected
      ? `Detected installed ID: ${detected}`
      : `Default (manifest key) ID: ${DEFAULT_EXTENSION_ID}`;

    const response = await dialog.showMessageBox({
      type: 'info',
      title: 'Install MyPipCam Chrome Extension',
      message: 'The Chrome extension records clips and can share them via a local library folder with this app.',
      detail:
        '1. Build once: cd apps/extension && npm run build\n' +
        '2. Chrome opens chrome://extensions — enable Developer mode\n' +
        '3. Click "Load unpacked" and select the revealed dist folder\n' +
        '   (...\\MyPipCam\\apps\\extension\\dist)\n' +
        '4. In both apps, choose the same folder (e.g. Videos\\MyPipCam)\n\n' +
        `${idLine}\nLibrary path: ${LIBRARY_PATH}\n` +
        `Example URL: chrome-extension://${detected || DEFAULT_EXTENSION_ID}/${LIBRARY_PATH}`,
      buttons: ['OK', 'Set Extension ID…'],
      defaultId: 0
    });
    if (response.response === 1) {
      await this.promptForExtensionId({ reason: 'manual', thenOpen: true });
    }
  }

  // --- Detection -----------------------------------------------------

  /** Scans Chromium-family profile Extensions folders for a manifest named MyPipCam. */
  detectInstalledExtensionId() {
    if (process.platform !== 'win32' && process.env.MYPIPCAM_FORCE_WIN_PATHS !== '1') {
      // Detection paths below are Windows-specific (%LOCALAPPDATA%); skip
      // cleanly on other platforms (e.g. when smoke-testing in CI/dev).
    }

    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

    const roots = [
      path.join(localAppData, 'Google', 'Chrome', 'User Data'),
      path.join(localAppData, 'Google', 'Chrome Beta', 'User Data'),
      path.join(localAppData, 'Google', 'Chrome SxS', 'User Data'), // Canary
      path.join(localAppData, 'Chromium', 'User Data'),
      path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data'),
      path.join(localAppData, 'Microsoft', 'Edge', 'User Data'),
      path.join(localAppData, 'Vivaldi', 'User Data')
    ];

    const found = [];
    for (const root of roots) {
      let profiles;
      try {
        profiles = fs.readdirSync(root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const profile of profiles) {
        if (!profile.isDirectory()) continue;
        const extensionsDir = path.join(root, profile.name, 'Extensions');
        let ids;
        try {
          ids = fs.readdirSync(extensionsDir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const idDir of ids) {
          if (!idDir.isDirectory()) continue;
          const candidateId = idDir.name.toLowerCase();
          if (!EXTENSION_ID_RE.test(candidateId)) continue;
          if (this._extensionDirMatches(path.join(extensionsDir, idDir.name))) {
            found.push(candidateId);
          }
        }
      }
    }

    if (found.includes(DEFAULT_EXTENSION_ID)) return DEFAULT_EXTENSION_ID;
    return found[0] || null;
  }

  _extensionDirMatches(idDir) {
    let versions;
    try {
      versions = fs.readdirSync(idDir, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const version of versions) {
      const manifestPath = path.join(idDir, version.name, 'manifest.json');
      try {
        const json = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (typeof json.name === 'string' && json.name.toLowerCase() === EXTENSION_DISPLAY_NAME.toLowerCase()) {
          return true;
        }
      } catch {
        continue;
      }
    }
    return false;
  }

  // --- Browser launching ----------------------------------------------

  _candidateBrowserExecutables() {
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(pf, 'Vivaldi', 'Application', 'vivaldi.exe'),
      path.join(localAppData, 'Vivaldi', 'Application', 'vivaldi.exe')
    ];
  }

  _openInChromiumBrowser(url) {
    for (const exe of this._candidateBrowserExecutables()) {
      if (fs.existsSync(exe)) {
        try {
          spawn(exe, [url], { detached: true, stdio: 'ignore' }).unref();
          return;
        } catch {
          // try the next candidate
        }
      }
    }
    // Last resort — OS default handler (works for chrome:// on some setups,
    // not guaranteed for chrome-extension://).
    shell.openExternal(url).catch(() => {});
  }

  _openChromeExtensionsPage() {
    this._openInChromiumBrowser('chrome://extensions');
  }

  // --- dist folder ------------------------------------------------------

  /** Best-effort path to the unpacked extension build output in this monorepo. */
  resolveExtensionDistDirectory() {
    const override = this.settings.get('chromeExtensionDistPath');
    const candidates = [];
    if (override && override.trim()) candidates.push(override.trim());

    const home = os.homedir();
    candidates.push(
      path.join(home, 'Projects', 'MyPipCam', 'apps', 'extension', 'dist'),
      path.join(home, 'Documents', 'MyPipCam', 'apps', 'extension', 'dist'),
      path.join(home, 'source', 'MyPipCam', 'apps', 'extension', 'dist'),
      path.join(home, 'code', 'MyPipCam', 'apps', 'extension', 'dist')
    );

    // Walk up from this app's install directory (useful for an in-repo dev run).
    let dir = __dirname;
    for (let i = 0; i < 12; i++) {
      dir = path.dirname(dir);
      candidates.push(path.join(dir, 'apps', 'extension', 'dist'));
      if (path.parse(dir).root === dir) break;
    }

    for (const candidate of candidates) {
      try {
        if (fs.statSync(candidate).isDirectory()) return candidate;
      } catch {
        continue;
      }
    }
    return null;
  }
}

module.exports = { ExtensionOpener, DEFAULT_EXTENSION_ID, LIBRARY_PATH };
