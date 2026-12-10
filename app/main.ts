import './style.css';
import {version} from '../package.json';
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {TransformControls} from 'three/addons/controls/TransformControls.js';
import {importModel,exportGlb,exportScene,importScene,captureKey,makeClip,type Keyframe} from './scene';
import {ARKIT_LABELS} from './rig/face';
import {FACE_MARKER_LABELS as LANDMARK_LABELS,FACE_MARKER_CATALOG,anchorsFromMarkers,markersFromPositions,type Point3,type FaceAnchor} from './rig/face-landmarks';
import {seedProportionalMarkers} from './rig/face-detection';
import {buildSurfaceRegionMap,surfaceVerticesAtFace,type SurfaceRegionMap} from './rig/mask-regions';
import {shadeOralCavity,restoreCavityLighting} from './rig/oral-shading';
import {correctExpression,jawDragWeight} from './rig/anatomical-expressions';
import {recognizeFace,type AnatomicalFace} from './rig/anatomical-face';
import {inferMeshHeadRegion} from './rig/head-region';
import {detectFaceOnSurface,compactFaceRegion,type FaceTemplate} from './face-detection-view';
import {createFaceControlRig,evaluateFaceControls,solveFaceControls,type FaceControlRig} from './rig/face-controls';
import {captureHeadLocalRotation} from './rig/capture-pose';
import {facePointerProjection} from './rig/face-projection';
import {ExclusiveOperationGate,type OperationLease} from './rig/operation-lease';
import {solveCCD,createHumanoid} from './rig/body';
import {bindMeshSet} from './rig/binding';

declare global {interface Window {desktop?:{
 openFile:()=>Promise<{name:string;path:string;data:Uint8Array|number[]}|null>;saveFile:(arg:{name:string;data:Uint8Array|number[]})=>Promise<string|null>;
 modelPackStatus:()=>Promise<any>;installModelPack:()=>Promise<any>;cancelModelPack:()=>Promise<boolean>;onModelPackProgress:(fn:(p:any)=>void)=>()=>void;
 bodyRig:(request:any)=>Promise<any>;cancelBodyRig:()=>Promise<boolean>;onBodyProgress:(fn:(p:{done:number;total:number;phase:string})=>void)=>()=>void;
 faceInfo:()=>Promise<FaceTemplate>;faceRig:(request:any)=>Promise<any>;cancelFaceRig:()=>Promise<boolean>;faceDetect:(request:any)=>Promise<any[]>;onFaceProgress:(fn:(p:{done:number;total:number;phase:string})=>void)=>()=>void;
 startCapture:(options:{lan:boolean})=>Promise<{url:string;token:string;addresses:string[]}>;stopCapture:()=>Promise<boolean>;onCaptureFrame:(fn:(frame:any)=>void)=>()=>void;
};rigEditor:any;}}

const $=<E extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as E;
const app=$('app');
app.innerHTML=`
<header><div class="brand">Мастер рига<small>${version} · Тело · лицо · движение</small></div><button id="open" class="primary">Открыть модель</button><button id="save">Сохранить сцену</button><button id="load">Открыть сцену</button><span class="spacer"></span><button id="export" class="primary">Экспорт GLB</button></header>
<div class="workspace"><aside>
<h2>01 · Подготовка</h2><div id="model-info" class="hint">GLB или FBX со встроенными текстурами</div><div class="row"><button id="frame-model">Показать целиком</button></div><label>Часть модели</label><select id="mesh-list" class="full"></select><div class="row"><label><input id="wire" type="checkbox"> Сетка</label><label><input id="bones-visible" type="checkbox" checked> Кости</label></div>
<h2>02 · Скелет</h2><button id="body" class="full primary">Авториг тела</button><div class="hint">Гуманоид в Т- или А-позе. Существующий скелет используется без замены.</div><label>Способ привязки</label><select id="body-method" class="full"><option value="geodesic">Объёмная привязка</option><option value="skintokens">Нейросетевые веса SkinTokens</option></select><details><summary>Модели нейросетевой привязки</summary><p class="hint">Исходные модели SkinTokens · загрузка 2,3 ГБ. После установки расчёт работает локально. Объёмная привязка доступна сразу.</p><div class="row"><button id="models-install">Установить модели</button><button id="models-cancel">Отменить загрузку</button></div><div id="models-info" class="hint">Комплект устанавливается отдельно</div><progress id="models-progress" max="100" value="0" hidden></progress></details><select id="bone-list" size="5"></select><div class="row"><button id="rest-mode">Подгонка</button><button id="pose-mode" class="active">Проверка позы</button></div><div id="mode-hint" class="modehint">Временная поза не меняет исходный скелет.</div><div class="row"><button id="rotate">Вращать</button><button id="translate">Перемещать</button><button id="ik">ИК</button></div><div class="row"><label><input id="stretch" type="checkbox"> Растяжение при ИК</label></div><div id="bone-fields"></div><button id="rebind" class="full">Пересчитать веса</button><div class="row"><button id="reset" class="full">Сброс позы</button></div>
<details><summary>Коррекция весов</summary><div class="hint">Выберите кость. Кисть действует по видимой поверхности. Остальные веса нормализуются.</div><div class="row"><button id="weight-mode">Рисовать веса</button><button id="weight-view">Влияние</button></div><label>Вес выбранной кости</label><input id="weight-value" type="range" min="0" max="1" step="0.01" value="0.7"><label>Радиус кисти</label><input id="brush" type="range" min="0.005" max="0.15" step="0.005" value="0.035"></details>
<details><summary>Исправление старого экспорта</summary><p class="hint">Загрузите исходный GLB с той же геометрией. Материалы и UV будут восстановлены по координатам вершин.</p><button id="repair" class="full">Восстановить текстуры и UV</button></details>
</aside><main id="viewport"><div id="brush-cursor" hidden></div><div class="overlay"><span class="badge" id="mode-badge">Проверка позы</span><p>ЛКМ — активный инструмент · средняя кнопка — вращение<br>ПКМ — сдвиг · колесо — масштаб · Esc — завершить инструмент</p></div><div id="empty" class="empty"><strong>От модели к движению</strong>Откройте GLB или FBX, затем выберите авториг тела или лица</div><div class="viewtools"><button id="front" class="tiny">Спереди</button><button id="side" class="tiny">Сбоку</button><button id="back" class="tiny">Сзади</button></div></main>
<aside class="right"><h2>03 · Лицо</h2><button id="face" class="full primary">Авториг лица</button><p class="hint">1. Кистью выделите лицо без капюшона и волос.<br>2. Создайте и перетащите ориентиры.<br>3. Запустите авториг лица.</p><button id="select-tool" class="full active" title="Завершить рисование или установку точки. Также Escape.">Выбор / завершить кисть</button><div class="row"><button id="mask-add" title="Рисуйте левой кнопкой. Повторное нажатие или Escape выключает кисть.">Кисть: выделить</button><button id="mask-remove" title="Убирайте лишнее левой кнопкой. Повторное нажатие или Escape выключает кисть.">Кисть: исключить</button></div><button id="mask-clear" class="full">Очистить маску</button><div id="mask-legend" class="hint" hidden><span class="mask-swatch"></span> Жёлтое — выделено · тёмное — исключено</div><div class="row"><button id="mask-view">Показать маску</button><button id="mask-default">Ориентиры по маске</button></div><label>Радиус кисти лица</label><input id="face-brush" type="range" min="0.005" max="0.15" step="0.005" value="0.035"><label><input id="mask-folds" type="checkbox" checked title="Кисть выделяет вершины в своём объёме, включая складки и веки с обратной стороны."> Прокрашивать складки и веки</label><details><summary>Выделение отдельных поверхностей</summary><p class="hint">Для отдельных деталей, например глазных яблок. Если капюшон соединён с кожей, выделяйте лицо кистью.</p><div class="row"><button id="mask-surface-add">Добавить поверхность</button><button id="mask-surface-remove">Исключить поверхность</button></div></details><div id="mask-info" class="hint">Выделено 0 вершин</div><button id="face-detect" class="full">Найти ориентиры автоматически</button><div id="detection-info" class="hint">13 ручных ориентиров · автоматическое распознавание 478 точек</div><button id="frame-face" class="full">Приблизить лицо</button><button id="landmark-mode" class="full">Править ориентиры</button><button id="face-pose" class="full primary">Мимика точками</button><label>Перетащите точку на модели или выберите её здесь и щёлкните по поверхности</label><select id="landmark" class="full"><option value="">Не ставить ориентир</option></select><div class="row"><label><input id="show-markers" type="checkbox" checked> Показать ориентиры</label></div><div class="notice">Ориентиры задают исходную форму. «Мимика точками» меняет выражение лица и записывается в ключи.</div><div class="row"><select id="expression" class="full"></select></div><label>Сила при пересчёте <output id="strength-value">1,00 ×</output></label><input id="strength" type="range" min="0.1" max="5" step="0.05" value="1"><label>Порог ошибки подгонки, %</label><input id="face-radius" type="range" min="1" max="20" step="0.5" value="8"><p class="hint">Область деформации задаётся кистью маски. Ориентиры проверяйте до расчёта.</p><button id="recalc-face" class="full">Пересчитать выбранное выражение</button><div class="row"><button id="fit-openings" class="full" title="Для персонажей с отдельными глазами и зубными дугами. Пересчитывает два моргания и открытие челюсти.">Уточнить веки и челюсть</button><button id="mask-existing" class="full">Применить маску к морфам</button></div><div id="morphs"></div><details><summary>Захват мимики с телефона</summary><p class="hint">Приём коэффициентов для будущего Android-клиента. Приложение камеры на телефоне разрабатывается отдельно.</p><label><input id="capture-lan" type="checkbox"> Разрешить телефон в локальной сети</label><div class="row"><button id="capture-start">Включить приём</button><button id="capture-stop">Отключить</button></div><label><input id="capture-live" type="checkbox"> Применять входящую мимику</label><div id="capture-info" class="hint">Приём выключен</div><div id="capture-state" class="hint"></div><button id="capture-neutral" class="full">Запомнить нейтральное лицо</button><button id="capture-record" class="full">Записать захват в клип</button></details></aside></div>
<div class="timeline"><div class="row"><button id="play">▶ Воспроизвести</button><button id="key" class="primary">Поставить ключ</button><button id="delete-key">Удалить ключ</button><label>Кадр</label><input id="frame" type="number" min="0" max="300" value="0"><label>Длина</label><input id="duration" type="number" min="1" max="36000" value="90"><label>Кадров/с</label><input id="fps" type="number" min="1" max="120" value="30"><span class="spacer"></span><span id="clip-info" class="hint">Общий клип костей и мимики</span></div><input id="scrub" type="range" min="0" max="90" value="0" step="1"><div id="keys"></div></div><footer><span id="status">Готово к открытию модели</span><span id="perf" class="fps"></span></footer><div id="progress" hidden><p id="progress-label">Вычисление…</p><progress id="progress-bar" max="100"></progress><div class="row"><button id="cancel">Отменить</button></div></div>`;
const scene=new T.Scene();scene.background=new T.Color('#141f2a');
const camera=new T.PerspectiveCamera(42,1,.001,10000);camera.position.set(1,1,3);
const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:false});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=T.SRGBColorSpace;
$('viewport').prepend(renderer.domElement);
const orbit=new OrbitControls(camera,renderer.domElement);orbit.enableDamping=false;
// Camera gestures never share the left button with editing tools.
orbit.mouseButtons={LEFT:null,MIDDLE:T.MOUSE.ROTATE,RIGHT:T.MOUSE.PAN};
scene.add(new T.HemisphereLight(0xe5f2ff,0x596068,2.4));const light=new T.DirectionalLight(0xffead9,3);light.position.set(3,5,4);scene.add(light);
const fill=new T.DirectionalLight(0xb3dbff,1.5);fill.position.set(-4,1,-2);scene.add(fill);
let grid=new T.GridHelper(4,20,0x4c6b7c,0x273b4a);scene.add(grid);
const gizmo=new TransformControls(camera,renderer.domElement);gizmo.setSize(.75);scene.add(gizmo.getHelper());
const boneOverlay=new T.Group();scene.add(boneOverlay);const markerOverlay=new T.Group();scene.add(markerOverlay);
let root:T.Group|null=null, meshes:T.Mesh[]=[],activeMesh:T.Mesh|null=null,bones:T.Bone[]=[],selectedBone:T.Bone|null=null;
let helper:T.SkeletonHelper|null=null, size=1, mode='pose',tool='select', viewColor='',dragging=false, playing=false;
let keys:Keyframe[]=[],mixer:T.AnimationMixer|null=null,animation:T.AnimationAction|null=null,currentFrame=0;
let worker:Worker|null=null,workReject:((e:Error)=>void)|null=null;
let nativeBusy=false,detectCancelled=false,templatePromise:Promise<FaceTemplate>|null=null;
const operationGate=new ExclusiveOperationGate();
const automaticAnchors=new Map<T.Mesh,FaceAnchor[]>(),controlRigs=new Map<T.Mesh,FaceControlRig>();
let poseDrag:{plane:T.Plane;offset:T.Vector3;weights:number[];moved:boolean}|null=null;
let latestCapture:any=null,neutralCapture:any=null,captureRecording=false,captureStartTimestamp=0,captureStartFrame=0;
let captureEnabled=false,captureLastReceived=0,captureStale=false;
function pauseCapture(){if($<HTMLInputElement>('capture-live').checked){$<HTMLInputElement>('capture-live').checked=false;captureRecording=false;$('capture-record').textContent='Записать захват в клип';$('capture-state').textContent='Применение мимики приостановлено для ручной правки.';}}
function desktopRequired(){if(!window.desktop?.faceRig)throw new Error('Лицевой авториг работает в настольной сборке. Запустите MasterRig.exe.');return window.desktop;}
function getFaceTemplate(){if(!templatePromise)templatePromise=desktopRequired().faceInfo().catch(error=>{templatePromise=null;throw error;});return templatePromise;}
function migrateLandmarks(lm:Record<string,Point3>){
 if(lm.eyeLeft&&lm.eyeRight&&!lm.eyeOuterLeft){const axis=new T.Vector3(...lm.eyeLeft).sub(new T.Vector3(...lm.eyeRight)).multiplyScalar(.16);for(const side of ['Left','Right']){const c=new T.Vector3(...lm['eye'+side]);const sign=side==='Left'?1:-1;lm['eyeOuter'+side]=c.clone().addScaledVector(axis,sign).toArray();lm['eyeInner'+side]=c.clone().addScaledVector(axis,-sign).toArray();}}
 return Object.fromEntries(FACE_MARKER_CATALOG.filter(m=>lm[m.id]).map(m=>[m.id,lm[m.id]]));
}
function invalidateFace(m:T.Mesh){const hadAutomatic=!!automaticAnchors.get(m)?.length;automaticAnchors.delete(m);controlRigs.delete(m);if(hadAutomatic&&m===activeMesh)$('detection-info').textContent='Ручная настройка: используются расставленные ориентиры.';}

const surfaceMaps=new WeakMap<T.BufferGeometry,{version:number,indexVersion:number,map:SurfaceRegionMap}>();
function surfaceRegions(mesh:T.Mesh){const geometry=mesh.geometry,position=geometry.getAttribute('position') as T.BufferAttribute,index=geometry.index,entry=surfaceMaps.get(geometry);if(entry&&entry.version===position.version&&entry.indexVersion===(index?.version??0))return entry.map;const map=buildSurfaceRegionMap(position.array,index?.array??null);surfaceMaps.set(geometry,{version:position.version,indexVersion:index?.version??0,map});return map;}
const masks=new Map<T.Mesh,Float32Array>();const landmarks=new Map<T.Mesh,Record<string,[number,number,number]>>();
const rest=new Map<T.Bone,{p:T.Vector3;q:T.Quaternion;s:T.Vector3}>();
const originalMaterials=new Map<T.Mesh,T.Material|T.Material[]>();
const originalColors=new Map<T.BufferGeometry,T.BufferAttribute|T.InterleavedBufferAttribute|undefined>();
const overlayMaterials=new Map<T.Mesh,T.MeshStandardMaterial[]>();
const ray=new T.Raycaster(),pointer=new T.Vector2();let down={x:0,y:0};let isPointer=false;
let navigationPointer:number|null=null;
let pointerId:number|null=null,draggedLandmark:string|null=null,markerGesture=false;
let hoverPointer:PointerEvent|null=null;
function status(s:string){$('status').textContent=s;}
function error(e:unknown){console.error(e);const el=document.createElement('div');el.className='toast';el.textContent=e instanceof Error?e.message:String(e);document.body.append(el);setTimeout(()=>el.remove(),9000);status('Операция не выполнена');}
function bind(id:string,fn:()=>any){$(id).onclick=()=>Promise.resolve().then(fn).catch(error);}
function num(id:string){return Number(($<HTMLInputElement>(id)).value);}
async function withEditorOperation<T>(label:string,run:(lease:OperationLease)=>Promise<T>):Promise<T>{
 const lease=operationGate.begin();nativeBusy=true;finishPointer();gizmo.enabled=false;pauseCapture();playing=false;stopMixer();$('play').textContent='▶ Воспроизвести';
 const panels=Array.from(document.querySelectorAll<HTMLElement>('header,aside,.timeline'));panels.forEach(panel=>panel.inert=true);
 $('progress').hidden=false;$('progress-label').textContent=label;$<HTMLProgressElement>('progress-bar').value=0;
 try{return await run(lease);}finally{if(lease.release()){nativeBusy=false;panels.forEach(panel=>panel.inert=false);gizmo.enabled=true;$('progress').hidden=true;}}
}
function setTool(t:string){
 finishPointer();tool=t;gizmo.detach();orbit.enabled=true;
 if(t==='face-pose')enterPoseMode();
 const ids=['mask-add','mask-remove','weight-mode','ik','select-tool','landmark-mode','face-pose','mask-surface-add','mask-surface-remove'];
 ids.forEach(id=>{const on=id===t||(id==='select-tool'&&t==='select')||(id==='landmark-mode'&&t==='landmark');$(id).classList.toggle('active',on);$(id).setAttribute('aria-pressed',String(on));});
 $('mode-badge').textContent=({'mask-add':'Кисть: выделение лица','mask-remove':'Кисть: исключение','mask-surface-add':'Маска — добавьте поверхность щелчком','mask-surface-remove':'Маска — исключите поверхность щелчком','weight-mode':'Коррекция весов',ik:'Кинематика конечности',landmark:'Ориентиры — исходная форма лица','face-pose':'Мимика точками — поставьте ключ после изменения'} as Record<string,string>)[t]||'Выбор — кисть выключена';
 renderer.domElement.style.cursor=['mask-add','mask-remove','weight-mode'].includes(t)?'crosshair':['landmark','face-pose','mask-surface-add','mask-surface-remove'].includes(t)?'pointer':'default';
 updateBrushCursor();updateMarkers();
}
function enterPoseMode(){mode='pose';$('pose-mode').classList.add('active');$('rest-mode').classList.remove('active');$('mode-hint').textContent='Временная поза не меняет исходный скелет.';updateFields();}
function finishPointer(){
 isPointer=false;draggedLandmark=null;poseDrag=null;
 if(pointerId!==null&&renderer.domElement.hasPointerCapture(pointerId))renderer.domElement.releasePointerCapture(pointerId);
 pointerId=null;if(!dragging)orbit.enabled=true;
}
function leaveTool(){setTool('select');$<HTMLSelectElement>('landmark').value='';updateMarkers();status('Кисть выключена. Средняя кнопка — вращение. Точки можно выбирать и перетаскивать.');}

function allMaterials(mesh:T.Mesh){const m=originalMaterials.get(mesh)||mesh.material;return Array.isArray(m)?m:[m];}
function saveRest(){rest.clear();bones.forEach(b=>rest.set(b,{p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()}));}
function resetPose(){pauseCapture();playing=false;stopMixer();bones.forEach(b=>{const r=rest.get(b);if(r){b.position.copy(r.p);b.quaternion.copy(r.q);b.scale.copy(r.s);}});meshes.forEach(m=>m.morphTargetInfluences?.fill(0));root?.updateMatrixWorld(true);meshes.forEach(m=>{if(m instanceof T.SkinnedMesh){m.skeleton.update();m.computeBoundingBox();m.computeBoundingSphere();}});$('play').textContent='▶ Воспроизвести';updateFields();renderMorphs();status('Исходная поза восстановлена');}
function stopMixer(){if(mixer){const transforms=bones.map(b=>({b,p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()}));const morphs=meshes.map(m=>({m,v:m.morphTargetInfluences?.slice()}));mixer.stopAllAction();mixer.uncacheRoot(root!);transforms.forEach(r=>{r.b.position.copy(r.p);r.b.quaternion.copy(r.q);r.b.scale.copy(r.s);});morphs.forEach(r=>{if(r.v)r.m.morphTargetInfluences=r.v;});}mixer=null;animation=null;}
function showModel(){if(!root)return;root.updateMatrixWorld(true);const box=new T.Box3().setFromObject(root);const c=box.getCenter(new T.Vector3());size=box.getSize(new T.Vector3()).length();orbit.target.copy(c);camera.near=Math.max(size/10000,.00001);camera.far=size*100;camera.position.copy(c).add(new T.Vector3(0,size*.05,size*1.35));camera.updateProjectionMatrix();grid.position.y=box.min.y-size*.01;grid.scale.setScalar(size/3);orbit.update();}
function frameFace(){
 if(!activeMesh)throw new Error('Сначала откройте модель.');const mask=masks.get(activeMesh);if(!mask?.some(v=>v>0))throw new Error('Сначала выделите область лица кистью.');
 activeMesh.updateWorldMatrix(true,false);if(activeMesh instanceof T.SkinnedMesh)activeMesh.skeleton.update();const box=new T.Box3(),point=new T.Vector3();for(let i=0;i<mask.length;i++)if(mask[i]>0)box.expandByPoint(activeMesh.getVertexPosition(i,point).applyMatrix4(activeMesh.matrixWorld));
 const extent=box.getSize(new T.Vector3()).length();if(!Number.isFinite(extent)||extent<=0)return;const direction=camera.position.clone().sub(orbit.target).normalize();orbit.target.copy(box.getCenter(new T.Vector3()));camera.position.copy(orbit.target).addScaledVector(direction,extent*1.35);camera.near=Math.max(extent/10000,.00001);camera.updateProjectionMatrix();orbit.update();scaleFaceMarkers();
}
function selectMesh(m:T.Mesh){activeMesh=m;$<HTMLSelectElement>('mesh-list').value=String(meshes.indexOf(m));if(!masks.has(m))masks.set(m,new Float32Array(m.geometry.attributes.position.count));showMaskInfo();renderMorphs();updateMarkers();}
function setRoot(next:T.Group,editor:any={}){
 pauseCapture();clearCaptureSession();stopMixer();playing=false;setTool('select');$<HTMLSelectElement>('landmark').value='';viewColor='';$('mask-legend').hidden=true;overlayMaterials.forEach(ms=>ms.forEach(m=>m.dispose()));overlayMaterials.clear();gizmo.detach();if(root){scene.remove(root);const materials=new Set<T.Material>(),textures=new Set<T.Texture>();root.traverse(o=>{if(o instanceof T.Mesh){o.geometry.dispose();const ms=originalMaterials.get(o)||o.material;(Array.isArray(ms)?ms:[ms]).forEach(m=>materials.add(m));if(o.material!==originalMaterials.get(o))(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>materials.add(m));}});materials.forEach(m=>{Object.values(m).forEach(v=>{if(v instanceof T.Texture)textures.add(v);});m.dispose();});textures.forEach(t=>{t.dispose();if(typeof ImageBitmap!=='undefined'&&t.image instanceof ImageBitmap)t.image.close();});}originalColors.clear();root=next;scene.add(root);meshes=[];bones=[];masks.clear();landmarks.clear();originalMaterials.clear();automaticAnchors.clear();controlRigs.clear();
 const seenGeometry=new Set<T.BufferGeometry>();
 root.traverse(o=>{if(o instanceof T.Mesh){if(seenGeometry.has(o.geometry))o.geometry=o.geometry.clone();seenGeometry.add(o.geometry);meshes.push(o);originalMaterials.set(o,o.material);allMaterials(o).forEach(restoreCavityLighting);o.frustumCulled=false;}if(o instanceof T.Bone)bones.push(o);});
 meshes.forEach((m,i)=>{if(!m.name)m.name=`Сетка_${i+1}`;masks.set(m,new Float32Array(editor.masks?.[m.name]||m.geometry.attributes.position.count));if(editor.landmarks?.[m.name])landmarks.set(m,migrateLandmarks(editor.landmarks[m.name]));if(editor.automaticAnchors?.[m.name])automaticAnchors.set(m,editor.automaticAnchors[m.name]);});
 keys=editor.keys||[];$<HTMLInputElement>('duration').value=String(editor.duration||90);$<HTMLInputElement>('fps').value=String(editor.fps||30);$<HTMLInputElement>('scrub').max=String(num('duration'));saveRest();
 if(editor.rest)bones.forEach(b=>{const r=editor.rest[b.name];if(r)rest.set(b,{p:new T.Vector3().fromArray(r.p),q:new T.Quaternion().fromArray(r.q),s:new T.Vector3().fromArray(r.s)});});
 $('mesh-list').innerHTML='';meshes.forEach((m,i)=>$<HTMLSelectElement>('mesh-list').add(new Option(m.name,String(i))));
 $('empty').hidden=true;$('model-info').textContent=`${meshes.reduce((n,m)=>n+m.geometry.attributes.position.count,0).toLocaleString('ru')} вершин · ${meshes.length} частей · ${bones.length} костей`;
 if(meshes[0])selectMesh(meshes[0]);refreshBones();showModel();drawKeys();status('Модель открыта. Выберите тело или область лица.');
}
function boneLabel(name:string){const names:Record<string,string>={Hips:'Таз',Spine:'Позвоночник',Spine1:'Грудная клетка',Spine2:'Верх груди',Chest:'Грудная клетка',Neck:'Шея',Head:'Голова',LeftShoulder:'Левое плечо',RightShoulder:'Правое плечо',LeftArm:'Левое плечо руки',RightArm:'Правое плечо руки',LeftForeArm:'Левое предплечье',RightForeArm:'Правое предплечье',LeftHand:'Левая кисть',RightHand:'Правая кисть',LeftUpLeg:'Левое бедро',RightUpLeg:'Правое бедро',LeftLeg:'Левая голень',RightLeg:'Правая голень',LeftFoot:'Левая стопа',RightFoot:'Правая стопа'};return names[name.replace(/^mixamorig[:_]?/,'')]||name;}
function refreshBones(){
 $('bone-list').innerHTML='';bones.forEach((b,i)=>$<HTMLSelectElement>('bone-list').add(new Option(boneLabel(b.name),String(i))));
 if(helper){scene.remove(helper);helper.dispose();}helper=root?new T.SkeletonHelper(root):null;if(helper){(helper.material as T.LineBasicMaterial).depthTest=false;helper.renderOrder=10;scene.add(helper);}
 boneOverlay.clear();bones.forEach((b,i)=>{const dot=new T.Mesh(new T.SphereGeometry(1,8,6),new T.MeshBasicMaterial({color:0x74d9cd,depthTest:false}));dot.userData.bone=i;dot.renderOrder=12;boneOverlay.add(dot);});if(bones.length)selectBone(bones[0]);
}
function selectBone(b:T.Bone){selectedBone=b;$<HTMLSelectElement>('bone-list').value=String(bones.indexOf(b));if(tool==='select'){gizmo.attach(b);gizmo.setMode(mode==='rest'?'translate':'rotate');}updateFields();if(viewColor==='weight')colorView('weight');}
function updateFields(){const panel=$('bone-fields');panel.innerHTML='';if(!selectedBone)return;const b=selectedBone;const pos=mode==='rest';const vec=pos?b.position:new T.Vector3(b.rotation.x,b.rotation.y,b.rotation.z).multiplyScalar(180/Math.PI);['x','y','z'].forEach((a,i)=>{const row=document.createElement('div');row.className='row';row.innerHTML=`<label class="axis">${a.toUpperCase()}</label><input type="number" step="${pos?size/100:1}" value="${vec.getComponent(i).toFixed(3)}"><span class="hint">${pos?'исходное положение':'градусы'}</span>`;row.querySelector('input')!.onchange=e=>{const v=Number((e.target as HTMLInputElement).value);if(pos)b.position.setComponent(i,v);else (b.rotation as any)[a]=T.MathUtils.degToRad(v);poseChanged();};panel.append(row);});}
function poseChanged(){pauseCapture();playing=false;root?.updateMatrixWorld(true);if(mode==='rest'){bones.forEach(b=>rest.set(b,{p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()}));meshes.forEach(m=>{if(m instanceof T.SkinnedMesh)m.skeleton.calculateInverses();});status('Исходный скелет изменён. При необходимости пересчитайте веса.');}else status('Проверочная поза изменена');}
gizmo.addEventListener('dragging-changed',e=>{dragging=!!e.value;if(dragging)pauseCapture();orbit.enabled=!dragging;if(!dragging){poseChanged();updateFields();}});
function frameView(direction:T.Vector3){camera.position.copy(orbit.target).addScaledVector(direction,size*1.35);orbit.update();}
function pointerRay(e:PointerEvent){const r=renderer.domElement.getBoundingClientRect();pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(pointer,camera);}
function hitMesh(e:PointerEvent){pointerRay(e);return ray.intersectObjects(meshes,false)[0];}
function showMaskInfo(){if(!activeMesh)return;const mask=masks.get(activeMesh)!;$('mask-info').textContent=`Выделено ${Array.from(mask).filter(v=>v>0).length.toLocaleString('ru')} из ${mask.length.toLocaleString('ru')} вершин`;}
function colorView(which:string){
 viewColor=which;$('mask-legend').hidden=which!=='mask';$('mask-view').classList.toggle('active',which==='mask');$('mask-view').textContent=which==='mask'?'Скрыть маску':'Показать маску';
 meshes.forEach(m=>{
  if(!which){m.material=originalMaterials.get(m)!;if(originalColors.has(m.geometry)){const original=originalColors.get(m.geometry);if(original)m.geometry.setAttribute('color',original);else m.geometry.deleteAttribute('color');originalColors.delete(m.geometry);}return;}
  // Retain one live colour buffer while painting: mutate it and mark it dirty.
  // Keep the original attribute separately so preview colours never enter export.
  const first=!originalColors.has(m.geometry);
  if(first)originalColors.set(m.geometry,m.geometry.getAttribute('color'));
  const p=m.geometry.attributes.position;
  if(first||!m.geometry.getAttribute('color'))m.geometry.setAttribute('color',new T.BufferAttribute(new Float32Array(p.count*3),3));
  const colors=m.geometry.getAttribute('color'),mask=masks.get(m),skinI=m.geometry.getAttribute('skinIndex'),skinW=m.geometry.getAttribute('skinWeight');
  const boneIndex=m instanceof T.SkinnedMesh?m.skeleton.bones.indexOf(selectedBone!):-1;
  for(let i=0;i<p.count;i++){
   let v=mask?.[i]||0;
   if(which==='weight'){v=0;if(skinI&&skinW)for(let k=0;k<4;k++)if(skinI.getComponent(i,k)===boneIndex)v+=skinW.getComponent(i,k);}
   colors.setXYZ(i,.045+v*.955,.065+v*.655,.09-v*.08);
  }
  colors.needsUpdate=true;
  let overlay=overlayMaterials.get(m);
  if(!overlay){
   overlay=allMaterials(m).map(original=>{
    const source=original as T.MeshStandardMaterial;
    const mat=new T.MeshStandardMaterial({map:source.map||null,color:source.color||0xffffff,vertexColors:true,side:T.DoubleSide,roughness:1,metalness:0,toneMapped:false,transparent:source.transparent,opacity:source.opacity,alphaTest:source.alphaTest,alphaMap:source.alphaMap||null});
    mat.userData.overlay=true;
    // Tint the real textured surface instead of replacing it by a flat silhouette.
    mat.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
     #ifdef USE_COLOR
      float selection = clamp((vColor.r - 0.045) / 0.955, 0.0, 1.0);
      vec3 surface = diffuseColor.rgb;
      diffuseColor.rgb = mix(surface * 0.65, mix(surface, vec3(1.0, 0.62, 0.005), 0.82), selection);
     #endif
    `);};
    mat.customProgramCacheKey=()=> 'rig-selection-textured-v1';return mat;
   });overlayMaterials.set(m,overlay);
  }
  m.material=Array.isArray(originalMaterials.get(m))?overlay:overlay[0];
 });
}
function updateBrushCursor(e=hoverPointer){
 const el=$('brush-cursor');el.hidden=true;
 if(!e||!['mask-add','mask-remove','weight-mode'].includes(tool)||(e.buttons&6))return;
 const rect=renderer.domElement.getBoundingClientRect();
 if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)return;
 const hit=hitMesh(e);if(!hit)return;
 const radius=size*num(tool==='weight-mode'?'brush':'face-brush');
 const depth=hit.point.clone().sub(camera.position).dot(camera.getWorldDirection(new T.Vector3()));
 if(depth<=0)return;
 const pixels=radius*rect.height/(2*depth*Math.tan(T.MathUtils.degToRad(camera.fov/2)));
 el.style.width=el.style.height=`${pixels*2}px`;el.style.left=`${e.clientX-rect.left}px`;el.style.top=`${e.clientY-rect.top}px`;
 el.classList.toggle('erase',tool==='mask-remove');el.hidden=false;
}

function brush(e:PointerEvent){
 const hit=hitMesh(e);if(!hit)return;const m=hit.object as T.Mesh;if(m!==activeMesh)selectMesh(m);
 const p=m.geometry.attributes.position,radius=size*num(tool==='weight-mode'?'brush':'face-brush'),v=new T.Vector3(),normal=hit.face?.normal.clone().transformDirection(m.matrixWorld),n=m.geometry.attributes.normal,mask=masks.get(m)!;
 const isMask=tool==='mask-add'||tool==='mask-remove',regions=isMask?surfaceRegions(m):null,selectedWelds=new Set<number>();
 for(let i=0;i<p.count;i++){
  v.fromBufferAttribute(p,i).applyMatrix4(m.matrixWorld);if(v.distanceTo(hit.point)>radius)continue;
  if((!isMask||!$<HTMLInputElement>('mask-folds').checked)&&n&&normal&&new T.Vector3().fromBufferAttribute(n,i).transformDirection(m.matrixWorld).dot(normal)<.25)continue;
  if(isMask){selectedWelds.add(regions!.weldRepresentative[i]);continue;}
  if(tool==='weight-mode'&&m instanceof T.SkinnedMesh&&selectedBone){
   const j=m.skeleton.bones.indexOf(selectedBone);if(j<0)continue;const ix=m.geometry.getAttribute('skinIndex'),w=m.geometry.getAttribute('skinWeight');if(!ix||!w)continue;
   const arr=[];for(let k=0;k<4;k++)if(ix.getComponent(i,k)!==j)arr.push({j:ix.getComponent(i,k),w:w.getComponent(i,k)});arr.sort((a,b)=>b.w-a.w);
   const others=arr.slice(0,3),target=num('weight-value'),sum=others.reduce((a,b)=>a+b.w,0);ix.setComponent(i,0,j);w.setComponent(i,0,sum?target:1);
   for(let k=1;k<4;k++){ix.setComponent(i,k,others[k-1]?.j||0);w.setComponent(i,k,sum?(others[k-1]?.w||0)/sum*(1-target):0);}ix.needsUpdate=w.needsUpdate=true;
  }
 }
 if(regions){for(let i=0;i<p.count;i++)if(selectedWelds.has(regions.weldRepresentative[i]))mask[i]=tool==='mask-add'?1:0;invalidateFace(m);}
 colorView(tool==='weight-mode'?'weight':'mask');showMaskInfo();
}
function selectSurface(e:PointerEvent){const hit=hitMesh(e);if(!hit||hit.faceIndex==null)return;const mesh=hit.object as T.Mesh;if(mesh!==activeMesh)selectMesh(mesh);const vertices=surfaceVerticesAtFace(surfaceRegions(mesh),hit.faceIndex),mask=masks.get(mesh)!;for(const vertex of vertices)mask[vertex]=tool==='mask-surface-add'?1:0;invalidateFace(mesh);colorView('mask');showMaskInfo();status(`Поверхность ${tool==='mask-surface-add'?'добавлена':'исключена'}: ${vertices.length.toLocaleString('ru')} вершин. Веки и глазные яблоки могут быть разными поверхностями.`);}

function markerHit(e:PointerEvent):string|null{
 if(!markerOverlay.visible)return null;
 const r=renderer.domElement.getBoundingClientRect();let best:string|null=null,dist=14;
 for(const dot of markerOverlay.children){const p=dot.position.clone().project(camera);if(p.z< -1||p.z>1)continue;const d=Math.hypot(e.clientX-(r.left+(p.x+1)*r.width/2),e.clientY-(r.top+(1-p.y)*r.height/2));if(d<dist){dist=d;best=dot.userData.landmark;}}
 return best;
}
function moveLandmark(e:PointerEvent,key:string){
 if(!activeMesh)return;pointerRay(e);const hit=ray.intersectObject(activeMesh,false)[0];if(!hit)return;
 const lm=landmarks.get(activeMesh);if(!lm)return;
 lm[key]=activeMesh.worldToLocal(hit.point.clone()).toArray() as [number,number,number];invalidateFace(activeMesh);updateMarkers();status(`Ориентир «${(LANDMARK_LABELS as any)[key]}» перемещён`);
}
renderer.domElement.addEventListener('pointerdown',e=>{
 down={x:e.clientX,y:e.clientY};markerGesture=false;hoverPointer=e;
 if(nativeBusy&&e.button===0)return;
 if(e.button!==0||dragging){if(e.button===1||e.button===2)navigationPointer=e.pointerId;updateBrushCursor(e);return;}
 if(tool==='mask-surface-add'||tool==='mask-surface-remove'){selectSurface(e);return;}
 const picked=['mask-add','mask-remove','weight-mode'].includes(tool)?null:markerHit(e);
 if(picked){
  if(tool==='face-pose'&&activeMesh){if(!beginFaceControlDrag(e,activeMesh,picked))return;}
  else{resetPose();setTool('landmark');}
  $<HTMLSelectElement>('landmark').value=picked;draggedLandmark=picked;markerGesture=true;updateMarkers();
 }
 else if(tool==='landmark'){
  const key=$<HTMLSelectElement>('landmark').value;
  if(key){moveLandmark(e,key);draggedLandmark=key;markerGesture=true;}
 }
 isPointer=true;pointerId=e.pointerId;renderer.domElement.setPointerCapture(e.pointerId);
 if(!markerGesture&&['mask-add','mask-remove','weight-mode'].includes(tool))brush(e);
 updateBrushCursor(e);
});
renderer.domElement.addEventListener('pointermove',e=>{
 hoverPointer=e;updateBrushCursor(e);
 if(nativeBusy||!isPointer||dragging||e.buttons!==1)return;
 if(draggedLandmark){
  const pastThreshold=Math.hypot(e.clientX-down.x,e.clientY-down.y)>2;
  if(tool==='face-pose'&&poseDrag){
   poseDrag.moved||=pastThreshold;
   if(poseDrag.moved)dragFaceControl(e,draggedLandmark);
  }else if(tool==='landmark'&&pastThreshold)moveLandmark(e,draggedLandmark);
  return;
 }
 if(['mask-add','mask-remove','weight-mode'].includes(tool))brush(e);
 else if(tool==='ik'&&selectedBone){pointerRay(e);const plane=new T.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()),selectedBone.getWorldPosition(new T.Vector3()));const target=ray.ray.intersectPlane(plane,new T.Vector3());if(target){pauseCapture();playing=false;stopMixer();$('play').textContent='▶ Воспроизвести';solveCCD(bones,bones.indexOf(selectedBone),target,{stretch:$<HTMLInputElement>('stretch').checked,chainLength:2,maxStretch:1.5,restLengths:bones.map(b=>rest.get(b)?.p.length()??b.position.length())});updateFields();}}
});
window.addEventListener('pointerup',e=>{if(navigationPointer===e.pointerId)navigationPointer=null;finishPointer();});
renderer.domElement.addEventListener('pointercancel',e=>{if(navigationPointer===e.pointerId)navigationPointer=null;finishPointer();});
renderer.domElement.addEventListener('lostpointercapture',()=>{isPointer=false;pointerId=null;draggedLandmark=null;poseDrag=null;});
renderer.domElement.addEventListener('pointerleave',()=>{$('brush-cursor').hidden=true;hoverPointer=null;});
window.addEventListener('blur',()=>{if(navigationPointer!==null)renderer.domElement.dispatchEvent(new PointerEvent('pointercancel',{pointerId:navigationPointer,pointerType:'mouse'}));navigationPointer=null;finishPointer();$('brush-cursor').hidden=true;hoverPointer=null;});
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!nativeBusy){leaveTool();}});
renderer.domElement.addEventListener('click',e=>{if(nativeBusy||e.button!==0||markerGesture||tool!=='select'||dragging||Math.hypot(e.clientX-down.x,e.clientY-down.y)>4)return;pointerRay(e as PointerEvent);const hit=ray.intersectObjects(boneOverlay.children,false)[0];if(hit)selectBone(bones[hit.object.userData.bone]);});
function updateMarkers(){
 for(const dot of markerOverlay.children as T.Mesh[]){dot.geometry.dispose();(dot.material as T.Material).dispose();}markerOverlay.clear();if(!activeMesh)return;
 const lm=landmarks.get(activeMesh)||{};
 for(const [key,p] of Object.entries(lm)){
  if(tool==='face-pose'&&!controlRigs.get(activeMesh)?.controls.find(c=>c.id===key)?.movable)continue;
  const selected=key===$<HTMLSelectElement>('landmark').value;
  const dot=new T.Mesh(new T.SphereGeometry(1,10,8),new T.MeshBasicMaterial({color:selected?0x00ffff:0xff784d,depthTest:false,depthWrite:false,toneMapped:false}));
  dot.userData.landmark=key;dot.userData.radiusPixels=selected?7:5;dot.position.copy(activeMesh.localToWorld(new T.Vector3().fromArray(p)));dot.renderOrder=14;markerOverlay.add(dot);
 }
 markerOverlay.visible=$<HTMLInputElement>('show-markers').checked;scaleFaceMarkers();
}
function scaleFaceMarkers(){const height=Math.max(1,renderer.domElement.getBoundingClientRect().height),direction=camera.getWorldDirection(new T.Vector3());for(const dot of markerOverlay.children){const depth=Math.max(camera.near,dot.position.clone().sub(camera.position).dot(direction));dot.scale.setScalar((dot.userData.radiusPixels||5)*2*depth*Math.tan(T.MathUtils.degToRad(camera.fov/2))/height);}}

const morphFields:{index:number,value:HTMLInputElement,slider:HTMLInputElement}[]=[];
let morphFieldsMesh:T.Mesh|null=null,morphFieldsSignature='';
function syncMorphFields(){if(!morphFieldsMesh)return;for(const field of morphFields){const value=String(Math.round((morphFieldsMesh.morphTargetInfluences?.[field.index]||0)*1000)/1000);if(document.activeElement!==field.value&&field.value.value!==value)field.value.value=value;if(document.activeElement!==field.slider&&field.slider.value!==value)field.slider.value=value;}}
function renderMorphs(){
 const m=activeMesh,signature=JSON.stringify(m?.morphTargetDictionary||{});
 if(m===morphFieldsMesh&&signature===morphFieldsSignature){syncMorphFields();return;}
 const panel=$('morphs');panel.innerHTML='';morphFields.length=0;morphFieldsMesh=m;morphFieldsSignature=signature;if(!m)return;
 Object.entries(m.morphTargetDictionary||{}).forEach(([name,index])=>{
  const row=document.createElement('div');row.className='morph';const top=document.createElement('div');top.className='row';
  const label=document.createElement('span');label.textContent=(ARKIT_LABELS as any)[name]||name;
  const value=document.createElement('input');value.type='number';value.min='0';value.max='1';value.step='.01';value.value=String(m.morphTargetInfluences?.[index]||0);top.append(label,value);
  const small=document.createElement('small');small.textContent=name;const slider=document.createElement('input');slider.type='range';slider.min='0';slider.max='1';slider.step='.01';slider.value=value.value;
  const change=(v:string)=>{pauseCapture();enterPoseMode();playing=false;stopMixer();$('play').textContent='▶ Воспроизвести';const weight=Math.min(1,Math.max(0,Number(v)||0));if(m.morphTargetInfluences)m.morphTargetInfluences[index]=weight;value.value=slider.value=String(weight);};
  slider.oninput=()=>change(slider.value);value.onchange=()=>change(value.value);row.append(top,small,slider);panel.append(row);morphFields.push({index,value,slider});
 });
}

function runWorker(kind:string,data:any):Promise<any>{if(worker)throw new Error('Дождитесь завершения расчёта');$('progress').hidden=false;$('progress-label').textContent=kind==='body'?'Расчёт скелета и весов…':'Расчёт выражений лица…';$<HTMLProgressElement>('progress-bar').value=0;return new Promise((resolve,reject)=>{workReject=reject;worker=new Worker(new URL('./workers/rig.worker.ts',import.meta.url),{type:'module'});worker.onmessage=e=>{if('progress'in e.data)$<HTMLProgressElement>('progress-bar').value=e.data.progress;else{worker?.terminate();worker=null;workReject=null;$('progress').hidden=true;if(e.data.error)reject(new Error(e.data.error));else resolve(e.data.result);}};worker.onerror=e=>{worker?.terminate();worker=null;workReject=null;$('progress').hidden=true;reject(new Error(`Ошибка вычисления: ${e.message}`));};worker.postMessage({kind,...data});});}
bind('cancel',()=>{operationGate.cancel();detectCancelled=true;if(nativeBusy){void window.desktop?.cancelFaceRig();void window.desktop?.cancelBodyRig();}worker?.terminate();worker=null;workReject?.(new Error('Расчёт отменён. Модель не изменена.'));workReject=null;$('progress-label').textContent='Отмена расчёта…';});
async function bodyRig(rebind=false){return withEditorOperation('Подготовка привязки тела…',lease=>bodyRigImpl(rebind,lease));}
async function bodyRigImpl(rebind:boolean,lease:OperationLease){
 if(!root)throw new Error('Сначала откройте модель');resetPose();colorView('');
 if(bones.length&&!rebind){status('Используется существующий скелет. Можно менять суставы и пересчитывать веса.');selectBone(bones[0]);return;}
 const target=root, sourceMeshes=[...meshes], sourceGeometries=meshes.map(m=>m.geometry), selected=activeMesh;target.updateMatrixWorld(true);
 const allPositions:number[]=[];const allIndices:number[]=[];let offset=0;
 for(const m of sourceMeshes){const p=m.geometry.getAttribute('position');const toRoot=new T.Matrix4().multiplyMatrices(target.matrixWorld.clone().invert(),m.matrixWorld);for(let i=0;i<p.count;i++){const v=new T.Vector3().fromBufferAttribute(p,i).applyMatrix4(toRoot);allPositions.push(v.x,v.y,v.z);}const index=m.geometry.index;if(index)for(let i=0;i<index.count;i++)allIndices.push(index.getX(i)+offset);else for(let i=0;i<p.count;i++)allIndices.push(i+offset);offset+=p.count;}
 let joints:any=null;if(bones.length){target.updateMatrixWorld(true);joints={names:bones.map(b=>b.name),parents:bones.map(b=>bones.indexOf(b.parent as T.Bone)),positions:bones.map(b=>target.worldToLocal(b.getWorldPosition(new T.Vector3())).toArray())};}
 const rig=joints||createHumanoid(new Float32Array(allPositions));
 let result:any;
 if(window.desktop?.bodyRig){$('progress').hidden=false;$('progress-label').textContent=$<HTMLSelectElement>('body-method').value==='skintokens'?'Подготовка моделей SkinTokens…':'Объёмная привязка тела…';$<HTMLProgressElement>('progress-bar').value=0;
 const off=window.desktop.onBodyProgress(p=>{$('progress-label').textContent=p.phase;$<HTMLProgressElement>('progress-bar').value=100*p.done/Math.max(1,p.total);});
 try{result=await window.desktop.bodyRig({positions:allPositions,indices:allIndices,joints:rig,method:$<HTMLSelectElement>('body-method').value});result.indices=new Uint16Array(result.indices);result.weights=new Float32Array(result.weights);}
 finally{off();}
 }else result=await runWorker('body',{positions:new Float32Array(allPositions),indices:new Uint32Array(allIndices),joints:rig});
 lease.assertCanApply();
 if(root!==target||sourceMeshes.some((m,i)=>meshes[i]!==m||m.geometry!==sourceGeometries[i]))throw new Error('Модель изменилась во время расчёта. Повторите привязку.');
 if(!bones.length){bones=result.rig.names.map((name:string)=>{const b=new T.Bone();b.name=name;return b;});bones.forEach((b,i)=>{const p=result.rig.parents[i];b.position.fromArray(result.rig.positions[i]);if(p>=0){b.position.sub(new T.Vector3().fromArray(result.rig.positions[p]));bones[p].add(b);}else target.add(b);});target.updateMatrixWorld(true);}
 const replacements=bindMeshSet(target,sourceMeshes,new T.Skeleton(bones),result);
 meshes=sourceMeshes.map(m=>{const sk=replacements.get(m)!;if(sk!==m){masks.set(sk,masks.get(m)||new Float32Array(sk.geometry.attributes.position.count));const lm=landmarks.get(m);if(lm)landmarks.set(sk,lm);const anchors=automaticAnchors.get(m);if(anchors)automaticAnchors.set(sk,anchors);automaticAnchors.delete(m);controlRigs.delete(m);originalMaterials.set(sk,originalMaterials.get(m)||sk.material);masks.delete(m);landmarks.delete(m);originalMaterials.delete(m);for(const clip of target.animations)for(const track of clip.tracks)if(track.name.startsWith(m.uuid+'.'))track.name=sk.uuid+track.name.slice(m.uuid.length);}return sk;});
 activeMesh=selected?replacements.get(selected)||meshes[0]:meshes[0];saveRest();refreshBones();selectMesh(activeMesh);target.userData.bodyRig={engine:result.engine,algorithmUsed:result.algorithmUsed,metrics:result.metrics,fallbackReason:result.fallbackReason,skinTokens:result.skinTokens};status(`Скелет готов: ${bones.length} костей. ${result.algorithmUsed==='skintokens'?'Веса SkinTokens с объёмной коррекцией.':result.algorithmUsed==='geodesic-voxel'?'Объёмная привязка QtMeshEditor, веса сглажены.':'Привязка по расстоянию: для этой геометрии объёмный расчёт недоступен.'}`);$('model-info').textContent=`${offset.toLocaleString('ru')} вершин · ${bones.length} костей`;
}
function getControlRig(mesh:T.Mesh){
 let rig=controlRigs.get(mesh);if(rig)return rig;
 const lm=landmarks.get(mesh);if(!lm||!mesh.morphTargetDictionary||!mesh.geometry.morphAttributes.position?.length)throw new Error('Сначала создайте лицевой риг и проверьте ориентиры.');
 const p=mesh.geometry.attributes.position,deltas:Record<string,Float32Array>={};
 for(const [name,index] of Object.entries(mesh.morphTargetDictionary)){const a=mesh.geometry.morphAttributes.position[index];deltas[name]=Float32Array.from(a.array,(value,i)=>value-(mesh.geometry.morphTargetsRelative?0:p.array[i]));}
 rig=createFaceControlRig(p.array,mesh.geometry.index?.array??null,lm,deltas,{mask:masks.get(mesh)});controlRigs.set(mesh,rig);return rig;
}
function skinDeformationMatrix(mesh:T.Mesh,index:number){
 if(!(mesh instanceof T.SkinnedMesh))return new T.Matrix4();
 mesh.skeleton.update();const weights=mesh.geometry.attributes.skinWeight,ids=mesh.geometry.attributes.skinIndex;
 const mix=new T.Matrix4();mix.elements.fill(0);
 for(let k=0;k<4;k++){const w=weights.getComponent(index,k),bone=ids.getComponent(index,k);for(let j=0;j<16;j++)mix.elements[j]+=mesh.skeleton.boneMatrices![bone*16+j]*w;}
 return mix.premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
}
function beginFaceControlDrag(e:PointerEvent,mesh:T.Mesh,key:string){
 const rig=getControlRig(mesh),control=rig.controls.find(c=>c.id===key);
 if(!control?.movable){
  status('Эта точка служит ориентиром и не двигается в доступных выражениях. Выберите губу, угол глаза или бровь.');
  return false;
 }
 const world=mesh.getVertexPosition(control.vertexIndex,new T.Vector3()).applyMatrix4(mesh.matrixWorld);
 const plane=new T.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new T.Vector3()),world);
 pointerRay(e);
 const hit=ray.ray.intersectPlane(plane,new T.Vector3());
 if(!hit)return false;
 pauseCapture();
 const weights=rig.morphNames.map(name=>mesh.morphTargetInfluences?.[mesh.morphTargetDictionary?.[name]??-1]||0);
 poseDrag={plane,offset:world.sub(hit),weights,moved:false};
 return true;
}
function dragFaceControl(e:PointerEvent,key:string){
 if(!activeMesh||!poseDrag)return;
 pointerRay(e);
 const hit=ray.ray.intersectPlane(poseDrag.plane,new T.Vector3());
 if(!hit)return;
 hit.add(poseDrag.offset);
 const weights=poseDrag.weights;
 const mesh=activeMesh,rig=getControlRig(mesh),control=rig.controls.find(c=>c.id===key);if(!control)return;
 const skin=skinDeformationMatrix(mesh,control.vertexIndex);
 if(Math.abs(skin.determinant())<1e-12){status('Сбросьте позу: масштаб управляющей точки вырожден.');return;}
 const projection=facePointerProjection(mesh.matrixWorld.clone().multiply(skin),camera,hit);
 const target=mesh.worldToLocal(hit.clone()).applyMatrix4(skin.invert());
 const jaw=rig.morphNames.indexOf('jawOpen');
 if(key==='lowerLip'&&mesh.userData.faceRig?.anatomicalJaw&&jaw>=0){
  const start=evaluateFaceControls(rig,weights)[key];
  const delta=[0,1,2].map(axis=>rig.matrix[(rig.controls.indexOf(control)*3+axis)*rig.morphNames.length+jaw]);
  const value=jawDragWeight(delta,target.toArray().map((v,i)=>v-start[i]),projection,weights[jaw]);
  if(value!==null){
   playing=false;stopMixer();mesh.morphTargetInfluences![mesh.morphTargetDictionary!.jawOpen]=value;
   renderMorphs();positionFaceControls();status('Нижняя губа · открытие челюсти '+Math.round(100*value)+' %');return;
  }
 }
 const result=solveFaceControls(rig,{[key]:target.toArray()},weights,{targetProjection:{[key]:projection}});
 playing=false;stopMixer();for(const [name,value] of Object.entries(result.weightsByName))if(mesh.morphTargetDictionary?.[name]!==undefined)mesh.morphTargetInfluences![mesh.morphTargetDictionary[name]]=value;
 renderMorphs();positionFaceControls();status(`Мимика изменена: ${(LANDMARK_LABELS as any)[key]}. ${result.targetError>size*.025?'Достигнут предел выражений рига. ':''}Выберите кадр и нажмите «Поставить ключ».`);
}
function positionFaceControls(){
 if(tool!=='face-pose'||!activeMesh)return;const rig=controlRigs.get(activeMesh);if(!rig)return;
 for(const dot of markerOverlay.children){const c=rig.controls.find(c=>c.id===dot.userData.landmark);if(c)dot.position.copy(activeMesh.getVertexPosition(c.vertexIndex,new T.Vector3()).applyMatrix4(activeMesh.matrixWorld));}
}
const anatomicalCache=new WeakMap<SurfaceRegionMap,AnatomicalFace|null>();
function anatomyFor(mesh:T.Mesh){
 const geometry=mesh.geometry;
 if(!geometry.index||geometry.attributes.position.count<100)return null;
 const regions=surfaceRegions(mesh);
 if(!anatomicalCache.has(regions))anatomicalCache.set(regions,recognizeFace(geometry.attributes.position.array,geometry.index.array,regions));
 return anatomicalCache.get(regions)??null;
}
function ensureFaceMask(mesh:T.Mesh){
 let mask=masks.get(mesh)!;if(mask.some(v=>v>0))return mask;
 const anatomy=anatomyFor(mesh);
 if(anatomy){mask=anatomy.mask.slice();masks.set(mesh,mask);showMaskInfo();return mask;}
 const inferred=inferMeshHeadRegion(mesh);
 if(inferred.mask.some(v=>v>0)){mask=inferred.mask;masks.set(mesh,mask);showMaskInfo();colorView('mask');status('Область головы определена. Исключите кистью капюшон и волосы.');return mask;}
 throw new Error('Нажмите «Кисть: выделить» и выделите лицо без капюшона и волос.');
}
async function seedFaceMarkers(lease:OperationLease){
 if(!activeMesh)throw new Error('Сначала откройте модель.');resetPose();const mesh=activeMesh,mask=ensureFaceMask(mesh),template=await getFaceTemplate();
 lease.assertCanApply();
 const direction=camera.getWorldDirection(new T.Vector3()).negate().transformDirection(mesh.matrixWorld.clone().invert()).toArray() as Point3;
 const region=compactFaceRegion(mesh,mask);
 const markers=seedProportionalMarkers(template.positions,region.positions,region.indices,direction);
 landmarks.set(mesh,Object.fromEntries(markers.filter(m=>m.placed).map(m=>[m.id,m.userPos])));invalidateFace(mesh);setTool('landmark');updateMarkers();frameFace();status('Созданы 13 ориентиров шаблона. Уточните глаза, губы и подбородок перед расчётом.');
}
async function detectFaceMarkers(){return withEditorOperation('Подготовка поиска ориентиров…',async lease=>{
 if(!activeMesh)throw new Error('Сначала откройте модель.');
 const desktop=desktopRequired();resetPose();const mesh=activeMesh,mask=ensureFaceMask(mesh),template=await getFaceTemplate();lease.assertCanApply();detectCancelled=false;
 const result=await detectFaceOnSurface(mesh,mask,originalMaterials.get(mesh)!,template,(input,shape)=>desktop.faceDetect({input:Array.from(input),shape:Array.from(shape)}),camera.getWorldDirection(new T.Vector3()).toArray() as Point3,message=>{$('progress-label').textContent=message;},()=>detectCancelled||lease.cancelled);
 lease.assertCanApply();if(!meshes.includes(mesh))throw new Error('Модель изменилась во время поиска ориентиров.');
 const anatomy=anatomyFor(mesh);
 if(anatomy&&!result.anchors.length&&!result.confident){
  const candidates=anatomy.markers;
  const anchors=anchorsFromMarkers(markersFromPositions(candidates),template.positions).anchors;
  landmarks.set(mesh,candidates);automaticAnchors.set(mesh,anchors);controlRigs.delete(mesh);
  setTool('landmark');colorView('');updateMarkers();frameFace();
  $('detection-info').textContent='По геометрии лица · 13 привязок · глаза и зубные дуги';
  status('Ориентиры найдены по поверхности лица. Проверьте углы глаз и контуры губ.');
  return;
 }
 landmarks.set(mesh,result.landmarks);automaticAnchors.set(mesh,result.anchors);controlRigs.delete(mesh);setTool('landmark');updateMarkers();frameFace();$('detection-info').textContent=`Распознано ${result.detected} точек · ${result.valid} на поверхности · ${result.anchors.length} привязок`;
 status(result.confident?'Ориентиры распознаны. Проверьте 13 точек перед расчётом.':result.anchors.length?`Автопривязка лица готова: ${result.anchors.length} точек. Ручные ориентиры приблизительные; их правка переключит расчёт на ручную настройку.`:'Распознавание неуверенное. Показаны ориентиры по пропорциям шаблона — уточните их вручную.');
});}
async function faceRig(selected=false){return withEditorOperation('Подготовка лицевого рига…',lease=>faceRigImpl(selected,lease));}
async function faceRigImpl(selected:boolean,lease:OperationLease){
 if(!activeMesh)throw new Error('Сначала откройте модель.');
 const desktop=desktopRequired(),mesh=activeMesh;setTool('landmark');resetPose();const mask=ensureFaceMask(mesh);let lm=landmarks.get(mesh);
 const anatomy=anatomyFor(mesh);
 if(!lm?.lowerLip&&!Object.keys(lm??{}).length&&anatomy){lm={...anatomy.markers};landmarks.set(mesh,lm);updateMarkers();frameFace();}
 if(!lm||FACE_MARKER_CATALOG.some(m=>!lm![m.id])){await seedFaceMarkers(lease);throw new Error('Проверьте 13 ориентиров и запустите расчёт снова.');}
 const template=await getFaceTemplate();lease.assertCanApply();const manual=anchorsFromMarkers(markersFromPositions(lm),template.positions);
 const anchors=automaticAnchors.get(mesh)?.length?automaticAnchors.get(mesh)!:manual.anchors;
 const positions=Array.from(mesh.geometry.attributes.position.array),indices=mesh.geometry.index?Array.from(mesh.geometry.index.array):Array.from({length:positions.length/3},(_,i)=>i);
 $('progress').hidden=false;$('progress-label').textContent='Подгонка шаблона лица…';$<HTMLProgressElement>('progress-bar').value=0;
 const off=desktop.onFaceProgress(p=>{$('progress-label').textContent=p.phase;$<HTMLProgressElement>('progress-bar').value=100*p.done/Math.max(1,p.total);});
 try{
  // Independent dental and tongue surfaces follow the jaw after skin transfer.
  const skinMask=Array.from(mask,(w,i)=>anatomy&&anatomy.regions.vertexComponents[i]!==anatomy.skin?0:w);
  const result=await desktop.faceRig({positions,indices,mask:skinMask,landmarks:anchors.map(a=>({templateVertex:a.tmplVertex,userPos:a.target})),options:{amplitude:num('strength'),maxFitResidualPct:num('face-radius'),names:selected?[$<HTMLSelectElement>('expression').value]:undefined}});
  lease.assertCanApply();if(!meshes.includes(mesh))throw new Error('Модель изменилась во время расчёта.');
  let anatomicalJaw=selected&&!!mesh.userData.faceRig?.anatomicalJaw;
  if(anatomy)for(const shape of result.shapes){
   const corrected=correctExpression(anatomy,indices,mask,shape.name,shape.deltas,num('strength'));
   if(shape.name==='jawOpen')anatomicalJaw=corrected;
  }
  const attrs=mesh.geometry.morphAttributes.position||[];
  if(!mesh.geometry.morphTargetsRelative){const p=mesh.geometry.attributes.position;for(const attr of attrs)for(let i=0;i<attr.count;i++)for(let k=0;k<3;k++)attr.setComponent(i,k,attr.getComponent(i,k)-p.getComponent(i,k));}
  const names=Object.keys(mesh.morphTargetDictionary||{}).sort((a,b)=>mesh.morphTargetDictionary![a]-mesh.morphTargetDictionary![b]);
  for(const shape of result.shapes){const attr=new T.BufferAttribute(new Float32Array(shape.deltas),3);attr.name=shape.name;const i=names.indexOf(shape.name);if(i>=0)attrs[i]=attr;else{names.push(shape.name);attrs.push(attr);}}
  if(anatomy&&anatomicalJaw)shadeOralCavity(mesh,anatomy,allMaterials(mesh));
  mesh.geometry.morphAttributes.position=attrs;mesh.geometry.morphTargetsRelative=true;mesh.updateMorphTargets();allMaterials(mesh).forEach(mat=>mat.needsUpdate=true);controlRigs.delete(mesh);mesh.userData.faceRig={engine:result.engine,metrics:result.metrics,anatomicalJaw};
  getControlRig(mesh);setTool('face-pose');renderMorphs();colorView('');updateMarkers();positionFaceControls();status(`Лицевой риг готов: ${result.shapes.length} выражений. Тяните точки или используйте ползунки. Ошибка подгонки ${result.metrics.fitMeanResidualPct.toFixed(2)}%.`);
 }finally{off();}
}

function editorState(){const state:any={keys,fps:num('fps'),duration:num('duration'),masks:{},landmarks:{},automaticAnchors:{},rest:{}};meshes.forEach(m=>{state.masks[m.name]=Array.from(masks.get(m)||[]);state.landmarks[m.name]=landmarks.get(m)||{};state.automaticAnchors[m.name]=automaticAnchors.get(m)||[];});rest.forEach((r,b)=>{state.rest[b.name]={p:r.p.toArray(),q:r.q.toArray(),s:r.s.toArray()};});return state;}
async function pickFile(accept='.glb,.fbx,.rigscene'):Promise<{name:string;data:ArrayBuffer}|null>{if(window.desktop){const r=await window.desktop.openFile();return r?{name:r.name,data:new Uint8Array(r.data).buffer}:null;}return new Promise(resolve=>{const input=document.createElement('input');input.type='file';input.accept=accept;input.onchange=async()=>{const f=input.files?.[0];resolve(f?{name:f.name,data:await f.arrayBuffer()}:null);};input.oncancel=()=>resolve(null);input.click();});}
async function saveBytes(name:string,data:ArrayBuffer){if(window.desktop){const path=await window.desktop.saveFile({name,data:new Uint8Array(data)});if(path)status(`Сохранено: ${path}`);return;}const url=URL.createObjectURL(new Blob([data]));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);status(`Файл ${name} подготовлен`);}
function getClips(){return keys.length?[makeClip(root!,keys,num('fps'))]:root?.animations||[];}
async function inRest<T>(fn:()=>Promise<T>):Promise<T>{const pose=captureKey(root!,currentFrame);const morphs=meshes.map(m=>m.morphTargetInfluences?.slice());bones.forEach(b=>{const r=rest.get(b);if(r){b.position.copy(r.p);b.quaternion.copy(r.q);b.scale.copy(r.s);}});meshes.forEach(m=>m.morphTargetInfluences?.fill(0));root!.updateMatrixWorld(true);colorView('');try{return await fn();}finally{const {applyKey}=await import('./scene');applyKey(root!,pose);meshes.forEach((m,i)=>{if(morphs[i])m.morphTargetInfluences=morphs[i];});root!.updateMatrixWorld(true);}}
bind('open',async()=>{if(worker||nativeBusy)throw new Error('Завершите или отмените расчёт');const f=await pickFile();if(f){const model=await importModel(f.data,f.name);setRoot(model);const warnings=model.userData.importWarnings;if(warnings?.length)error(new Error(warnings.join('\n')));}});
bind('load',async()=>{if(worker||nativeBusy)throw new Error('Завершите или отмените расчёт');const f=await pickFile('.rigscene');if(f){const project=await importScene(f.data);setRoot(project.root,project.editorState);}});
bind('save',async()=>{if(!root)throw new Error('Нет открытой сцены');const state=editorState();const data=await inRest(()=>exportScene(root!,getClips(),state));await saveBytes('сцена.rigscene',data);});
bind('export',async()=>{if(!root)throw new Error('Нет открытой модели');const data=await inRest(()=>exportGlb(root!,getClips()));await saveBytes('анимация.glb',data);});
bind('models-install',async()=>{const desktop=desktopRequired();$('models-install').setAttribute('disabled','');$('models-progress').hidden=false;try{const result=await desktop.installModelPack();$('models-info').textContent=result.ready?'Модели проверены и готовы к работе.':'Установка не завершена.';}finally{$('models-install').removeAttribute('disabled');$('models-progress').hidden=true;}});
bind('models-cancel',async()=>{await window.desktop?.cancelModelPack();$('models-info').textContent='Загрузка отменена. Проверенные файлы сохранены.';});
window.desktop?.onModelPackProgress(p=>{$<HTMLProgressElement>('models-progress').value=100*p.done/Math.max(1,p.total);$('models-info').textContent=`${({checking:'Проверка',downloading:'Загрузка',ready:'Готово',cancelled:'Отменено',error:'Ошибка',idle:'Проверено'} as Record<string,string>)[p.phase]||'Подготовка'}: ${(p.done/1e9).toFixed(2)} из ${(p.total/1e9).toFixed(2)} ГБ`;});
bind('body',()=>bodyRig());bind('rebind',()=>bodyRig(true));bind('face',()=>faceRig());bind('recalc-face',()=>faceRig(true));
bind('reset',resetPose);bind('frame-model',showModel);bind('front',()=>frameView(new T.Vector3(0,0,1)));bind('back',()=>frameView(new T.Vector3(0,0,-1)));bind('side',()=>frameView(new T.Vector3(1,0,0)));
bind('rest-mode',()=>{resetPose();mode='rest';setTool('select');$('rest-mode').classList.add('active');$('pose-mode').classList.remove('active');$('mode-hint').textContent='Подгонка меняет исходный скелет. Поза сброшена. После правок пересчитайте веса.';if(selectedBone)selectBone(selectedBone);});
bind('pose-mode',()=>{enterPoseMode();setTool('select');if(selectedBone)selectBone(selectedBone);});
bind('rotate',()=>{setTool('select');if(selectedBone){gizmo.attach(selectedBone);gizmo.setMode('rotate');}});bind('translate',()=>{setTool('select');if(selectedBone){gizmo.attach(selectedBone);gizmo.setMode('translate');}});bind('ik',()=>{if(mode==='rest')throw new Error('ИК работает в режиме проверки позы');setTool('ik');});
bind('weight-mode',()=>{if(tool==='weight-mode'){leaveTool();return;}resetPose();setTool('weight-mode');colorView('weight');});bind('weight-view',()=>colorView(viewColor==='weight'?'':'weight'));
bind('select-tool',leaveTool);
bind('landmark-mode',()=>{if(tool==='landmark'&&!automaticAnchors.get(activeMesh!)?.length){leaveTool();return;}resetPose();if(activeMesh)invalidateFace(activeMesh);setTool('landmark');status('Ручная настройка: расчёт использует видимые ориентиры. Тяните точки левой кнопкой. Средняя кнопка вращает модель.');});
function toggleMaskTool(next:string){if(tool===next){leaveTool();return;}resetPose();setTool(next);colorView('mask');status(next.startsWith('mask-surface')?'Щёлкните левой кнопкой по поверхности. Средняя кнопка — вращение, Escape — завершить.':'Рисуйте левой кнопкой. Жёлтое — выделено. Средняя кнопка — вращение. Escape — завершить кисть.');}
bind('mask-surface-add',()=>toggleMaskTool('mask-surface-add'));bind('mask-surface-remove',()=>toggleMaskTool('mask-surface-remove'));
bind('mask-add',()=>toggleMaskTool('mask-add'));bind('mask-remove',()=>toggleMaskTool('mask-remove'));
$<HTMLInputElement>('strength').oninput=()=>{$('strength-value').textContent=num('strength').toLocaleString('ru',{minimumFractionDigits:2,maximumFractionDigits:2})+' ×';};
$<HTMLInputElement>('face-brush').oninput=()=>updateBrushCursor();$<HTMLInputElement>('brush').oninput=()=>updateBrushCursor();bind('mask-clear',()=>{if(activeMesh){masks.get(activeMesh)!.fill(0);invalidateFace(activeMesh);colorView('mask');showMaskInfo();}});bind('mask-view',()=>colorView(viewColor==='mask'?'':'mask'));
bind('frame-face',frameFace);bind('mask-default',()=>withEditorOperation('Подготовка ориентиров…',seedFaceMarkers));bind('face-detect',detectFaceMarkers);
bind('face-pose',()=>{if(tool==='face-pose'){leaveTool();return;}if(!activeMesh)throw new Error('Сначала откройте модель.');getControlRig(activeMesh);colorView('');setTool('face-pose');updateMarkers();positionFaceControls();status('Тяните точки левой кнопкой — лицо деформируется. Для записи выберите кадр и поставьте ключ.');});
bind('fit-openings',()=>{
 const mesh=activeMesh;
 if(!mesh)throw new Error('Сначала откройте модель.');
 const anatomy=anatomyFor(mesh);
 if(!anatomy)throw new Error('Не найдена пара отдельных глаз и зубных дуг. Формы оставлены без изменений.');
 const names=['eyeBlinkLeft','eyeBlinkRight','jawOpen'];
 const targets=names.map(n=>mesh.morphTargetDictionary?.[n]);
 if(!mesh.geometry.morphTargetsRelative||targets.some(i=>i===undefined)||!landmarks.get(mesh)?.lowerLip)
  throw new Error('Сначала выполните авториг лица и проверьте ориентиры.');
 const mask=ensureFaceMask(mesh);
 resetPose();colorView('');
 for(const [k,name] of names.entries()){
  const a=new T.BufferAttribute(new Float32Array(mask.length*3),3);
  correctExpression(anatomy,mesh.geometry.index!.array,mask,name,a.array as Float32Array);
  a.name=name;mesh.geometry.morphAttributes.position![targets[k]!]=a;
 }
 mesh.geometry.dispose();controlRigs.delete(mesh);
 shadeOralCavity(mesh,anatomy,allMaterials(mesh));
 mesh.userData.faceRig={...mesh.userData.faceRig,anatomicalJaw:true};
 getControlRig(mesh);setTool('face-pose');updateMarkers();positionFaceControls();frameFace();
 status('Пересчитаны веки и челюсть. Потяните нижнюю губу вниз.');
});
bind('mask-existing',()=>{if(!activeMesh) return;const m=activeMesh,mask=masks.get(m)!;if(!mask.some(v=>v>0))throw new Error('Сначала выделите область лица');const p=m.geometry.attributes.position;const relative=m.geometry.morphTargetsRelative;for(const attr of m.geometry.morphAttributes.position||[]){for(let i=0;i<attr.count;i++)for(let k=0;k<3;k++){const base=relative?0:p.getComponent(i,k);attr.setComponent(i,k,base+(attr.getComponent(i,k)-base)*mask[i]);}attr.needsUpdate=true;}controlRigs.delete(m);updateMarkers();status('Деформации за пределами маски обнулены');});
$<HTMLSelectElement>('bone-list').onchange=e=>{setTool('select');selectBone(bones[Number((e.target as HTMLSelectElement).value)]);};$<HTMLSelectElement>('mesh-list').onchange=e=>selectMesh(meshes[Number((e.target as HTMLSelectElement).value)]);
$<HTMLInputElement>('wire').onchange=e=>meshes.forEach(m=>allMaterials(m).forEach(mat=>{if('wireframe'in mat)(mat as T.MeshStandardMaterial).wireframe=(e.target as HTMLInputElement).checked;}));
$<HTMLInputElement>('show-markers').onchange=updateMarkers;
for(const [key,label] of Object.entries(LANDMARK_LABELS))$<HTMLSelectElement>('landmark').add(new Option(label,key));for(const [key,label] of Object.entries(ARKIT_LABELS))$<HTMLSelectElement>('expression').add(new Option(label,key));$<HTMLSelectElement>('expression').value='jawOpen';
$<HTMLSelectElement>('landmark').onchange=()=>{if(tool==='face-pose'){updateMarkers();positionFaceControls();return;}resetPose();const manual=!!$<HTMLSelectElement>('landmark').value;if(manual&&activeMesh)invalidateFace(activeMesh);setTool(manual?'landmark':'select');updateMarkers();};
function drawKeys(){const el=$('keys');el.innerHTML='';keys.forEach(k=>{const dot=document.createElement('i');dot.style.left=`${k.frame/num('duration')*100}%`;dot.title=`Кадр ${k.frame}`;dot.onclick=()=>seek(k.frame);el.append(dot);});$('clip-info').textContent=`${keys.length} ключей · кости и мимика`;$<HTMLInputElement>('scrub').max=String(num('duration'));$<HTMLInputElement>('frame').max=String(num('duration'));}
function prepareMixer(){if(!root)return;stopMixer();const clips=getClips();if(!clips.length)return;mixer=new T.AnimationMixer(root);animation=mixer.clipAction(clips[0]);animation.setLoop(T.LoopOnce,1);animation.clampWhenFinished=true;animation.play();}
function seek(frame:number){if(!playing)pauseCapture();currentFrame=Math.max(0,Math.min(num('duration'),frame));$<HTMLInputElement>('frame').value=String(Math.round(currentFrame));$<HTMLInputElement>('scrub').value=String(currentFrame);if(!mixer)prepareMixer();mixer?.setTime(currentFrame/num('fps'));root?.updateMatrixWorld(true);}
bind('key',()=>{if(!root)throw new Error('Откройте модель');if(mode==='rest')throw new Error('Перейдите в режим проверки позы');const key=captureKey(root,num('frame'));keys=keys.filter(k=>k.frame!==key.frame);keys.push(key);keys.sort((a,b)=>a.frame-b.frame);stopMixer();drawKeys();status(`Ключ поставлен на кадре ${key.frame}`);});
bind('delete-key',()=>{keys=keys.filter(k=>k.frame!==num('frame'));stopMixer();drawKeys();});bind('play',()=>{if(!root)return;if(!getClips().length)throw new Error('Поставьте хотя бы два ключа');playing=!playing;if(playing){pauseCapture();prepareMixer();currentFrame=num('frame');if(currentFrame>=num('duration'))currentFrame=0;}$('play').textContent=playing?'■ Остановить':'▶ Воспроизвести';});
$<HTMLInputElement>('scrub').oninput=e=>{playing=false;seek(Number((e.target as HTMLInputElement).value));};$<HTMLInputElement>('frame').onchange=()=>{playing=false;currentFrame=Math.max(0,Math.min(num('duration'),num('frame')));$<HTMLInputElement>('scrub').value=String(currentFrame);status(`Ключ будет поставлен на кадре ${currentFrame}. Для просмотра кадров используйте ползунок.`);};$<HTMLInputElement>('duration').onchange=drawKeys;$<HTMLInputElement>('fps').onchange=()=>{stopMixer();};
bind('repair',async()=>{if(!root)throw new Error('Сначала откройте повреждённый GLB');const f=await pickFile('.glb');if(!f)return;const ref=await importModel(f.data,f.name);const refs:T.Mesh[]=[];ref.traverse(o=>{if(o instanceof T.Mesh)refs.push(o);});let count=0;for(const m of meshes){const p=m.geometry.attributes.position;let best:{mesh:T.Mesh,map:Map<string,number[]>}|null=null;for(const rm of refs){const rp=rm.geometry.attributes.position;if(!rm.geometry.attributes.uv)continue;const map=new Map<string,number[]>();for(let i=0;i<rp.count;i++){const key=[rp.getX(i),rp.getY(i),rp.getZ(i)].map(v=>Math.round(v*1e5)).join(',');const ids=map.get(key)||[];ids.push(i);map.set(key,ids);}if(!best||map.size>best.map.size)best={mesh:rm,map};}if(!best)continue;const uv=new Float32Array(p.count*2),ruv=best.mesh.geometry.attributes.uv;let matched=0;for(let i=0;i<p.count;i++){const key=[p.getX(i),p.getY(i),p.getZ(i)].map(v=>Math.round(v*1e5)).join(',');const ids=best.map.get(key);if(!ids)continue;let j=ids[0];const old=m.geometry.attributes.uv;if(old&&ids.length>1)j=ids.reduce((a,b)=>Math.hypot(ruv.getX(a)-old.getX(i),ruv.getY(a)-(1-old.getY(i)))<Math.hypot(ruv.getX(b)-old.getX(i),ruv.getY(b)-(1-old.getY(i)))?a:b);uv[i*2]=ruv.getX(j);uv[i*2+1]=ruv.getY(j);matched++;}if(matched!==p.count)throw new Error(`Геометрия не совпадает: найдено ${matched} из ${p.count} вершин`);m.geometry.setAttribute('uv',new T.BufferAttribute(uv,2));m.material=best.mesh.material;originalMaterials.set(m,m.material);count+=matched;}if(!count)throw new Error('Не найдены совпадающие сетки с UV');status(`Материалы и UV восстановлены для ${count.toLocaleString('ru')} вершин`);});
function clearCaptureSession(){captureLastReceived=0;captureStale=false;$('capture-state').textContent='';latestCapture=null;neutralCapture=null;captureRecording=false;captureStartTimestamp=0;captureStartFrame=0;$('capture-record').textContent='Записать захват в клип';}
bind('capture-start',async()=>{const desktop=desktopRequired();const result=await desktop.startCapture({lan:$<HTMLInputElement>('capture-lan').checked});clearCaptureSession();captureEnabled=true;$<HTMLInputElement>('capture-live').checked=true;$('capture-info').textContent=`Адрес: ${result.addresses.join(' · ')} · Код подключения: ${result.token}`;status('Приём мимики включён. Ожидается клиент захвата.');});
bind('capture-stop',async()=>{await window.desktop?.stopCapture();clearCaptureSession();captureEnabled=false;$<HTMLInputElement>('capture-live').checked=false;$('capture-info').textContent='Приём выключен';status('Приём мимики выключен.');});
bind('capture-neutral',()=>{if(!latestCapture||captureStale)throw new Error('Сначала получите свежий кадр с устройства захвата.');neutralCapture=structuredClone(latestCapture);status('Нейтральное выражение сохранено для текущего подключения.');});
bind('capture-record',()=>{if(!root||!latestCapture||captureStale)throw new Error('Откройте модель и дождитесь свежих данных захвата.');enterPoseMode();captureRecording=!captureRecording;if(captureRecording)$<HTMLInputElement>('capture-live').checked=true;captureStartTimestamp=latestCapture.timestampMs;captureStartFrame=num('frame');$('capture-record').textContent=captureRecording?'Остановить запись захвата':'Записать захват в клип';});
bind('capture-live',()=>{if(!$<HTMLInputElement>('capture-live').checked){captureRecording=false;$('capture-record').textContent='Записать захват в клип';$('capture-state').textContent='Применение мимики приостановлено.';}else if(!captureEnabled){$<HTMLInputElement>('capture-live').checked=false;throw new Error('Сначала включите приём мимики.');}else $('capture-state').textContent='Ожидается следующий кадр.';});
window.desktop?.onCaptureFrame(frame=>{
 if(!captureEnabled||Date.now()-frame.receivedAtMs>1000)return;
 if(latestCapture&&latestCapture.sessionId!==frame.sessionId){neutralCapture=null;captureRecording=false;$('capture-record').textContent='Записать захват в клип';$('capture-state').textContent='Новая сессия устройства: калибровка сброшена, запись остановлена.';}
 latestCapture=frame;captureLastReceived=performance.now();captureStale=false;if(!$<HTMLInputElement>('capture-live').checked)return;$('capture-state').textContent='Данные поступают';if(!root||nativeBusy||worker)return;playing=false;$('play').textContent='▶ Воспроизвести';stopMixer();
 for(const mesh of meshes)for(const [name,index] of Object.entries(mesh.morphTargetDictionary||{})){if(!Object.hasOwn(ARKIT_LABELS,name)&&name!=='tongueOut')continue;const value=frame.blendshapes[name]??0,neutral=neutralCapture?.blendshapes[name]??0;mesh.morphTargetInfluences![index]=Math.min(1,Math.max(0,(value-neutral)/Math.max(.05,1-neutral)));}
 const head=bones.find(b=>/^(?:mixamorig[:_]?)?head$/i.test(b.name));if(head&&frame.headRotation){root.updateMatrixWorld(true);head.quaternion.fromArray(captureHeadLocalRotation({current:frame.headRotation,neutral:neutralCapture?.headRotation,restLocal:(rest.get(head)?.q||new T.Quaternion()).toArray(),modelWorld:root.getWorldQuaternion(new T.Quaternion()).toArray(),parentWorld:head.parent?.getWorldQuaternion(new T.Quaternion()).toArray(),previousLocal:head.quaternion.toArray()}));}
 if(captureRecording){const frameNumber=captureStartFrame+Math.max(0,Math.round((frame.timestampMs-captureStartTimestamp)*num('fps')/1000));if(frameNumber<=36000){keys=keys.filter(k=>k.frame!==frameNumber);keys.push(captureKey(root,frameNumber));keys.sort((a,b)=>a.frame-b.frame);if(frameNumber>num('duration'))$<HTMLInputElement>('duration').value=String(frameNumber);drawKeys();currentFrame=frameNumber;$<HTMLInputElement>('frame').value=String(frameNumber);$<HTMLInputElement>('scrub').value=String(frameNumber);}}
 renderMorphs();status(`Принимается мимика · кадр ${frame.sequence}${captureRecording?' · запись в клип':''}`);
});
const resize=new ResizeObserver(()=>{const el=$('viewport');camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();renderer.setSize(el.clientWidth,el.clientHeight);});resize.observe($('viewport'));
let last=performance.now(),perfStart=last,frames=0;const metrics={fps:0,frameMs:0,vertices:0,startupMs:0};
function animate(now:number){requestAnimationFrame(animate);const dt=Math.min(.1,(now-last)/1000);last=now;if(playing){currentFrame+=dt*num('fps');if(currentFrame>num('duration'))currentFrame=0;seek(currentFrame);}orbit.update();root?.updateMatrixWorld(true);const show=$<HTMLInputElement>('bones-visible').checked;if(helper)helper.visible=show;boneOverlay.visible=show;bones.forEach((b,i)=>{const dot=boneOverlay.children[i] as T.Mesh;if(dot){dot.position.copy(b.getWorldPosition(new T.Vector3()));dot.scale.setScalar(size*.005);(dot.material as T.MeshBasicMaterial).color.set(b===selectedBone?0xffdc86:0x74d9cd);}});positionFaceControls();scaleFaceMarkers();syncMorphFields();if(captureEnabled&&captureLastReceived&&!captureStale&&now-captureLastReceived>3000){captureStale=true;$('capture-state').textContent='Нет новых данных более 3 секунд. Последняя поза сохранена.';}renderer.render(scene,camera);frames++;if(now-perfStart>1000){metrics.fps=frames*1000/(now-perfStart);metrics.frameMs=(now-perfStart)/frames;metrics.vertices=meshes.reduce((n,m)=>n+m.geometry.attributes.position.count,0);$('perf').textContent=`${metrics.fps.toFixed(0)} кадр/с · ${metrics.frameMs.toFixed(1)} мс`;frames=0;perfStart=now;}}
requestAnimationFrame(animate);metrics.startupMs=performance.now();
// Local automation interface for reproducible acceptance fixtures, never exposed to network.
window.rigEditor={get interaction(){const r=renderer.domElement.getBoundingClientRect();return {tool,viewColor,mask:activeMesh?Array.from(masks.get(activeMesh)||[]):[],landmarks:JSON.parse(JSON.stringify(activeMesh?landmarks.get(activeMesh)||{}:{})),camera:{position:camera.position.toArray(),target:orbit.target.toArray()},projectedLandmarks:Object.fromEntries(markerOverlay.children.map(dot=>{const p=dot.position.clone().project(camera);return [dot.userData.landmark,{x:r.left+(p.x+1)*r.width/2,y:r.top+(1-p.y)*r.height/2}];})),brushVisible:!$('brush-cursor').hidden,selectedLandmark:$<HTMLSelectElement>('landmark').value};},load:async(data:number[],name:string)=>setRoot(await importModel(new Uint8Array(data).buffer,name)),bodyRig,faceRig,resetPose,get root(){return root;},get meshes(){return meshes;},get bones(){return bones;},get keys(){return keys;},get metrics(){return metrics;},setFace:(index:number,mask:number[],lm:any)=>{selectMesh(meshes[index]);masks.set(activeMesh!,new Float32Array(mask));landmarks.set(activeMesh!,migrateLandmarks(lm));invalidateFace(activeMesh!);showMaskInfo();updateMarkers();},capture:(frame:number)=>{keys=keys.filter(k=>k.frame!==frame);keys.push(captureKey(root!,frame));keys.sort((a,b)=>a.frame-b.frame);drawKeys();},export:async()=>Array.from(new Uint8Array(await inRest(()=>exportGlb(root!,getClips())))),save:async()=>Array.from(new Uint8Array(await inRest(()=>exportScene(root!,getClips(),editorState())))),restore:async(data:number[])=>{const p=await importScene(new Uint8Array(data).buffer);setRoot(p.root,p.editorState);},seek,selectBone,showModel};
