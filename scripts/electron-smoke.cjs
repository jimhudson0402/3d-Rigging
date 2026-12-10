const { _electron } = require('playwright');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
(async()=>{
 const started=Date.now();
 const html=await fs.readFile(path.join(root,'dist','index.html'),'utf8');const rendererBundle=(html.match(/src="[^"]*\/(index-[^"]+\.js)"/)||[])[1];
 const headlessArgs=process.platform==='linux'?['--no-sandbox','--ozone-platform=headless','--enable-unsafe-swiftshader','--use-angle=swiftshader']:(process.env.RIG_SOFTWARE_RENDERING==='1'?['--enable-unsafe-swiftshader','--use-angle=swiftshader']:[]);
 const application=await _electron.launch({ executablePath:process.env.RIG_EXECUTABLE||require('electron'), args:[...headlessArgs,'--user-data-dir='+path.join(root,'.cache','desktop-smoke'),...(process.env.RIG_EXECUTABLE?[]:[root])], env:{...process.env,XDG_CACHE_HOME:path.join(root,'.cache')}, timeout:30000 });
 try {
  const page=await application.firstWindow();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.waitForSelector('#open');
  const readyMs=Date.now()-started;
  const invalidSaveError=await page.evaluate(async()=>{try{await window.desktop.saveFile({name:'invalid.glb',data:[0.5]});return '';}catch(error){return error.message;}});
  if(invalidSaveError!=='Некорректные данные для сохранения.')throw new Error('IPC error was not correctly localized: '+invalidSaveError);
  await application.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},process.env.RIG_SMOKE_FIXTURE||path.join(root,'validation','humanoid-unrigged.glb'));
  await page.click('#open');
  await page.waitForFunction(()=>document.querySelector('#model-info')?.textContent?.includes('вершин'),null,{timeout:30000});
  await page.click('#body');
  await page.waitForFunction(()=>document.querySelector('#bone-list')?.children.length>0,null,{timeout:30000});
  await application.evaluate(({dialog},prefix)=>{dialog.showSaveDialog=async(_window,options)=>({canceled:false,filePath:prefix+(options.defaultPath.endsWith('.glb')?'.glb':'.rigscene')});},path.join(root,'validation','electron-native'));
  await page.click('#save');
  await page.waitForFunction(()=>document.querySelector('#status')?.textContent?.includes('electron-native.rigscene'),null,{timeout:30000});
  await page.click('#export');
  await page.waitForFunction(()=>document.querySelector('#status')?.textContent?.includes('electron-native.glb'),null,{timeout:30000});
  const savedGlb=await fs.readFile(path.join(root,'validation','electron-native.glb'));
  const savedScene=await fs.readFile(path.join(root,'validation','electron-native.rigscene'));
  await application.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},path.join(root,'validation','electron-native.rigscene'));
  await page.click('#load');
  await page.waitForFunction(()=>document.querySelector('#bone-list')?.children.length===19 && document.querySelector('#status')?.textContent?.startsWith('Модель открыта'),null,{timeout:30000});
  const result={packagedExecutable:process.env.RIG_EXECUTABLE||null,rendererBundle,readyMs,invalidSaveError,savedGlbBytes:savedGlb.length,savedSceneBytes:savedScene.length,savedGlbMagic:savedGlb.toString('ascii',0,4),sceneReopened:true,title:await page.title(),model:await page.locator('#model-info').textContent(),boneCount:await page.locator('#bone-list option').count(),errors,platform:process.platform,headlessSoftwareRendering:process.platform==='linux',softwareRenderingRequested:process.platform==='linux'||process.env.RIG_SOFTWARE_RENDERING==='1',windowsExecuted:process.platform==='win32'};
  await fs.writeFile(path.join(root,'validation',process.env.RIG_EXECUTABLE?'electron-packaged-smoke.json':'electron-smoke.json'),JSON.stringify(result,null,2));
  console.log(result);
 } finally {await application.close();}
})().catch(e=>{console.error(e);process.exit(1);});
