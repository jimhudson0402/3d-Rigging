import {createHumanoid,computeWeights} from '../rig/body';
self.onmessage=(event:MessageEvent)=>{
 const {kind,positions,indices,joints,mask,landmarks,options}=event.data;
 try {
  const progress=(done:number,total:number)=>{self.postMessage({progress:Math.round(100*done/Math.max(1,total))}); return true;};
  if(kind==='body') {const rig=joints||createHumanoid(positions); const weights=computeWeights(positions,indices,rig,progress);self.postMessage({result:{rig,...weights}});}
  else throw new Error('Лицевой риг выполняется исходным модулем QtMeshEditor в настольной сборке.');
 } catch(e){self.postMessage({error:e instanceof Error?e.message:String(e)});}
};
