// Original QtMeshEditor geodesic voxel binding in an isolated CPU process.
const {spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const path=require('node:path');
function createNativeBody({resourceRoot,developmentRoot,onProgress=()=>{}}){
 const executable=path.join(resourceRoot||path.join(developmentRoot,'native','bodyrig','build'),process.platform==='win32'?'qtmesh-bodyrig.exe':'qtmesh-bodyrig');
 let running=null,cancelGeneration=0;
 function validate(p){
  if(!p||!Array.isArray(p.positions)||p.positions.length<9||p.positions.length%3||p.positions.length>3000000||!p.positions.every(Number.isFinite))throw new Error('Некорректная геометрия для привязки тела.');
  const n=p.positions.length/3,j=p.joints;
  if(!Array.isArray(p.indices)||!p.indices.length||p.indices.length%3||p.indices.length>18000000||!p.indices.every(i=>Number.isSafeInteger(i)&&i>=0&&i<n))throw new Error('Некорректные треугольники модели.');
  if(!j||!Array.isArray(j.names)||!j.names.length||j.names.length>65535||!j.names.every(v=>typeof v==='string')||!Array.isArray(j.positions)||j.positions.length!==j.names.length||!j.positions.every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||!Array.isArray(j.parents)||j.parents.length!==j.names.length||!j.parents.every((v,i)=>Number.isInteger(v)&&v>=-1&&v<j.names.length&&v!==i))throw new Error('Скелет содержит некорректные суставы.');
  return p;
 }
 return {
  get running(){return !!running;},
  async rig(payload){
   const generation=cancelGeneration;
   validate(payload);if(running)throw new Error('Дождитесь завершения расчёта или отмените его.');
   try{await fs.access(executable);}catch{throw new Error('В сборке отсутствует модуль привязки тела. Переустановите полный архив приложения.');}
   if(generation!==cancelGeneration)throw new Error('Расчёт отменён. Модель не изменена.');
   return new Promise((resolve,reject)=>{
    const child=spawn(executable,[],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    const state={child,cancelled:false};running=state;const chunks=[];let size=0,stderr='',failure=null;
    child.stdout.on('data',data=>{size+=data.length;if(size>256*1024*1024){failure=new Error('Результат привязки слишком велик для доступной памяти.');child.kill();return;}chunks.push(data);});
    child.stderr.on('data',data=>{stderr+=data.toString();let at;while((at=stderr.indexOf('\n'))>=0){const line=stderr.slice(0,at);stderr=stderr.slice(at+1);try{const p=JSON.parse(line).progress;if(p)onProgress({done:p.done,total:p.total,phase:/smooth|post|seam/i.test(p.phase)?'Сглаживание весов и сшивка границ':'Объёмная привязка тела'});}catch{}}if(stderr.length>16384)stderr=stderr.slice(-16384);});
    child.on('error',()=>{failure=new Error('Не удалось запустить модуль привязки тела.');});child.stdin.on('error',()=>{});
    child.on('close',code=>{
     if(running===state)running=null;
     if(state.cancelled)return reject(new Error('Расчёт отменён. Модель не изменена.'));
     if(failure)return reject(failure);
     let result;try{result=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return reject(new Error('Модуль привязки тела не вернул корректный результат.'));}
     if(code!==0||!result.ok)return reject(new Error('Не удалось рассчитать веса. Проверьте геометрию модели и расположение суставов.'));
     resolve(result);
    });
    child.stdin.end(JSON.stringify(payload));
   });
  },
  cancel(){cancelGeneration++;if(running){running.cancelled=true;running.child.kill();return true;}return false;},
 };
}
module.exports={createNativeBody};
