'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { dialog, shell } = require('electron');

const MARKER_FILE_NAME = '.mypipcam-library';
const RECORDINGS_DIR_NAME = 'recordings';
const MARKER_VERSION = 1;
const SUGGESTED_FOLDER_NAME = 'MyPipCam';

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

class LibraryFolderError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Reads/writes the on-disk recording library shared with the Chrome
 * extension and the macOS app:
 *
 *   <LibraryRoot>/
 *     .mypipcam-library
 *     recordings/<uuid>/{meta.json, video.webm|mp4, thumb.jpg?, transcript.json?}
 *
 * This is the Windows analog of `LibraryFolderStore.swift`. There is no
 * macOS-style security-scoped bookmark on Windows — we just persist the
 * absolute folder path in settings.json.
 */
class LibraryFolderStore {
  constructor(settingsStore) {
    this.settings = settingsStore;
  }

  get folderPath() {
    return this.settings.get('libraryFolderPath') || '';
  }

  get hasLibrary() {
    const p = this.folderPath;
    return !!p && fs.existsSync(p);
  }

  static isSafeRecordingId(id) {
    const trimmed = String(id || '').trim();
    if (trimmed.length !== 36) return false;
    if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) return false;
    return UUID_RE.test(trimmed);
  }

  static recordingFolder(root, id) {
    if (!LibraryFolderStore.isSafeRecordingId(id)) {
      throw new LibraryFolderError('recordingNotFound', `Recording "${id}" was not found on disk.`);
    }
    return path.join(root, RECORDINGS_DIR_NAME, id);
  }

  suggestedLibraryDir() {
    // Windows analog of ~/Movies/MyPipCam.
    const videos = path.join(os.homedir(), 'Videos');
    return path.join(videos, SUGGESTED_FOLDER_NAME);
  }

  ensureLibraryStructure(root) {
    fs.mkdirSync(path.join(root, RECORDINGS_DIR_NAME), { recursive: true });
    const marker = path.join(root, MARKER_FILE_NAME);
    if (!fs.existsSync(marker)) {
      fs.writeFileSync(marker, JSON.stringify({ version: MARKER_VERSION }, null, 2), 'utf8');
    } else {
      try {
        const json = JSON.parse(fs.readFileSync(marker, 'utf8'));
        if (typeof json.version === 'number' && json.version !== MARKER_VERSION) {
          throw new LibraryFolderError('invalidLibrary', 'That folder is not a valid MyPipCam library.');
        }
      } catch (err) {
        if (err instanceof LibraryFolderError) throw err;
        // Unparseable marker — leave as-is (best effort), matches Swift's lenient accept.
      }
    }
  }

  ensureDefaultLibrary() {
    if (this.hasLibrary) return true;
    try {
      const dir = this.suggestedLibraryDir();
      fs.mkdirSync(dir, { recursive: true });
      this.ensureLibraryStructure(dir);
      this.settings.set('libraryFolderPath', dir);
      return true;
    } catch (err) {
      console.error('[libraryFolderStore] ensureDefaultLibrary failed', err);
      return false;
    }
  }

  /** Shows a native folder picker; returns true if a folder was adopted. */
  async chooseFolder(parentWindow) {
    const result = await dialog.showOpenDialog(parentWindow || null, {
      title: 'Choose Recording Library Folder',
      message: 'Choose the shared MyPipCam recording library folder (same path as in Chrome).',
      defaultPath: this.suggestedLibraryDir(),
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths || !result.filePaths.length) return false;
    const dir = result.filePaths[0];
    try {
      this.ensureLibraryStructure(dir);
      this.settings.set('libraryFolderPath', dir);
      return true;
    } catch (err) {
      dialog.showErrorBox('Library Folder', err.message || String(err));
      return false;
    }
  }

  clearFolder() {
    this.settings.set('libraryFolderPath', '');
  }

  scanRecordings() {
    const root = this.folderPath;
    if (!root || !fs.existsSync(root)) return [];
    const recordingsDir = path.join(root, RECORDINGS_DIR_NAME);
    if (!fs.existsSync(recordingsDir)) return [];

    const entries = fs.readdirSync(recordingsDir, { withFileTypes: true });
    const items = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!LibraryFolderStore.isSafeRecordingId(entry.name)) continue;
      const dir = path.join(recordingsDir, entry.name);
      const metaPath = path.join(dir, 'meta.json');
      if (!fs.existsSync(metaPath)) continue;

      let meta;
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      } catch {
        continue;
      }

      const video = this._findVideo(dir);
      if (!video) continue;

      const id = LibraryFolderStore.isSafeRecordingId(meta.id) ? meta.id : entry.name;
      let title = String(meta.title || 'Recording').trim();
      if (!title) title = 'Recording';
      title = title.slice(0, 200);

      const thumb = path.join(dir, 'thumb.jpg');
      const transcript = path.join(dir, 'transcript.json');

      items.push({
        id,
        title,
        createdAt: Number(meta.createdAt) || 0,
        durationMs: Number(meta.durationMs) || 0,
        mimeType: meta.mimeType || 'video/webm',
        sizeBytes: Number(meta.sizeBytes) || 0,
        source: meta.source || null,
        folderPath: dir,
        videoPath: video,
        thumbPath: fs.existsSync(thumb) ? thumb : null,
        transcriptPath: fs.existsSync(transcript) ? transcript : null
      });
    }

    items.sort((a, b) => b.createdAt - a.createdAt);
    return items;
  }

  _findVideo(dir) {
    const webm = path.join(dir, 'video.webm');
    const mp4 = path.join(dir, 'video.mp4');
    if (fs.existsSync(webm)) return webm;
    if (fs.existsSync(mp4)) return mp4;
    return null;
  }

  /**
   * Moves a finished temp recording file into `recordings/<uuid>/` with a
   * Chrome-extension-compatible meta.json. `tempPath`'s extension decides
   * whether it lands as video.webm or video.mp4.
   */
  saveNewRecording({ tempPath, durationMs, title, mimeType, createdAt }) {
    if (!this.hasLibrary && !this.ensureDefaultLibrary()) {
      throw new LibraryFolderError('noFolderSelected', 'No recording library folder is set.');
    }

    const root = this.folderPath;
    this.ensureLibraryStructure(root);

    const id = crypto.randomUUID();
    const created = createdAt || Date.now();
    const stat = fs.statSync(tempPath);
    const sizeBytes = stat.size;

    const folder = LibraryFolderStore.recordingFolder(root, id);
    fs.mkdirSync(folder, { recursive: true });

    const ext = mimeType && mimeType.includes('mp4') ? 'mp4' : 'webm';
    const dest = path.join(folder, `video.${ext}`);
    fs.renameSync(tempPath, dest);

    const meta = {
      id,
      title,
      createdAt: created,
      durationMs,
      mimeType: mimeType || (ext === 'mp4' ? 'video/mp4' : 'video/webm'),
      sizeBytes,
      source: 'windows-desktop'
    };
    fs.writeFileSync(path.join(folder, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

    return { ...meta, folderPath: folder, videoPath: dest };
  }

  renameRecording(id, title) {
    const trimmed = String(title || '').trim();
    if (!trimmed) return;
    if (!LibraryFolderStore.isSafeRecordingId(id)) {
      throw new LibraryFolderError('recordingNotFound', `Recording "${id}" was not found on disk.`);
    }
    const root = this.folderPath;
    const folder = LibraryFolderStore.recordingFolder(root, id);
    const metaPath = path.join(folder, 'meta.json');
    if (!fs.existsSync(metaPath)) {
      throw new LibraryFolderError('recordingNotFound', `Recording "${id}" was not found on disk.`);
    }
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.title = trimmed;
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
  }

  deleteRecording(id) {
    if (!LibraryFolderStore.isSafeRecordingId(id)) {
      throw new LibraryFolderError('recordingNotFound', `Recording "${id}" was not found on disk.`);
    }
    const root = this.folderPath;
    const folder = LibraryFolderStore.recordingFolder(root, id);
    if (!fs.existsSync(folder)) {
      throw new LibraryFolderError('recordingNotFound', `Recording "${id}" was not found on disk.`);
    }
    fs.rmSync(folder, { recursive: true, force: true });
  }

  revealLibraryInExplorer() {
    if (!this.hasLibrary) return;
    shell.openPath(this.folderPath);
  }

  revealRecordingInExplorer(id) {
    if (!LibraryFolderStore.isSafeRecordingId(id)) return;
    const root = this.folderPath;
    const folder = LibraryFolderStore.recordingFolder(root, id);
    const video = this._findVideo(folder);
    shell.showItemInFolder(video || folder);
  }
}

module.exports = { LibraryFolderStore, LibraryFolderError };
