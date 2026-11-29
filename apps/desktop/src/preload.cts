// Sandboxed preload. CommonJS because sandboxed preloads cannot be ES modules.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');

contextBridge.exposeInMainWorld('fd', {
  getConnection: (): Promise<unknown> => ipcRenderer.invoke('fd:connection'),
});
