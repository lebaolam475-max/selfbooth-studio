const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('selfboothDesktop', {
  getConfig: () => ipcRenderer.invoke('desktop:get-config'),
  saveConfigAndLaunch: (config) => ipcRenderer.invoke('desktop:save-and-launch', config),
  testServerConnection: (serverUrl) => ipcRenderer.invoke('desktop:test-server', serverUrl),
  getAppInfo: () => ipcRenderer.invoke('desktop:get-app-info'),
  quitApp: () => ipcRenderer.invoke('desktop:quit'),
  onStatusUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('desktop:status', listener);
    return () => ipcRenderer.removeListener('desktop:status', listener);
  },
});
