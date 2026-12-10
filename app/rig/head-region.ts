/** Head isolation port from QtMeshEditor 3.77.0 FaceRigAttach::extractGeometry,
 * AutoRig::rigPriorPartLabels and MeshSegmenter geometric BODY fallback/cleanup.
 * Copyright (c) 2012-2023 QtMeshEditor. MIT, third_party/QtMeshEditor-LICENSE.txt.
 * Deliberate safety difference: original whole-mesh fallback returns an EMPTY
 * selection requiring manual review, never a silently accepted whole-body mask.
 */
import { Bone, Mesh, SkinnedMesh } from 'three';
export enum BodyPart { Unknown = 0, Head, Torso, LeftArm, RightArm, LeftLeg, RightLeg }
export interface HeadSkinData { indices: ArrayLike<number>; weights: ArrayLike<number>; boneNames: string[]; boneParents: number[]; influences?: number }
export interface HeadRegionInput { positions: ArrayLike<number>; indices?: ArrayLike<number> | null; skin?: HeadSkinData; upAxis?: 0 | 1 | 2 }
export interface HeadRegion { mask: Float32Array; method: 'rig-prior' | 'geometric-components' | 'geometric-vertices' | 'manual-required'; needsReview: boolean; headCount: number; resolvedVertices: number; expandedVertices: number; reason: string }
function strippedBoneName(raw: string) { let s = raw.toLowerCase(); s = s.slice(s.lastIndexOf(':') + 1); for (const prefix of ['def-', 'def_', 'def', 'org-', 'mch-', 'ctrl-']) if (s.startsWith(prefix)) { s = s.slice(prefix.length); break; } return s; }
/** Includes original forearm/ear collision guard and namespace-prefix handling. */
export function partForBoneName(raw: string): BodyPart {
  const stripped = strippedBoneName(raw), n = stripped.replace(/[ _.-]/g, ''); if (!n) return BodyPart.Unknown;
  let side = stripped.includes('left') ? 'l' : stripped.includes('right') ? 'r' : stripped.match(/(?:^|[_\-. :])([lr])(?=$|[_\-. :\d])/)?.[1] ?? '';
  if (!side) side = n.includes('left') ? 'l' : n.includes('right') ? 'r' : /^[lr]./.test(n) ? n[0] : /[lr]$/.test(n) ? n.at(-1)! : '';
  const has = (parts: string[]) => parts.some(part => n.includes(part));
  if (has(['head','skull','cranium','jaw','eye','eyelid','brow','nose','snout','muzzle','nostril','tongue','teeth','tooth','lip','cheek','horn','antler','whisker','face','neck']) || (n.includes('ear') && !has(['arm','forearm']))) return BodyPart.Head;
  if (has(['spine','chest','hips','pelvis','abdomen','lowerback','tail','spine1','spine2','ribcage','belly','root','torso','body','waist','sternum','clavicleroot']) && !side) return BodyPart.Torso;
  if (has(['arm','hand','wrist','finger','thumb','elbow','forearm','clavicle','shoulder','collar','wing','palm','claw'])) return side === 'l' ? BodyPart.LeftArm : side === 'r' ? BodyPart.RightArm : BodyPart.Torso;
  if (has(['leg','thigh','shin','calf','knee','foot','ankle','toe','femur','tibia','heel','hoof','paw','upleg','buttock'])) return side === 'l' ? BodyPart.LeftLeg : side === 'r' ? BodyPart.RightLeg : BodyPart.Torso;
  return BodyPart.Unknown;
}
export function rigPriorLabels(vertexCount: number, skin: HeadSkinData): { labels: Int32Array; resolved: number } {
  const labels = new Int32Array(vertexCount), cached = new Int32Array(skin.boneNames.length).fill(-2), visiting = new Set<number>(), influenceCount = skin.influences ?? 4;
  const partOf = (b: number): number => { if (!Number.isInteger(b) || b < 0 || b >= cached.length || visiting.has(b)) return -1; if (cached[b] !== -2) return cached[b]; visiting.add(b); const named = partForBoneName(skin.boneNames[b]); cached[b] = named !== BodyPart.Unknown ? named : partOf(skin.boneParents[b]); visiting.delete(b); return cached[b]; };
  let resolved = 0;
  for (let v = 0; v < vertexCount; v++) { let bestWeight = -1, bone = -1; for (let k = 0; k < influenceCount; k++) { const index = v * influenceCount + k, w = skin.weights[index]; if (Number.isFinite(w) && w > 0 && w > bestWeight) { bestWeight = w; bone = skin.indices[index]; } } if (bone < 0) continue; const part = partOf(bone); labels[v] = part; if (part >= 0) resolved++; }
  return { labels, resolved };
}
function connectedComponents(n: number, indices: ArrayLike<number>) {
  const parent = Int32Array.from({ length: n }, (_, i) => i), labels = new Int32Array(n); const find = (v: number) => { while (parent[v] !== v) { parent[v] = parent[parent[v]]; v = parent[v]; } return v; };
  const join = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
  for (let i = 0; i + 2 < indices.length; i += 3) { join(indices[i], indices[i + 1]); join(indices[i + 1], indices[i + 2]); }
  const ids = new Map<number, number>(); for (let i = 0; i < n; i++) { const r = find(i); if (!ids.has(r)) ids.set(r, ids.size); labels[i] = ids.get(r)!; } return { labels, count: ids.size };
}
function faceAdjacency(indices: ArrayLike<number>) {
  const n = Math.floor(indices.length / 3), adjacency: number[][] = Array.from({ length: n }, () => []), edges = new Map<string, number>();
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) { const a = indices[f * 3 + k], b = indices[f * 3 + (k + 1) % 3], key = `${Math.min(a,b)},${Math.max(a,b)}`, first = edges.get(key); if (first === undefined) edges.set(key, f); else if (first !== f) { adjacency[f].push(first); adjacency[first].push(f); } } return adjacency;
}
function addVote(votes: Map<number, number>, label: number) { votes.set(label, (votes.get(label) ?? 0) + 1); }
function voteWinner(votes: Map<number, number>, fallback: number) { let best = fallback, max = -1; for (const [label, count] of votes) if (count > max || (count === max && label < best)) { max = count; best = label; } return best; }
function smoothBoundaries(labels: Int32Array, adjacency: number[][]) {
  let changed = 0;
  for (let pass = 0; pass < 3; pass++) { const snapshot = labels.slice(); let count = 0;
    for (let f = 0; f < labels.length; f++) { const own = snapshot[f], votes = new Map<number,number>(); let same = 0; for (const nb of adjacency[f]) { addVote(votes, snapshot[nb]); if (snapshot[nb] === own) same++; } let best = own, max = 0; for (const [label, c] of votes) if (label !== own && (c > max || (c === max && label < best))) { max = c; best = label; } if (best !== own && max >= 2 && max > same) { labels[f] = best; count++; } }
    changed += count; if (!count) break;
  } return changed;
}
function cleanupIslands(labels: Int32Array, adjacency: number[][]) {
  let changed = 0;
  for (let pass = 0; pass < 8; pass++) {
    const total = new Map<number,number>(); labels.forEach(label => addVote(total,label)); const islandOf = new Int32Array(labels.length).fill(-1), islands: number[][] = [], islandLabels: number[] = [];
    for (let f = 0; f < labels.length; f++) { if (islandOf[f] !== -1) continue; const id = islands.length, label = labels[f], members: number[] = [], stack = [f]; islands.push(members); islandLabels.push(label); islandOf[f] = id; while (stack.length) { const cur = stack.pop()!; members.push(cur); for (const nb of adjacency[cur]) if (islandOf[nb] === -1 && labels[nb] === label) { islandOf[nb] = id; stack.push(nb); } } }
    const largest = new Map<number,number>(); islands.forEach((members,id) => { const old = largest.get(islandLabels[id]); if (old === undefined || members.length > islands[old].length) largest.set(islandLabels[id], id); }); let passChanged = 0;
    islands.forEach((members,id) => { const label = islandLabels[id]; if (largest.get(label) === id || !(members.length < 32 || members.length < .02 * total.get(label)!)) return; const votes = new Map<number,number>(); for (const f of members) for (const nb of adjacency[f]) if (islandOf[nb] !== id) addVote(votes,labels[nb]); if (!votes.size) return; const best = voteWinner(votes,label); if (best !== label) for (const f of members) { labels[f] = best; passChanged++; } });
    changed += passChanged; if (!passChanged) break;
  } return changed;
}
/** Original default levelLimbCut mirror-seam pass. It never directly changes Head. */
function levelLegCuts(labels: Int32Array, positions: ArrayLike<number>, indices: ArrayLike<number>, adjacency: number[][], up: number) {
  const left = BodyPart.LeftLeg, right = BodyPart.RightLeg, shared = BodyPart.Torso, lateral = up === 0 ? 2 : 0, n = labels.length;
  if (![left,right,shared].every(l => labels.includes(l))) return 0;
  const centers = Array.from({length:n}, (_,f) => [0,1,2].map(a => (positions[indices[f*3]*3+a] + positions[indices[f*3+1]*3+a] + positions[indices[f*3+2]*3+a])/3));
  let ls=0,rs=0,ln=0,rn=0;labels.forEach((label,f)=>{if(label===left){ls+=centers[f][lateral];ln++;}else if(label===right){rs+=centers[f][lateral];rn++;}});
  const mid=.5*(ls/ln+rs/rn),rightPositive=rs/rn>=ls/ln, isLimb=(l:number)=>l===left||l===right;
  const seams:number[]=[];for(let f=0;f<n;f++){const l=labels[f];if(!isLimb(l)&&l!==shared)continue;if(adjacency[f].some(nb=>(isLimb(l)&&labels[nb]===shared)||(l===shared&&isLimb(labels[nb]))))seams.push(f);}
  if(seams.length<6)return 0;const hops=new Int32Array(n).fill(-1);seams.forEach(f=>hops[f]=0);let frontier=seams;
  for(let d=0;d<8&&frontier.length;d++){const next:number[]=[];for(const f of frontier)for(const nb of adjacency[f])if(hops[nb]===-1){hops[nb]=d+1;next.push(nb);}frontier=next;}
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(const c of centers)for(let k=0;k<3;k++){min[k]=Math.min(min[k],c[k]);max[k]=Math.max(max[k],c[k]);}
  const cell=Math.max(1e-6,Math.hypot(...max.map((v,k)=>v-min[k]))*.02),grid=new Map<string,number[]>(), key=(c:number[])=>c.map(v=>Math.floor(v/cell));
  centers.forEach((c,f)=>{const k=key(c).join(',');if(!grid.has(k))grid.set(k,[]);grid.get(k)!.push(f);});
  const nearest=(p:number[])=>{const [kx,ky,kz]=key(p);let best=-1,dist=Infinity;for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(const f of grid.get(`${kx+dx},${ky+dy},${kz+dz}`)||[]){const d=centers[f].reduce((s,v,k)=>s+(v-p[k])**2,0);if(d<dist){dist=d;best=f;}}return best;};
  const out=labels.slice();let changed=0;
  for(let f=0;f<n;f++){if(hops[f]<0||(!isLimb(labels[f])&&labels[f]!==shared))continue;const mirrored=[...centers[f]];mirrored[lateral]=2*mid-mirrored[lateral];const mf=nearest(mirrored);if(mf<0)continue;const side=(centers[f][lateral]>=mid)===rightPositive?right:left,want=isLimb(labels[f])||isLimb(labels[mf])?side:shared;if(want!==labels[f]){out[f]=want;changed++;}}
  labels.set(out);return changed;
}
/** Full BODY fallback with the original component logic and default cleanup. */
export function geometricBodyLabels(positions: ArrayLike<number>, indices: ArrayLike<number>, up = 1): { labels: Int32Array; components: number } {
  const n=positions.length/3,side=up===0?2:0,min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<positions.length;i++){min[i%3]=Math.min(min[i%3],positions[i]);max[i%3]=Math.max(max[i%3],positions[i]);}
  const height=Math.max(1e-6,max[up]-min[up]),mid=.5*(min[side]+max[side]),width=Math.max(1e-6,max[side]-min[side]);
  const classify=(y:number,x:number)=>y>.82?BodyPart.Head:y<.45?(x>=0?BodyPart.RightLeg:BodyPart.LeftLeg):Math.abs(x)>.28*width?(x>=0?BodyPart.RightArm:BodyPart.LeftArm):BodyPart.Torso;
  const islands=connectedComponents(n,indices),labels=new Int32Array(n);
  if(islands.count>1){const sums=Array.from({length:islands.count},()=>[0,0,0]),counts=new Int32Array(islands.count);for(let v=0;v<n;v++){const island=islands.labels[v];counts[island]++;for(let k=0;k<3;k++)sums[island][k]+=positions[v*3+k];}const parts=sums.map((p,i)=>classify((p[up]/counts[i]-min[up])/height,p[side]/counts[i]-mid));for(let v=0;v<n;v++)labels[v]=parts[islands.labels[v]];}
  else for(let v=0;v<n;v++)labels[v]=classify((positions[v*3+up]-min[up])/height,positions[v*3+side]-mid);
  const faces=new Int32Array(Math.floor(indices.length/3));for(let f=0;f<faces.length;f++){const a=labels[indices[f*3]],b=labels[indices[f*3+1]],c=labels[indices[f*3+2]];faces[f]=a===b||a===c?a:b===c?b:Math.min(a,b,c);}
  const adjacency=faceAdjacency(indices);let changed=smoothBoundaries(faces,adjacency);changed+=levelLegCuts(faces,positions,indices,adjacency,up);changed+=cleanupIslands(faces,adjacency);
  if(changed){const votes=Array.from({length:n},()=>new Map<number,number>());for(let f=0;f<faces.length;f++)for(let k=0;k<3;k++)addVote(votes[indices[f*3+k]],faces[f]);for(let v=0;v<n;v++)if(votes[v].size)labels[v]=voteWinner(votes[v],labels[v]);}
  return {labels,components:islands.count};
}
export function inferHeadRegion(input: HeadRegionInput): HeadRegion {
  const p=input.positions,n=p.length/3,empty=():HeadRegion=>({mask:new Float32Array(Number.isInteger(n)?n:0),method:'manual-required',needsReview:true,headCount:0,resolvedVertices:0,expandedVertices:0,reason:'Выделите область лица вручную: автоматическая область головы не подтверждена.'});
  if(!Number.isInteger(n)||n<3||Array.from(p).some(v=>!Number.isFinite(v)))return empty();
  const indices=input.indices??Uint32Array.from({length:n},(_,i)=>i);if(indices.length%3||Array.from(indices).some(i=>!Number.isInteger(i)||i<0||i>=n))return empty();
  let labels:Int32Array|undefined,resolved=0,method:HeadRegion['method']='manual-required';
  if(input.skin){const rig=rigPriorLabels(n,input.skin);resolved=rig.resolved;if(resolved>=Math.floor(n/2)){labels=rig.labels;method='rig-prior';}}
  if(!labels&&indices.length>=3){const geometric=geometricBodyLabels(p,indices,input.upAxis??1);labels=geometric.labels;method=geometric.components>1?'geometric-components':'geometric-vertices';}
  if(!labels)return empty();const mask=Float32Array.from(labels,l=>+(l===BodyPart.Head));let count=mask.reduce((s,v)=>s+v,0),expanded=0;
  if(count>=50){const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(let v=0;v<n;v++)if(mask[v])for(let a=0;a<3;a++){min[a]=Math.min(min[a],p[v*3+a]);max[a]=Math.max(max[a],p[v*3+a]);}const pad=max.map((v,a)=>.05*(v-min[a]));for(let v=0;v<n;v++){if(mask[v])continue;if([0,1,2].every(a=>p[v*3+a]>=min[a]-pad[a]&&p[v*3+a]<=max[a]+pad[a])){mask[v]=1;count++;expanded++;}}}
  if(count<50||count>=Math.floor(n*3/4)){return {...empty(),resolvedVertices:resolved,expandedVertices:expanded,reason:count>=Math.floor(n*3/4)?'Исходный алгоритм считает модель отдельной головой. Проверьте и выделите лицо, исключив волосы и капюшон.':'Исходный алгоритм не нашёл достаточно вершин головы. Выделите лицо вручную.'};}
  return {mask,method,needsReview:true,headCount:count,resolvedVertices:resolved,expandedVertices:expanded,reason:expanded?'Область головы расширена на 5% по исходному алгоритму. Проверьте глаза, волосы и капюшон.':'Найдена область головы. Уточните маску лица перед расчётом.'};
}
export function inferMeshHeadRegion(mesh: Mesh): HeadRegion {
  const p=mesh.geometry.getAttribute('position'),positions=new Float32Array(p.count*3);for(let v=0;v<p.count;v++){positions[v*3]=p.getX(v);positions[v*3+1]=p.getY(v);positions[v*3+2]=p.getZ(v);}
  const index=mesh.geometry.index,indices=index?Uint32Array.from({length:index.count},(_,i)=>index.getX(i)):undefined;
  let skin:HeadSkinData|undefined;
  if(mesh instanceof SkinnedMesh){const ix=mesh.geometry.getAttribute('skinIndex'),weights=mesh.geometry.getAttribute('skinWeight');if(ix&&weights){const ids=new Uint16Array(p.count*ix.itemSize),values=new Float32Array(p.count*ix.itemSize);for(let v=0;v<p.count;v++)for(let k=0;k<ix.itemSize;k++){ids[v*ix.itemSize+k]=ix.getComponent(v,k);values[v*ix.itemSize+k]=weights.getComponent(v,k);}skin={indices:ids,weights:values,influences:ix.itemSize,boneNames:mesh.skeleton.bones.map(b=>b.name),boneParents:mesh.skeleton.bones.map(b=>mesh.skeleton.bones.indexOf(b.parent as Bone))};}}
  return inferHeadRegion({positions,indices,skin});
}
