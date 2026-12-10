// QtMeshEditor 3.77.0 native computation. No analytic fallback.
process.env.ORT_DISABLE_TELEMETRY='1';
const {spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const path=require('node:path');
function createNativeFace({resourceRoot,developmentRoot,onProgress=()=>{}}){
 const nativeRoot=resourceRoot||path.join(developmentRoot,'native','facerig','build');
 const models=resourceRoot?path.join(resourceRoot,'models'):path.join(developmentRoot,'models');
 // The primary helper already uses the verified direct solver. Old development
 // aliases must not silently launch an obsolete pre-correction binary.
 const executable=path.join(nativeRoot,'qtmesh-facerig'+(process.platform==='win32'?'.exe':''));
 const template=path.join(models,'arkit_template.bin');
 let running=null,templateInfo=null,sessionPromise=null,cancelGeneration=0;
 async function requireFile(file,label){try{await fs.access(file);}catch{throw new Error(`В сборке отсутствует ${label}. Переустановите полный архив приложения.`);}}
 async function execute(args,payload,track){
  const generation=cancelGeneration;
  await requireFile(executable,'модуль лицевого рига');await requireFile(template,'шаблон лица');
  if(track&&generation!==cancelGeneration)throw new Error('Расчёт отменён. Модель не изменена.');
  if(track&&running)throw new Error('Дождитесь завершения расчёта или отмените его.');
  return new Promise((resolve,reject)=>{
   const child=spawn(executable,['--template',template,...args],{windowsHide:true,stdio:['pipe','pipe','pipe']});
   const state={child,cancelled:false};if(track)running=state;
   const chunks=[];let size=0,stderr='',failure=null;
   child.stdout.on('data',data=>{size+=data.length;if(size>512*1024*1024){failure=new Error('Результат лицевого рига слишком велик для доступной памяти.');child.kill();return;}chunks.push(data);});
   child.stderr.on('data',data=>{stderr+=data.toString();let at;while((at=stderr.indexOf('\n'))>=0){const line=stderr.slice(0,at);stderr=stderr.slice(at+1);try{const p=JSON.parse(line).progress;if(p&&track){const phase=/transfer/i.test(p.phase)?'Перенос выражений':'Подгонка шаблона лица';onProgress({done:p.done,total:p.total,phase});}}catch{}}if(stderr.length>16384)stderr=stderr.slice(-16384);});
   child.on('error',()=>{failure=new Error('Не удалось запустить модуль лицевого рига.');});
   child.stdin.on('error',()=>{});
   child.on('close',code=>{
    if(running===state)running=null;
    if(state.cancelled)return reject(new Error('Расчёт отменён. Модель не изменена.'));
    if(failure)return reject(failure);
    let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return reject(new Error('Модуль лицевого рига не вернул корректный результат.'));}
    if(code!==0||!data.ok){const mean=data.metrics?.fitMeanResidualPct,max=data.metrics?.fitMaxResidualPct;return reject(new Error(Number.isFinite(max)&&Number.isFinite(mean)?`Шаблон не подошёл к лицу: максимальная ошибка ${max.toFixed(2)}%, средняя ${mean.toFixed(2)}%. Уточните ориентиры и область лица. Кнопка «Править ориентиры» переключает расчёт на ручную настройку.`:'Не удалось подогнать шаблон лица. Проверьте маску, ориентиры и геометрию модели.'));}
    resolve(data);
   });
   child.stdin.end(payload?JSON.stringify(payload):'');
  });
 }
 function validate(request){
  if(!request||!Array.isArray(request.positions)||request.positions.length<9||request.positions.length%3||request.positions.length>3000000||!request.positions.every(Number.isFinite))throw new Error('Некорректная геометрия для лицевого рига.');
  const n=request.positions.length/3;
  if(!Array.isArray(request.indices)||!request.indices.length||request.indices.length%3||request.indices.length>18000000||!request.indices.every(v=>Number.isSafeInteger(v)&&v>=0&&v<n))throw new Error('Некорректные треугольники модели.');
  if(!Array.isArray(request.mask)||request.mask.length!==n||!request.mask.every(v=>Number.isFinite(v)&&v>=0&&v<=1)||request.mask.filter(v=>v>0).length<10)throw new Error('Выделите область лица кистью.');
  if(!Array.isArray(request.landmarks)||request.landmarks.length<3||request.landmarks.length>478||!request.landmarks.every(p=>Number.isSafeInteger(p.templateVertex)&&p.templateVertex>=0&&p.templateVertex<26719&&Array.isArray(p.userPos)&&p.userPos.length===3&&p.userPos.every(Number.isFinite)))throw new Error('Уточните минимум три ориентира лица.');
  return request;
 }
 return {
  get running(){return !!running;},
  async info(){if(!templateInfo)templateInfo=await execute(['--template-info'],null,false);return templateInfo;},
  rig(request){return execute([],validate(request),true);},
  cancel(){cancelGeneration++;if(running){running.cancelled=true;running.child.kill();return true;}return false;},
  async detect({input,shape}){
   if(!(Array.isArray(input)||input instanceof Float32Array)||input.length!==256*256*3||!Array.from(input).every(v=>Number.isFinite(v)&&v>=0&&v<=1)||JSON.stringify(shape)!=='[1,256,256,3]')throw new Error('Некорректное изображение для поиска ориентиров.');
   const model=path.join(models,'face_landmarks.onnx');await requireFile(model,'модель распознавания ориентиров');
   let ort;try{ort=resourceRoot?require(path.join(resourceRoot,'onnx-runtime','node_modules','onnxruntime-node')):require('onnxruntime-node');}catch{throw new Error('В сборке отсутствует модуль распознавания лица.');}
   if(!sessionPromise)sessionPromise=ort.InferenceSession.create(model,{executionProviders:['cpu'],intraOpNumThreads:2,interOpNumThreads:1}).catch(error=>{sessionPromise=null;throw error;});
   try{const session=await sessionPromise;const result=await session.run({[session.inputNames[0]]:new ort.Tensor('float32',new Float32Array(input),shape)});return Object.entries(result).map(([name,value])=>({name,data:Array.from(value.data),shape:value.dims}));}
   catch{throw new Error('Не удалось распознать ориентиры лица. Проверьте поворот модели и выделенную область.');}
  },
 };
}
module.exports={createNativeFace};
