const { app, BrowserWindow, dialog, ipcMain, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const entryFile = path.join(__dirname, '..', 'dist', 'index.html');
const entryUrl = pathToFileURL(entryFile).href;
let mainWindow;
const {createNativeFace}=require('./native-face.cjs');
const nativeFace=createNativeFace({resourceRoot:app.isPackaged?path.join(process.resourcesPath,'facerig'):null,developmentRoot:path.join(__dirname,'..'),onProgress:progress=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('face:progress',progress);}});
const {createNativeBody}=require('./native-body.cjs');
const nativeBody=createNativeBody({resourceRoot:app.isPackaged?path.join(process.resourcesPath,'bodyrig'):null,developmentRoot:path.join(__dirname,'..'),onProgress:progress=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('body:progress',progress);}});
const skinTokensRoot=app.isPackaged?path.join(process.resourcesPath,'skintokens'):null;
const skinTokensModels=(!app.isPackaged&&process.env.RIG_SKINTOKENS_MODEL_DIR)||path.join(app.getPath('userData'),'models','skintokens');
const {createNativeSkinTokens}=require('./native-skintokens.cjs');
const nativeSkinTokens=createNativeSkinTokens({resourceRoot:skinTokensRoot,developmentRoot:path.join(__dirname,'..'),modelsDirectory:skinTokensModels,onProgress:progress=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('body:progress',progress);}});
let modelPack=null;function getModelPack(){if(!modelPack){const {createModelPack}=require('./model-pack.cjs');modelPack=createModelPack({manifestPath:skinTokensRoot?path.join(skinTokensRoot,'manifest-pinned.json'):path.join(__dirname,'..','models','skintokens','manifest-pinned.json'),modelsDirectory:skinTokensModels,onProgress:progress=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('models:progress',progress);}});}return modelPack;}
let bodyJobActive=false,bodyJobCancelled=false;
let captureServer=null;

app.commandLine.appendSwitch('lang', 'ru');

function requireOwnFrame(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error('Доступ к файлам разрешён только главному окну редактора.');
  }
  const url = event.senderFrame.url.split('#')[0].split('?')[0];
  if (url !== entryUrl) throw new Error('Источник запроса не разрешён.');
}

ipcMain.handle('body:rig',async(event,payload)=>{
 requireOwnFrame(event);if(bodyJobActive)throw new Error('Расчёт тела уже выполняется.');bodyJobActive=true;bodyJobCancelled=false;
 try{
  if(payload?.method==='skintokens'){const pack=await getModelPack().status();if(bodyJobCancelled)throw new Error('Расчёт отменён. Модель не изменена.');if(!pack.ready)throw new Error('Сначала установите модели SkinTokens или выберите объёмную привязку.');
   const predicted=await nativeSkinTokens.rig(payload);if(bodyJobCancelled)throw new Error('Расчёт отменён. Модель не изменена.');
   const result=await nativeBody.rig({...payload,skinTokensWeights:predicted.weights});result.skinTokens={engine:predicted.engine,metrics:predicted.metrics};return result;
  }
  return await nativeBody.rig(payload);
 }finally{bodyJobActive=false;}
});
ipcMain.handle('body:cancel',async event=>{requireOwnFrame(event);bodyJobCancelled=true;const cancelled=nativeBody.cancel();return nativeSkinTokens.cancel()||cancelled;});
ipcMain.handle('models:status',async event=>{requireOwnFrame(event);return getModelPack().status();});
ipcMain.handle('models:install',async event=>{requireOwnFrame(event);return getModelPack().install();});
ipcMain.handle('models:cancel',async event=>{requireOwnFrame(event);return getModelPack().cancel();});
ipcMain.handle('face:info',async event=>{requireOwnFrame(event);return nativeFace.info();});
ipcMain.handle('face:rig',async(event,payload)=>{requireOwnFrame(event);return nativeFace.rig(payload);});
ipcMain.handle('face:cancel',async event=>{requireOwnFrame(event);return nativeFace.cancel();});
ipcMain.handle('face:detect',async(event,payload)=>{requireOwnFrame(event);return nativeFace.detect(payload);});
ipcMain.handle('capture:start',async(event,payload={})=>{
 requireOwnFrame(event);if(captureServer)throw new Error('Приём мимики уже включён.');
 const {startCaptureServer}=require('./capture-server.cjs');
 captureServer=await startCaptureServer({host:payload.lan===true?'0.0.0.0':'127.0.0.1',port:8765,onFrame:frame=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('capture:frame',frame);}});
 const ips=Object.values(require('node:os').networkInterfaces()).flat().filter(i=>i&&i.family==='IPv4'&&!i.internal).map(i=>i.address);
 return {url:captureServer.url,token:captureServer.token,addresses:payload.lan===true?ips.map(ip=>`http://${ip}:${captureServer.port}`):[captureServer.url]};
});
ipcMain.handle('capture:stop',async event=>{requireOwnFrame(event);if(captureServer){await captureServer.close();captureServer=null;}return true;});
app.on('before-quit',()=>{nativeFace.cancel();nativeBody.cancel();nativeSkinTokens.cancel();modelPack?.cancel();captureServer?.close();});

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
