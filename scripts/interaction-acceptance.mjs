// Real pointer regression for painting, navigation and landmark editing.
// By default launches Electron and creates a project-owned head fixture. It never
// calls rigEditor editing functions; that interface is read only in this suite.
// RIG_EXECUTABLE selects a packaged executable, RIG_INTERACTION_FILE an optional
// local model. RIG_URL instead runs a browser against an already-running server.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { inflateSync, deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
const require=createRequire(import.meta.url);
let playwright;
try {playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright');}
catch(error) {if(process.env.PLAYWRIGHT_MODULE)throw error;playwright=require('/tmp/rig-accept/node_modules/playwright');}
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const validation=path.join(project,'validation');
await fs.mkdir(validation,{recursive:true});
const report={passed:false,platform:process.platform,windowsExecuted:process.platform==='win32',
  executable:process.env.RIG_EXECUTABLE||null,headlessSoftwareRendering:process.platform==='linux'||process.env.RIG_SOFTWARE_RENDERING==='1',
  fixture:null,checks:{},errors:[],screenshots:[]};

// Decode actual screenshots using Node only so CI needs no image package.
function decodePng(bytes) {
  const chunks=[];let width=0,height=0,channels=0;
  for(let i=8;i<bytes.length;) {const len=bytes.readUInt32BE(i),name=bytes.toString('ascii',i+4,i+8),data=bytes.subarray(i+8,i+8+len);if(name==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);assert.equal(data[8],8,'8-bit screenshot');assert.ok(data[9]===6||data[9]===2,'RGB(A) screenshot');channels=data[9]===6?4:3;}if(name==='IDAT')chunks.push(data);i+=len+12;}
  const raw=inflateSync(Buffer.concat(chunks)),stride=width*channels,pixels=Buffer.alloc(height*stride);let p=0;
  const paeth=(a,b,c)=>{const v=a+b-c,pa=Math.abs(v-a),pb=Math.abs(v-b),pc=Math.abs(v-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++){const filter=raw[p++];for(let x=0;x<stride;x++){const left=x>=channels?pixels[y*stride+x-channels]:0,above=y?pixels[(y-1)*stride+x]:0,upperLeft=y&&x>=channels?pixels[(y-1)*stride+x-channels]:0;let v=raw[p++];if(filter===1)v+=left;else if(filter===2)v+=above;else if(filter===3)v+=Math.floor((left+above)/2);else if(filter===4)v+=paeth(left,above,upperLeft);else assert.equal(filter,0);pixels[y*stride+x]=v&255;}}
  return {width,height,channels,pixels};
}
function sample(png,point,radius=5) {const rgb=[0,0,0];let n=0;for(let y=Math.max(0,Math.round(point.y)-radius);y<=Math.min(png.height-1,Math.round(point.y)+radius);y++)for(let x=Math.max(0,Math.round(point.x)-radius);x<=Math.min(png.width-1,Math.round(point.x)+radius);x++){for(let k=0;k<3;k++)rgb[k]+=png.pixels[(y*png.width+x)*png.channels+k];n++;}return rgb.map(v=>v/n);}
function luminanceDeviation(png,point,radius=30) {const values=[];for(let y=Math.max(0,Math.round(point.y)-radius);y<=Math.min(png.height-1,Math.round(point.y)+radius);y++)for(let x=Math.max(0,Math.round(point.x)-radius);x<=Math.min(png.width-1,Math.round(point.x)+radius);x++){const i=(y*png.width+x)*png.channels;values.push(.2126*png.pixels[i]+.7152*png.pixels[i+1]+.0722*png.pixels[i+2]);}const mean=values.reduce((a,b)=>a+b,0)/values.length;return Math.sqrt(values.reduce((sum,v)=>sum+(v-mean)**2,0)/values.length);}
// Tiny embedded checker for a genuinely textured CI fixture, no DOM/canvas or
// user asset required. PNG CRC and GLB lengths are generated here explicitly.
function checkerPng() {
  const crc=bytes=>{let c=0xffffffff;for(const byte of bytes){c^=byte;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
  const chunk=(name,data)=>{const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(name,4,'ascii');data.copy(b,8);b.writeUInt32BE(crc(b.subarray(4,b.length-4)),b.length-4);return b;};
  const header=Buffer.alloc(13);header.writeUInt32BE(64,0);header.writeUInt32BE(64,4);header[8]=8;header[9]=6;
  const pixels=Buffer.alloc(64*(1+64*4));for(let y=0;y<64;y++)for(let x=0;x<64;x++){const c=((x>>3)+(y>>3))%2?[205,172,140,255]:[70,92,115,255];for(let k=0;k<4;k++)pixels[y*257+1+x*4+k]=c[k];}
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
function addChecker(glb) {
  const source=Buffer.from(glb),jl=source.readUInt32LE(12),doc=JSON.parse(source.subarray(20,20+jl).toString());
  const binStart=20+jl+8,bin=source.subarray(binStart,binStart+source.readUInt32LE(20+jl)),png=checkerPng();
  const view=doc.bufferViews.length;doc.bufferViews.push({buffer:0,byteOffset:bin.length,byteLength:png.length});
  doc.images=[{bufferView:view,mimeType:'image/png'}];doc.samplers=[{magFilter:9729,minFilter:9729,wrapS:10497,wrapT:10497}];doc.textures=[{source:0,sampler:0}];
  doc.materials[0].pbrMetallicRoughness.baseColorTexture={index:0};doc.buffers[0].byteLength=bin.length+png.length;
  const json=Buffer.from(JSON.stringify(doc)),jp=Buffer.alloc(Math.ceil(json.length/4)*4,32);json.copy(jp);
  const bp=Buffer.alloc(Math.ceil((bin.length+png.length)/4)*4);bin.copy(bp);png.copy(bp,bin.length);
  const out=Buffer.alloc(12+8+jp.length+8+bp.length);out.write('glTF');out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(jp.length,12);out.write('JSON',16);jp.copy(out,20);out.writeUInt32LE(bp.length,20+jp.length);out.write('BIN\0',24+jp.length);bp.copy(out,28+jp.length);return out;
}
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
function sameMask(a,b,label){assert.deepEqual(a.mask,b.mask,label);}
function selected(snapshot){return snapshot.mask.filter(v=>v>0).length;}

async function createFixture() {
  const {SphereGeometry,Mesh,MeshStandardMaterial,Group}=await import('three');
  const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js');
  globalThis.FileReader=class {result=null;onload=null;onloadend=null;readAsArrayBuffer(blob){void blob.arrayBuffer().then(v=>{this.result=v;this.onload?.();this.onloadend?.();});}readAsDataURL(blob){void blob.arrayBuffer().then(v=>{this.result=`data:${blob.type};base64,${Buffer.from(v).toString('base64')}`;this.onload?.();this.onloadend?.();});}};
  const geo=new SphereGeometry(1,96,64);geo.scale(.40,.60,.27);geo.translate(0,.60,0);
  const mesh=new Mesh(geo,new MeshStandardMaterial({color:0xbba79a,roughness:.7}));mesh.name='Interaction_Head';
  const scene=new Group();scene.add(mesh);scene.updateMatrixWorld(true);
  const glb=await new GLTFExporter().parseAsync(scene,{binary:true});
  const fixture=path.join(validation,'interaction-head.glb');await fs.writeFile(fixture,addChecker(glb));
  return fixture;
}
const fixture=process.env.RIG_INTERACTION_FILE?path.resolve(process.env.RIG_INTERACTION_FILE):await createFixture();
report.fixture={file:path.basename(fixture),projectOwned:!process.env.RIG_INTERACTION_FILE,userAsset:!!process.env.RIG_INTERACTION_FILE};
let application,browser,page;
try {
  if(process.env.RIG_URL){
    const executablePath=process.env.CHROMIUM_PATH||(process.platform==='linux'?'/usr/bin/chromium':undefined);
    browser=await playwright.chromium.launch({executablePath,headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader',...(process.platform==='linux'?['--no-sandbox']:[])]});
    page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1});await page.goto(process.env.RIG_URL);
  } else {
    const args=process.platform==='linux'?['--no-sandbox','--ozone-platform=headless','--enable-unsafe-swiftshader','--use-angle=swiftshader']:(process.env.RIG_SOFTWARE_RENDERING==='1'?['--enable-unsafe-swiftshader','--use-angle=swiftshader']:[]);
    application=await playwright._electron.launch({executablePath:process.env.RIG_EXECUTABLE||require('electron'),args:[...args,'--force-device-scale-factor=1','--user-data-dir='+path.join(project,'.cache','interaction-acceptance'),...(process.env.RIG_EXECUTABLE?[]:[project])],env:{...process.env,XDG_CACHE_HOME:path.join(project,'.cache')},timeout:60000});
    page=await application.firstWindow();
    await application.evaluate(({BrowserWindow})=>{BrowserWindow.getAllWindows()[0].setSize(1440,1000);});
  }
  page.setDefaultTimeout(30000);
  page.on('pageerror',e=>report.errors.push(e.message));
  await page.waitForFunction(()=>window.rigEditor?.interaction);
  await page.locator('#open').waitFor();
  if(application){await application.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},fixture);await page.locator('#open').click();}
  else {const chooser=page.waitForEvent('filechooser');await page.locator('#open').click();await (await chooser).setFiles(fixture);}
  await page.waitForFunction(()=>window.rigEditor.meshes.length>0);
  await page.locator('#frame-model').click();await page.locator('#front').click();await page.waitForTimeout(500);
  const state=()=>page.evaluate(()=>window.rigEditor.interaction);
  const canvas=page.locator('#viewport canvas');const rect=await canvas.boundingBox();assert.ok(rect);
  const center={x:rect.x+rect.width/2,y:rect.y+rect.height/2};
  const first={x:center.x-45,y:center.y},second={x:center.x+45,y:center.y};
  const snap=async(name)=>{await page.mouse.move(30,30);await page.waitForTimeout(150);const file=`interaction-${name}.png`;const png=await page.screenshot({path:path.join(validation,file)});report.screenshots.push(file);return decodePng(png);};
  const drag=async(from,to,button='left')=>{await page.mouse.move(from.x,from.y);await page.mouse.down({button});await page.mouse.move(to.x,to.y,{steps:10});await page.mouse.up({button});await page.waitForTimeout(250);};
  const textures=()=>page.evaluate(()=>window.rigEditor.meshes.flatMap(m=>(Array.isArray(m.material)?m.material:[m.material]).map(mat=>({type:mat.type,texture:mat.map?.uuid??null,width:mat.map?.image?.width??0,height:mat.map?.image?.height??0}))));
  const originalTextures=await textures();assert.ok(originalTextures.some(m=>m.width>0),'fixture must have a loaded surface texture');
  const originalImage=await snap('textured-before-mask');
  await page.locator('#mask-clear').click();
  await page.locator('#face-brush').fill('0.035');await page.locator('#face-brush').dispatchEvent('input');
  await page.locator('#mask-add').click();await page.mouse.move(first.x,first.y);
  assert.equal((await state()).tool,'mask-add');
  assert.ok((await state()).brushVisible,'brush outline must be visible over model');
  report.checks.brushOutline=true;
  await drag({x:first.x,y:first.y-35},{x:first.x,y:first.y+35});
  const a=await state();assert.ok(selected(a)>10,'first real brush stroke selected surface vertices');
  const imageA=await snap('first-stroke');const firstRgb=sample(imageA,first);
  assert.ok(Math.max(...firstRgb)-Math.min(...firstRgb)>35,'first mask stroke has a saturated visible overlay');
  await drag({x:second.x,y:second.y-35},{x:second.x,y:second.y+35});
  const b=await state();assert.ok(selected(b)>selected(a),'second stroke increases selection');
  for(let i=0;i<a.mask.length;i++)if(a.mask[i]>0)assert.equal(b.mask[i],a.mask[i],'second stroke must preserve first stroke');
  const imageB=await snap('second-stroke');const keptRgb=sample(imageB,first),newRgb=sample(imageB,second),unselectedRgb=sample(imageB,{x:center.x,y:center.y-100});
  assert.ok(distance(firstRgb,keptRgb)<12,`first overlay changed after second stroke: ${firstRgb} -> ${keptRgb}`);
  assert.ok(Math.max(...keptRgb)-Math.min(...keptRgb)>35,'mask must not become grey after repeated painting');
  assert.ok(Math.max(...newRgb)-Math.min(...newRgb)>35,'second stroke is visible');
  assert.ok(distance(keptRgb,unselectedRgb)>50,'selected and unselected surface must have visible contrast');
  report.checks.repeatedMaskOverlay={firstSelected:selected(a),secondSelected:selected(b),firstRgb,keptRgb,newRgb,unselectedRgb};
  const overlayTextures=await textures();assert.equal(overlayTextures.length,originalTextures.length);
  for(let i=0;i<originalTextures.length;i++){assert.equal(overlayTextures[i].texture,originalTextures[i].texture,'mask preview retains source texture object');assert.equal(overlayTextures[i].width,originalTextures[i].width);assert.equal(overlayTextures[i].height,originalTextures[i].height);assert.ok(['MeshStandardMaterial','MeshPhysicalMaterial'].includes(overlayTextures[i].type),'mask preview must retain lit surface shading');}
  const detailPoint={x:center.x,y:center.y-100};const originalDeviation=luminanceDeviation(originalImage,detailPoint),overlayDeviation=luminanceDeviation(imageB,detailPoint);
  assert.ok(originalDeviation>2,'unpainted test patch must contain visible surface detail');
  assert.ok(overlayDeviation>Math.max(2,originalDeviation*.35),`mask preview flattened facial detail: luminance deviation ${originalDeviation} -> ${overlayDeviation}`);
  report.checks.textureAndSurfaceDetail={sourceTextures:originalTextures.map(({texture,...m})=>m),overlayTextures:overlayTextures.map(({texture,...m})=>m),originalDeviation,overlayDeviation};

  const beforeRotate=await state();await drag(center,{x:center.x+95,y:center.y+25},'middle');const rotated=await state();
  assert.ok(distance(beforeRotate.camera.position,rotated.camera.position)>.02,'MMB must rotate while painting');sameMask(beforeRotate,rotated,'MMB must not paint');
  report.checks.middleRotateNoPaint=true;
  const beforePan=await state();await drag(center,{x:center.x-60,y:center.y+25},'right');const panned=await state();
  assert.ok(distance(beforePan.camera.target,panned.camera.target)>.01,'RMB must pan while painting');sameMask(beforePan,panned,'RMB must not paint');
  report.checks.rightPanNoPaint=true;
  const beforeZoom=await state();await page.mouse.move(center.x,center.y);await page.mouse.wheel(0,-120);await page.waitForTimeout(300);const zoomed=await state();
  assert.ok(distance(beforeZoom.camera.position,beforeZoom.camera.target)>distance(zoomed.camera.position,zoomed.camera.target),'wheel must zoom');sameMask(beforeZoom,zoomed,'wheel must not paint');report.checks.wheelZoomNoPaint=true;
  // OS focus loss may omit the matching pointerup. Start a real MMB gesture,
  // blur, then deliver mouse movement with no buttons, without first releasing
  // the test driver's middle button (a release would hide a missing blur fix).
  const beforeMiddleBlur=await state();await page.mouse.move(center.x,center.y);await page.mouse.down({button:'middle'});await page.mouse.move(center.x+30,center.y+12,{steps:5});
  const navigationStarted=await state();assert.ok(distance(beforeMiddleBlur.camera.position,navigationStarted.camera.position)>.001,'MMB gesture started before focus loss');
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));const navigationCancelled=await state();
  for(let i=1;i<=5;i++)await canvas.dispatchEvent('pointermove',{pointerId:1,pointerType:'mouse',isPrimary:true,button:-1,buttons:0,clientX:center.x+30+i*12,clientY:center.y+12+i*4});
  await page.waitForTimeout(100);const afterMiddleBlur=await state();
  assert.ok(distance(navigationCancelled.camera.position,afterMiddleBlur.camera.position)<1e-5,'movement after lost focus must not continue rotating');
  assert.ok(distance(navigationCancelled.camera.target,afterMiddleBlur.camera.target)<1e-5,'movement after lost focus must not continue panning');sameMask(navigationCancelled,afterMiddleBlur,'focus loss during MMB must not paint');
  await page.mouse.up({button:'middle'});await page.mouse.move(center.x-60,center.y-20);await page.waitForTimeout(100);
  assert.ok(distance(afterMiddleBlur.camera.position,(await state()).camera.position)<1e-5,'free pointer motion stays inactive after MMB focus loss');
  report.checks.middleDragBlurCleanup=true;
  await page.locator('#frame-model').click();await page.locator('#front').click();await page.waitForTimeout(300);

  await page.locator('#mask-add').click();assert.equal((await state()).tool,'select','second click toggles paint off');const beforeSelect=await state();
  await drag(first,second);sameMask(beforeSelect,await state(),'selection drag must not paint');report.checks.paintToggleOff=true;
  await page.locator('#mask-add').click();await page.keyboard.press('Escape');assert.equal((await state()).tool,'select','Escape exits paint');report.checks.escapeExitsPaint=true;
  await page.locator('#mask-add').click();await page.locator('#select-tool').click();assert.equal((await state()).tool,'select','selection button exits paint');report.checks.explicitSelection=true;

  // Simulate cancellation from the OS during a held stroke, then move while the
  // physical mouse remains down. Cancellation must end the application stroke.
  for(const event of ['pointercancel','blur']){
    await page.locator('#mask-add').click();await page.mouse.move(center.x,center.y-60);await page.mouse.down();
    if(event==='pointercancel')await canvas.dispatchEvent('pointercancel',{pointerId:1,pointerType:'mouse',button:0,buttons:0});
    else await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    const cancelled=await state();await page.mouse.move(center.x,center.y+95,{steps:10});await page.mouse.up();sameMask(cancelled,await state(),`${event} must terminate paint stroke`);
    await page.keyboard.press('Escape');report.checks[event==='pointercancel'?'pointerCancelCleanup':'blurCleanup']=true;
  }

  // Confirm prior navigation has settled before attributing any camera motion
  // to the independent marker-drag gesture (also robust on slower renderers).
  let previousCamera=(await state()).camera,stable=0;
  for(let i=0;i<150&&stable<3;i++){await page.waitForTimeout(100);const next=(await state()).camera;if(distance(previousCamera.position,next.position)+distance(previousCamera.target,next.target)<1e-5)stable++;else stable=0;previousCamera=next;}
  assert.equal(stable,3,'camera stable before independent marker-drag check');
  await page.locator('#mask-add').click();await page.locator('#mask-default').click();
  await page.waitForFunction(()=>window.rigEditor.interaction.tool==='landmark'&&Object.keys(window.rigEditor.interaction.landmarks).length===13);
  const seeded=await state();assert.equal(seeded.tool,'landmark','seeding landmarks enters marker editing with painting off');assert.equal(Object.keys(seeded.landmarks).length,13);
  report.checks.defaultsExitPaint=true;
  const nose=seeded.projectedLandmarks.nose;assert.ok(nose&&Number.isFinite(nose.x)&&Number.isFinite(nose.y),'visible nose marker has page coordinates');
  await page.mouse.click(nose.x,nose.y);const picked=await state();assert.equal(picked.selectedLandmark,'nose','visible marker selectable directly');sameMask(seeded,picked,'marker selection must not paint');
  await drag(nose,{x:nose.x+22,y:nose.y+16});const moved=await state();
  assert.ok(distance(seeded.landmarks.nose,moved.landmarks.nose)>.001,'dragging the marker changes its model-space position');
  sameMask(seeded,moved,'marker drag must not change mask');assert.ok(distance(seeded.camera.position,moved.camera.position)<.001,'marker drag must not orbit camera');
  for(const [key,value] of Object.entries(seeded.landmarks))if(key!=='nose')assert.deepEqual(moved.landmarks[key],value,`unselected marker ${key} unchanged`);
  const markerOnSurface=await page.evaluate(()=>{
    const e=window.rigEditor,q=e.interaction.landmarks.nose,m=e.meshes[0],p=m.geometry.attributes.position,index=m.geometry.index;
    const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],sub=(a,b)=>a.map((v,k)=>v-b[k]);
    const at=i=>[p.getX(i),p.getY(i),p.getZ(i)];
    for(let i=0;i<(index?.count??p.count);i+=3){
      const a=at(index?index.getX(i):i),b=at(index?index.getX(i+1):i+1),c=at(index?index.getX(i+2):i+2);
      const u=sub(b,a),v=sub(c,a),w=sub(q,a),n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]],length=Math.hypot(...n);
      if(length<1e-12||Math.abs(dot(w,n))/length>1e-5)continue;
      const uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),wu=dot(w,u),wv=dot(w,v),den=uu*vv-uv*uv;if(den<1e-18)continue;
      const s=(wu*vv-wv*uv)/den,t=(wv*uu-wu*uv)/den;if(s>=-1e-4&&t>=-1e-4&&s+t<=1.0001)return true;
    }
    return false;
  });
  assert.ok(markerOnSurface,'dragged landmark lies on an actual mesh triangle');
  const projected=moved.projectedLandmarks.nose;
  assert.ok(Math.hypot(projected.x-(nose.x+22),projected.y-(nose.y+16))<2,'dragged marker follows pointer on screen');
  report.checks.markerPickDrag={old:seeded.landmarks.nose,new:moved.landmarks.nose,onMeshSurface:markerOnSurface};await snap('marker-dragged');

  // This regression verifies an actual native job's start/cancel lifecycle.
  // done=0 is the helper's validated startup callback, not a completed fit level.
  // Its deliberately partial painted ROI is not a valid quality acceptance
  // fixture. Full successful 51-shape solves are mandatory in the separate
  // native-face-acceptance and native full-workflow suites.
  const morphCounts=await page.evaluate(()=>window.rigEditor.meshes.map(m=>m.geometry.morphAttributes.position?.length??0));
  await page.evaluate(()=>{if(!window.desktop?.onFaceProgress)throw new Error('Native Electron bridge required for interaction acceptance');window.__interactionNativeProgress=[];window.__interactionNativeUnsubscribe=window.desktop.onFaceProgress(p=>window.__interactionNativeProgress.push(p));});
  await page.locator('#mask-add').click();await page.locator('#face').click();
  await page.waitForFunction(()=>window.__interactionNativeProgress.length>0,null,{timeout:60000});
  const started=await state();assert.equal(started.tool,'landmark','starting face rig exits painting');sameMask(moved,started,'native job start preserves mask');
  const actualProgress=await page.evaluate(()=>window.__interactionNativeProgress.slice());
  assert.ok(actualProgress.some(p=>Number.isFinite(p.done)&&p.total>0),'native worker emitted actual startup or fitting progress');
  await page.locator('#cancel').click();
  await page.locator('.toast').filter({hasText:'Расчёт отменён'}).waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('#progress').hidden);
  const complete=await state();assert.equal(complete.tool,'landmark','cancelled rig leaves marker editing with painting off');sameMask(moved,complete,'cancelling native calculation preserves mask');
  assert.deepEqual(await page.evaluate(()=>window.rigEditor.meshes.map(m=>m.geometry.morphAttributes.position?.length??0)),morphCounts,'cancelled calculation must not apply partial morphs');
  await drag(center,{x:center.x+70,y:center.y+20},'middle');const navigated=await state();
  assert.ok(distance(complete.camera.position,navigated.camera.position)>.02,'navigation resumes after cancellation');sameMask(complete,navigated,'post-cancel navigation must not paint');
  await page.evaluate(()=>window.__interactionNativeUnsubscribe());
  report.checks.rigExitsPaint={nativeProgress:actualProgress,cancelled:true,noPartialMorphs:true,navigationResumed:true};
  assert.equal(report.errors.length,0,'renderer exceptions');
  report.passed=true;
} catch(error){report.failure=error.stack;try{if(page){const file='interaction-failure.png';await page.screenshot({path:path.join(validation,file)});report.screenshots.push(file);report.lastState=await page.evaluate(()=>{const s=window.rigEditor?.interaction;return s?{...s,mask:{length:s.mask.length,selected:s.mask.filter(x=>x>0).length},nativeProgress:window.__interactionNativeProgress??[],progressHidden:document.querySelector('#progress')?.hidden,progressLabel:document.querySelector('#progress-label')?.textContent,toasts:[...document.querySelectorAll('.toast')].map(e=>e.textContent)}:null;});}}catch{}}
finally {await fs.writeFile(path.join(validation,'interaction-acceptance.json'),JSON.stringify(report,null,2));await application?.close();await browser?.close();console.log(JSON.stringify(report,null,2));}
if(!report.passed)process.exitCode=1;
