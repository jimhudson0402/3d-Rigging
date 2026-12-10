#!/usr/bin/env python3
"""Numerical regression + process cancellation tests for the real C++ helper."""
import argparse, hashlib, json, math, pathlib, subprocess, sys, time
ROOT=pathlib.Path(__file__).resolve().parents[1]

def box(lo,hi):
    p=[(x,y,z) for z in [lo[2],hi[2]] for y in [lo[1],hi[1]] for x in [lo[0],hi[0]]]
    return [v for point in p for v in point],[0,2,1,1,2,3,4,5,6,5,7,6,0,1,4,1,5,4,2,6,3,3,6,7,0,4,2,2,4,6,1,3,5,3,7,5]

def limbs():
    a,ai=box((-.30,0,-.15),(-.05,2,.15));b,bi=box((.05,0,-.15),(.30,2,.15))
    return dict(positions=a+b,indices=ai+[i+8 for i in bi],joints=dict(names=['Left','LeftTip','Right','RightTip'],parents=[-1,0,-1,2],positions=[[-.175,.2,0],[-.175,1.8,0],[.175,.2,0],[.175,1.8,0]]))

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--binary',type=pathlib.Path,default=ROOT/'build/qtmesh-bodyrig');parser.add_argument('--report',type=pathlib.Path);args=parser.parse_args()
    binary=args.binary.resolve();results=[]
    def run(request,ok=True):
        start=time.monotonic();p=subprocess.run([str(binary)],input=json.dumps(request),text=True,encoding="utf-8",capture_output=True,timeout=60)
        output=json.loads(p.stdout);assert output['ok']==ok,(p.returncode,output)
        assert (p.returncode==0)==ok,(p.returncode,output)
        return output,time.monotonic()-start
    def check(name,fn):
        start=time.monotonic();details=fn();results.append(dict(name=name,passed=True,seconds=time.monotonic()-start,details=details));print('PASS '+name,flush=True)
    def source_integrity():
        manifest=json.loads((ROOT/'UPSTREAM.json').read_text(encoding='utf-8'))
        for path,sha in manifest['unmodifiedSources'].items():assert hashlib.sha256((ROOT/'vendor/QtMeshEditor'/path).read_bytes()).hexdigest()==sha,path
        extracted=(ROOT/'adapter/InverseDistance.cpp').read_text(encoding='utf-8');fragment=extracted[extracted.index('namespace {'):]
        assert hashlib.sha256(fragment.encode()).hexdigest()==manifest['extractedSource']['fragmentSha256']
        localise=(ROOT/'adapter/SkinTokensLocalise.cpp').read_text(encoding='utf-8');localise=localise[localise.index('                    for (int v'):localise.rfind('}\n')]
        assert hashlib.sha256(localise.encode()).hexdigest()==manifest['additionalExtractedFragments'][0]['fragmentSha256']
        return dict(commit=manifest['commit'],unmodified=4,extracted='original ID fallback')
    check('unchanged pinned original numerical source',source_integrity)
    def cross_limb():
        req=limbs();out,elapsed=run(req);assert out['algorithmUsed']=='geodesic-voxel',out
        assert out['metrics']['interiorVoxels']>0 and not out['metrics']['bonesWithoutSeeds'],out['metrics']
        for v in range(16):
            bones=out['indices'][v*4:v*4+4];weights=out['weights'][v*4:v*4+4]
            assert abs(sum(weights)-1)<1e-6 and all(w>=0 and math.isfinite(w) for w in weights)
            foreign=sum(w for b,w in zip(bones,weights) if (b<2)!=(v<8));assert foreign==0,(v,bones,weights)
        assert not out['fallbackReason'];assert out['metrics']['inverseDistanceFilledVertices']==0
        return dict(**out['metrics'],seconds=elapsed)
    check('adjacent limbs never receive the opposite limb weights',cross_limb)
    def seam():
        req=dict(positions=[0,0,0,-1,0,0,-1,.1,0,0,0,0,1,0,0,1,.1,0],indices=[0,1,2,3,4,5],joints=dict(names=['Left','Right'],parents=[-1,-1],positions=[[-1,0,0],[1,0,0]]))
        out,_=run(req);assert out['algorithmUsed']=='inverse-distance' and out['fallbackReason'],out
        def row(v):return {b:w for b,w in zip(out['indices'][v*4:v*4+4],out['weights'][v*4:v*4+4]) if w>0}
        assert row(0)==row(3),(row(0),row(3));assert out['metrics']['seamVerticesUnified']>=2,out['metrics']
        # Real LBS transform at shared origin: left bone rotated +90deg about
        # (-1,0,0) sends it to (-1,1,0); the right transform is unchanged.
        posed=[[-row(v).get(0,0),row(v).get(0,0),0] for v in [0,3]]
        assert posed[0]==posed[1] and math.dist(posed[0],[0,0,0])>.1
        return dict(fallback=out['fallbackReason'],seamVerticesUnified=out['metrics']['seamVerticesUnified'],posedSeam=posed)
    check('planar fallback is explicit and UV seams remain closed during bending',seam)
    def invalid():
        req=limbs();bad=json.loads(json.dumps(req));bad['indices'][0]=len(req['positions'])//3;out,_=run(bad,False);assert 'Индекс' in out['error']
        bad=json.loads(json.dumps(req));bad['joints']['parents']=[1,0,-1,2];out,_=run(bad,False);assert 'цикл' in out['error']
        bad=json.loads(json.dumps(req));bad['positions'][0]=None;run(bad,False)
        bad=json.loads(json.dumps(req));bad['options']={'voxelResolution':999999};run(bad,False)
        return dict(rejected=['index bounds','hierarchy cycle','non-number','unsafe resolution'])
    check('invalid input is rejected without algorithm fallback',invalid)
    def floating():
        req=limbs();extra,extra_indices=box((3,0,-.1),(3.1,.2,.1));base=len(req['positions'])//3;req['positions']+=extra;req['indices']+=[i+base for i in extra_indices]
        # Use 128 to keep the separate tiny island volumetric despite wider AABB.
        req['options']={'voxelResolution':128};out,_=run(req);assert out['algorithmUsed']=='geodesic-voxel';assert out['metrics']['verticesWithoutGeodesicWeights']>=8,out['metrics'];assert out['metrics']['inverseDistanceFilledVertices']>=8
        return out['metrics']
    check('unseeded separate island gets only original per-vertex fallback with diagnostics',floating)
    def ml_localise():
        req=limbs();req['skinTokensWeights']=[dict(jointIndices=[2 if v<8 else 0],weights=[1],count=1) for v in range(16)]
        out,_=run(req);assert out['algorithmUsed']=='skintokens' and out['metrics']['localisationApplied']
        for v in range(16):
            foreign=sum(w for b,w in zip(out['indices'][v*4:v*4+4],out['weights'][v*4:v*4+4]) if (b<2)!=(v<8));assert foreign==0,(v,out)
        # Original implementation keeps raw predicted rows on a planar input;
        # it reports failed localisation, without falsely calling it geodesic.
        req=dict(positions=[0,0,0,1,0,0,0,1,0],indices=[0,1,2],joints=dict(names=['A','B'],parents=[-1,-1],positions=[[0,0,0],[1,1,0]]),skinTokensWeights=[dict(jointIndices=[1],weights=[1],count=1)]*3)
        flat,_=run(req);assert flat['algorithmUsed']=='skintokens';assert not flat['metrics']['localisationApplied'];assert flat['metrics']['localisationFailureReason'];assert all(flat['indices'][v*4]==1 and flat['weights'][v*4]==1 for v in range(3))
        return dict(wrongSideWeightsRemoved=True,planarRetainsOriginalMlBehavior=True,note='Injected predictor rows validate postprocessing contract; no ML inference claimed')
    check('original SkinTokens geodesic localization and no-volume behavior',ml_localise)
    def cancel():
        req=limbs();req['options']={'voxelResolution':128};p=subprocess.Popen([str(binary)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding="utf-8")
        p.stdin.write(json.dumps(req));p.stdin.close();p.stdin=None
        first=p.stderr.readline();assert json.loads(first)['progress']['done']==0,first
        start=time.monotonic();p.terminate();stdout,stderr=p.communicate(timeout=10)
        assert p.returncode!=0 and not stdout.strip(),(p.returncode,stdout);assert time.monotonic()-start<5
        return dict(noPartialStdout=True,terminationSeconds=time.monotonic()-start)
    check('cancel terminates worker without partial committed result',cancel)
    report=dict(passed=True,platform=sys.platform,windowsExecuted=sys.platform=='win32',binary=str(binary),engine=json.loads(subprocess.check_output([str(binary),'--version'],text=True,encoding='utf-8')),tests=results)
    if args.report:args.report.parent.mkdir(parents=True,exist_ok=True);args.report.write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
    return 0
if __name__=='__main__':sys.exit(main())
