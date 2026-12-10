import type { SurfaceRegionMap } from './mask-regions';
import type { Point3 } from './face-landmarks';
import { pointAt } from './face-landmarks';

type Part = { id:number; center:Point3; size:Point3; min:Point3; max:Point3 };
const axes = [0,1,2] as const;
function bounds(id:number, vertices:Uint32Array, pos:ArrayLike<number>):Part {
  const min:Point3=[Infinity,Infinity,Infinity], max:Point3=[-Infinity,-Infinity,-Infinity];
  for (const i of vertices) for (const k of axes) {
    min[k]=Math.min(min[k],pos[3*i+k]); max[k]=Math.max(max[k],pos[3*i+k]);
  }
  return {id,min,max,center:axes.map(k=>(min[k]+max[k])/2) as Point3,size:axes.map(k=>max[k]-min[k]) as Point3};
}
const between=(v:number,a:number,b:number)=>v>=a&&v<=b;

/** Conservative fallback for upright, forward-facing characters with separate
 * globes and two dental arches. No asset names, fixed indices or world units.
 * Coordinates are measured in interocular distances, +y towards the chin. */
export function recognizeFace(pos:ArrayLike<number>, index:ArrayLike<number>, regions:SurfaceRegionMap) {
  const parts=regions.components.map((v,i)=>bounds(i,v,pos)).filter(p=>regions.components[p.id].length>=24);
  const spheres=parts.filter(p=>{
    const radius=Math.max(...p.size)/2;
    if(!radius || Math.min(...p.size)<1.78*radius)return false;
    const ids=regions.components[p.id];let error=0;
    for(const i of ids)error+=Math.abs(Math.hypot(...axes.map(k=>pos[i*3+k]-p.center[k]))/radius-1);
    return error/ids.length<.08;
  });
  for(const left of spheres)for(const right of spheres){
    const scale=right.center[0]-left.center[0];
    if(!(scale>0)||!between(left.size[0]/scale,.32,.84)||Math.abs(left.size[0]/right.size[0]-1)>.1)continue;
    if(Math.hypot(left.center[1]-right.center[1],left.center[2]-right.center[2])>.06*scale)continue;
    const origin=axes.map(k=>(left.center[k]+right.center[k])/2) as Point3;
    const local=([x,y,z]:Point3):Point3=>[(x-origin[0])/scale,(origin[1]-y)/scale,(z-origin[2])/scale];
    const world=([x,y,z]:Point3):Point3=>[origin[0]+scale*x,origin[1]-scale*y,origin[2]+scale*z];
    const arches=parts.filter(p=>{
      const [x,y,z]=local(p.center);
      return Math.abs(x)<.1&&between(y,.78,1.52)&&Math.abs(z)<.35&&between(p.size[0]/scale,.54,1.08)
        &&between(p.size[1]/scale,.12,.42)&&between(p.size[2]/scale,.4,1.15);
    }).sort((a,b)=>b.center[1]-a.center[1]);
    if(arches.length!==2)continue;
    const [upper,lower]=arches;
    if(Math.abs(upper.min[1]-lower.max[1])>.09*scale||upper.center[1]-lower.center[1]<.13*scale)continue;
    const mouthY=(local(upper.min)[1]+local(lower.max)[1])/2;
    const tongue=parts.find(p=>{
      const [x,y,z]=local(p.center);
      return Math.abs(x)<.1&&Math.abs(y-mouthY)<.16&&between(z,-.45,.08)&&between(p.size[0]/scale,.26,.52)
        &&between(p.size[1]/scale,.12,.44)&&between(p.size[2]/scale,.5,1.4);
    });
    const points=Array.from({length:pos.length/3},(_,i)=>local(pointAt(pos,i)));
    const candidates=parts.filter(p=>p.size[1]>2.5*scale&&p.size[0]>1.7*scale);
    // The nearest central protrusion between the eyes and lips must be the nose.
    const nose=points.reduce((best,[x,y,z],i)=>Math.abs(x)<.13&&between(y,.38,mouthY-.18)&&
      (best<0||z>points[best][2])?i:best,-1);
    if(nose<0||!between(points[nose][2],.65,1.65))continue;
    const skin=regions.vertexComponents[nose];
    if(!candidates.some(c=>c.id===skin))continue;
    const ids=regions.components[skin];
    const mask=new Float32Array(points.length);
    for(const i of ids){
      const [x,y,z]=points[i];
      if((x/1.12)**2+((y-.49)/1.52)**2<=1 && z>-.6) mask[i]=1;
    }
    for(const part of [lower,tongue])if(part)for(const i of regions.components[part.id])mask[i]=1;
    const triangles:number[]=[];
    for(let j=0;j<index.length;j+=3)if(regions.vertexComponents[index[j]]===skin&&mask[index[j]]&&mask[index[j+1]]&&mask[index[j+2]])triangles.push(j);
    // Intersect only skin, even at an overlap with hair, teeth or eyeballs.
    function surface(x:number,y:number) {
      let depth=-Infinity;
      for(const j of triangles){
        const a=points[index[j]],b=points[index[j+1]],c=points[index[j+2]];
        const u=b[0]-a[0],v=b[1]-a[1],r=c[0]-a[0],s=c[1]-a[1],det=u*s-v*r;
        if(Math.abs(det)<1e-10)continue;
        const B=((x-a[0])*s-(y-a[1])*r)/det,C=((y-a[1])*u-(x-a[0])*v)/det;
        if(B>=-1e-6&&C>=-1e-6&&B+C<=1.000001)depth=Math.max(depth,a[2]+B*(b[2]-a[2])+C*(c[2]-a[2]));
      }
      return world([x,y,depth]);
    }
    const markers:Record<string,Point3>={nose:pointAt(pos,nose),chin:surface(0,mouthY+.59),
      forehead:surface(0,-.7),upperLip:surface(0,mouthY+.012),lowerLip:surface(0,mouthY+.105)};
    let visible=true;
    const radius=(left.size[2]+right.size[2])/(4*scale);
    for(const sign of [-1,1]){
      const side=sign<0?'Right':'Left',cx=sign*.5;
      const spans:Point3[]=[];
      for(let ix=-27;ix<=27;ix++){
        const dx=ix*.01;let low=Infinity,high=-Infinity;
        for(let iy=-10;iy<=23;iy++){
          const y=iy*.01,z=local(surface(cx+dx,y))[2];
          if(Number.isFinite(z)&&z>0&&dx*dx+y*y+z*z<radius*radius){low=Math.min(low,y);high=Math.max(high,y)}
        }
        if(high>=low)spans.push([cx+dx,(low+high)/2,high-low]);
      }
      if(spans.length<18||spans.length>54){visible=false;break}
      const first=spans[0],last=spans[spans.length-1];
      const corner=(p:Point3)=>surface(p[0],p[1]);
      markers['eyeOuter'+side]=corner(sign<0?first:last);
      markers['eyeInner'+side]=corner(sign<0?last:first);
      markers['brow'+side]=surface(cx,-.19);
      markers['mouth'+side]=surface(sign*upper.size[0]/scale*.59,mouthY+.1);
    }
    if(!visible||Object.values(markers).some(p=>!p.every(Number.isFinite)))continue;
    if(Math.abs(markers.upperLip[2]-upper.max[2])>.45*scale||markers.upperLip[2]<upper.max[2])continue;
    return {points,mask,markers,skin,upper:upper.id,lower:lower.id,tongue:tongue?.id,radius,scale,mouthY,regions};
  }
  return null;
}
export type AnatomicalFace = NonNullable<ReturnType<typeof recognizeFace>>;
