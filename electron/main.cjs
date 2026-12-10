const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const entryFile = path.join(__dirname, '..', 'dist', 'index.html');
const entryUrl = pathToFileURL(entryFile).href;
let mainWindow;
app.commandLine.appendSwitch('lang', 'ru');

function requireOwnFrame(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('Доступ к файлам разрешён только главному окну редактора.');
  }
  const url = event.senderFrame.url.split('#')[0].split('?')[0];
  if (url !== entryUrl) throw new Error('Источник запроса не разрешён.');
}

ipcMain.handle('files:open', async event => {
  requireOwnFrame(event);
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Открыть модель или сцену',
    buttonLabel: 'Открыть',
    properties: ['openFile'],
    filters: [
      { name: 'Модели и сцены', extensions: ['glb', 'fbx', 'json', 'rigscene', 'astra'] },
      { name: 'Модель GLB', extensions: ['glb'] },
      { name: 'Модель FBX', extensions: ['fbx'] },
      { name: 'Сцена редактора', extensions: ['json', 'rigscene', 'astra'] },
    ],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const selected = result.filePaths[0];
  try {
    const bytes = await fs.readFile(selected);
    return { name: path.basename(selected), path: selected, data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
  } catch {
    throw new Error('Не удалось прочитать выбранный файл. Проверьте доступ и наличие файла.');
  }
});

ipcMain.handle('files:save', async (event, payload) => {
  requireOwnFrame(event);
  const validData = payload && (payload.data instanceof Uint8Array ||
    (Array.isArray(payload.data) && payload.data.every(value => Number.isInteger(value) && value >= 0 && value <= 255)));
  if (!payload || typeof payload.name !== 'string' || !validData) {
    throw new Error('Некорректные данные для сохранения.');
  }
  const suggested = path.basename(payload.name);
  const extension = path.extname(suggested).slice(1) || 'glb';
  const result = await dialog.showSaveDialog(mainWindow, {
    title: extension === 'glb' ? 'Экспортировать модель и анимацию' : 'Сохранить сцену',
    buttonLabel: 'Сохранить',
    defaultPath: suggested,
    filters: [{ name: extension === 'glb' ? 'Модель и анимация GLB' : 'Сцена редактора', extensions: [extension] }],
  });
  if (result.canceled || !result.filePath) return null;
  try {
    await fs.writeFile(result.filePath, Buffer.from(payload.data));
    return result.filePath;
  } catch {
    throw new Error('Не удалось сохранить файл. Проверьте доступ к папке и свободное место.');
  }
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  app.setName('Мастер рига');
  mainWindow = new BrowserWindow({
    title: 'Мастер рига',
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#111820',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== entryUrl) event.preventDefault();
  });
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = undefined; });
  try {
    await mainWindow.loadFile(entryFile);
  } catch {
    dialog.showErrorBox('Не удалось открыть редактор', 'Файлы приложения отсутствуют или повреждены. Повторно распакуйте сборку.');
    app.quit();
  }
});
app.on('window-all-closed', () => app.quit());
