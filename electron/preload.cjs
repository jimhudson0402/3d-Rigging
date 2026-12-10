const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, payload) {
  try {
    return await ipcRenderer.invoke(channel, payload);
  } catch (error) {
    const message = String(error?.message || '')
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    throw new Error(/[А-Яа-яЁё]/.test(message) ? message : 'Не удалось выполнить операцию приложения.');
  }
}

contextBridge.exposeInMainWorld('desktop', Object.freeze({
  openFile: () => invoke('files:open'),
  saveFile: payload => invoke('files:save', payload),
  modelPackStatus: () => invoke('models:status'),
  installModelPack: () => invoke('models:install'),
  cancelModelPack: () => invoke('models:cancel'),
  onModelPackProgress: listener => { const callback=(_event,value)=>listener(value);ipcRenderer.on('models:progress',callback);return ()=>ipcRenderer.removeListener('models:progress',callback); },
  bodyRig: payload => invoke('body:rig',payload),
  cancelBodyRig: () => invoke('body:cancel'),
  onBodyProgress: listener => { const callback=(_event,value)=>listener(value);ipcRenderer.on('body:progress',callback);return ()=>ipcRenderer.removeListener('body:progress',callback); },
  faceInfo: () => invoke('face:info'),
  faceRig: payload => invoke('face:rig', payload),
  cancelFaceRig: () => invoke('face:cancel'),
  faceDetect: payload => invoke('face:detect', payload),
  onFaceProgress: listener => { const callback=(_event,value)=>listener(value);ipcRenderer.on('face:progress',callback);return ()=>ipcRenderer.removeListener('face:progress',callback); },
  startCapture: payload => invoke('capture:start',payload),
  stopCapture: () => invoke('capture:stop'),
  onCaptureFrame: listener => { const callback=(_event,value)=>listener(value);ipcRenderer.on('capture:frame',callback);return ()=>ipcRenderer.removeListener('capture:frame',callback); },
}));
