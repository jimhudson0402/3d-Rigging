// Native Electron end-to-end face workflow. Renderer state is READ ONLY here;
// editing is performed exclusively through actual UI clicks, keys and pointers.
// File dialogs alone are stubbed. The optional capture client uses real HTTP.
// No private user assets or precomputed input morph targets are required.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url);
let playwright;
try {playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright');}
catch(error){if(process.env.PLAYWRIGHT_MODULE)throw error;playwright=require('/tmp/rig-accept/node_modules/playwright');}
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=path.join(project,'validation');
const prefix=process.env.RIG_FACE_WORKFLOW_PREFIX||'face-workflow';
const workflowMode=process.env.RIG_FACE_WORKFLOW_MODE||'automatic';
assert.ok(['automatic','manual'].includes(workflowMode),'workflow mode must be automatic or manual');
assert.match(prefix,/^[a-z0-9][a-z0-9_-]*$/,'safe artifact prefix');
await fs.mkdir(output,{recursive:true});
const reportFile=path.join(output,`${prefix}.json`);
const report={passed:false,startedAt:new Date().toISOString(),platform:process.platform,windowsExecuted:process.platform==='win32',
  workflowMode,automaticDetectionAcceptance:workflowMode==='automatic',
  executable:process.env.RIG_EXECUTABLE||null,softwareRendering:process.platform==='linux'||process.env.RIG_SOFTWARE_RENDERING==='1',
  scope:'Native Electron UI workflow, licensed neutral ICT template fixture, real native core and real localhost capture; not Iris Xe performance evidence',
  rendererMutations:'Only UI input; rigEditor used for read-only assertions and projection',fileDialogs:'Predetermined file paths; actual toolbar buttons and file IPC are used',checks:{},progress:[],screenshots:[],errors:[]};
const flush=()=>fs.writeFile(reportFile,JSON.stringify(report,null,2));
const glbDocument=buffer=>JSON.parse(buffer.subarray(20,20+buffer.readUInt32LE(12)).toString());
let application,page,heartbeat,recorder;
let coverageReference={};
let publisherDeltas={},publisherPositions=[],coincidentVertices=[],manualReference={};
let recordStage='Загрузка';
function comparePublisherMorphs(buffer){
  const document=glbDocument(buffer),binaryOffset=28+buffer.readUInt32LE(12);
  const values=index=>{
    const accessor=document.accessors[index],view=document.bufferViews[accessor.bufferView];
    assert.equal(accessor.componentType,5126,'template comparison expects float position data');
    assert.equal(accessor.type,'VEC3');assert.equal(accessor.sparse,undefined);
    const result=new Float64Array(accessor.count*3),offset=binaryOffset+(view.byteOffset||0)+(accessor.byteOffset||0),stride=view.byteStride||12;
    for(let i=0;i<accessor.count;i++)for(let axis=0;axis<3;axis++)result[i*3+axis]=buffer.readFloatLE(offset+i*stride+axis*4);
    return result;
  };
  const mesh=document.meshes.find(m=>m.extras?.targetNames?.includes('eyeBlinkLeft'));assert.ok(mesh,'export must contain template blink morphs');
  const primitive=mesh.primitives[0],positions=values(primitive.attributes.POSITION);
  assert.equal(positions.length,publisherPositions.length);for(let i=0;i<positions.length;i++)assert.equal(positions[i],publisherPositions[i],'template topology and neutral positions must remain unchanged');
  const comparison={sameNeutralPositions:true,vertices:positions.length/3,coincidentPositionGroups:coincidentVertices.length,
    thresholds:{blinkRelativeRmsError:.03,blinkVectorCosine:.995,seamGapRelativeToPublisherMaximum:.01},expressions:{}};
  for(const [name,reference] of Object.entries(publisherDeltas)){
    const actual=values(primitive.targets[mesh.extras.targetNames.indexOf(name)].POSITION);let rawEnergy=0,actualEnergy=0,errorEnergy=0,dot=0,maxRawDisplacement=0,maxVertexError=0,maxCoincidentGap=0;
    for(let i=0;i<reference.length;i++){rawEnergy+=reference[i]**2;actualEnergy+=actual[i]**2;errorEnergy+=(actual[i]-reference[i])**2;dot+=reference[i]*actual[i];}
    for(let i=0;i<reference.length;i+=3){maxRawDisplacement=Math.max(maxRawDisplacement,Math.hypot(reference[i],reference[i+1],reference[i+2]));maxVertexError=Math.max(maxVertexError,Math.hypot(actual[i]-reference[i],actual[i+1]-reference[i+1],actual[i+2]-reference[i+2]));}
    for(const group of coincidentVertices)for(let a=0;a<group.length;a++)for(let b=a+1;b<group.length;b++){const i=group[a]*3,j=group[b]*3;maxCoincidentGap=Math.max(maxCoincidentGap,Math.hypot(actual[i]-actual[j],actual[i+1]-actual[j+1],actual[i+2]-actual[j+2]));}
    comparison.expressions[name]={relativeRmsError:Math.sqrt(errorEnergy/rawEnergy),vectorCosine:dot/Math.sqrt(rawEnergy*actualEnergy),amplitudeRatio:Math.sqrt(actualEnergy/rawEnergy),maxVertexError,maxRawDisplacement,maxCoincidentGap,seamGapRelativeToPublisherMaximum:maxCoincidentGap/maxRawDisplacement};
  }
  return comparison;
}
// Optional real-window recording. UI gestures are the same as the test. The
// sidecar preserves original wall times, while ASS captions disclose every
// acceleration and show elapsed source time on the exported video.
async function startRecording(){
  if(process.env.RIG_RECORD_VIDEO!=='1')return null;
  const ffmpeg=process.env.FFMPEG_PATH||'ffmpeg';await promisify(execFile)(ffmpeg,['-version']);
  const directory=path.join(output,prefix+'-recording');await fs.mkdir(directory,{recursive:true});
  const session=await page.context().newCDPSession(page),frames=[],pending=new Set();let serial=0,last=-Infinity,lastStage='',stopped=false;
  const began=performance.now();
  session.on('Page.screencastFrame',event=>{
    void session.send('Page.screencastFrameAck',{sessionId:event.sessionId}).catch(()=>{});
    const time=(performance.now()-began)/1000,stage=recordStage,interval=stage==='Расчёт'?5:.5;
    if(stopped||stage===lastStage&&time-last<interval)return;last=time;lastStage=stage;
    const name=String(serial++).padStart(6,'0')+'.jpg';
    const work=fs.writeFile(path.join(directory,name),Buffer.from(event.data,'base64')).then(()=>{frames.push({name,sourceSeconds:time,stage});}).finally(()=>pending.delete(work));pending.add(work);
  });
  await session.send('Page.startScreencast',{format:'jpeg',quality:85,maxWidth:1440,maxHeight:1000,everyNthFrame:1});
  return {async stop(){
    stopped=true;await session.send('Page.stopScreencast').catch(()=>{});await Promise.all(pending);await session.detach();
    frames.sort((a,b)=>a.sourceSeconds-b.sourceSeconds);assert.ok(frames.length>1,'recording needs real captured frames');
    const elapsed=(performance.now()-began)/1000,stageTimes={};for(let i=0;i<frames.length;i++){const f=frames[i];f.sourceDuration=(frames[i+1]?.sourceSeconds??elapsed)-f.sourceSeconds;stageTimes[f.stage]=(stageTimes[f.stage]||0)+f.sourceDuration;}
    const assTime=seconds=>{const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,s=(seconds%60).toFixed(2).padStart(5,'0');return `${h}:${String(m).padStart(2,'0')}:${s}`;};
    const sourceTime=seconds=>`${Math.floor(seconds/60)}:${(seconds%60).toFixed(1).padStart(4,'0')}`;
    let outputTime=0;const concat=[],captions=[];
    for(const f of frames){f.speed=f.stage==='Расчёт'&&stageTimes[f.stage]>60?100:f.stage==='Маска'?6:2;f.videoDuration=Math.max(.04,f.sourceDuration/f.speed);f.videoStart=outputTime;concat.push(`file '${f.name}'`,`duration ${f.videoDuration.toFixed(5)}`);captions.push(`Dialogue: 0,${assTime(outputTime)},${assTime(outputTime+f.videoDuration)},Default,,0,0,0,,${process.platform==='win32'?'Windows':'Linux'} · ${report.softwareRendering?'программный рендер':'рендер устройства'} · ${f.stage} ×${f.speed}\\NИсходное время записи: ${sourceTime(f.sourceSeconds)}`);outputTime+=f.videoDuration;}
    concat.push(`file '${frames.at(-1).name}'`);
    const ass=`[Script Info]\nScriptType: v4.00+\nPlayResX: 1440\nPlayResY: 1000\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,DejaVu Sans,20,&H00FFFFFF,&H00FFFFFF,&H00202020,&H70000000,0,0,0,0,100,100,0,0,3,1,0,8,20,20,65,1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${captions.join('\n')}\n`;
    await fs.writeFile(path.join(directory,'frames.txt'),concat.join('\n'));await fs.writeFile(path.join(directory,'subtitles.ass'),ass);await fs.writeFile(path.join(directory,'timestamps.json'),JSON.stringify({elapsedSeconds:elapsed,videoSeconds:outputTime,stageTimes,frames},null,2));
    const file=path.join(output,prefix+'.mp4');await promisify(execFile)(ffmpeg,['-y','-hide_banner','-loglevel','error','-f','concat','-safe','0','-i','frames.txt','-vf','ass=subtitles.ass,fps=10,pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p','-c:v','libx264','-preset','veryfast','-crf','23','-movflags','+faststart',file],{cwd:directory,maxBuffer:4*1024*1024,timeout:180000});
    return {file:path.basename(file),sourceSeconds:elapsed,videoSeconds:outputTime,frames:frames.length,timestamps:path.relative(output,path.join(directory,'timestamps.json')),actualWindowFrames:true,accelerationDisclosed:true};
  }};
}
async function fixture(){
  const native=process.env.RIG_NATIVE_EXECUTABLE||path.join(project,'native/facerig/build',process.platform==='win32'?'qtmesh-facerig.exe':'qtmesh-facerig');
  const template=process.env.RIG_TEMPLATE_PATH||path.join(project,'models/arkit_template.bin');
  const {stdout}=await promisify(execFile)(native,['--template',template,'--template-info'],{cwd:project,maxBuffer:64*1024*1024,timeout:60000,windowsHide:true});
  const info=JSON.parse(stdout);assert.equal(info.ok,true);assert.equal(info.vertexCount,26719);assert.equal(info.shapeCount,51);
  report.nativeRuntime={file:path.basename(native),sha256:createHash('sha256').update(await fs.readFile(native)).digest('hex'),engine:info.engine};
  manualReference=Object.fromEntries(info.templateAnchors.map(anchor=>[anchor.name,anchor.userPos]));
  // Read publisher deltas only as independent coverage and output oracles. They are
  // never attached to the input GLB or applied to renderer state.
  const raw=await fs.readFile(template),n=raw.readInt32LE(8),faces=raw.readInt32LE(12),count=raw.readInt32LE(16);let offset=20+n*12+faces*12;
  for(let shape=0;shape<count;shape++){
    const name=raw.subarray(offset,offset+32).toString('ascii').split('\0')[0];offset+=32;
    if(['eyeBlinkLeft','eyeBlinkRight','jawOpen'].includes(name)){const lengths=new Float64Array(n),deltas=new Float64Array(n*3);for(let i=0;i<n*3;i++)deltas[i]=raw.readFloatLE(offset+i*4);for(let i=0;i<n;i++)lengths[i]=Math.hypot(deltas[i*3],deltas[i*3+1],deltas[i*3+2]);coverageReference[name]=lengths;publisherDeltas[name]=deltas;}
    offset+=n*12;
  }
  publisherPositions=Array.from(new Float32Array(info.positions));const groups=new Map();
  for(let i=0;i<n;i++){const key=publisherPositions.slice(i*3,i*3+3).join(',');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(i);}
  coincidentVertices=[...groups.values()].filter(group=>group.length>1);
  const {BufferGeometry,BufferAttribute,Mesh,MeshStandardMaterial,Group,DoubleSide}=await import('three');
  const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js');
  globalThis.FileReader=class {result=null;onload=null;onloadend=null;readAsArrayBuffer(blob){void blob.arrayBuffer().then(v=>{this.result=v;this.onload?.();this.onloadend?.();});}readAsDataURL(blob){void blob.arrayBuffer().then(v=>{this.result=`data:${blob.type};base64,${Buffer.from(v).toString('base64')}`;this.onload?.();this.onloadend?.();});}};
  const geo=new BufferGeometry();geo.setAttribute('position',new BufferAttribute(new Float32Array(info.positions),3));geo.setIndex(info.indices);geo.computeVertexNormals();
  const mesh=new Mesh(geo,new MeshStandardMaterial({color:0xbba18f,roughness:1,side:DoubleSide}));mesh.name='Original_ICT_Neutral';
  const group=new Group();group.add(mesh);group.updateMatrixWorld(true);
  const bytes=Buffer.from(await new GLTFExporter().parseAsync(group,{binary:true}));
  assert.ok(glbDocument(bytes).meshes.every(m=>m.primitives.every(p=>!p.targets?.length)),'fixture has no precomputed input morphs');
  const file=path.join(output,`${prefix}-template-neutral.glb`);await fs.writeFile(file,bytes);
  report.fixture={file:path.basename(file),vertices:info.vertexCount,inputMorphs:0,source:'Original licensed ICT template distributed by QtMeshEditor 3.77.0; generated test GLB, no user asset',sha256:createHash('sha256').update(bytes).digest('hex')};
  return file;
}
async function shot(name){await page.mouse.move(30,30);await page.waitForTimeout(200);const file=`${prefix}-${name}.png`;await page.screenshot({path:path.join(output,file)});report.screenshots.push(file);await flush();}
async function state(){return page.evaluate(()=>window.rigEditor.interaction);}
async function morphState(){return page.evaluate(()=>{const m=window.rigEditor.meshes[0];return {names:Object.keys(m.morphTargetDictionary||{}),weights:Object.fromEntries(Object.entries(m.morphTargetDictionary||{}).map(([name,i])=>[name,m.morphTargetInfluences[i]])),native:m.userData.faceRig,vertices:m.geometry.attributes.position.count};});}
async function input(id,value){await page.locator('#'+id).fill(String(value));await page.locator('#'+id).press('Tab');}
async function drag(a,b,button='left',steps=16){await page.mouse.move(a.x,a.y);await page.mouse.down({button});await page.mouse.move(b.x,b.y,{steps});await page.mouse.up({button});await page.waitForTimeout(200);}
async function openFile(button,file){await application.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);await page.locator('#'+button).click();}
async function saveFile(button,file){await fs.rm(file,{force:true});await application.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},file);await page.locator('#'+button).click();await page.waitForFunction(name=>{const text=document.querySelector('#status').textContent;return text.startsWith('Сохранено:')&&text.includes(name);},path.basename(file),{timeout:120000});assert.ok((await fs.stat(file)).size>1000);}
async function waitOperation(label,limit=5400000){
  const start=performance.now();let previous='';
  // The actual click has already happened; wait briefly for asynchronous UI work.
  await page.waitForTimeout(150);
  while(await page.locator('#progress').isVisible()){
    const text=await page.locator('#progress-label').textContent();
    const percent=await page.locator('#progress-bar').getAttribute('value');
    if(text+' '+percent!==previous){report.progress.push({operation:label,seconds:(performance.now()-start)/1000,text,percent:percent===null?null:Number(percent)});console.log(`${label}: ${text} (${percent??'?'}%)`);previous=text+' '+percent;await flush();}
    assert.ok(performance.now()-start<limit,`${label} exceeded ${limit/1000}s`);
    await page.waitForTimeout(1000);
  }
  return {elapsedMs:performance.now()-start,status:await page.locator('#status').textContent()};
}
async function screenBounds(){return page.evaluate(()=>{
  const e=window.rigEditor,s=e.interaction,c=s.camera,rect=document.querySelector('#viewport canvas').getBoundingClientRect();
  const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>a.map(v=>v/Math.hypot(...a));
  const f=unit(sub(c.target,c.position)),r=unit(cross(f,[0,1,0])),u=cross(r,f),tan=Math.tan(21*Math.PI/180),aspect=rect.width/rect.height;
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const m of e.meshes){const p=m.geometry.attributes.position,a=m.matrixWorld.elements;for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i),w=[a[0]*x+a[4]*y+a[8]*z+a[12],a[1]*x+a[5]*y+a[9]*z+a[13],a[2]*x+a[6]*y+a[10]*z+a[14]],v=sub(w,c.position),depth=dot(v,f);
    const sx=rect.left+(dot(v,r)/(depth*tan*aspect)+1)*rect.width/2,sy=rect.top+(1-dot(v,u)/(depth*tan))*rect.height/2;
    minX=Math.min(minX,sx);maxX=Math.max(maxX,sx);minY=Math.min(minY,sy);maxY=Math.max(maxY,sy);
  }}return {minX,maxX,minY,maxY};
});}
try {
  const model=await fixture();
  const args=process.platform==='linux'?['--no-sandbox','--ozone-platform=headless','--enable-unsafe-swiftshader','--use-angle=swiftshader']:(process.env.RIG_SOFTWARE_RENDERING==='1'?['--enable-unsafe-swiftshader','--use-angle=swiftshader']:[]);
  application=await playwright._electron.launch({executablePath:process.env.RIG_EXECUTABLE||require('electron'),args:[...args,'--force-device-scale-factor=1','--user-data-dir='+path.join(project,'.cache',prefix+'-acceptance'),...(process.env.RIG_EXECUTABLE?[]:[project])],env:{...process.env,XDG_CACHE_HOME:path.join(project,'.cache')},timeout:60000});
  page=await application.firstWindow();page.setDefaultTimeout(30000);
  await application.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0].setSize(1440,1000);});
  page.on('pageerror',e=>report.errors.push(e.message));
  page.on('dialog',async dialog=>{report.errors.push(dialog.message());await dialog.accept();});
  await page.waitForFunction(()=>window.rigEditor?.interaction);
  recorder=await startRecording();
  heartbeat=setInterval(()=>console.log(`face workflow running ${new Date().toISOString()} (${recordStage}${recordStage==='Расчёт'?' · '+(report.progress.at(-1)?.text||''):''})`),15000);
  await openFile('open',model);await page.waitForFunction(()=>window.rigEditor.meshes.length===1);
  assert.equal((await morphState()).names.length,0);
  await page.locator('#front').click();await shot('neutral-input');
  recordStage='Маска';
  assert.equal(await page.locator('#mask-folds').isChecked(),true,'face painting must include folds by default');
  await page.locator('#mask-clear').click();await page.locator('#face-brush').focus();await page.keyboard.press('End');await page.locator('#mask-add').click();
  assert.equal(await page.locator('#face-brush').inputValue(),'0.15');
  // Broad actual brush strokes across front, back and both side views. No mask
  // values are assigned in JavaScript; all coverage is produced by pointer input.
  for(const view of ['front','back','side']){
    console.log(`Painting face mask through UI: ${view}`);
    await page.locator('#'+view).click();await page.waitForTimeout(250);const b=await screenBounds();
    // At maximum brush radius, six real pointer samples across this projected
    // width overlap. Dense rows keep coverage reproducible on slow renderers.
    for(let y=b.minY+5;y<b.maxY;y+=40)await drag({x:b.minX+5,y},{x:b.maxX-5,y},'left',6);
  }
  await page.locator('#front').click();await page.keyboard.press('Escape');
  const painted=await state(),selected=painted.mask.filter(v=>v>0).length;
  assert.ok(selected>26719*.45,`painted face coverage too small (${selected})`);
  report.checks.paintedMask={selected,vertices:painted.mask.length,fraction:selected/painted.mask.length,method:'Real raster brush strokes, max radius, front/back/side'};await shot('painted-mask');
  report.checks.paintCoverage={};
  for(const [name,lengths] of Object.entries(coverageReference)){
    let totalEnergy=0,selectedEnergy=0,maximum=0,excludedMaximum=0,originalMoving=0,excludedMoving=0;
    for(let i=0;i<lengths.length;i++){const value=lengths[i];totalEnergy+=value*value;maximum=Math.max(maximum,value);if(painted.mask[i]>0)selectedEnergy+=value*value;else excludedMaximum=Math.max(excludedMaximum,value);if(value>1e-5){originalMoving++;if(!painted.mask[i])excludedMoving++;}}
    const energyCoverage=selectedEnergy/totalEnergy,excludedRelativeMaximum=excludedMaximum/maximum;
    report.checks.paintCoverage[name]={originalMoving,excludedMoving,energyCoverage,excludedMaximum,excludedRelativeMaximum};
    console.log(`Actual painted ${name} coverage: ${(energyCoverage*100).toFixed(5)}% displacement energy; largest excluded delta ${(excludedRelativeMaximum*100).toFixed(5)}% of publisher maximum`);
    if(name.startsWith('eyeBlink')){await flush();assert.ok(energyCoverage>=.999&&excludedRelativeMaximum<=.01,`${name} paint mask omits moving eyelid surfaces; do not run costly native fit on a torn selection`);}
  }
  await page.locator('#mask-default').click();await page.waitForFunction(()=>Object.keys(window.rigEditor.interaction.landmarks).length===13);
  report.checks.proportionalLandmarks={count:Object.keys((await state()).landmarks).length,status:await page.locator('#status').textContent()};
  if(workflowMode==='automatic'){
    recordStage='Распознавание';
    await page.locator('#face-detect').click();const detection=await waitOperation('ONNX surface detection',300000);
    report.checks.automaticDetection={...detection,info:await page.locator('#detection-info').textContent()};
    assert.match(report.checks.automaticDetection.info,/^Распознано 478 точек/,'real model should produce all 478 detected points');
    await shot('detected-landmarks');
  }else{
    recordStage='Ручные ориентиры';
    const seeded=(await state()).landmarks;
    report.checks.manualLandmarks={method:'Actual mask/proportional UI button, no injected anchors',points:Object.fromEntries(Object.entries(seeded).map(([name,p])=>[name,{actual:p,publisher:manualReference[name],distance:Math.hypot(...p.map((v,i)=>v-manualReference[name][i]))}]))};
    report.checks.manualLandmarks.maximumCanonicalDisplacement=Math.max(...Object.values(report.checks.manualLandmarks.points).map(p=>p.distance));
    report.checks.automaticDetection={executed:false,reason:'Separate explicitly manual13 workflow. Does not pass or replace automatic478 acceptance.'};
    await shot('manual-landmarks');
    assert.ok(report.checks.manualLandmarks.maximumCanonicalDisplacement<1e-4,'manual defaults must preserve existing canonical surface points on the identical template');
  }
  // Keep the actual UI-created anchors of the selected workflow. No injected
  // fixture anchors or native results are allowed in this calculation.
  const landmarksBefore=(await state()).landmarks;
  recordStage='Расчёт';
  await page.locator('#face').click();const calculated=await waitOperation('Original native face rig');
  const rig=await morphState();assert.equal(rig.names.length,51,calculated.status);
  if(workflowMode==='manual')assert.equal(rig.native?.metrics?.anchorCount,13,'manual workflow must use the visible13 landmarks');
  assert.equal(rig.native?.engine?.commit,'c27032eb4378b50ea73c05b290a6b3ef34dab2ac','must run original native core');
  assert.equal(rig.native?.engine?.nricp?.affineWarmStartCorrection,true,'must use documented NRICP warm-start correction');
  assert.ok(['jawOpen','eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight'].every(n=>rig.names.includes(n)));
  report.checks.nativeFaceRig={...calculated,shapeCount:rig.names.length,engine:rig.native.engine,metrics:rig.native.metrics};await shot('native-face-ready');
  // Keep the expensive original-native output reviewable even if a later UI
  // assertion fails. This scene is saved using the same actual toolbar action.
  await saveFile('save',path.join(output,`${prefix}-native-ready.rigscene`));
  recordStage='Выражения';
  report.checks.expressionSliders={};
  for(const name of ['jawOpen','eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight']){
    await page.locator('#reset').click();
    const row=page.locator('#morphs .morph').filter({has:page.locator('small',{hasText:new RegExp('^'+name+'$')})});
    await row.locator('input[type="number"]').fill('0.8');await row.locator('input[type="number"]').press('Tab');
    assert.ok(Math.abs((await morphState()).weights[name]-.8)<1e-6,`${name} UI control must apply requested strength`);
    const change=await page.evaluate(name=>{const e=window.rigEditor,m=e.meshes[0],index=m.morphTargetDictionary[name],a=m.geometry.morphAttributes.position[index],mask=e.interaction.mask;let moved=0,outsideMoved=0,maxDisplacement=0;for(let i=0;i<a.count;i++){const length=.8*Math.hypot(a.getX(i),a.getY(i),a.getZ(i));if(length>1e-8){moved++;if(mask[i]===0)outsideMoved++;}maxDisplacement=Math.max(maxDisplacement,length);}return {moved,outsideMoved,maxDisplacement};},name);
    assert.ok(change.moved>10,`${name} must move actual mesh vertices`);assert.equal(change.outsideMoved,0,`${name} must preserve excluded vertices`);
    report.checks.expressionSliders[name]={weight:.8,...change};await shot('expression-'+name);
  }
  recordStage='Ключи';
  await page.locator('#pose-mode').click();await page.locator('#reset').click();await input('frame',0);await page.locator('#key').click();
  await page.locator('#face-pose').click();await page.locator('#landmark').selectOption('lowerLip');
  const before=await state(),marker=before.projectedLandmarks.lowerLip;assert.ok(marker,'lower-lip control must be visible');
  await drag(marker,{x:marker.x,y:marker.y+34});const posed=await morphState();
  assert.ok(Object.values(posed.weights).some(v=>v>.01),'direct pointer drag must change model morph influences');
  const pointerTarget={x:marker.x,y:marker.y+34};
  await page.waitForFunction(target=>{const actual=window.rigEditor.interaction.projectedLandmarks.lowerLip;return actual&&Math.hypot(actual.x-target.x,actual.y-target.y)<2;},pointerTarget,{timeout:15000});
  const posedMarker=(await state()).projectedLandmarks.lowerLip;
  const screenResidual=Math.hypot(posedMarker.x-pointerTarget.x,posedMarker.y-pointerTarget.y),weightNorm=Math.hypot(...Object.values(posed.weights)),saturated=Object.values(posed.weights).filter(w=>w>.99).length;
  assert.ok(weightNorm<1,`neutral34px lower-lip drag must not create a high-energy cancelling blend (norm ${weightNorm})`);
  assert.equal(saturated,0,'neutral34px lower-lip drag must not saturate competing channels');
  assert.deepEqual((await state()).landmarks,landmarksBefore,'face posing must not move original rest landmarks');
  const deformed=await page.evaluate(()=>{const m=window.rigEditor.meshes[0],p=m.geometry.attributes.position;let max=0,moved=0;for(let i=0;i<p.count;i++){const d=[0,0,0];for(let j=0;j<m.morphTargetInfluences.length;j++){const w=m.morphTargetInfluences[j];if(w){const a=m.geometry.morphAttributes.position[j];d[0]+=w*a.getX(i);d[1]+=w*a.getY(i);d[2]+=w*a.getZ(i);}}const n=Math.hypot(...d);if(n>1e-8)moved++;max=Math.max(max,n);}return {moved,maxDisplacement:max};});
  assert.ok(deformed.moved>10&&deformed.maxDisplacement>1e-5,'actual model vertices must deform');
  report.checks.pointerPose={control:'lowerLip',screenResidualPixels:screenResidual,weightNorm,saturatedChannels:saturated,regressionScope:'Fixed34px downward drag on neutral original-template fixture; low cancelling-coefficient energy is not a general collision proof',weights:Object.fromEntries(Object.entries(posed.weights).filter(([,v])=>v>.001)),...deformed,restLandmarksUnchanged:true};await shot('dragged-expression');
  await input('frame',45);await page.locator('#key').click();await page.locator('#reset').click();
  assert.ok(Object.values((await morphState()).weights).every(v=>v===0));
  await input('frame',90);await page.locator('#key').click();
  assert.deepEqual(await page.evaluate(()=>window.rigEditor.keys.map(k=>k.frame)),[0,45,90]);
  await page.locator('#keys i[title="Кадр 45"]').click();
  assert.ok(Object.values((await morphState()).weights).some(v=>v>.01),'key 45 restores expression');
  await page.locator('#keys i[title="Кадр 90"]').click();assert.ok(Object.values((await morphState()).weights).every(v=>Math.abs(v)<1e-6),'key 90 restores neutral');
  report.checks.timeline={frames:[0,45,90],expressionAt45:true,neutralAt90:true};
  recordStage='Сцена и экспорт';
  const saved=path.join(output,`${prefix}.rigscene`);await saveFile('save',saved);
  const oldUuid=await page.evaluate(()=>window.rigEditor.root.uuid);await openFile('load',saved);
  await page.waitForFunction(uuid=>window.rigEditor.root?.uuid!==uuid,oldUuid);
  assert.deepEqual(await page.evaluate(()=>window.rigEditor.keys.map(k=>k.frame)),[0,45,90]);
  assert.deepEqual((await state()).landmarks,landmarksBefore);assert.deepEqual((await state()).mask,painted.mask);
  assert.equal((await morphState()).names.length,51);
  await page.locator('#keys i[title="Кадр 45"]').click();assert.ok(Object.values((await morphState()).weights).some(v=>v>.01));
  report.checks.saveReopen={project:path.basename(saved),bytes:(await fs.stat(saved)).size,keys:3,morphs:51,maskAndLandmarksPreserved:true};
  const exported=path.join(output,`${prefix}.glb`);await saveFile('export',exported);const exportedBytes=await fs.readFile(exported),document=glbDocument(exportedBytes);
  const names=document.meshes.flatMap(m=>m.extras?.targetNames||[]),channels=document.animations.flatMap(a=>a.channels);
  assert.equal(names.length,51);assert.ok(names.includes('jawOpen'));assert.ok(channels.some(c=>c.target.path==='weights'));
  assert.ok(document.meshes.every(m=>m.primitives.every(p=>!('COLOR_0'in p.attributes))),'temporary mask colors must not export');
  report.checks.export={file:path.basename(exported),bytes:(await fs.stat(exported)).size,shapeCount:names.length,animations:document.animations.length,morphAnimation:true,debugColors:false};await shot('reopened-animation');
  report.checks.publisherComparison=comparePublisherMorphs(exportedBytes);await flush();
  for(const name of ['eyeBlinkLeft','eyeBlinkRight']){
    const metrics=report.checks.publisherComparison.expressions[name];
    assert.ok(metrics.relativeRmsError<.03,`${name} differs from publisher on identical neutral topology: relative RMS ${metrics.relativeRmsError}`);
    assert.ok(metrics.vectorCosine>.995,`${name} movement direction differs from publisher: cosine ${metrics.vectorCosine}`);
    assert.ok(metrics.seamGapRelativeToPublisherMaximum<.01,`${name} splits coincident vertices: gap ${metrics.maxCoincidentGap}`);
  }
  // Stop public recording before showing the ephemeral connection credential.
  if(recorder){report.video=await recorder.stop();recorder=null;await flush();}
  await page.locator('details').filter({has:page.locator('#capture-start')}).locator('summary').click();
  await page.locator('#capture-start').click();await page.waitForFunction(()=>document.querySelector('#capture-info').textContent.includes('Код подключения:'));
  const connection=await page.locator('#capture-info').textContent(),url=connection.match(/http:\/\/[^ ·]+/)?.[0],token=connection.split('Код подключения: ')[1];
  assert.ok(url?.startsWith('http://127.0.0.1:'));assert.ok(token);
  const frame=async(sequence,timestampMs,jawOpen)=>{const response=await fetch(url+'/v1/frame',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({version:1,sessionId:'face-workflow-acceptance',sequence,timestampMs,blendshapes:{jawOpen},headRotation:[0,0,0,1]})});assert.equal(response.status,200);await page.waitForFunction(sequence=>document.querySelector('#status').textContent.includes('кадр '+sequence),sequence);};
  await frame(1,0,.1);assert.ok(Math.abs((await morphState()).weights.jawOpen-.1)<1e-5);
  await page.locator('#capture-neutral').click();await frame(2,100,.55);assert.ok(Math.abs((await morphState()).weights.jawOpen-.5)<1e-5);
  await input('frame',90);await frame(3,200,.55);await page.locator('#capture-record').click();await frame(4,700,.8);
  assert.ok((await page.evaluate(()=>window.rigEditor.keys.map(k=>k.frame))).includes(105),'capture records timestamp-derived key via UI');
  await page.locator('#capture-record').click();await page.locator('#capture-stop').click();await page.waitForFunction(()=>document.querySelector('#capture-info').textContent==='Приём выключен');
  report.checks.capture={transport:'real authenticated HTTP localhost',neutralCalibration:true,jawAfterCalibration:.5,recordedFrame:105,stopped:true,token:'omitted'};
  await shot('capture-recorded-stopped');
  if(workflowMode==='automatic'){
  const savedAutomatic=JSON.parse(await fs.readFile(saved,'utf8')).editorState.automaticAnchors;
  assert.ok(Object.values(savedAutomatic).some(anchors=>anchors.length>0),'automatic anchors must survive the earlier project round trip');
  await page.locator('#landmark-mode').click();
  assert.match(await page.locator('#detection-info').textContent(),/^Ручная настройка/,'explicit manual mode must discard dense anchors without requiring a drag');
  const manualProject=path.join(output,`${prefix}-manual-fallback.rigscene`);await saveFile('save',manualProject);
  const manualState=JSON.parse(await fs.readFile(manualProject,'utf8')).editorState;
  assert.ok(Object.values(manualState.automaticAnchors).every(anchors=>anchors.length===0));
  assert.deepEqual(manualState.landmarks,JSON.parse(await fs.readFile(saved,'utf8')).editorState.landmarks,'switching to manual mode must preserve the visible rest landmarks');
  report.checks.manualFallback={explicitButton:true,denseAnchorsCleared:true,visibleLandmarksPreserved:true,project:path.basename(manualProject)};
  await shot('manual-fallback');
  }else report.checks.manualFallback={executed:false,reason:'No automatic anchors exist in the explicitly manual13 workflow; dense-to-manual switch is covered separately.'};
  assert.deepEqual(report.errors,[],'no unhandled renderer errors or error dialogs');report.passed=true;
}catch(error){report.errors.push(error.stack||String(error));console.error(error.stack||error);if(page){try{await page.locator('#capture-stop').click({timeout:1500});}catch{}try{await shot('failure');}catch{}}process.exitCode=1;
}finally{clearInterval(heartbeat);if(recorder){try{report.video=await recorder.stop();}catch(error){report.errors.push('Recording: '+error.message);report.passed=false;process.exitCode=1;}}report.finishedAt=new Date().toISOString();await flush();await application?.close();console.log(JSON.stringify({passed:report.passed,report:reportFile,checks:Object.keys(report.checks),errors:report.errors}));}
