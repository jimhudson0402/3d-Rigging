import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'/tmp/rig-accept/node_modules/playwright/index.mjs');
const out=path.resolve('validation'),report={environment:'Linux Chromium headless, same production renderer',errors:[],checks:{}};
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(120000);page.on('pageerror',e=>report.errors.push(e.message));
try {
 await page.goto('http://127.0.0.1:4173',{waitUntil:'networkidle'});await page.waitForFunction(()=>window.rigEditor);
 const chooser=page.waitForEvent('filechooser');await page.locator('#open').click();await(await chooser).setFiles(process.env.RIG_CYBORG_FILE||'/workspace/attachments/a021312e-dbb1-4f7d-bc62-aeb63000d6c5/cyborg knight 3d model.glb');await page.waitForFunction(()=>window.rigEditor.meshes.length>0);
 await page.evaluate(()=>{
  const e=window.rigEditor;window.__rendered=()=>{e.root.updateMatrixWorld(true);const m=e.meshes[0];m.skeleton.update();const v=new m.position.constructor(),points=[];for(let i=0;i<m.geometry.attributes.position.count;i++){m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld);points.push(v.x,v.y,v.z);}return points;};
  window.__maxChange=()=>{const p=window.__rendered();let max=0;for(let i=0;i<p.length;i+=3)max=Math.max(max,Math.hypot(p[i]-window.__restMesh[i],p[i+1]-window.__restMesh[i+1],p[i+2]-window.__restMesh[i+2]));return max;};
  window.__restMesh=window.__rendered();
 });
 await page.locator('#rest-mode').click();await page.evaluate(()=>window.rigEditor.selectBone(window.rigEditor.bones.find(b=>b.name.endsWith('LeftForeArm'))));
 const input=page.locator('#bone-fields input').first(),initial=Number(await input.inputValue()),edited=initial+.003;
 await input.fill(String(edited));await input.dispatchEvent('change');
 report.checks.afterRestEdit=await page.evaluate(()=>({joint:window.rigEditor.bones.find(b=>b.name.endsWith('LeftForeArm')).position.x,maxVertexJump:window.__maxChange()}));assert.ok(Math.abs(report.checks.afterRestEdit.joint-edited)<1e-6);assert.ok(report.checks.afterRestEdit.maxVertexJump<1e-5);
 const rebindStart=performance.now();await page.locator('#rebind').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Веса рассчитаны'));report.rebindMs=performance.now()-rebindStart;
 report.checks.afterRebind=await page.evaluate(()=>{const e=window.rigEditor,m=e.meshes[0],w=m.geometry.attributes.skinWeight;let error=0;for(let i=0;i<w.count;i++)error=Math.max(error,Math.abs(w.getX(i)+w.getY(i)+w.getZ(i)+w.getW(i)-1));window.__editedRest=e.bones.map(b=>({p:b.position.toArray(),q:b.quaternion.toArray(),s:b.scale.toArray()}));return {bones:e.bones.length,maxVertexJump:window.__maxChange(),maxWeightSumError:error};});assert.equal(report.checks.afterRebind.bones,65);assert.ok(report.checks.afterRebind.maxVertexJump<1e-5);assert.ok(report.checks.afterRebind.maxWeightSumError<1e-6);
 await page.locator('#pose-mode').click();await page.locator('#front').click();
 // The selected wrist is dragged with the actual canvas pointer handler and IK UI.
 await page.evaluate(()=>window.rigEditor.selectBone(window.rigEditor.bones.find(b=>b.name.endsWith('LeftHand'))));await page.locator('#ik').click();
 async function wristScreen(){return page.evaluate(()=>{const e=window.rigEditor,p=window.__rendered(),lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(let i=0;i<p.length;i++) {const k=i%3;lo[k]=Math.min(lo[k],p[i]);hi[k]=Math.max(hi[k],p[i]);}const c=lo.map((x,k)=>(x+hi[k])/2),size=Math.hypot(...lo.map((x,k)=>hi[k]-x)),b=e.bones.find(b=>b.name.endsWith('LeftHand')),v=b.getWorldPosition(new b.position.constructor()),r=document.querySelector('#viewport canvas').getBoundingClientRect(),depth=c[2]+size*1.35-v.z,t=Math.tan(21*Math.PI/180);return{x:r.x+r.width/2+(v.x-c[0])/(depth*t)*(r.height/2),y:r.y+r.height/2-(v.y-c[1])/(depth*t)*(r.height/2),rect:{left:r.x,right:r.right,top:r.y,bottom:r.bottom}};});}
 let wrist=await wristScreen();await page.mouse.move(wrist.x,wrist.y);await page.mouse.down();await page.mouse.move(wrist.x-65,wrist.y-75,{steps:10});await page.mouse.up();
 report.checks.bent=await page.evaluate(()=>({maxVertexDisplacement:window.__maxChange(),end:window.rigEditor.bones.find(b=>b.name.endsWith('LeftHand')).getWorldPosition(new window.rigEditor.root.position.constructor()).toArray()}));assert.ok(report.checks.bent.maxVertexDisplacement>.01);
 await page.screenshot({path:path.join(out,'cyborg-rebind-bend.png')});
 await page.locator('#reset').click();await page.evaluate(()=>window.rigEditor.selectBone(window.rigEditor.bones.find(b=>b.name.endsWith('LeftHand'))));await page.locator('#ik').click();await page.locator('#stretch').check();
 wrist=await wristScreen();await page.mouse.move(wrist.x,wrist.y);await page.mouse.down();await page.mouse.move(Math.min(wrist.rect.right-5,wrist.x+75),wrist.y-30,{steps:10});await page.mouse.up();
 report.checks.stretched=await page.evaluate(()=>{const e=window.rigEditor;return {maxVertexDisplacement:window.__maxChange(),ratios:e.bones.map((b,i)=>({name:b.name,ratio:b.position.length()/Math.hypot(...window.__editedRest[i].p)})).filter(b=>b.name.endsWith('LeftHand')||b.name.endsWith('LeftForeArm'))};});assert.ok(report.checks.stretched.ratios.some(b=>b.ratio>1.05));assert.ok(report.checks.stretched.maxVertexDisplacement>.01);
 await page.screenshot({path:path.join(out,'cyborg-rebind-stretch.png')});
 await page.locator('#reset').click();report.checks.reset=await page.evaluate(()=>({maxVertexJump:window.__maxChange(),exactEditedRest:window.rigEditor.bones.every((b,i)=>b.position.toArray().every((v,k)=>v===window.__editedRest[i].p[k])&&b.quaternion.toArray().every((v,k)=>v===window.__editedRest[i].q[k])&&b.scale.toArray().every((v,k)=>v===window.__editedRest[i].s[k]))}));assert.ok(report.checks.reset.exactEditedRest);assert.ok(report.checks.reset.maxVertexJump<1e-5);
 report.passed=report.errors.length===0;
} catch(e){report.passed=false;report.failure=e.stack;await page.screenshot({path:path.join(out,'cyborg-rebind-failure.png')}).catch(()=>{});}
finally {await fs.writeFile(path.join(out,'cyborg-rebind.json'),JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify(report,null,2));}
if(!report.passed)process.exitCode=1;
