// Compare full original-CG and direct-system acceptance artifacts. Both runs
// retain the same source core, inputs, masks, anchors and quality settings.
// This reports deformation differences; it does not invent a visual-quality
// threshold or replace inspection of the user's model.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const reference=path.resolve(process.env.RIG_REFERENCE_OUTPUT||path.join(root,'validation'));
const direct=path.resolve(process.env.RIG_DIRECT_OUTPUT||path.join(root,'validation','direct-native'));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const referenceReport=await read(path.join(reference,'native-face-acceptance.json'));
const directReport=await read(path.join(direct,'native-face-acceptance.json'));
assert.equal(referenceReport.passed,true,'reference acceptance completed successfully');
assert.equal(directReport.passed,true,'direct acceptance completed successfully');
assert.equal(referenceReport.templateSha256,directReport.templateSha256,'identical original template');
const report={completed:false,sourceCommit:'c27032eb4378b50ea73c05b290a6b3ef34dab2ac',templateSha256:referenceReport.templateSha256,
 numericalInvariantChecksPassed:false,scope:'Measured original-CG versus exact-system direct output, visual acceptance reported separately',models:[]};
for(const r of referenceReport.models){
 const d=directReport.models.find(m=>m.name===r.name);assert.ok(d,`missing direct case ${r.name}`);
 const a=await read(path.join(reference,`native-${r.name}-result.json`));
 const b=await read(path.join(direct,`native-${r.name}-result.json`));
 assert.equal(a.engine.commit,b.engine.commit);assert.deepEqual(a.shapes.map(s=>s.name),b.shapes.map(s=>s.name));
 assert.deepEqual(a.metrics,b.metrics,'NRICP/orientation inputs and fit metrics remain unchanged');
 assert.equal(r.outsideMoved,0);assert.equal(d.outsideMoved,0);
 const shapes=[];let totalSquaredDifference=0,totalReferencePower=0,maximumAbsoluteDifference=0;
 for(let s=0;s<a.shapes.length;s++){
  const old=a.shapes[s],now=b.shapes[s];assert.equal(old.deltas.length,now.deltas.length);
  let squaredDifference=0,referencePower=0,directPower=0,maxAbsolute=0;
  for(let i=0;i<old.deltas.length;i++){
   const delta=now.deltas[i]-old.deltas[i];assert.ok(Number.isFinite(delta));squaredDifference+=delta*delta;
   referencePower+=old.deltas[i]**2;directPower+=now.deltas[i]**2;maxAbsolute=Math.max(maxAbsolute,Math.abs(delta));
  }
  shapes.push({name:old.name,relativeRmsDifference:Math.sqrt(squaredDifference/Math.max(referencePower,1e-30)),
   absoluteRmsDifference:Math.sqrt(squaredDifference/old.deltas.length),maximumAbsoluteDifference:maxAbsolute,
   rmsAmplitudeRatio:Math.sqrt(directPower/Math.max(referencePower,1e-30))});
  totalSquaredDifference+=squaredDifference;totalReferencePower+=referencePower;maximumAbsoluteDifference=Math.max(maximumAbsoluteDifference,maxAbsolute);
 }
 report.models.push({name:r.name,referenceElapsedMs:r.elapsedMs,directElapsedMs:d.elapsedMs,
  measuredTimeRatio:r.elapsedMs/d.elapsedMs,referencePeakRssBytes:r.peakRssBytes,directPeakRssBytes:d.peakRssBytes,
  referenceEngine:a.engine,directEngine:b.engine,fitMetricsIdentical:true,outsideMoved:0,shapeCount:shapes.length,
  aggregateRelativeRmsDifference:Math.sqrt(totalSquaredDifference/Math.max(totalReferencePower,1e-30)),maximumAbsoluteDifference,shapes});
}
report.numericalInvariantChecksPassed=true;report.completed=true;
await fs.writeFile(path.join(root,'validation','face-solver-comparison.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({...report,models:report.models.map(({shapes,...m})=>({...m,selectedShapes:shapes.filter(s=>['jawOpen','eyeBlinkLeft','eyeBlinkRight','mouthSmileLeft','mouthSmileRight'].includes(s.name))}))},null,2));
