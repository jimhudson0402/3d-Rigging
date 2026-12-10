const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, payload) {
  try {
    return await ipcRenderer.invoke(channel, payload);
  } catch (error) {
    const message = String(error?.message || '')
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    throw new Error(/[А-Яа-яЁё]/.test(message) ? message : 'Не удалось выполнить операцию с файлом.');
  }
}

contextBridge.exposeInMainWorld('desktop', Object.freeze({
  openFile: () => invoke('files:open'),
  saveFile: payload => invoke('files:save', payload),
}));
