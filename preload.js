'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  platform:       process.platform,

  start:          (opts)     => ipcRenderer.invoke('ka:start', opts),
  stop:           ()         => ipcRenderer.invoke('ka:stop'),
  updateInterval: (interval) => ipcRenderer.invoke('ka:update-interval', interval),

  minimize:       () => ipcRenderer.send('window:minimize'),
  close:          () => ipcRenderer.send('window:close'),
  setTheme:       (theme) => ipcRenderer.send('window:set-theme', theme),

  onTick: (cb) => {
    ipcRenderer.on('ka:tick', (_e, ts) => cb(ts));
  },
  offTick: () => {
    ipcRenderer.removeAllListeners('ka:tick');
  },
});
