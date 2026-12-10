import * as T from 'three';
import {detectMeshLandmarks,seedProportionalMarkers,type FaceInference} from './rig/face-detection';
import {buildAutomaticAnchors,seedDetectedMarkers,type Point3} from './rig/face-landmarks';
export interface FaceTemplate {positions:number[];indices:number[];shapeNames:string[];vertexCount:number;shapeCount:number;}
export function faceTriangles(mesh:T.Mesh,mask:ArrayLike<number>):Uint32Array{
 const index=mesh.geometry.index, p=mesh.geometry.attributes.position, out:number[]=[];
 for(let i=0;i+2<(index?.count??p.count);i+=3){const a=index?index.getX(i):i,b=index?index.getX(i+1):i+1,c=index?index.getX(i+2):i+2;if(mask[a]>0&&mask[b]>0&&mask[c]>0)out.push(a,b,c);}
 return new Uint32Array(out);
}
/** Compact the selected surface without changing its mesh-local coordinates.
 * Bounds/default markers must not include unselected body/clothing vertices.
 * Material groups retain the original triangle's material and UV indexing.
 */
export function compactFaceRegion(mesh:T.Mesh,mask:ArrayLike<number>){
 const index=mesh.geometry.index,p=mesh.geometry.attributes.position,positions:number[]=[],indices:number[]=[],sourceVertices:number[]=[];
 const mapped=new Map<number,number>(),groups:{start:number;count:number;materialIndex:number}[]=[];
 for(let offset=0;offset+2<(index?.count??p.count);offset+=3){
  const tri=[0,1,2].map(k=>index?index.getX(offset+k):offset+k);if(!tri.every(v=>mask[v]>0))continue;
  const materialIndex=mesh.geometry.groups.find(g=>offset>=g.start&&offset+2<g.start+g.count)?.materialIndex??0;
  const last=groups[groups.length-1];if(last&&last.materialIndex===materialIndex)last.count+=3;else groups.push({start:indices.length,count:3,materialIndex});
  for(const v of tri){let local=mapped.get(v);if(local===undefined){local=sourceVertices.length;mapped.set(v,local);sourceVertices.push(v);positions.push(p.getX(v),p.getY(v),p.getZ(v));}indices.push(local);}
 }
 return {positions:new Float32Array(positions),indices:new Uint32Array(indices),sourceVertices,groups};
}
/** QtMeshEditor MeshDepthRenderer: white self illumination and LINEAR black fog
 * over dist +/- bounding-sphere radius. A hardware depth buffer is nonlinear
 * and almost black at the camera's near/far range, defeating detector gates.
 */
export function createFaceDepthMaterial(){
 const material=new T.MeshBasicMaterial({color:0xffffff,side:T.DoubleSide,fog:true,toneMapped:false});
 material.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <fog_fragment>',`
#ifdef USE_FOG
 float fogFactor = clamp((vFogDepth - fogNear) / (fogFar - fogNear), 0.0, 1.0);
 gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif
`);};
 material.customProgramCacheKey=()=> 'astra-face-linear-depth-v1';return material;
}
export async function detectFaceOnSurface(mesh:T.Mesh,mask:Float32Array,materials:T.Material|T.Material[],template:FaceTemplate,runInference:FaceInference,viewportLookDirection:Point3,onStatus:(message:string)=>void,isCancelled:()=>boolean){
 const renderer=new T.WebGLRenderer({antialias:false});renderer.setSize(512,512);renderer.setPixelRatio(1);renderer.outputColorSpace=T.SRGBColorSpace;
 const target=new T.WebGLRenderTarget(512,512);target.texture.colorSpace=T.SRGBColorSpace;
 const geometries:T.BufferGeometry[]=[], temporaryMaterials:T.Material[]=[];
 const region=compactFaceRegion(mesh,mask);
 async function detect(positions:ArrayLike<number>,indices:ArrayLike<number>,world:T.Matrix4,source:T.Material|T.Material[],isTemplate:boolean){
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(Array.from(positions),3));geometry.setIndex(Array.from(indices));geometries.push(geometry);
  if(!isTemplate){
   // Preserve all UV channels, source normals and tangents; omit live mask
   // colours and skin attributes because these captures use rest geometry.
   for(const name of ['normal','tangent','uv','uv1','uv2','uv3']){const attr=mesh.geometry.getAttribute(name);if(!attr)continue;const values:number[]=[];for(const v of region.sourceVertices)for(let k=0;k<attr.itemSize;k++)values.push(attr.getComponent(v,k));geometry.setAttribute(name,new T.Float32BufferAttribute(values,attr.itemSize));}
   for(const group of region.groups)geometry.addGroup(group.start,group.count,group.materialIndex);
  }
  if(!geometry.getAttribute('normal'))geometry.computeVertexNormals();
  const shaded=(Array.isArray(source)?source:[source]).map(mat=>{const clone=mat.clone();if('vertexColors'in clone)(clone as T.MeshStandardMaterial).vertexColors=false;temporaryMaterials.push(clone);return clone;});
  const shadedMaterials=Array.isArray(source)?shaded:shaded[0];
  const model=new T.Mesh(geometry,shadedMaterials);model.matrixAutoUpdate=false;model.matrix.copy(world);model.frustumCulled=false;
  // Match upstream deterministic neutral ambient + camera-facing key light.
  const scene=new T.Scene();scene.background=new T.Color(0);scene.add(model,new T.AmbientLight(0xffffff,.35));const light=new T.DirectionalLight(0xffffff,.65);scene.add(light,light.target);
  const bounds=new T.Box3();for(const index of Array.from(indices))bounds.expandByPoint(new T.Vector3().fromArray(positions,index*3).applyMatrix4(world));const center=bounds.getCenter(new T.Vector3()),radius=Math.max(bounds.getSize(new T.Vector3()).length()/2,1e-6),dist=radius/Math.sin(Math.PI/8)*1.15;
  const depth=createFaceDepthMaterial();temporaryMaterials.push(depth);
  return detectMeshLandmarks({positions,indices,worldMatrix:world,runInference,viewportLookDirection:isTemplate?[0,0,-1]:viewportLookDirection,render:async(view,mode)=>{
   if(isCancelled())throw new Error('Поиск ориентиров отменён.');onStatus(`${isTemplate?'Шаблон':'Модель'}: поиск ориентиров лица`);
   const camera=new T.PerspectiveCamera(45,1,radius*.02,radius*6);const dir=new T.Vector3(...view.lookDirection).normalize();camera.position.copy(center).addScaledVector(dir,-dist);camera.up.set(0,1,0);if(Math.abs(dir.y)>.99)camera.up.set(0,0,1);camera.lookAt(center);camera.updateMatrixWorld(true);
   light.position.copy(camera.position);light.target.position.copy(center);scene.fog=mode==='depth'?new T.Fog(0,dist-radius,dist+radius):null;
   model.material=mode==='depth'?depth:shadedMaterials;scene.updateMatrixWorld(true);renderer.setRenderTarget(target);renderer.render(scene,camera);
   const raw=new Uint8Array(512*512*4),rgba=new Uint8Array(raw.length);renderer.readRenderTargetPixels(target,0,0,512,512,raw);for(let y=0;y<512;y++)rgba.set(raw.subarray(y*512*4,(y+1)*512*4),(511-y)*512*4);
   return {image:{width:512,height:512,data:rgba,channels:4 as const},camera:camera.clone()};
  }});
 }
 try{
  if(!region.indices.length)throw new Error('Выделите связную область лица с треугольниками.');
  const neutral=new T.MeshStandardMaterial({color:0xbba18f,roughness:1});temporaryMaterials.push(neutral);
  const templateDetection=await detect(template.positions,template.indices,new T.Matrix4(),neutral,true);
  const userDetection=await detect(region.positions,region.indices,mesh.matrixWorld,materials,false);
  const automatic=buildAutomaticAnchors(template.positions,templateDetection,userDetection);
  const seeded=seedDetectedMarkers(template.positions,templateDetection,userDetection,region.positions);
  const defaults=seedProportionalMarkers(template.positions,region.positions,region.indices,userDetection.faceDirLocal??[0,0,1]);
  const markers=seeded.confident?seeded.markers:defaults;
  return {landmarks:Object.fromEntries(markers.filter(m=>m.placed).map(m=>[m.id,m.userPos])),anchors:automatic.anchors,confident:seeded.confident,detected:userDetection.points.length,valid:Array.from(userDetection.valid).filter(Boolean).length,faceDir:userDetection.faceDirLocal??[0,0,1],residual:automatic.residual};
 }finally{target.dispose();geometries.forEach(g=>g.dispose());temporaryMaterials.forEach(m=>m.dispose());renderer.dispose();}
}
