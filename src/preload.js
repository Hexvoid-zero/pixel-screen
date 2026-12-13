'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('companion', {
  // inbound events
  onCursor: (cb) => ipcRenderer.on('cursor', (_e, d) => cb(d)),
  onType: (cb) => ipcRenderer.on('type', () => cb()),
  onScroll: (cb) => ipcRenderer.on('scroll', (_e, d) => cb(d)),
  onStretch: (cb) => ipcRenderer.on('stretch', () => cb()),
  onConfig: (cb) => ipcRenderer.on('config', (_e, c) => cb(c)),
  onAgent: (cb) => ipcRenderer.on('agent', (_e, d) => cb(d)),
  onPomodoro: (cb) => ipcRenderer.on('pomodoro', (_e, d) => cb(d)),
  onReminder: (cb) => ipcRenderer.on('reminder', (_e, d) => cb(d)),
  onAnnounce: (cb) => ipcRenderer.on('announce', (_e, d) => cb(d)),
  onPerch: (cb) => ipcRenderer.on('perch', (_e, d) => cb(d)),
  onMuelleAct: (cb) => ipcRenderer.on('muelle-act', (_e, d) => cb(d)),
  requestConfig: () => ipcRenderer.send('request-config'),

  // drag (renderer-driven window move)
  dragStart: () => ipcRenderer.send('drag-start'),
  dragMove: (dx, dy) => ipcRenderer.send('drag-move', { dx, dy }),
  dragEnd: () => ipcRenderer.send('drag-end'),
  resizeWindow: (w, h) => ipcRenderer.send('resize-window', { w, h }),
  showContextMenu: () => ipcRenderer.send('show-context-menu'),
  togglePomodoro: () => ipcRenderer.send('pomodoro-toggle')
});
