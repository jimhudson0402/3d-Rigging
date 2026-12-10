import { DataTexture, Float32BufferAttribute, LinearFilter, MeshStandardMaterial, type Mesh, type Material } from 'three';
import type { AnatomicalFace } from './anatomical-face';

/** A separate glTF occlusion channel for otherwise uniformly lit oral surfaces.
 * Existing textures, UV0, vertex colours and previously authored AO are left alone. */
export function shadeOralCavity(mesh:Mesh,face:AnatomicalFace,materials:Material[]){
  if(materials.length!==1||mesh.geometry.hasAttribute('uv1'))return;
  const material=materials[0];
  if(!(material instanceof MeshStandardMaterial)||material.aoMap)return;
  const {points,regions,lower,upper,skin,tongue,mouthY}=face;
  const uv=new Float32Array(points.length*2);
  for(let i=0;i<points.length;i++){
    const [x,y,z]=points[i],id=regions.vertexComponents[i];
    let visibility=1;
    if(id===tongue)visibility=.035+.19*Math.max(0,z+.12);
    if(id===upper||id===lower)visibility=.025+.34*Math.max(0,z-.18);
    if(id===skin&&Math.abs(x)<.39&&Math.abs(y-mouthY)<.31&&z>-.82)
      visibility=Math.min(1,.02+Math.max(0,z-.42)*8);
    uv[2*i]=.25+.5*visibility;uv[2*i+1]=.5;
  }
  const ramp=new DataTexture(new Uint8Array([0,0,0,255,255,255,255,255]),2,1);
  ramp.name='Oral cavity occlusion';ramp.magFilter=ramp.minFilter=LinearFilter;ramp.channel=1;ramp.needsUpdate=true;
  mesh.geometry.setAttribute('uv1',new Float32BufferAttribute(uv,2));
  material.aoMap=ramp;material.userData.masterRigOralAO=1;
  restoreCavityLighting(material);
}

/** Three's studio lights have no shadow maps. The inner mouth also occludes
 * the direct studio fill. The GLB carries standard AO, not a custom shader. */
export function restoreCavityLighting(material:Material){
  if(!(material instanceof MeshStandardMaterial)||material.userData.masterRigOralAO!==1||material.aoMap?.channel!==1)return;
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
