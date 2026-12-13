'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  characters: () => ipcRenderer.invoke('get-characters'),
  close: () => ipcRenderer.send('close-settings'),
  getTimer: () => ipcRenderer.invoke('get-timer'),
  toggleTimer: () => ipcRenderer.send('pomodoro-toggle'),
  onTimer: (cb) => ipcRenderer.on('pomodoro', (_e, data) => cb(data)),
  get: () => ipcRenderer.invoke('get-config'),
  set: (patch) => ipcRenderer.send('set-config', patch),
  resetPosition: () => ipcRenderer.send('reset-position'),
  hideMascot: () => ipcRenderer.send('hide-mascot'),
  onConfig: (cb) => ipcRenderer.on('config', (_e, c) => cb(c))
});
