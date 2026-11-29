// Sandboxed preload. CommonJS because sandboxed preloads cannot be ES modules.
const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron');

contextBridge.exposeInMainWorld('fd', {
  getConnection: (): Promise<unknown> => ipcRenderer.invoke('fd:connection'),
  pickFolder: (): Promise<unknown> => ipcRenderer.invoke('fd:pick-folder'),
  onNextFlight: (listener: () => void): (() => void) => {
    const handler = () => listener();
    ipcRenderer.on('fd:next-flight', handler);
    return () => ipcRenderer.off('fd:next-flight', handler);
  },
});
