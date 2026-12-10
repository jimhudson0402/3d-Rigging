const {_electron}=require('playwright');
const fs=require('node:fs/promises');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
function memoryTree(pid){
 const rows=execFileSync('ps',['-eo','pid=,ppid=,rss='],{encoding:'utf8'}).trim().split('\n').map(s=>s.trim().split(/\s+/).map(Number));
 const ids=new Set([pid]);let changed=true;
 while(changed){changed=false;for(const [id,parent]of rows)if(ids.has(parent)&&!ids.has(id)){ids.add(id);changed=true;}}
 const processes=rows.filter(([id])=>ids.has(id)).map(([pid,ppid,rssKiB])=>({pid,ppid,rssKiB}));
 return {rssMiB:processes.reduce((sum,p)=>sum+p.rssKiB,0)/1024,processes,method:'Sum Linux RSS for main process and descendants. Shared pages may be counted in more than one process.'};
}
async function measure(page,application){
 const samples=[];
 for(let i=0;i<5;i++){await page.waitForTimeout(1000);samples.push(await page.evaluate(()=>({...window.rigEditor.metrics})));}
 const f=samples.slice(1).map(s=>s.fps);
 return {vertices:samples.at(-1).vertices,fpsMean:f.reduce((a,b)=>a+b,0)/f.length,fpsMin:Math.min(...f),fpsMax:Math.max(...f),samples,memory:memoryTree(application.process().pid)};
}
async function run(file,rig){
 const start=Date.now();
 const app=await _electron.launch({executablePath:require('electron'),args:['--no-sandbox','--ozone-platform=headless','--enable-unsafe-swiftshader','--use-angle=swiftshader','--user-data-dir='+path.join(root,'.cache','desktop-bench-'+(rig?'body':'head')),root],env:{...process.env,XDG_CACHE_HOME:path.join(root,'.cache')},timeout:30000});
 try{
  const page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.waitForSelector('#open');const windowReadyMs=Date.now()-start;
  const empty=await measure(page,app);
  await app.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]});},file);
  const loadStart=Date.now();await page.click('#open');
  await page.waitForFunction(()=>window.rigEditor?.meshes?.length>0,null,{timeout:60000});const importMs=Date.now()-loadStart;
  const loaded=await measure(page,app);
  const initialBoneCount=await page.evaluate(()=>window.rigEditor.bones.length);
  let rigged=null,animation=null,rigMs=null;
  if(rig){const t=Date.now();await page.click('#body');await page.waitForFunction(()=>window.rigEditor.bones.length>0,null,{timeout:30000});rigMs=Date.now()-t;rigged=await measure(page,app);
   await page.evaluate(()=>{const e=window.rigEditor;e.capture(0);e.bones[6].rotation.z+=0.7;e.capture(30);e.resetPose();});
   await page.click('#play');animation=await measure(page,app);
  }
  const textures=await page.evaluate(()=>{const out=[];for(const mesh of window.rigEditor.meshes){const mats=Array.isArray(mesh.material)?mesh.material:[mesh.material];for(const m of mats){const image=m.map?.image;if(image)out.push({width:image.width,height:image.height,decodedRGBABytes:image.width*image.height*4});}}return out;});
  return {file:path.basename(file),initialBoneCount,bodyAction:rig?(initialBoneCount?'used existing skeleton':'generated new skeleton'):null,fileBytes:(await fs.stat(file)).size,windowReadyMs,importMs,rigMs,empty,loaded,rigged,animation,textures,errors};
 }finally{await app.close();}
}
(async()=>{
 if(process.platform!=='linux')throw new Error('This measurement script currently samples Linux /proc-style process RSS only.');
 const html=await fs.readFile(path.join(root,'dist','index.html'),'utf8');const rendererBundle=(html.match(/src="[^"]*\/(index-[^"]+\.js)"/)||[])[1];
 const body=await run(path.join(root,'validation','humanoid-unrigged.glb'),true);
 const head=process.env.RIG_HEAD_FILE?await run(process.env.RIG_HEAD_FILE,false):null;
 const cyborg=process.env.RIG_CYBORG_FILE?await run(process.env.RIG_CYBORG_FILE,true):null;
 const result={rendererBundle,platform:'Linux x64 / Debian 13',renderer:'Electron 45.7.0 / ANGLE SwiftShader software / headless Ozone',windowSize:[1440,940],windowsExecuted:false,irisXeTested:false,startupDefinition:'Process launch to #open button available, warm local caches; not cold boot first-paint time.',body,head,cyborg};
 await fs.writeFile(path.join(root,'validation','electron-performance.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify(result,null,2));
})().catch(e=>{console.error(e);process.exit(1);});
