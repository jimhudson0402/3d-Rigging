import type { AnatomicalFace } from './anatomical-face';

const smooth=(a:number,b:number,v:number)=>{
  const t=Math.min(1,Math.max(0,(v-a)/(b-a)));
  return t*t*(3-2*t);
};
type Deltas=Float32Array|number[];

/** Solve on welded skin edges. Euclidean proximity alone confuses the two
 * facing surfaces of the closed mouth. Anchor the lower lip and chin to the
 * mandible, and the upper lip and nose to the skull. */
function jawWeights(face:AnatomicalFace,index:ArrayLike<number>){
  const {points,regions,skin,mouthY}=face, rep=regions.weldRepresentative;
  const neighbors=new Map<number,Set<number>>();
  for(let j=0;j<index.length;j+=3){
    if(regions.vertexComponents[index[j]]!==skin)continue;
    for(let k=0;k<3;k++){
      const a=rep[index[j+k]],b=rep[index[j+(k+1)%3]];
      if(!face.mask[a]||!face.mask[b]||a===b)continue;
      if(!neighbors.has(a))neighbors.set(a,new Set());
      if(!neighbors.has(b))neighbors.set(b,new Set());
      neighbors.get(a)!.add(b);neighbors.get(b)!.add(a);
    }
  }
  const weights=new Float64Array(points.length), free:number[]=[];
  for(const i of neighbors.keys()){
    const [x,y,z]=points[i],dy=y-mouthY;
    weights[i]=smooth(-.06,.18,dy);
    if(dy<-.09||dy>.22)continue;
    if(Math.abs(x)<.29&&z>.59){
      if(dy<-.04 || (dy<.03&&z>.735)){weights[i]=0;continue;}
      if(dy>.06){weights[i]=1;continue;}
    }
    free.push(i);
  }
  for(let pass=0;pass<64;pass++){
    let change=0;
    for(const i of free){
      const edges=neighbors.get(i)!;
      let sum=0;
      for(const j of edges)sum+=weights[j];
      const next=sum/edges.size;
      change=Math.max(change,Math.abs(next-weights[i]));weights[i]=next;
    }
    if(change<1e-6)break;
  }
  return weights;
}

function jaw(face:AnatomicalFace,index:ArrayLike<number>,mask:ArrayLike<number>,out:Deltas,amplitude:number){
  const {regions,points,scale,skin,lower,tongue,mouthY}=face;
  const weights=jawWeights(face,index),theta=.265*Math.min(1.25,amplitude);
  out.fill(0);
  for(let i=0;i<points.length;i++){
    if(!mask[i])continue;
    const id=regions.vertexComponents[i],[x,y,z]=points[i];
    let w=0;
    if(id===lower)w=1;
    else if(id===tongue)w=1;
    else if(id===skin){
      const lateral=Math.abs(x);
      const articulation=smooth(.32,.68,weights[regions.weldRepresentative[i]]);
      const soft=smooth(mouthY-.36,mouthY+.45,y);
      w=articulation+(soft-articulation)*smooth(.18,.56,lateral);
      w*=1-smooth(.54,.94,lateral);
      w*=1-smooth(mouthY+.49,mouthY+.85,y);
      w*=smooth(-.58,-.09,z);
    }
    if(w===0)continue;
    // Hinge behind the dental arch, with a small anterior glide.
    const a=theta*w,s=Math.sin(a),c=Math.cos(a)-1,dy=y-(mouthY-.41),dz=z+.88;
    out[i*3+1]=-scale*(dy*c+dz*s);
    out[i*3+2]=scale*(dz*c-dy*s+.24*s);
    if(id===tongue){
      out[i*3+1]-=scale*.12*amplitude;
      out[i*3+2]-=scale*.085*amplitude;
    }
  }
}

function blink(face:AnatomicalFace,mask:ArrayLike<number>,out:Deltas,side:number,amplitude:number){
  const {points,regions,skin,radius,scale}=face;
  amplitude=Math.min(1,amplitude);
  out.fill(0);
  for(const i of regions.components[skin]){
    if(!mask[i])continue;
    const [x,y,z]=points[i],dx=x-side*.5;
    if(Math.abs(dx)>.39||y<-.28||y>.36||z<-.04)continue;
    const lateral=1-smooth(.225,.38,Math.abs(dx));
    const line=.105-.045*(dx/.26)**2;
    const upper=-.055+.11*(dx/.30)**2,lower=.155-.06*(dx/.30)**2;
    const t=smooth(-.24,upper,y)*(1-smooth(lower,.32,y))*lateral;
    const seam=line+.095*(y-line);
    const ny=y+(seam-y)*t;
    const ball=Math.sqrt(Math.max(0,radius*radius-dx*dx-ny*ny));
    const rim=ball+.043+.018*Math.exp(-(((y-upper)/.046)**2));
    const nz=z+Math.max(0,rim-z)*smooth(-.23,-.075,y)*(1-smooth(.18,.32,y))*lateral;
    out[i*3+1]=(y-ny)*scale*amplitude;
    out[i*3+2]=(nz-z)*scale*amplitude;
  }
}

export function correctExpression(face:AnatomicalFace,index:ArrayLike<number>,mask:ArrayLike<number>,name:string,out:Deltas,amplitude=1){
  if(name==='jawOpen')jaw(face,index,mask,out,amplitude);
  else if(name==='eyeBlinkLeft'||name==='eyeBlinkRight')blink(face,mask,out,name==='eyeBlinkLeft'?-1:1,amplitude);
  else return false;
  return true;
}
/** A vertical lip drag is one hinge degree of freedom. Project its actual
 * skinned displacement onto the pointer ray's two constraints, holding all
 * unrelated (including already posed) channels at their drag-start values. */
export function jawDragWeight(delta:readonly number[],offset:readonly number[],
  projection:readonly (readonly number[])[],initial:number){
  let numerator=0,denominator=0;
  for(const row of projection){
    const dot=(v:readonly number[])=>row.reduce((s,a,i)=>s+a*v[i],0);
    const d=dot(delta);
    numerator+=d*dot(offset);denominator+=d*d;
  }
  if(denominator<1e-18)return null;
  return Math.max(0,Math.min(1,initial+numerator/denominator));
}
