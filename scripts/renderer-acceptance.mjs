import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || '/tmp/rig-accept/node_modules/playwright/index.mjs');
const project = process.cwd();
const validation = path.join(project, 'validation');
const report = { environment: 'Debian 13, Chromium headless, SwiftShader software WebGL; not Windows or Iris Xe', checks: {}, errors: [], consoleErrors: [] };
const browser = await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage']});
const context = await browser.newContext({viewport:{width:1440,height:1000},recordVideo:{dir:path.join(validation,'video'),size:{width:1440,height:1000}}});
const page = await context.newPage();
page.on('pageerror', error => report.errors.push(error.message));
page.on('console', message => {if(message.type()==='error') report.consoleErrors.push(message.text());});
page.setDefaultTimeout(120000);
const now=performance.now();
try {
  await page.goto('http://127.0.0.1:4173',{waitUntil:'networkidle'});
  await page.waitForFunction(()=>window.rigEditor);
  report.initialReadyMs=performance.now()-now;
  report.renderer = await page.evaluate(()=>{const gl=document.querySelector('canvas').getContext('webgl2');const ext=gl.getExtension('WEBGL_debug_renderer_info');return {renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),app:window.rigEditor.metrics};});
  await page.screenshot({path:path.join(validation,'editor-empty.png')});
  async function loadModel(file) {
    const chooser=page.waitForEvent('filechooser');await page.locator('#open').click();await (await chooser).setFiles(file);
    await page.waitForFunction(()=>window.rigEditor.meshes.length>0);
  }
  await loadModel(path.join(validation,'humanoid-unrigged.glb'));
  report.checks.humanoidImport=await page.evaluate(()=>({vertices:window.rigEditor.meshes.reduce((n,m)=>n+m.geometry.attributes.position.count,0),meshes:window.rigEditor.meshes.length,textured:window.rigEditor.meshes.every(m=>(Array.isArray(m.material)?m.material:[m.material]).some(x=>x.map))}));
  assert.ok(report.checks.humanoidImport.textured);
  const bodyStart=performance.now();await page.evaluate(()=>window.rigEditor.bodyRig()); console.log('Body completed'); report.bodyRigMs=performance.now()-bodyStart;
  report.checks.body=await page.evaluate(()=>({bones:window.rigEditor.bones.map(b=>b.name),skinned:window.rigEditor.meshes.every(m=>m.isSkinnedMesh)}));
  assert.ok(report.checks.body.skinned);assert.ok(report.checks.body.bones.includes('Head'));
  await page.locator('#front').click();
  await page.screenshot({path:path.join(validation,'editor-body.png')});
  // Fit a joint via the real rest-mode input then recompute weights.
  await page.locator('#rest-mode').click();
  await page.evaluate(()=>window.rigEditor.selectBone(window.rigEditor.bones.find(b=>b.name==='LeftForeArm')));
  const jointInput=page.locator('#bone-fields input').first();const oldJoint=Number(await jointInput.inputValue());await jointInput.fill(String(oldJoint+.01));await jointInput.dispatchEvent('change');
  const adjusted=await page.evaluate(()=>window.rigEditor.bones.find(b=>b.name==='LeftForeArm').position.x);
  assert.ok(Math.abs(adjusted-oldJoint-.01)<1e-5);
  await page.evaluate(()=>window.rigEditor.bodyRig(true));
  await page.locator('#pose-mode').click();
  report.checks.rebindAfterRestEdit=true;
  await page.evaluate(()=>{
    const editor=window.rigEditor,m=editor.meshes[0],p=m.geometry.attributes.position;
    const mask=Array.from({length:p.count},(_,i)=>(p.getY(i)>1.65&&p.getZ(i)>.035&&Math.abs(p.getX(i))<.145)?1:0);
    const lm={nose:[0,1.825,.16],chin:[0,1.66,.08],eyeLeft:[.051,1.865,.135],eyeRight:[-.051,1.865,.135],mouthLeft:[.045,1.758,.137],mouthRight:[-.045,1.758,.137],upperLip:[0,1.765,.137],lowerLip:[0,1.751,.137],browLeft:[.051,1.905,.128],browRight:[-.051,1.905,.128],forehead:[0,1.98,.08]};
    editor.setFace(0,mask,lm);
  });
  const faceStart=performance.now();await page.evaluate(()=>window.rigEditor.faceRig());report.faceRigMs=performance.now()-faceStart; console.log('Face completed');
  await page.evaluate(()=>{const e=window.rigEditor;e.resetPose();e.capture(0);const arm=e.bones.find(b=>b.name==='LeftForeArm'),head=e.bones.find(b=>b.name==='Head');arm.rotation.z=1.1;arm.scale.x=1.15;head.rotation.y=.55;const m=e.meshes[0];m.morphTargetInfluences[m.morphTargetDictionary.jawOpen]=.9;e.capture(45);});
  await page.screenshot({path:path.join(validation,'editor-combined-pose.png')});
  await page.evaluate(()=>{window.rigEditor.resetPose();window.rigEditor.capture(90);window.rigEditor.seek(22.5);});
  report.checks.midpoint=await page.evaluate(()=>{const e=window.rigEditor,m=e.meshes[0];return {arm:e.bones.find(b=>b.name==='LeftForeArm').quaternion.toArray(),head:e.bones.find(b=>b.name==='Head').quaternion.toArray(),jaw:m.morphTargetInfluences[m.morphTargetDictionary.jawOpen]};});
  assert.ok(Math.abs(report.checks.midpoint.jaw-.45)<1e-5);
  const outputEvent=page.waitForEvent('download'); await page.locator('#export').click(); await (await outputEvent).saveAs(path.join(validation,'combined-animation.glb')); console.log('Combined GLB downloaded');
  const savedEvent=page.waitForEvent('download'); await page.locator('#save').click(); await (await savedEvent).saveAs(path.join(validation,'combined.rigscene')); console.log('Project saved');
  const savedPrevious=await page.evaluate(()=>window.rigEditor.root.uuid); const savedChooser=page.waitForEvent('filechooser'); await page.locator('#load').click(); await (await savedChooser).setFiles(path.join(validation,'combined.rigscene')); await page.waitForFunction(uuid=>window.rigEditor.root.uuid!==uuid,savedPrevious);
  await page.evaluate(()=>window.rigEditor.seek(45));
  report.checks.projectReload=await page.evaluate(()=>{const e=window.rigEditor,m=e.meshes[0];return {keys:e.keys.length,bones:e.bones.length,shapes:Object.keys(m.morphTargetDictionary).length,jaw:m.morphTargetInfluences[m.morphTargetDictionary.jawOpen]};});
  assert.equal(report.checks.projectReload.keys,3);assert.ok(Math.abs(report.checks.projectReload.jaw-.9)<1e-5);
  // An actual playback interval. Performance is software renderer + video recording.
  await page.locator('#frame').fill('0');await page.locator('#frame').dispatchEvent('change');await page.locator('#play').click();
  await page.waitForTimeout(6000);report.softwarePlayback=await page.evaluate(()=>({...window.rigEditor.metrics,jsHeapBytes:performance.memory?.usedJSHeapSize}));await page.locator('#play').click();
  await page.locator('#reset').click();
  report.checks.reset=await page.evaluate(()=>{const e=window.rigEditor,m=e.meshes[0];return {armRotation:e.bones.find(b=>b.name==='LeftForeArm').quaternion.toArray(),armPosition:e.bones.find(b=>b.name==='LeftForeArm').position.toArray(),jaw:m.morphTargetInfluences[m.morphTargetDictionary.jawOpen]};});
  assert.ok(Math.abs(report.checks.reset.armPosition[0]-adjusted)<1e-5);assert.equal(report.checks.reset.jaw,0);
  await page.evaluate(()=>{window.rigEditor.bones.find(b=>b.name==='LeftForeArm').rotation.z=.4;});
  await page.locator('#frame').fill('15');await page.locator('#frame').dispatchEvent('change');
  await page.locator('#key').click();
  report.checks.poseThenChooseFrame=await page.evaluate(()=>{const key=window.rigEditor.keys.find(k=>k.frame===15);return key?.bones.LeftForeArm.quaternion;});
  assert.ok(Math.abs(report.checks.poseThenChooseFrame[2]-Math.sin(.2))<1e-5);
  await page.locator('#delete-key').click();
  const headPath=process.env.RIG_HEAD_FILE||'/workspace/attachments/03b07c4b-ba55-41df-856f-a0ad2f5046e4/исходник.glb';
  const previous=await page.evaluate(()=>window.rigEditor.root.uuid);await loadModel(headPath);await page.waitForFunction(uuid=>window.rigEditor.root.uuid!==uuid,previous);
  const fixture=JSON.parse(await fs.readFile(path.join(validation,'head-fixture.json'),'utf8'));
  await page.evaluate(f=>window.rigEditor.setFace(0,f.mask,f.landmarks),{mask:fixture.mask,landmarks:fixture.landmarks});
  await page.locator('#front').click();await page.locator('#mask-view').click();await page.screenshot({path:path.join(validation,'editor-head-mask.png')});
  await page.evaluate(()=>window.rigEditor.faceRig());
  report.checks.headMask=await page.evaluate(mask=>{const m=window.rigEditor.meshes[0],a=m.geometry.morphAttributes.position;let outsideMoved=0;for(let i=0;i<mask.length;i++)if(mask[i]===0)for(const shape of a)if(shape.getX(i)||shape.getY(i)||shape.getZ(i))outsideMoved++;return {outsideMoved,selected:mask.filter(x=>x>0).length,shapes:a.length};},fixture.mask);
  assert.equal(report.checks.headMask.outsideMoved,0);
  await page.evaluate(()=>{const e=window.rigEditor,m=e.meshes[0];e.capture(0);m.morphTargetInfluences[m.morphTargetDictionary.jawOpen]=1;e.capture(20);e.resetPose();m.morphTargetInfluences[m.morphTargetDictionary.eyeBlinkLeft]=1;e.capture(40);e.resetPose();m.morphTargetInfluences[m.morphTargetDictionary.eyeBlinkRight]=1;e.capture(60);e.resetPose();m.morphTargetInfluences[m.morphTargetDictionary.mouthSmileLeft]=1;m.morphTargetInfluences[m.morphTargetDictionary.mouthSmileRight]=1;e.capture(80);e.resetPose();e.capture(90);e.seek(20);});
  await page.screenshot({path:path.join(validation,'editor-head-jaw.png')});
  await page.evaluate(()=>window.rigEditor.seek(40));await page.screenshot({path:path.join(validation,'editor-head-blink-left.png')});
  await page.evaluate(()=>window.rigEditor.seek(60));await page.screenshot({path:path.join(validation,'editor-head-blink-right.png')});
  await page.evaluate(()=>window.rigEditor.seek(80));await page.screenshot({path:path.join(validation,'editor-head-smile.png')});
  const headEvent=page.waitForEvent('download'); await page.locator('#export').click(); await (await headEvent).saveAs(path.join(validation,'head-face.glb')); console.log('Head GLB downloaded');
  const headBlob=await fs.readFile(path.join(validation,'head-face.glb'));const headJson=JSON.parse(headBlob.subarray(20,20+headBlob.readUInt32LE(12)).toString());
  report.checks.previewColorsNotExported=headJson.meshes.every(m=>m.primitives.every(p=>!('COLOR_0' in p.attributes)));
  assert.ok(report.checks.previewColorsNotExported);
  // Exercise FBX with an embedded checker through the ordinary picker.
  const beforeFbx=await page.evaluate(()=>window.rigEditor.root.uuid);
  await loadModel(path.join(validation,'humanoid-import.fbx'));await page.waitForFunction(uuid=>window.rigEditor.root.uuid!==uuid,beforeFbx);
  await page.waitForTimeout(1000);
  report.checks.fbx=await page.evaluate(()=>({vertices:window.rigEditor.meshes.reduce((n,m)=>n+m.geometry.attributes.position.count,0),textured:window.rigEditor.meshes.some(m=>(Array.isArray(m.material)?m.material:[m.material]).some(x=>x.map?.image?.width>0)),warnings:window.rigEditor.root.userData.importWarnings}));
  assert.ok(report.checks.fbx.vertices>0);assert.ok(report.checks.fbx.textured);
  await page.screenshot({path:path.join(validation,'editor-fbx.png')});
  // Verify cancellation is atomic, then face-first and body-second retain morphs.
  const beforeOrder=await page.evaluate(()=>window.rigEditor.root.uuid);await loadModel(path.join(validation,'humanoid-unrigged.glb'));await page.waitForFunction(uuid=>window.rigEditor.root.uuid!==uuid,beforeOrder);
  report.checks.cancelAtomic=await page.evaluate(async()=>{const e=window.rigEditor;let cancelled=false;const job=e.bodyRig();setTimeout(()=>document.querySelector('#cancel').click(),10);try{await job;}catch(error){cancelled=String(error).includes('отменён');}return cancelled&&e.bones.length===0&&e.meshes.every(m=>!m.isSkinnedMesh);});assert.ok(report.checks.cancelAtomic);
  await page.evaluate(()=>{const e=window.rigEditor,m=e.meshes[0],p=m.geometry.attributes.position;const mask=Array.from({length:p.count},(_,i)=>(p.getY(i)>1.65&&p.getZ(i)>.035&&Math.abs(p.getX(i))<.145)?1:0);const lm={nose:[0,1.825,.16],chin:[0,1.66,.08],eyeLeft:[.051,1.865,.135],eyeRight:[-.051,1.865,.135],mouthLeft:[.045,1.758,.137],mouthRight:[-.045,1.758,.137],upperLip:[0,1.765,.137],lowerLip:[0,1.751,.137],browLeft:[.051,1.905,.128],browRight:[-.051,1.905,.128],forehead:[0,1.98,.08]};e.setFace(0,mask,lm);});
  await page.evaluate(()=>window.rigEditor.faceRig());
  await page.evaluate(()=>{window.__beforeFaceDeltas=window.rigEditor.meshes[0].geometry.morphAttributes.position.map(a=>a.array.slice());});
  await page.evaluate(()=>window.rigEditor.bodyRig());
  report.checks.faceThenBody=await page.evaluate(()=>{const m=window.rigEditor.meshes[0];return m.isSkinnedMesh&&m.geometry.morphAttributes.position.length===51&&m.geometry.morphAttributes.position.every((a,k)=>a.array.every((v,i)=>v===window.__beforeFaceDeltas[k][i]));});assert.ok(report.checks.faceThenBody);
  // Repair the supplied broken QtMesh export using its original textured GLB.
  const beforeRepair=await page.evaluate(()=>window.rigEditor.root.uuid);
  await loadModel(process.env.RIG_OLD_SCENE_FILE||'/workspace/attachments/8e810951-055c-45a2-9139-430edfad0f6a/scene.scene.glb');await page.waitForFunction(uuid=>window.rigEditor.root.uuid!==uuid,beforeRepair);
  report.checks.originalExportWarnings=await page.evaluate(()=>window.rigEditor.root.userData.importWarnings);
  await page.locator('details').filter({has:page.locator('#repair')}).locator('summary').click(); const repairChooser=page.waitForEvent('filechooser');await page.locator('#repair').click();await (await repairChooser).setFiles(headPath);
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Материалы и UV восстановлены'));
  report.checks.repair=await page.evaluate(()=>({status:document.querySelector('#status').textContent,shapes:Object.keys(window.rigEditor.meshes[0].morphTargetDictionary).length,textured:!!window.rigEditor.meshes[0].material.map}));
  assert.ok(report.checks.repair.textured);assert.equal(report.checks.repair.shapes,51);
  const repairedEvent=page.waitForEvent('download');await page.locator('#export').click();await (await repairedEvent).saveAs(path.join(validation,'repaired-original.glb'));console.log('Repaired GLB downloaded');
  report.passed=report.errors.length===0;
} catch(error) {report.failure=error.stack;report.passed=false;await page.screenshot({path:path.join(validation,'renderer-failure.png')}).catch(()=>{});}
finally {
  await fs.writeFile(path.join(validation,'renderer-acceptance.json'),JSON.stringify(report,null,2));
  const video=page.video();await context.close();await video.saveAs(path.join(validation,'editor-demonstration.webm'));await browser.close();
  console.log(JSON.stringify(report,null,2));
}
if(!report.passed)process.exitCode=1;
