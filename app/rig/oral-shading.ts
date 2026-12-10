import { DataTexture, Float32BufferAttribute, LinearFilter, MeshStandardMaterial, type Mesh, type Material } from 'three';
import type { AnatomicalFace } from './anatomical-face';

function smoothstep(start:number,end:number,value:number){
  const t=Math.max(0,Math.min(1,(value-start)/(end-start)));
  return t*t*(3-2*t);
}

/** A separate glTF occlusion channel for otherwise uniformly lit oral surfaces.
 * Existing textures, UV0, vertex colours and previously authored AO are left alone. */
export function shadeOralCavity(mesh:Mesh,face:AnatomicalFace,materials:Material[]){
  if(materials.length!==1)return;
  const material=materials[0];
  if(!(material instanceof MeshStandardMaterial))return;
  const upgrade=material.userData.masterRigOralAO===1&&material.aoMap?.channel===1;
  if(!upgrade&&(mesh.geometry.hasAttribute('uv1')||material.aoMap))return;
  const {points,regions,lower,upper,skin,tongue,mouthY}=face;
  const uv=new Float32Array(points.length*2);
  for(let i=0;i<points.length;i++){
    const [x,y,z]=points[i],id=regions.vertexComponents[i];
    let visibility=1;
    if(id===tongue)visibility=.12+.28*smoothstep(-.25,.25,z);
    if(id===upper||id===lower)visibility=.17+.52*smoothstep(-.12,.51,z);
    if(id===skin){
      // Include the inside corners and the wall behind the lower lip.
      // Fade to the outer lip and cheek to preserve their baked appearance.
      const vertical=smoothstep(-.30,-.20,y-mouthY)*(1-smoothstep(.44,.55,y-mouthY));
      const width=1-smoothstep(.52,.63,Math.abs(x));
      const depth=smoothstep(-1.06,-.83,z)*(1-smoothstep(.27,.58,z));
      visibility=1-.91*vertical*width*depth;
    }
    uv[2*i]=.25+.5*visibility;uv[2*i+1]=.5;
  }
  if(!upgrade){
    const ramp=new DataTexture(new Uint8Array([0,0,0,255,255,255,255,255]),2,1);
    ramp.name='Oral cavity occlusion';ramp.magFilter=ramp.minFilter=LinearFilter;ramp.channel=1;ramp.needsUpdate=true;
    material.aoMap=ramp;
  }
  mesh.geometry.setAttribute('uv1',new Float32BufferAttribute(uv,2));
  material.userData.masterRigOralAO=2;
  restoreCavityLighting(material);
}

/** Three's studio lights have no shadow maps. The inner mouth also occludes
 * the direct studio fill. The GLB carries standard AO, not a custom shader. */
export function restoreCavityLighting(material:Material){
  if(!(material instanceof MeshStandardMaterial)||![1,2].includes(material.userData.masterRigOralAO)||material.aoMap?.channel!==1)return;
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>',`
      #include <aomap_fragment>
      #ifdef USE_AOMAP
        reflectedLight.directDiffuse *= ambientOcclusion;
        reflectedLight.directSpecular *= ambientOcclusion;
      #endif
    `);
  };
  material.customProgramCacheKey=()=> 'masterrig-oral-ao-v1';
  material.needsUpdate=true;
}
