/**
 * Local landmark-driven ARKit approximation.
 * This is NOT QtMeshEditor's NRICP/deformation-transfer implementation. Its
 * explicit ROI and landmark contract follows the source audit in docs/.
 * The ICT template could not be fetched under the environment's network policy.
 * No online/model dependency is needed by this fallback.
 */
export type Point3 = [number, number, number];
export type FaceLandmarks = Record<string, Point3>;
export type FaceOptions = { names?: string[]; strength?: number; radius?: number };
export type FaceProgress = (done: number, total: number, phase?: string) => boolean | void;
export const FACE_METHOD = 'Локальная геометрическая аппроксимация по ориентирам';

export const ARKIT_LABELS: Record<string, string> = {
  browDownLeft: 'Опустить бровь слева', browDownRight: 'Опустить бровь справа',
  browInnerUp: 'Поднять внутренние края бровей', browOuterUpLeft: 'Поднять край брови слева', browOuterUpRight: 'Поднять край брови справа',
  cheekPuff: 'Надуть щёки', cheekSquintLeft: 'Поднять щёку слева', cheekSquintRight: 'Поднять щёку справа',
  eyeBlinkLeft: 'Моргание слева', eyeBlinkRight: 'Моргание справа',
  eyeLookDownLeft: 'Взгляд вниз слева', eyeLookDownRight: 'Взгляд вниз справа',
  eyeLookInLeft: 'Взгляд внутрь слева', eyeLookInRight: 'Взгляд внутрь справа',
  eyeLookOutLeft: 'Взгляд наружу слева', eyeLookOutRight: 'Взгляд наружу справа',
  eyeLookUpLeft: 'Взгляд вверх слева', eyeLookUpRight: 'Взгляд вверх справа',
  eyeSquintLeft: 'Прищур слева', eyeSquintRight: 'Прищур справа',
  eyeWideLeft: 'Раскрыть глаз слева', eyeWideRight: 'Раскрыть глаз справа',
  jawForward: 'Выдвинуть челюсть', jawLeft: 'Челюсть влево', jawOpen: 'Открыть челюсть', jawRight: 'Челюсть вправо',
  mouthClose: 'Сомкнуть губы', mouthDimpleLeft: 'Ямочка слева', mouthDimpleRight: 'Ямочка справа',
  mouthFrownLeft: 'Опустить угол рта слева', mouthFrownRight: 'Опустить угол рта справа',
  mouthFunnel: 'Губы трубочкой', mouthLeft: 'Рот влево', mouthLowerDownLeft: 'Опустить нижнюю губу слева', mouthLowerDownRight: 'Опустить нижнюю губу справа',
  mouthPressLeft: 'Сжать губы слева', mouthPressRight: 'Сжать губы справа', mouthPucker: 'Вытянуть губы', mouthRight: 'Рот вправо',
  mouthRollLower: 'Завернуть нижнюю губу', mouthRollUpper: 'Завернуть верхнюю губу', mouthShrugLower: 'Поднять нижнюю губу', mouthShrugUpper: 'Поднять верхнюю губу',
  mouthSmileLeft: 'Улыбка слева', mouthSmileRight: 'Улыбка справа', mouthStretchLeft: 'Растянуть рот слева', mouthStretchRight: 'Растянуть рот справа',
  mouthUpperUpLeft: 'Поднять верхнюю губу слева', mouthUpperUpRight: 'Поднять верхнюю губу справа', noseSneerLeft: 'Сморщить нос слева', noseSneerRight: 'Сморщить нос справа',
};
export const LANDMARK_LABELS: Record<string, string> = {
  nose: 'Кончик носа', chin: 'Подбородок', eyeLeft: 'Центр глаза слева', eyeRight: 'Центр глаза справа',
  mouthLeft: 'Угол рта слева', mouthRight: 'Угол рта справа', upperLip: 'Верхняя губа', lowerLip: 'Нижняя губа',
  browLeft: 'Бровь слева', browRight: 'Бровь справа', forehead: 'Лоб',
};
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const sub = (a: Point3, b: Point3): Point3 => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const dot = (a: Point3, b: Point3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: Point3, b: Point3): Point3 => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = (a: Point3): Point3 => { const n = Math.hypot(...a); if(n < 1e-8) throw new Error('Ориентиры лица совпадают или лежат на одной линии.'); return a.map(v=>v/n) as Point3; };
const average = (a: Point3,b: Point3): Point3 => a.map((v,i)=>(v+b[i])/2) as Point3;
const smooth = (a: number,b: number,x: number) => {const t=clamp((x-a)/(b-a));return t*t*(3-2*t);};

/** Seed only. Front +Z, up +Y. User must correct the landmarks on other axes.
 * Supply an explicit ROI to avoid deriving head proportions from the whole body.
 */
export function defaultLandmarks(positions: Float32Array, mask?: Float32Array): FaceLandmarks {
  if(positions.length < 9 || positions.length%3) throw new Error('Недостаточно вершин для расстановки ориентиров.');
  if(mask && mask.length !== positions.length/3) throw new Error('Размер области лица не совпадает с сеткой.');
  const lo:Point3=[Infinity,Infinity,Infinity],hi:Point3=[-Infinity,-Infinity,-Infinity];
  let count=0;
  for(let i=0;i<positions.length/3;i++) {
    if(mask && !(mask[i]>0)) continue;
    count++;
    for(let k=0;k<3;k++) {const p=positions[i*3+k];if(!Number.isFinite(p)) throw new Error('В модели найдены некорректные координаты.');lo[k]=Math.min(lo[k],p);hi[k]=Math.max(hi[k],p);}
  }
  if(count<3) throw new Error('Выделите область лица минимум из трёх вершин.');
  const w=hi[0]-lo[0], h=hi[1]-lo[1], d=hi[2]-lo[2],cx=(hi[0]+lo[0])/2;
  if(w<1e-8 || h<1e-8) throw new Error('Область лица слишком узкая для расстановки ориентиров.');
  const p=(x:number,y:number,z=.9):Point3=>[cx+x*w,lo[1]+y*h,lo[2]+z*d];
  return {nose:p(0,.51,1),chin:p(0,.08,.72),eyeLeft:p(.23,.66),eyeRight:p(-.23,.66),
    mouthLeft:p(.16,.33),mouthRight:p(-.16,.33),upperLip:p(0,.36,.95),lowerLip:p(0,.30,.95),
    browLeft:p(.23,.77),browRight:p(-.23,.77),forehead:p(0,.95,.77)};
}

/** Returns relative model-space morph deltas. The caller applies morphs before
 * skinning. Vertices with zero ROI weight are exactly unchanged for all shapes.
 * Throws on cancellation or invalid ROI, never falls back to deforming all mesh.
 */
export function generateFace(positions: Float32Array, mask: Float32Array, landmarks: FaceLandmarks,
  options: FaceOptions = {}, progress?: FaceProgress): Record<string,Float32Array> {
  if(positions.length<9 || positions.length%3 || mask.length!==positions.length/3) throw new Error('Область лица не соответствует вершинам модели.');
  let selected=0;
  for(let i=0;i<mask.length;i++) {if(!Number.isFinite(mask[i])) throw new Error('Некорректная маска лица.');if(mask[i]>0) selected++;}
  if(selected<3) throw new Error('Выделите область лица перед расчётом.');
  for(const p of positions) if(!Number.isFinite(p)) throw new Error('В модели найдены некорректные координаты.');
  for(const name of Object.keys(LANDMARK_LABELS)) {
    const p=landmarks[name];if(!p || p.length!==3 || !p.every(Number.isFinite)) throw new Error(`Укажите ориентир «${LANDMARK_LABELS[name]}».`);
  }
  const names=[...new Set(options.names ?? Object.keys(ARKIT_LABELS))];
  for(const name of names) if(!Object.hasOwn(ARKIT_LABELS,name)) throw new Error(`Неизвестное выражение «${name}».`);
  const strength=options.strength??1, radius=options.radius??1;
  if(!Number.isFinite(strength) || strength<0 || strength>4 || !Number.isFinite(radius) || radius<.1 || radius>4) throw new Error('Сила должна быть от 0 до 4, область влияния — от 0,1 до 4.');
  const origin=landmarks.chin;
  const up=norm(sub(landmarks.forehead,origin));
  const horizontal=sub(landmarks.eyeLeft,landmarks.eyeRight);
  const x=norm(sub(horizontal,up.map(v=>v*dot(horizontal,up)) as Point3));
  const z=norm(cross(x,up));
  const height=Math.hypot(...sub(landmarks.forehead,origin));
  const width=Math.hypot(...horizontal)/.46;
  const local=(p:Point3):Point3=>{const q=sub(p,origin);return [dot(q,x),dot(q,up),dot(q,z)];};
  const eyeL=local(landmarks.eyeLeft),eyeR=local(landmarks.eyeRight);
  const mouthL=local(landmarks.mouthLeft),mouthR=local(landmarks.mouthRight);
  const lipU=local(landmarks.upperLip),lipD=local(landmarks.lowerLip);
  const mouth=average(lipU,lipD), eyes=average(eyeL,eyeR), nose=local(landmarks.nose);
  const browL=local(landmarks.browLeft),browR=local(landmarks.browRight);
  // Anatomical hinge sits behind the cheek, not directly behind the lips.
  // A forward hinge makes the lower lip retreat without opening downward.
  const jawY=eyes[1]-.12*height, jawZ=nose[2]-.60*width;
  const sigma=(q:Point3,c:Point3,rx:number,ry:number) => Math.exp(-2*((q[0]-c[0])/(rx*radius))**2-2*((q[1]-c[1])/(ry*radius))**2);
  const out:Record<string,Float32Array>={};
  let done=0;
  for(const name of names) {
    if(progress?.(done,names.length,'Расчёт выражений лица')===false) throw new Error('Расчёт отменён.');
    const delta=new Float32Array(positions.length), side=name.endsWith('Right')?-1:1;
    const eye=side===1?eyeL:eyeR, brow=side===1?browL:browR, corner=side===1?mouthL:mouthR;
    for(let i=0;i<mask.length;i++) {
      if(i%4096===0 && progress?.(done,names.length,'Расчёт выражений лица')===false) throw new Error('Расчёт отменён.');
      if(mask[i]<=0) continue;
      const q=local([positions[i*3],positions[i*3+1],positions[i*3+2]]);
      // Restrict the back of the head even when the broad ROI includes it.
      const front=smooth(nose[2]-.65*width,nose[2]-.20*width,q[2]);
      const m=clamp(mask[i])*strength*front;
      if(m===0) continue;
      const e=sigma(q,eye,.18*width,.115*height);
      const b=sigma(q,brow,.21*width,.14*height);
      const lip=sigma(q,mouth,.34*width,.15*height);
      const c=sigma(q,corner,.23*width,.19*height);
      // Keep the upper lip and nose fixed. The previous broad falloff up to
      // the jaw hinge translated both lips together instead of opening them.
      // A smooth transition between the two edited lip landmarks gives the
      // lower lip the jaw rotation and the upper lip exactly zero influence.
      const lower=Math.min(lipD[1],lipU[1]);
      const upper=Math.max(lipD[1],lipU[1]);
      const lipGap=Math.max(upper-lower,.012*height);
      const jaw=(1-smooth(lower,lower+lipGap,q[1]))*Math.exp(-(((q[0]-mouth[0])/(.55*width*radius))**4));
      const half=smooth(-.04*width,.10*width,side*(q[0]-mouth[0]));
      let dx=0,dy=0,dz=0;
      if(name==='jawOpen') {const a=.38,yy=q[1]-jawY,zz=q[2]-jawZ;dy=((Math.cos(a)-1)*yy-Math.sin(a)*zz)*jaw;dz=(Math.sin(a)*yy+(Math.cos(a)-1)*zz)*jaw;}
      else if(name==='jawForward') dz=.10*width*jaw;
      else if(name==='jawLeft'||name==='jawRight') dx=(name==='jawLeft'?1:-1)*.10*width*jaw;
      else if(name.startsWith('eyeBlink')) dy=(eye[1]-q[1])*.92*e;
      else if(name.startsWith('eyeSquint')) dy=(eye[1]-q[1])*.52*e;
      else if(name.startsWith('eyeWide')) dy=(q[1]>=eye[1]?1:-1)*.035*height*e;
      else if(name.startsWith('eyeLook')) {const dir=name.includes('Down')?-1:1;if(name.includes('Down')||name.includes('Up'))dy=dir*.03*height*e;else dx=(name.includes('In')?-side:side)*.035*width*e;}
      else if(name.startsWith('browDown')) dy=-.055*height*b;
      else if(name.startsWith('browOuterUp')) dy=.075*height*b*smooth(.06*width,.25*width,side*(q[0]-eyes[0]));
      else if(name==='browInnerUp') dy=.085*height*(sigma(q,average(browL,browR),.20*width,.14*height));
      else if(name==='cheekPuff') {const a=sigma(q,[mouth[0]-.30*width,mouth[1]+.12*height,mouth[2]],.25*width,.23*height),b=sigma(q,[mouth[0]+.30*width,mouth[1]+.12*height,mouth[2]],.25*width,.23*height);dz=.09*width*(a+b);}
      else if(name.startsWith('cheekSquint')) dy=.05*height*sigma(q,[eye[0],eye[1]-.18*height,eye[2]],.23*width,.20*height);
      else if(name.startsWith('mouthSmile')) {dx=side*.065*width*c;dy=.07*height*c;}
      else if(name.startsWith('mouthFrown')) dy=-.06*height*c;
      else if(name.startsWith('mouthDimple')) {dx=side*.035*width*c;dz=-.025*width*c;}
      else if(name.startsWith('mouthStretch')) dx=side*.10*width*c;
      else if(name.startsWith('mouthUpperUp')) dy=.06*height*sigma(q,lipU,.30*width,.10*height)*half;
      else if(name.startsWith('mouthLowerDown')) dy=-.07*height*sigma(q,lipD,.30*width,.10*height)*half;
      else if(name.startsWith('mouthPress')) {dy=(mouth[1]-q[1])*.65*lip*half;dz=-.02*width*lip*half;}
      else if(name==='mouthClose') dy=(mouth[1]-q[1])*.85*lip;
      else if(name==='mouthLeft'||name==='mouthRight') dx=(name==='mouthLeft'?1:-1)*.09*width*lip;
      else if(name==='mouthPucker') {dx=(mouth[0]-q[0])*.48*lip;dz=.09*width*lip;}
      else if(name==='mouthFunnel') {dx=(mouth[0]-q[0])*.3*lip;dy=(q[1]>=mouth[1]?1:-1)*.03*height*lip;dz=.07*width*lip;}
      else if(name.startsWith('mouthRoll')) {const lower=name.endsWith('Lower'),r=sigma(q,lower?lipD:lipU,.30*width,.09*height);dy=(lower?1:-1)*.02*height*r;dz=-.05*width*r;}
      else if(name.startsWith('mouthShrug')) dy=.055*height*sigma(q,name.endsWith('Lower')?lipD:lipU,.30*width,.10*height);
      else if(name.startsWith('noseSneer')) {const r=sigma(q,[nose[0]+side*.12*width,nose[1]-.035*height,nose[2]],.16*width,.16*height);dy=.04*height*r;dz=-.02*width*r;}
      for(let k=0;k<3;k++) delta[i*3+k]=(x[k]*dx+up[k]*dy+z[k]*dz)*m;
    }
    out[name]=delta;done++;
  }
  progress?.(done,names.length,'Выражения готовы');
  return out;
}
