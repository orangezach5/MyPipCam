'use strict';

const { app } = require('electron');

/**
 * Thin wrapper around Electron's login-item API — the Windows analog of
 * `LoginItemManager.swift` (which uses `SMAppService` on macOS). Windows has
 * no "needs approval" concept, so that half of the Swift version doesn't
 * apply here.
 */
class LoginItemManager {
  refresh() {
    const settings = app.getLoginItemSettings();
    return { isEnabled: !!settings.openAtLogin, needsApproval: false };
  }

  get isEnabled() {
    return this.refresh().isEnabled;
  }

  setEnabled(enabled) {
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      // Launch minimized to tray — the bubble/tray restore themselves from
      // saved settings on startup.
      args: enabled ? ['--hidden'] : []
    });
    return this.refresh();
  }

  toggle() {
    return this.setEnabled(!this.isEnabled);
  }
}

module.exports = { LoginItemManager };
