// Real original-ICT acceptance. No analytic face generator and no renderer API.
// Default cases are CI-safe licensed-template geometry plus project-owned body
// triangles. Optional --head uses a LOCAL user fixture and is never needed in CI.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=process.env.RIG_NATIVE_OUTPUT?path.resolve(process.env.RIG_NATIVE_OUTPUT):path.join(root,'validation');await fs.mkdir(output,{recursive:true});
const exe=process.env.RIG_NATIVE_EXECUTABLE||path.join(root,'native','facerig','build',process.platform==='win32'?'qtmesh-facerig.exe':'qtmesh-facerig');
const template=process.env.RIG_TEMPLATE_PATH||path.join(root,'models','arkit_template.bin');
const report={passed:false,platform:process.platform,windowsExecuted:process.platform==='win32',executable:exe,
  templateSha256:null,checks:{},models:[],errors:[],scope:'Original QtMeshEditor 3.77.0 native core, not full GUI/Blender acceptance'};
const templateBytes=await fs.readFile(template);report.templateSha256=createHash('sha256').update(templateBytes).digest('hex');

// Read original expression deltas independently from the helper for measured
// self-template fidelity. This does not produce or approximate an expression.
function originalShapes(bytes){assert.equal(bytes.subarray(0,8).toString('binary'),'QMFRT1\0\0');const n=bytes.readInt32LE(8),f=bytes.readInt32LE(12),s=bytes.readInt32LE(16);let offset=20+n*12+f*12;const shapes={};for(let k=0;k<s;k++){const raw=bytes.subarray(offset,offset+32);const zero=raw.indexOf(0);const name=raw.subarray(0,zero<0?32:zero).toString('ascii');offset+=32;const values=new Float32Array(n*3);for(let i=0;i<values.length;i++)values[i]=bytes.readFloatLE(offset+i*4);offset+=values.length*4;shapes[name]=values;}assert.equal(offset,bytes.length);return shapes;}
const originals=originalShapes(templateBytes);

async function runNative(name,request,{info=false,cancel=false}={}){
 const began=performance.now();const args=['--template',template,...(info?['--template-info']:[])];
 const child=spawn(exe,args,{cwd:root,windowsHide:true,stdio:['pipe','pipe','pipe']});
 const chunks=[],progress=[],diagnostics=[];let stderr='',peakRssBytes=0,cancelRequested=false,killTimer;
 let lastPrinted=-1,lastHeartbeat=performance.now();
 const sampler=setInterval(async()=>{if(process.platform==='linux'&&child.pid){try{const status=await fs.readFile(`/proc/${child.pid}/status`,'utf8');const rss=status.match(/^VmRSS:\s+(\d+)\s+kB/m);if(rss)peakRssBytes=Math.max(peakRssBytes,Number(rss[1])*1024);}catch{}}
  if(performance.now()-lastHeartbeat>15000){console.log(`${name}: step ${progress.at(-1)?.done??0}/${progress.at(-1)?.total??0}, ${((performance.now()-began)/1000).toFixed(1)} s`);lastHeartbeat=performance.now();}},200);
 child.stdout.on('data',data=>chunks.push(data));
 child.stderr.on('data',data=>{stderr+=data.toString('utf8');let end;while((end=stderr.indexOf('\n'))>=0){const line=stderr.slice(0,end);stderr=stderr.slice(end+1);let item;try{item=JSON.parse(line);}catch{diagnostics.push(line);continue;}if(item.progress){progress.push(item.progress);const p=item.progress;if(p.done!==lastPrinted&&(p.done===0||p.done%5===0)){console.log(`${name}: ${p.done}/${p.total} ${p.phase}`);lastPrinted=p.done;lastHeartbeat=performance.now();}if(cancel&&!cancelRequested&&p.done>0&&p.done<p.total){cancelRequested=true;killTimer=setTimeout(()=>child.kill('SIGTERM'),30);}}else diagnostics.push(line);}});
 child.stdin.on('error',()=>{});
 if(!info)child.stdin.end(JSON.stringify(request));else child.stdin.end();
 const outcome=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));}).finally(()=>{clearInterval(sampler);clearTimeout(killTimer);});
 const elapsedMs=performance.now()-began,raw=Buffer.concat(chunks);
 const evidence={name,...outcome,elapsedMs,peakRssBytes:peakRssBytes||null,progressSteps:progress.length,numericalProgressObserved:progress.some(p=>p.done>0&&p.done<p.total),cancelRequested,stdoutBytes:raw.length,diagnostics};
 await fs.writeFile(path.join(output,`native-${name}-progress.json`),JSON.stringify({evidence,progress},null,2));
 if(cancel){assert.ok(cancelRequested&&evidence.numericalProgressObserved,'must receive completed numerical fitting progress before cancellation, not only startup');assert.ok(outcome.code!==0||outcome.signal,'cancelled helper must not finish successfully');let completed=false;try{completed=JSON.parse(raw.toString()).ok===true;}catch{}assert.equal(completed,false,'cancelled computation must not yield applicable morph result');return {evidence};}
 assert.equal(outcome.code,0,`${name} failed: ${raw.toString().slice(0,1800)}`);
 const result=JSON.parse(raw.toString('utf8'));assert.equal(result.ok,true,`${name}: ${JSON.stringify(result)}`);
 if(!info)await fs.writeFile(path.join(output,`native-${name}-result.json`),raw);
 return {result,evidence};
}
function verifyShapes(result,request,names){
 assert.equal(result.engine.commit,'c27032eb4378b50ea73c05b290a6b3ef34dab2ac');
 assert.deepEqual(result.shapes.map(s=>s.name),names,'all original canonical shapes in order');
 let outsideMoved=0,finite=true;const emptyShapes=[];
 for(const shape of result.shapes){assert.equal(shape.deltas.length,request.positions.length);let moving=0;for(let i=0;i<shape.deltas.length;i++){const value=shape.deltas[i];if(!Number.isFinite(value))finite=false;if(value!==0){moving++;if(!request.mask[Math.floor(i/3)])outsideMoved++;}}if(moving===0)emptyShapes.push(shape.name);}
 assert.ok(finite,'all morph coordinates must be finite');assert.equal(outsideMoved,0,'excluded body/hood must remain exactly stationary');
 for(const name of ['jawOpen','eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight'])assert.ok(!emptyShapes.includes(name),`${name} must move actual vertices`);
 const solver=result.engine.solver??null;
 if(solver?.backend==='Eigen::SimplicialLDLT'){
  assert.equal(solver.sameConstraints,true);assert.equal(solver.regularization,false);
  assert.equal(solver.referenceFallbacks,0,'these real acceptance fixtures must use the direct solver without fallback');
  assert.ok(solver.factorizations>=1&&solver.directSolves>=150,'real matrix factorization and all shape axes exercised');
  assert.ok(solver.maximumRelativeNormalResidual<=1e-9,'true residual must satisfy the original tolerance');
 }
 return {shapeCount:result.shapes.length,outsideMoved,finite,emptyShapes,metrics:result.metrics,solver};
}
function appendBody(request){
 const positions=request.positions.slice(),indices=request.indices.slice(),mask=request.mask.slice();
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(let i=0;i<positions.length;i+=3)for(let k=0;k<3;k++){min[k]=Math.min(min[k],positions[i+k]);max[k]=Math.max(max[k],positions[i+k]);}
 const width=max[0]-min[0],height=max[1]-min[1],cx=(min[0]+max[0])/2,cz=(min[2]+max[2])/2,n=positions.length/3;
 const verts=[[cx-width,min[1],cz-width*.3],[cx+width,min[1],cz-width*.3],[cx+width,min[1]-height*1.6,cz-width*.3],[cx-width,min[1]-height*1.6,cz-width*.3],[cx-width,min[1],cz+width*.3],[cx+width,min[1],cz+width*.3],[cx+width,min[1]-height*1.6,cz+width*.3],[cx-width,min[1]-height*1.6,cz+width*.3]];
 positions.push(...verts.flat());mask.push(...Array(8).fill(0));indices.push(...[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,3,7,6,3,6,2,0,4,7,0,7,3,1,2,6,1,6,5].map(i=>i+n));
 return {...request,positions,indices,mask};
}
function headAnchors(fixture,info){
 const lm=fixture.landmarks,p=fixture.positions;
 // Existing manual fixture used two eye centres. Expand to four actual corner
 // seeds using the original template's inner/outer spacing relative to centres,
 // then project each seed onto the real triangle surface along front +Z.
 const entries=Object.fromEntries(info.templateAnchors.map(a=>[a.mediapipeIndex,a]));
 const rightCenter=lm.eyeLeft,leftCenter=lm.eyeRight; // old analytic labels used +X as left
 const tcRight=[0,1,2].map(k=>(entries[33].userPos[k]+entries[133].userPos[k])/2);
 const tcLeft=[0,1,2].map(k=>(entries[263].userPos[k]+entries[362].userPos[k])/2);
 const scale=(rightCenter[0]-leftCenter[0])/(tcRight[0]-tcLeft[0]);
 function projectFront(seed){let best=null,bestDepth=-Infinity;for(let i=0;i<fixture.indices.length;i+=3){const a=fixture.indices[i],b=fixture.indices[i+1],c=fixture.indices[i+2];const ax=p[a*3],ay=p[a*3+1],bx=p[b*3],by=p[b*3+1],cx=p[c*3],cy=p[c*3+1];const d=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);if(Math.abs(d)<1e-12)continue;const u=((by-cy)*(seed[0]-cx)+(cx-bx)*(seed[1]-cy))/d,v=((cy-ay)*(seed[0]-cx)+(ax-cx)*(seed[1]-cy))/d,w=1-u-v;if(u<0||v<0||w<0)continue;const z=u*p[a*3+2]+v*p[b*3+2]+w*p[c*3+2];if(z>bestDepth){bestDepth=z;best=[seed[0],seed[1],z];}}assert.ok(best,'eye-corner seed must hit source head surface');return best;}
 const positionsByMp={1:lm.nose,152:lm.chin,13:lm.upperLip,14:lm.lowerLip,10:lm.forehead,61:lm.mouthLeft,291:lm.mouthRight,105:lm.browLeft,334:lm.browRight};
 for(const id of [33,133,263,362]){const right=id===33||id===133,center=right?rightCenter:leftCenter,tc=right?tcRight:tcLeft;positionsByMp[id]=projectFront(center.map((v,k)=>v+(entries[id].userPos[k]-tc[k])*scale));}
 return info.templateAnchors.map(item=>({templateVertex:item.templateVertex,userPos:positionsByMp[item.mediapipeIndex]}));
}
try {
 const {result:info}=await runNative('template-info',null,{info:true});
 assert.equal(info.vertexCount,26719);assert.equal(info.shapeCount,51);assert.equal(info.templateAnchors.length,13);assert.ok(!info.shapeNames.includes('tongueOut'));
 report.checks.authenticTemplate={vertices:info.vertexCount,triangles:info.indices.length/3,shapeCount:info.shapeCount,manualAnchors:info.templateAnchors.length};
 const selfRequest={positions:info.positions,indices:info.indices,mask:Array(info.vertexCount).fill(1),landmarks:info.templateAnchors.map(({templateVertex,userPos})=>({templateVertex,userPos})),options:{amplitude:1,maxShapes:0}};
 const cancelled=await runNative('cancel-real-template',selfRequest,{cancel:true});report.checks.realCalculationCancellation=cancelled.evidence;
 const combinedRequest=appendBody(selfRequest);
 let headRequest=null;
 if(process.argv.includes('--head')||process.env.RIG_HEAD_FIXTURE){
  const fixture=JSON.parse(await fs.readFile(process.env.RIG_HEAD_FIXTURE||path.join(output,'head-fixture.json'),'utf8'));
  const landmarks=headAnchors(fixture,info);assert.equal(landmarks.length,13);
  await fs.writeFile(path.join(output,'native-head-anchors.json'),JSON.stringify({source:'existing manually inspected head fixture; four eye corners expanded from original canonical template and projected onto source triangles',userApproved:false,landmarks},null,2));
  headRequest={positions:fixture.positions,indices:fixture.indices,mask:fixture.mask,landmarks,options:{amplitude:1,maxShapes:0}};
 }
 // Independent original solves each use one CPU core. Running them together
 // preserves original quality settings while avoiding a serial multi-model hour.
 report.executionConcurrency=headRequest?3:2;
 const jobs=await Promise.allSettled([runNative('template-self',selfRequest),runNative('template-with-body',combinedRequest),...(headRequest?[runNative('user-hooded-head',headRequest)]:[])]);
 const job=i=>{if(jobs[i].status==='rejected')throw jobs[i].reason;return jobs[i].value;};
 const self=job(0);const selfCheck=verifyShapes(self.result,selfRequest,info.shapeNames);
 assert.ok(self.result.metrics.fitMeanResidualPct<1,'same-template mean fitting residual must be below 1%');
 const fidelity={};for(const shape of self.result.shapes){const original=originals[shape.name];let sourcePower=0,outPower=0,errorPower=0;for(let i=0;i<original.length;i++){sourcePower+=original[i]**2;outPower+=shape.deltas[i]**2;errorPower+=(shape.deltas[i]-original[i])**2;}fidelity[shape.name]={relativeRmsError:Math.sqrt(errorPower/Math.max(sourcePower,1e-20)),rmsAmplitudeRatio:Math.sqrt(outPower/Math.max(sourcePower,1e-20))};}
 // Pointwise shape fidelity is independent of the fit's nearest-surface residual.
 // The original noise floor removes small deltas, so identity is not bit-exact;
 // a 5% RMS budget still decisively rejects the reproduced 40–94% source defect.
 // This numerical regression does not certify eyelid closure on another head.
 const fidelityLimit=.05,worstShape=Object.entries(fidelity).sort((a,b)=>b[1].relativeRmsError-a[1].relativeRmsError)[0];
 assert.ok(worstShape[1].relativeRmsError<fidelityLimit,`template identity shape ${worstShape[0]} RMS error ${worstShape[1].relativeRmsError} exceeds ${fidelityLimit}`);
 report.checks.originalTemplateShapeFidelity={passed:true,checkedShapes:51,maximumRelativeRmsError:worstShape[1].relativeRmsError,worstShape:worstShape[0],allowedRelativeRmsError:fidelityLimit};
 report.models.push({case:'licensed ICT template to itself',...self.evidence,...selfCheck,originalShapeComparison:fidelity});report.checks.originalTemplate51Shapes=true;
 const combined=job(1);const combinedCheck=verifyShapes(combined.result,combinedRequest,info.shapeNames);
 let maxHeadDifference=0;for(let s=0;s<self.result.shapes.length;s++)for(let i=0;i<selfRequest.positions.length;i++)maxHeadDifference=Math.max(maxHeadDifference,Math.abs(self.result.shapes[s].deltas[i]-combined.result.shapes[s].deltas[i]));
 assert.ok(maxHeadDifference<1e-5,'excluded body must not change fitted face');
 report.models.push({case:'licensed ICT head plus project-owned excluded body geometry',...combined.evidence,...combinedCheck,maxHeadDifference});report.checks.combinedBodyIsolation=true;
 if(headRequest){
  const actual=job(2);const checked=verifyShapes(actual.result,headRequest,info.shapeNames);
  report.models.push({case:'local user hooded head, manual mask/13 projected markers',...actual.evidence,...checked,markerPlacement:'manually seeded, not automatic detection or user-approved'});report.checks.userHead51Shapes=true;
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack||String(error));}
await fs.writeFile(path.join(output,'native-face-acceptance.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:report.passed,checks:report.checks,models:report.models.map(({originalShapeComparison,diagnostics,...m})=>m),errors:report.errors},null,2));
if(!report.passed)process.exitCode=1;
