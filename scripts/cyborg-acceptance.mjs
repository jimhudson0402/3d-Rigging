import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'/tmp/rig-accept/node_modules/playwright/index.mjs');
const out=path.resolve('validation');
const report={environment:'Linux Chromium headless, SwiftShader, no screen recording during FPS sample; not an Iris Xe measurement',errors:[],checks:{}};
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1366,height:900}});const page=await context.newPage();page.setDefaultTimeout(120000);page.on('pageerror',e=>report.errors.push(e.message));
try {
 await page.goto('http://127.0.0.1:4173',{waitUntil:'networkidle'});await page.waitForFunction(()=>window.rigEditor);
 const chooser=page.waitForEvent('filechooser');await page.locator('#open').click();await(await chooser).setFiles(process.env.RIG_CYBORG_FILE||'/workspace/attachments/a021312e-dbb1-4f7d-bc62-aeb63000d6c5/cyborg knight 3d model.glb');await page.waitForFunction(()=>window.rigEditor.meshes.length>0);
 const original=await page.evaluate(()=>{const e=window.rigEditor,m=e.meshes[0];return {vertices:m.geometry.attributes.position.count,bones:e.bones.length,ids:e.bones.map(b=>b.uuid),weights:Array.from(m.geometry.attributes.skinWeight.array),names:e.bones.map(b=>b.name),quaternions:e.bones.map(b=>b.quaternion.toArray()),positions:e.bones.map(b=>b.position.toArray())};});
 assert.equal(original.vertices,32180);assert.equal(original.bones,65);await page.evaluate(()=>window.rigEditor.bodyRig());
 report.checks.existingRig=await page.evaluate(original=>{const e=window.rigEditor;return {boneCount:e.bones.length,identicalObjects:e.bones.every((b,i)=>b.uuid===original.ids[i]),weightsUnchanged:e.meshes[0].geometry.attributes.skinWeight.array.every((w,i)=>w===original.weights[i])};},original);
 assert.ok(report.checks.existingRig.identicalObjects&&report.checks.existingRig.weightsUnchanged);
 const fixturePath=process.env.CYBORG_FACE_FIXTURE||path.join(out,'cyborg-fixture.json');
 const face=JSON.parse(await fs.readFile(fixturePath,'utf8'));await page.evaluate(face=>window.rigEditor.setFace(0,face.mask,face.landmarks),face);await page.evaluate(()=>window.rigEditor.faceRig());
 await page.evaluate(()=>{const e=window.rigEditor;e.resetPose();e.capture(0);const arm=e.bones.find(b=>b.name.endsWith('LeftForeArm')),head=e.bones.find(b=>b.name.endsWith('Head'));const armAxis=new arm.position.constructor(0,0,1).applyQuaternion(arm.parent.getWorldQuaternion(new arm.quaternion.constructor()).invert());arm.quaternion.premultiply(new arm.quaternion.constructor().setFromAxisAngle(armAxis,.9));const headAxis=new head.position.constructor(0,1,0).applyQuaternion(head.parent.getWorldQuaternion(new head.quaternion.constructor()).invert());head.quaternion.premultiply(new head.quaternion.constructor().setFromAxisAngle(headAxis,.45));const m=e.meshes[0];m.morphTargetInfluences[m.morphTargetDictionary.jawOpen]=.8;e.capture(45);});
 await page.locator('#front').click();await page.screenshot({path:path.join(out,'cyborg-editor-pose.png')});
 await page.evaluate(()=>{window.rigEditor.resetPose();window.rigEditor.capture(90);window.rigEditor.seek(45);});
 const download=page.waitForEvent('download');await page.locator('#export').click();await(await download).saveAs(path.join(out,'cyborg-combined.glb'));
 report.checks.combined=await page.evaluate(()=>({keys:window.rigEditor.keys.length,morphs:window.rigEditor.meshes[0].geometry.morphAttributes.position.length}));
 await page.locator('#reset').click();report.checks.reset=await page.evaluate(o=>window.rigEditor.bones.every((b,i)=>b.position.toArray().every((v,k)=>Math.abs(v-o.positions[i][k])<1e-7)&&b.quaternion.toArray().every((v,k)=>Math.abs(v-o.quaternions[i][k])<1e-7)),original);assert.ok(report.checks.reset);
 await page.locator('#frame').fill('0');await page.locator('#frame').dispatchEvent('change');await page.locator('#play').click();
 report.fpsSamples=[];for(let i=0;i<8;i++){await page.waitForTimeout(1000);report.fpsSamples.push(await page.evaluate(()=>({...window.rigEditor.metrics,jsHeapBytes:performance.memory?.usedJSHeapSize})));}
 await page.locator('#play').click();report.passed=report.errors.length===0;
} catch(e){report.passed=false;report.failure=e.stack;await page.screenshot({path:path.join(out,'cyborg-failure.png')}).catch(()=>{});}
finally{await fs.writeFile(path.join(out,'cyborg-acceptance.json'),JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify(report,null,2));}
if(!report.passed)process.exitCode=1;
