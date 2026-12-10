// Real Electron UI + native IPC body workflow. Only file dialogs are stubbed.
// Renderer inspection is read-only: no rigEditor functions or state mutations.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url);let playwright;
try{playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright');}catch(error){if(process.env.PLAYWRIGHT_MODULE)throw error;playwright=require('/tmp/rig-accept/node_modules/playwright');}
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),output=path.join(project,'validation'),prefix=process.env.RIG_BODY_WORKFLOW_PREFIX||'body-workflow';
assert.match(prefix,/^[a-z0-9][a-z0-9_-]*$/);await fs.mkdir(output,{recursive:true});
const report={passed:false,startedAt:new Date().toISOString(),platform:process.platform,windowsExecuted:process.platform==='win32',executable:process.env.RIG_EXECUTABLE||null,
 scope:'Real Electron UI, original native body helper through production IPC. Synthetic fixture is redistributable. Optional user asset is diagnostic only.',rendererMutations:'UI only; rigEditor read-only assertions/projection',checks:{},screenshots:[],errors:[]};
const flush=()=>fs.writeFile(path.join(output,prefix+'.json'),JSON.stringify(report,null,2));
let app,page;
async function fixture(){
 const T=await import('three'),{mergeGeometries}=await import('three/addons/utils/BufferGeometryUtils.js'),{GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js');
 globalThis.FileReader=class{result=null;onload=null;onloadend=null;readAsArrayBuffer(blob){void blob.arrayBuffer().then(v=>{this.result=v;this.onload?.();this.onloadend?.();});}readAsDataURL(blob){void blob.arrayBuffer().then(v=>{this.result=`data:${blob.type};base64,${Buffer.from(v).toString('base64')}`;this.onload?.();this.onloadend?.();});}};
 const pieces=[];function box(size,center){const geo=new T.BoxGeometry(...size,6,6,6);geo.translate(...center);pieces.push(geo);}
 box([.5,.65,.25],[0,1.25,0]);box([.17,.18,.18],[0,1.66,0]);box([.32,.36,.29],[0,1.89,.01]);
 for(const sign of [-1,1]){box([.43,.17,.18],[sign*.435,1.57,0]);box([.35,.14,.15],[sign*.82,1.57,0]);box([.16,.14,.19],[sign*1.065,1.57,.015]);box([.18,.54,.22],[sign*.15,.78,0]);box([.16,.53,.18],[sign*.15,.285,0]);box([.2,.13,.34],[sign*.15,.065,.09]);}
 const geometry=mergeGeometries(pieces);pieces.forEach(g=>g.dispose());const p=geometry.getAttribute('position'),delta=new Float32Array(p.count*3);
 for(let i=0;i<p.count;i++)if(p.getY(i)>1.72&&p.getY(i)<1.9&&p.getZ(i)>.10){delta[i*3+1]=-.035;delta[i*3+2]=.02;}
 geometry.morphTargetsRelative=true;geometry.morphAttributes.position=[new T.BufferAttribute(delta,3)];geometry.morphAttributes.position[0].name='jawOpen';
 const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color:0x9ca8bd,roughness:.8}));mesh.name='Redistributable_T_pose_with_preservation_morph';mesh.updateMorphTargets();
 const root=new T.Group();root.add(mesh);root.updateMatrixWorld(true);const bytes=Buffer.from(await new GLTFExporter().parseAsync(root,{binary:true}));
 const file=path.join(output,prefix+'-fixture.glb');await fs.writeFile(file,bytes);report.fixture={file:path.basename(file),vertices:p.count,bones:0,inputMorphs:1,morphPurpose:'Synthetic zeroed jawOpen channel checks preservation only; it is not native face-autorigger evidence',sha256:createHash('sha256').update(bytes).digest('hex')};return file;
}
async function shot(name){await page.mouse.move(20,20);await page.waitForTimeout(100);const file=prefix+'-'+name+'.png';await page.screenshot({path:path.join(output,file)});report.screenshots.push(file);await flush();}
async function open(file){const prior=await page.evaluate(()=>window.rigEditor.root?.uuid);await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},file);await page.locator('#open').click();await page.waitForFunction(prior=>window.rigEditor.root&&window.rigEditor.root.uuid!==prior,prior);}
async function snapshot(){return page.evaluate(()=>{const e=window.rigEditor,points=[],morphs=[];for(const m of e.meshes){const v=new m.position.constructor();for(let i=0;i<m.geometry.attributes.position.count;i++){m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld);points.push(v.x,v.y,v.z);}morphs.push({names:Object.keys(m.morphTargetDictionary||{}),deltas:(m.geometry.morphAttributes.position||[]).map(a=>Array.from(a.array)),weights:m.morphTargetInfluences?.slice()||[]});}return{points,morphs,bones:e.bones.map(b=>({name:b.name,p:b.position.toArray(),q:b.quaternion.toArray(),s:b.scale.toArray()})),bodyRig:e.root.userData.bodyRig};});}
function distance(a,b){assert.equal(a.length,b.length);let max=0;for(let i=0;i<a.length;i+=3)max=Math.max(max,Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]));return max;}
function diagonal(points){const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(let i=0;i<points.length;i++){lo[i%3]=Math.min(lo[i%3],points[i]);hi[i%3]=Math.max(hi[i%3],points[i]);}return Math.hypot(...lo.map((x,k)=>hi[k]-x));}
async function bone(name){const index=await page.evaluate(name=>window.rigEditor.bones.findIndex(b=>b.name.endsWith(name)),name);assert.ok(index>=0,'Missing bone '+name);await page.locator('#bone-list').selectOption(String(index));return index;}
async function operate(button){const start=performance.now();await page.locator('#'+button).click();await page.waitForFunction(()=>document.querySelector('#progress').hidden&&document.querySelector('#status').textContent.startsWith('Скелет готов:'),null,{timeout:180000});return{milliseconds:performance.now()-start,status:await page.locator('#status').textContent()};}
async function projectBone(name){return page.evaluate(name=>{const e=window.rigEditor,c=e.interaction.camera,r=document.querySelector('#viewport canvas').getBoundingClientRect(),b=e.bones.find(b=>b.name.endsWith(name)),p=b.getWorldPosition(new b.position.constructor()).toArray();
 const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>a.map(v=>v/Math.hypot(...a));
 const f=unit(sub(c.target,c.position)),right=unit(cross(f,[0,1,0])),up=cross(right,f),v=sub(p,c.position),depth=dot(v,f),tan=Math.tan(21*Math.PI/180);
 return{x:r.left+r.width/2+dot(v,right)/(depth*tan)*(r.height/2),y:r.top+r.height/2-dot(v,up)/(depth*tan)*(r.height/2),rect:{left:r.left,right:r.right,top:r.top,bottom:r.bottom}};
 },name);}
async function drag(a,b){assert.ok(a.x>a.rect.left&&a.x<a.rect.right&&a.y>a.rect.top&&a.y<a.rect.bottom,'Selected hand must be visible');await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:10});await page.mouse.up();await page.waitForTimeout(150);}
async function exercise(file,label,expectedBones){
 await open(file);const initial=await snapshot(),size=diagonal(initial.points),tolerance=size*1e-5,check={inputBones:initial.bones.length};
 if(!expectedBones){assert.equal(initial.bones.length,0);check.creation=await operate('body');expectedBones=19;}else{await page.locator('#body').click();assert.match(await page.locator('#status').textContent(),/существующий скелет/);}
 let current=await snapshot();assert.equal(current.bones.length,expectedBones);assert.deepEqual(current.morphs,initial.morphs,'Body operation preserves all input face channels');
 await page.locator('#rest-mode').click();const editedIndex=await bone('LeftForeArm');const input=page.locator('#bone-fields input').first(),old=Number(await input.inputValue()),edited=old+size*.003;
 await input.fill(String(edited));await input.press('Tab');await page.waitForTimeout(100);current=await snapshot();assert.ok(Math.abs(current.bones[editedIndex].p[0]-edited)<1e-8);check.restEditVertexError=distance(current.points,initial.points);assert.ok(check.restEditVertexError<tolerance,'Rest editing must not deform the mesh');
 check.rebind=await operate('rebind');const rest=await snapshot();assert.equal(rest.bones.length,expectedBones);assert.equal(rest.bodyRig?.engine?.commit,'c27032eb4378b50ea73c05b290a6b3ef34dab2ac');assert.equal(rest.bodyRig?.algorithmUsed,'geodesic-voxel','Must execute original native volume binding');check.engine=rest.bodyRig;check.rebindVertexError=distance(rest.points,initial.points);assert.ok(check.rebindVertexError<tolerance,'Rebinding must retain rest geometry');assert.deepEqual(rest.morphs,initial.morphs,'Native rebind preserves input morph data');
 await page.locator('#pose-mode').click();await page.locator('#front').click();await bone('LeftHand');await page.locator('#ik').click();let hand=await projectBone('LeftHand'),shoulder=await projectBone('LeftArm');
 await drag(hand,{x:hand.x+(shoulder.x-hand.x)*.5,y:hand.y-55});const bent=await snapshot();check.bendDisplacement=distance(bent.points,rest.points);assert.ok(check.bendDisplacement>size*.005);await shot(label+'-bend');
 await page.locator('#reset').click();assert.deepEqual((await snapshot()).bones,rest.bones,'Reset must restore edited joint transforms exactly');
 await bone('LeftHand');await page.locator('#ik').click();await page.locator('#stretch').check();hand=await projectBone('LeftHand');shoulder=await projectBone('LeftArm');const dx=hand.x-shoulder.x,dy=hand.y-shoulder.y,len=Math.hypot(dx,dy);
 await drag(hand,{x:Math.max(hand.rect.left+8,Math.min(hand.rect.right-8,hand.x+dx/len*80)),y:Math.max(hand.rect.top+8,Math.min(hand.rect.bottom-8,hand.y+dy/len*80-15))});const stretched=await snapshot();check.stretchDisplacement=distance(stretched.points,rest.points);check.stretchRatios=stretched.bones.map((b,i)=>({name:b.name,ratio:Math.hypot(...b.p)/Math.max(1e-20,Math.hypot(...rest.bones[i].p))})).filter(b=>b.name.endsWith('LeftHand')||b.name.endsWith('LeftForeArm'));assert.ok(check.stretchRatios.some(b=>b.ratio>1.02),JSON.stringify(check.stretchRatios));assert.ok(check.stretchRatios.every(b=>b.ratio<=1.500001),'Repeated pointer updates must respect the 1.5 rest-length cap');assert.ok(check.stretchDisplacement>size*.005);await shot(label+'-stretch');
 await page.locator('#reset').click();const reset=await snapshot();assert.deepEqual(reset.bones,rest.bones);assert.deepEqual(reset.morphs,rest.morphs);check.resetVertexError=distance(reset.points,rest.points);assert.ok(check.resetVertexError<tolerance);check.exactEditedRestTransforms=true;check.faceMorphDataPreserved=true;
 // A real numeric pose edit and timeline key verify the native result stays
 // usable by the compact editor's animation authoring path.
 await page.locator('#stretch').uncheck();await page.locator('#pose-mode').click();await bone('LeftForeArm');await page.locator('#bone-fields input').nth(2).fill('35');await page.locator('#bone-fields input').nth(2).press('Tab');await page.locator('#frame').fill('12');await page.locator('#frame').press('Tab');await page.locator('#key').click();check.keyframe=await page.evaluate(()=>window.rigEditor.keys.find(k=>k.frame===12));assert.ok(check.keyframe);check.keyframeBoneCount=Object.keys(check.keyframe.bones).length;delete check.keyframe;assert.equal(check.keyframeBoneCount,expectedBones);
 report.checks[label]=check;await flush();
}
try{
 const synthetic=await fixture();const args=process.platform==='linux'?['--no-sandbox','--ozone-platform=headless','--enable-unsafe-swiftshader','--use-angle=swiftshader']:(process.env.RIG_SOFTWARE_RENDERING==='1'?['--enable-unsafe-swiftshader','--use-angle=swiftshader']:[]);
 app=await playwright._electron.launch({executablePath:process.env.RIG_EXECUTABLE||require('electron'),args:[...args,'--force-device-scale-factor=1','--user-data-dir='+path.join(project,'.cache',prefix),...(process.env.RIG_EXECUTABLE?[]:[project])],env:{...process.env,XDG_CACHE_HOME:path.join(project,'.cache')},timeout:60000});page=await app.firstWindow();page.setDefaultTimeout(30000);page.on('pageerror',e=>report.errors.push(e.message));await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1440,1000));await page.waitForFunction(()=>window.rigEditor?.interaction);
 await exercise(synthetic,'synthetic',0);if(process.env.RIG_BODY_USER_FILE){report.userAsset={providedSeparately:true,fileName:path.basename(process.env.RIG_BODY_USER_FILE),redistributed:false};await exercise(process.env.RIG_BODY_USER_FILE,'user65',65);}report.passed=report.errors.length===0;
}catch(error){report.failure=error.stack;await shot('failure').catch(()=>{});}finally{await flush();await app?.close();console.log(JSON.stringify(report,null,2));}
if(!report.passed)process.exitCode=1;
