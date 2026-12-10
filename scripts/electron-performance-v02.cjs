// Reproducible programmatic Electron benchmark, not a manual Computer Use test.
// App edits use UI controls; read-only renderer access verifies real deformation.
const fs = require('node:fs/promises');
const fss = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
let playwright;
try {playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright');}
catch (error) {if (process.env.PLAYWRIGHT_MODULE) throw error; playwright = require('/tmp/rig-accept/node_modules/playwright');}
const project = path.resolve(__dirname, '..');
const seconds = Number(process.env.RIG_BENCH_SECONDS || 12);
assert.ok(seconds >= 5 && seconds <= 60);
const width=Number(process.env.RIG_BENCH_WIDTH||1440),height=Number(process.env.RIG_BENCH_HEIGHT||1000);
assert.ok(Number.isInteger(width)&&width>=1024&&width<=3840&&Number.isInteger(height)&&height>=700&&height<=2160);
const prefix = process.env.RIG_BENCH_PREFIX || 'electron-performance-v02';
assert.match(prefix, /^[a-z0-9][a-z0-9_-]*$/);
const out = path.join(project, 'validation', prefix + '.json');
const hash = data => createHash('sha256').update(data).digest('hex');
const readOptional = file => {try {return fss.readFileSync(file, 'utf8').trim();} catch {return null;}};
const git = args => {try {return execFileSync('git', args, {cwd:project, encoding:'utf8'}).trim();} catch {return null;}};
async function fileInfo(file) {const b = await fs.readFile(file); return {file:path.relative(project,file), bytes:b.length, sha256:hash(b)};}
async function treeFiles(directory) {
  const out=[];for(const entry of await fs.readdir(directory,{withFileTypes:true})){const file=path.join(directory,entry.name);if(entry.isDirectory())out.push(...await treeFiles(file));else if(entry.isFile())out.push(file);}return out.sort();
}
async function fingerprint() {
  const html = await fs.readFile(path.join(project,'dist/index.html'),'utf8');
  const assets = [...html.matchAll(/(?:src|href)="\.?(\/assets\/[^"?]+)"/g)].map(m=>path.join(project,'dist',m[1]));
  assert.ok(assets.some(f=>f.endsWith('.js')), 'built renderer must exist');
  const files = ['package.json','native/facerig/build/qtmesh-facerig',
    'native/bodyrig/build/qtmesh-bodyrig'].map(f=>path.join(project,f));
  files.push(...await treeFiles(path.join(project,'dist')),...await treeFiles(path.join(project,'electron')),require('electron'));
  const entries = await Promise.all(files.sort().map(fileInfo));
  return {version:JSON.parse(await fs.readFile(path.join(project,'package.json'),'utf8')).version,
    gitCommit:git(['rev-parse','HEAD']), trackedDiffSha256:hash(git(['diff','HEAD','--','app','electron','native','package.json']) || ''),
    files:entries, fingerprintSha256:hash(JSON.stringify(entries))};
}
function processes() {
  return execFileSync('ps',['-eo','pid=,ppid=,rss=,pcpu=,comm='],{encoding:'utf8'}).trim().split('\n').map(line=>{
    const [pid,ppid,rssKiB,cpuPercent,...name] = line.trim().split(/\s+/);
    return {pid:+pid,ppid:+ppid,rssKiB:+rssKiB,cpuPercent:+cpuPercent,name:name.join(' ')};
  });
}
function memoryTree(pid) {
  const rows=processes(), ids=new Set([pid]); let changed=true;
  while(changed){changed=false;for(const p of rows)if(ids.has(p.ppid)&&!ids.has(p.pid)){ids.add(p.pid);changed=true;}}
  const own=rows.filter(p=>ids.has(p.pid));
  return {at:new Date().toISOString(), rssBytes:own.reduce((n,p)=>n+p.rssKiB*1024,0),processes:own};
}
function systemSnapshot() {
  const cpu=readOptional('/proc/stat')?.split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
  return {at:new Date().toISOString(),loadAverage:os.loadavg(),freeMemoryBytes:os.freemem(),cpuTicks:cpu,
    cgroupCpuStat:readOptional('/sys/fs/cgroup/cpu.stat'),
    topProcessesByLifetimeCpu:processes().sort((a,b)=>b.cpuPercent-a.cpuPercent).slice(0,12)};
}
function cpuDelta(a,b) {
  if(!a.cpuTicks||!b.cpuTicks)return null;
  const delta=b.cpuTicks.map((v,i)=>v-a.cpuTicks[i]);
  // guest/guest_nice are already contained in user/nice.
  const total=delta.slice(0,8).reduce((a,b)=>a+b,0),idle=delta[3]+delta[4];
  return {hostBusyFraction:total?(total-idle)/total:null,ticks:delta,
    limitation:'Host-wide aggregate; it does not isolate this container or distinguish competing tasks.'};
}
async function measure(page, application, name, action) {
  await page.waitForTimeout(2000); // Explicit warm-up, excluded from sample window.
  const before=systemSnapshot(), samples=[];
  const timer=setInterval(()=>samples.push(memoryTree(application.process().pid)),500);
  samples.push(memoryTree(application.process().pid));
  await page.evaluate(({name,seconds})=>{
    const state={name,done:false,times:[],metrics:[],started:null,ended:null};
    window.__rigPerformance=state;
    function tick(now){
      if(state.started===null)state.started=now;
      state.times.push(now);
      const e=window.rigEditor;
      if(!state.metrics.length||now-state.metrics.at(-1).time>=1000){
        state.metrics.push({time:now,appMetrics:{...e.metrics},frame:Number(document.querySelector('#frame').value),
          morphWeights:e.meshes.flatMap(m=>m.morphTargetInfluences||[]),
          boneQuaternions:e.bones.map(b=>b.quaternion.toArray())});
      }
      if(now-state.started<seconds*1000)requestAnimationFrame(tick);
      else {state.ended=now;state.done=true;}
    }
    requestAnimationFrame(tick);
  },{name,seconds});
  let actionResult=null;
  try {
    if(action)actionResult=await action();
    await page.waitForFunction(()=>window.__rigPerformance.done,null,{timeout:(seconds+30)*1000});
  } finally {clearInterval(timer);samples.push(memoryTree(application.process().pid));}
  const data=await page.evaluate(()=>window.__rigPerformance), after=systemSnapshot();
  const dt=data.times.slice(1).map((v,i)=>v-data.times[i]), sorted=[...dt].sort((a,b)=>a-b);
  assert.ok(dt.length>1, 'render loop must produce multiple frames');
  return {name,durationMs:data.ended-data.started,frames:dt.length,
    fps:1000*dt.length/(data.ended-data.started),frameMsMedian:sorted[Math.floor(sorted.length*.5)],
    frameMsP95:sorted[Math.min(sorted.length-1,Math.floor(sorted.length*.95))],frameMsMax:Math.max(...dt),
    frameIntervalsMs:dt,appSamples:data.metrics,peakRssBytes:Math.max(...samples.map(s=>s.rssBytes)),
    memorySamples:samples,concurrentLoad:{before,after,cpuDelta:cpuDelta(before,after)},action:actionResult};
}
async function deformation(page, save=false) {
  return page.evaluate(save=>{
    const e=window.rigEditor; e.root.updateMatrixWorld(true);
    const values=[];
    for(const m of e.meshes){if(m.skeleton)m.skeleton.update();const v=m.position.clone();
      for(let i=0;i<m.geometry.attributes.position.count;i++){m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld);values.push(v.x,v.y,v.z);}}
    if(save){window.__rigBenchmarkNeutral=values;return {vertices:values.length/3};}
    const neutral=window.__rigBenchmarkNeutral;let max=0,sum=0,moved=0;
    for(let i=0;i<values.length;i+=3){const d=Math.hypot(values[i]-neutral[i],values[i+1]-neutral[i+1],values[i+2]-neutral[i+2]);max=Math.max(max,d);sum+=d*d;if(d>1e-7)moved++;}
    return {vertices:values.length/3,movedVertices:moved,maxWorldDisplacement:max,rmsWorldDisplacement:Math.sqrt(sum/(values.length/3))};
  },save);
}
async function setNumber(page, selector, value) {const field=page.locator(selector);await field.fill(String(value));await field.press('Tab');}
async function key(page, frame) {await setNumber(page,'#frame',frame);await page.click('#key');}
function animatedRange(phase, field) {
  const rows=phase.appSamples.map(s=>s[field].flat());let maximum=0;
  for(let i=0;i<(rows[0]?.length||0);i++){const values=rows.map(r=>r[i]);maximum=Math.max(maximum,Math.max(...values)-Math.min(...values));}
  return maximum;
}
async function run(file, kind) {
  const source=await fileInfo(file);
  const start=performance.now();
  const application=await playwright._electron.launch({executablePath:require('electron'),
    args:['--no-sandbox','--ozone-platform=headless','--enable-unsafe-swiftshader','--use-angle=swiftshader',
      '--user-data-dir='+path.join(project,'.cache',prefix+'-'+kind),project],
    env:{...process.env,XDG_CACHE_HOME:path.join(project,'.cache')},timeout:30000});
  const allMemory=[];
  const memoryTimer=setInterval(()=>allMemory.push(memoryTree(application.process().pid)),500);
  try {
    const page=await application.firstWindow(), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.waitForSelector('#open');const windowReadyMs=performance.now()-start;
    await application.evaluate(({BrowserWindow},{width,height})=>{BrowserWindow.getAllWindows()[0].setSize(width,height);},{width,height});
    await page.waitForFunction(width=>innerWidth===width,width);
    const configuration=await page.evaluate(()=>{const canvas=document.querySelector('#viewport canvas');const gl=canvas.getContext('webgl2');const ext=gl.getExtension('WEBGL_debug_renderer_info');return {
      userAgent:navigator.userAgent,devicePixelRatio:devicePixelRatio,window:[innerWidth,innerHeight],
      canvas:[canvas.width,canvas.height],webglVersion:gl.getParameter(gl.VERSION),
      renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),
      vendor:ext?gl.getParameter(ext.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),
      hardwareConcurrency:navigator.hardwareConcurrency};});
    const emptyMemory=memoryTree(application.process().pid);
    await application.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]});},file);
    const began=performance.now();await page.click('#open');
    await page.waitForFunction(()=>window.rigEditor?.meshes?.length>0,null,{timeout:60000});
    const importMs=performance.now()-began;
    const model=await page.evaluate(()=>({vertices:window.rigEditor.meshes.reduce((n,m)=>n+m.geometry.attributes.position.count,0),
      bones:window.rigEditor.bones.length,meshes:window.rigEditor.meshes.map(m=>({name:m.name,vertices:m.geometry.attributes.position.count,morphNames:Object.keys(m.morphTargetDictionary||{}),
        textureSizes:(Array.isArray(m.material)?m.material:[m.material]).flatMap(material=>material.map?.image?[[material.map.image.width,material.map.image.height]]:[])}))}));
    const phases=[],proof={};let rigMs=null;
    phases.push(await measure(page,application,'loaded-static'));
    if(kind==='body') {
      const t=performance.now();await page.selectOption('#body-method','geodesic');await page.click('#body');
      await page.waitForFunction(()=>window.rigEditor.bones.length>0&&document.querySelector('#progress').hidden,null,{timeout:180000});
      rigMs=performance.now()-t;
      const index=await page.evaluate(()=>window.rigEditor.bones.findIndex(b=>/LeftForeArm$/.test(b.name)));
      assert.ok(index>=0,'test rig needs left forearm');
      await page.selectOption('#bone-list',String(index));await page.click('#pose-mode');await page.click('#reset');
      proof.neutral=await deformation(page,true);await key(page,0);
      await setNumber(page,'#bone-fields .row:nth-child(3) input',60);
      proof.bent=await deformation(page);assert.ok(proof.bent.maxWorldDisplacement>.001,'bone rotation must deform mesh');
      await key(page,30);await page.click('#reset');await key(page,60);
      proof.reset=await deformation(page);assert.ok(proof.reset.maxWorldDisplacement<1e-7);
      await setNumber(page,'#duration',60);await setNumber(page,'#frame',0);await page.click('#play');
      phases.push(await measure(page,application,'bone-animation'));
      proof.animatedQuaternionRange=animatedRange(phases.at(-1),'boneQuaternions');
      assert.ok(proof.animatedQuaternionRange>.01,'measured clip must animate bones');
      await page.click('#play');
    } else {
      await page.click('#reset');proof.neutral=await deformation(page,true);
      const row=page.locator('#morphs .morph').filter({has:page.locator('small',{hasText:/^jawOpen$/})});
      const slider=row.locator('input[type=range]');await slider.scrollIntoViewIfNeeded();
      const box=await slider.boundingBox();assert.ok(box&&box.width>20);
      const y=box.y+box.height/2,left=box.x+8,right=box.x+box.width-8;
      await page.mouse.click(right,y);proof.jaw=await deformation(page);
      assert.ok(proof.jaw.maxWorldDisplacement>.001,'actual jaw slider must deform mesh');
      await page.click('#reset');proof.reset=await deformation(page);assert.ok(proof.reset.maxWorldDisplacement<1e-7);
      phases.push(await measure(page,application,'morph-pointer-drag',async()=>{
        await page.mouse.move(left,y);await page.mouse.down();let moves=0;const t=performance.now();
        while(performance.now()-t<seconds*1000){const u=.5-.48*Math.cos((performance.now()-t)*2*Math.PI/4000);await page.mouse.move(left+(right-left)*u,y);moves++;await page.waitForTimeout(25);}
        await page.mouse.up();return {input:'Real Playwright pointer drag on jawOpen range control; no direct morph mutation',moves,wallMs:performance.now()-t};
      }));
      const weights=phases.at(-1).appSamples.map(s=>s.morphWeights).flat();
      assert.ok(Math.max(...weights)-Math.min(...weights)>.4,'interactive phase must change real morph weights');
      await page.click('#reset');await setNumber(page,'#frame',0);await page.click('#play');
      phases.push(await measure(page,application,'exported-face-animation'));
      proof.animatedMorphRange=animatedRange(phases.at(-1),'morphWeights');
      assert.ok(proof.animatedMorphRange>.01,'measured clip must animate face morphs');
      await page.click('#play');
    }
    await page.screenshot({path:path.join(project,'validation',prefix+'-'+kind+'.png')});
    assert.deepEqual(errors,[]);
    assert.equal((await fileInfo(file)).sha256,source.sha256,'input GLB must stay unchanged during measurement');
    return {kind,source,windowReadyMs,importMs,rigMs,configuration,model,
      finalBones:await page.evaluate(()=>window.rigEditor.bones.length),emptyMemory,proof,phases,errors,
      overallPeakRssBytes:Math.max(...allMemory.map(s=>s.rssBytes),...phases.map(p=>p.peakRssBytes)),allMemorySamples:allMemory,
      precomputedFaceRig:kind==='face',faceVisualAcceptance:kind==='face'?(process.env.RIG_BENCH_FACE_VISUAL_STATUS||'Not assessed by this benchmark; performance success is not a rig quality pass'):null,
      screenshot:prefix+'-'+kind+'.png'};
  } finally {clearInterval(memoryTimer);await application.close();}
}
(async()=>{
  assert.equal(process.platform,'linux','This benchmark measures Linux process RSS only');
  const before=await fingerprint();
  const report={passed:false,startedAt:new Date().toISOString(),build:before,benchmarkScript:await fileInfo(__filename),
    scope:'Programmatic production Electron performance. UI controls deform actual skinned/morphed mesh. Not manual GUI acceptance, Windows, hardware GPU or Iris Xe evidence.',
    method:{sampleSeconds:seconds,warmupSeconds:2,requestedWindowSize:[width,height],fps:'Completed requestAnimationFrame intervals in the same renderer as the app loop; animation geometry verified separately outside timing.',
      memory:'Process-tree sum RSS sampled every500ms with ps; shared pages may be counted multiple times.',
      startup:'Process launch to #open available, warm local OS caches; new isolated benchmark profile. Not cold boot/first painted pixel.',
      load:'Host CPU tick deltas and load averages, cgroup limits, and top process names. ps CPU percentages are lifetime averages, not instantaneous load.'},
    host:{platform:os.platform(),release:os.release(),arch:os.arch(),cpuModel:os.cpus()[0]?.model,logicalCpus:os.cpus().length,
      totalMemoryBytes:os.totalmem(),cgroupCpuMax:readOptional('/sys/fs/cgroup/cpu.max'),cgroupMemoryMax:readOptional('/sys/fs/cgroup/memory.max'),
      allowedCpus:readOptional('/sys/fs/cgroup/cpuset.cpus.effective'),osRelease:readOptional('/etc/os-release')},
    windowsExecuted:false,irisXeTested:false,runs:[]};
  if(process.env.RIG_BENCH_PACKAGE_FILE)report.packageFile=await fileInfo(path.resolve(process.env.RIG_BENCH_PACKAGE_FILE));
  try {
    if(process.env.RIG_BENCH_BODY!=='0')report.runs.push(await run(path.join(project,'validation/humanoid-unrigged.glb'),'body'));
    if(process.env.RIG_BENCH_FACE_FILE)report.runs.push(await run(path.resolve(process.env.RIG_BENCH_FACE_FILE),'face'));
    report.buildAfter=await fingerprint();assert.equal(report.buildAfter.fingerprintSha256,before.fingerprintSha256,'built app/native files must stay unchanged during benchmark');
    report.completedAt=new Date().toISOString();report.passed=true;
  } catch(error) {report.error=error.stack;throw error;}
  finally {await fs.writeFile(out,JSON.stringify(report,null,2));console.log(JSON.stringify({report:path.relative(project,out),passed:report.passed,runs:report.runs.map(r=>({kind:r.kind,phases:r.phases.map(p=>({name:p.name,fps:p.fps,peakRssMiB:p.peakRssBytes/1048576}))}))}));}
})().catch(error=>{console.error(error);process.exit(1);});
