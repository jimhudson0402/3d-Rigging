const {spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const path=require('node:path');
function createNativeSkinTokens({resourceRoot,developmentRoot,modelsDirectory,onProgress=()=>{}}){
 const executable=path.join(resourceRoot||path.join(developmentRoot,'native','skintokens','build'),'qtmesh-skintokens'+(process.platform==='win32'?'.exe':''));
 let running=null,cancelGeneration=0;
 return {
  async rig(payload){
   const generation=cancelGeneration;
   if(running)throw new Error('Нейросетевой расчёт уже выполняется.');
   if(!payload?.joints?.positions?.length||!Array.isArray(payload.positions)||!Array.isArray(payload.indices))throw new Error('Некорректная модель для нейросетевой привязки.');
   try{await fs.access(executable);}catch{throw new Error('В сборке отсутствует модуль SkinTokens. Переустановите полный архив приложения.');}
   const request={positions:payload.positions,indices:payload.indices,joints:payload.joints.positions.map((pos,i)=>({pos,parent:payload.joints.parents[i]}))};
   if(generation!==cancelGeneration)throw new Error('Расчёт отменён. Модель не изменена.');
   return new Promise((resolve,reject)=>{
    const child=spawn(executable,['--models',modelsDirectory],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    const state={child,cancelled:false};running=state;const chunks=[];let size=0,stderr='',failure=null;
    child.stdout.on('data',data=>{size+=data.length;if(size>256*1024*1024){failure=new Error('Результат нейросетевой привязки слишком велик.');child.kill();return;}chunks.push(data);});
    child.stderr.on('data',data=>{stderr+=data.toString();let at;while((at=stderr.indexOf('\n'))>=0){const line=stderr.slice(0,at);stderr=stderr.slice(at+1);try{const p=JSON.parse(line).progress;if(p)onProgress({done:p.done,total:p.total,phase:'Нейросетевая привязка SkinTokens'});}catch{}}if(stderr.length>16384)stderr=stderr.slice(-16384);});
    child.on('error',()=>{failure=new Error('Не удалось запустить модуль SkinTokens.');});child.stdin.on('error',()=>{});
    child.on('close',code=>{
     if(running===state)running=null;
     if(state.cancelled)return reject(new Error('Расчёт отменён. Модель не изменена.'));
     if(failure)return reject(failure);
     let result;try{result=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return reject(new Error('Модуль SkinTokens не вернул корректный результат.'));}
     if(code!==0||!result.ok)return reject(new Error('Нейросетевая привязка не выполнена. Проверьте комплект моделей и геометрию либо выберите объёмную привязку.'));
     resolve(result);
    });
    child.stdin.end(JSON.stringify(request));
   });
  },
  cancel(){cancelGeneration++;if(running){running.cancelled=true;running.child.kill();return true;}return false;},
 };
}
module.exports={createNativeSkinTokens};
