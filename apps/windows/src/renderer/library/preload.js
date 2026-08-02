'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('libraryApi', {
  list: () => ipcRenderer.invoke('library:list'),
  rename: (id, title) => ipcRenderer.invoke('library:rename', { id, title }),
  remove: (id) => ipcRenderer.invoke('library:delete', { id }),
  reveal: (id) => ipcRenderer.invoke('library:reveal', { id }),
  revealRoot: () => ipcRenderer.invoke('library:reveal-root'),
  chooseFolder: () => ipcRenderer.invoke('library:choose-folder'),
  getFolder: () => ipcRenderer.invoke('library:get-folder'),
  openInChrome: () => ipcRenderer.invoke('library:open-in-chrome'),
  videoUrl: (id) => ipcRenderer.invoke('library:video-url', { id }),
  onRefresh: (callback) => ipcRenderer.on('library:refresh', callback)
});
