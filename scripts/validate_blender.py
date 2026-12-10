"""Independent glTF/Blender acceptance checks.
blender -b --python-exit-code 1 --python scripts/validate_blender.py -- \
  exported.glb --report validation/export-blender.json --require-skin \
  --require-morphs --require-animation --require-embedded-textures
Use --source source.glb to compare vertex UVs by unchanged base positions.
"""
import argparse, json, math, os, struct, sys, collections
import bpy

def read_glb(path):
    blob=open(path,'rb').read()
    if blob[:4]!=b'glTF': raise ValueError('Ожидался файл GLB')
    n,_=struct.unpack_from('<II',blob,12)
    document=json.loads(blob[20:20+n]); off=20+n
    raw=b''
    while off<len(blob):
        size,kind=struct.unpack_from('<II',blob,off)
        if kind==0x004e4942: raw=blob[off+8:off+8+size]
        off+=size+8
    def accessor(index):
        a=document['accessors'][index]; dim={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[a['type']]
        fmt='<'+{5126:'f',5125:'I',5123:'H',5121:'B'}[a['componentType']]*dim
        view=document['bufferViews'][a['bufferView']]; offset=view.get('byteOffset',0)+a.get('byteOffset',0)
        stride=view.get('byteStride',struct.calcsize(fmt))
        return [struct.unpack_from(fmt,raw,offset+i*stride) for i in range(a['count'])]
    return document,accessor

parser=argparse.ArgumentParser();parser.add_argument('file');parser.add_argument('--report',required=True);parser.add_argument('--source')
for flag in ['skin','morphs','animation','embedded-textures']:parser.add_argument('--require-'+flag,action='store_true')
args=parser.parse_args(sys.argv[sys.argv.index('--')+1:]);doc,accessor=read_glb(args.file)
report={'file':os.path.basename(args.file),'blender':bpy.app.version_string,'gltf':{'skins':len(doc.get('skins',[])),'animations':[],'meshes':[],'images':doc.get('images',[])},'errors':[]}
for mesh in doc.get('meshes',[]):
    report['gltf']['meshes'].append({'name':mesh.get('name'),'morph_names':mesh.get('extras',{}).get('targetNames',[]),'morph_count':max([len(p.get('targets',[])) for p in mesh['primitives']]+[0]),'vertices':sum(doc['accessors'][p['attributes']['POSITION']]['count'] for p in mesh['primitives'])})
for clip in doc.get('animations',[]):
    channels=[]
    for c in clip['channels']:
        t=c['target'];node=doc['nodes'][t['node']];sampler=clip['samplers'][c['sampler']]
        times=accessor(sampler['input']);values=accessor(sampler['output'])
        channels.append({'node':node.get('name',str(t['node'])),'path':t['path'],'samples':len(times),'range':[times[0][0],times[-1][0]],'changes':len(set(values))>1,'interpolation':sampler.get('interpolation','LINEAR')})
    report['gltf']['animations'].append({'name':clip.get('name'),'channels':channels})
if args.require_skin and not doc.get('skins'):report['errors'].append('Нет скелета glTF')
if args.require_morphs and not any(m['morph_count'] for m in report['gltf']['meshes']):report['errors'].append('Нет морфов glTF')
if args.require_animation and not doc.get('animations'):report['errors'].append('Нет анимации glTF')
if args.require_embedded_textures and (not doc.get('images') or any('bufferView' not in image for image in doc['images'])):report['errors'].append('Текстуры отсутствуют либо не встроены в GLB')
# Compare glTF UV data, not Blender's UV representation, which uses another origin.
if args.source:
    source,src_access=read_glb(args.source);by_position=collections.defaultdict(list)
    source_colors=sum('COLOR_0' in p['attributes'] for m in source.get('meshes',[]) for p in m['primitives'])
    exported_colors=sum('COLOR_0' in p['attributes'] for m in doc.get('meshes',[]) for p in m['primitives'])
    report['vertex_colors']={'source_primitives':source_colors,'exported_primitives':exported_colors}
    if exported_colors and not source_colors:report['errors'].append('Экспорт добавил COLOR_0, которого нет в исходнике: проверьте утечку подсветки маски/весов')
    for m in source.get('meshes',[]):
        for p in m['primitives']:
            if 'TEXCOORD_0' not in p['attributes']:continue
            for position,uv in zip(src_access(p['attributes']['POSITION']),src_access(p['attributes']['TEXCOORD_0'])):by_position[tuple(round(x,6) for x in position)].append(uv)
    uv_report={'matched':0,'unchanged':0,'flipped':0,'unmatched':0}
    for m in doc.get('meshes',[]):
        for p in m['primitives']:
            if 'TEXCOORD_0' not in p['attributes']:continue
            for position,uv in zip(accessor(p['attributes']['POSITION']),accessor(p['attributes']['TEXCOORD_0'])):
                candidates=by_position.get(tuple(round(x,6) for x in position))
                if not candidates:uv_report['unmatched']+=1;continue
                uv_report['matched']+=1
                if any(max(abs(uv[0]-v[0]),abs(uv[1]-v[1]))<1e-6 for v in candidates):uv_report['unchanged']+=1
                if any(max(abs(uv[0]-v[0]),abs(uv[1]-(1-v[1])))<1e-6 for v in candidates):uv_report['flipped']+=1
    report['uv']=uv_report
    if uv_report['unchanged']!=uv_report['matched'] or not uv_report['matched']:report['errors'].append('UV изменены или нет совпадающих позиций для сравнения')
bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.gltf(filepath=os.path.abspath(args.file))
scene=bpy.context.scene
meshes=[o for o in scene.objects if o.type=='MESH'];arms=[o for o in scene.objects if o.type=='ARMATURE']
report['blender_objects']={'meshes':len(meshes),'armatures':len(arms),'bones':sum(len(o.data.bones) for o in arms),'shape_keys':{o.name:list(o.data.shape_keys.key_blocks.keys()) for o in meshes if o.data.shape_keys},'images':[{'name':i.name,'size':list(i.size),'packed':bool(i.packed_file)} for i in bpy.data.images]}
ranges=[tuple(a.frame_range) for a in bpy.data.actions]
start=min([r[0] for r in ranges]+[0]);end=max([r[1] for r in ranges]+[0]);frames=sorted(set(start+(end-start)*i/8 for i in range(9)))
base=None;max_delta=0;rotations=collections.defaultdict(list);morphs=collections.defaultdict(list)
for frame in frames:
    scene.frame_set(int(frame),subframe=frame-int(frame));deps=bpy.context.evaluated_depsgraph_get();positions=[]
    for obj in meshes:
        evaluated=obj.evaluated_get(deps);me=evaluated.to_mesh();positions.extend([tuple(evaluated.matrix_world@v.co) for v in me.vertices]);evaluated.to_mesh_clear()
        if obj.data.shape_keys:
            for k in obj.data.shape_keys.key_blocks:morphs[obj.name+'/'+k.name].append(float(k.value))
    for obj in arms:
        for bone in obj.pose.bones:rotations[obj.name+'/'+bone.name].append(tuple(x for row in bone.matrix_basis for x in row))
    if base is None:base=positions
    if len(positions)==len(base):max_delta=max(max_delta,max([math.dist(a,b) for a,b in zip(base,positions)]+[0]))
report['blender_animation']={'frame_range':[start,end],'sample_frames':frames,'max_vertex_displacement':max_delta,'moving_bones':[name for name,values in rotations.items() if any(max(abs(x-y) for x,y in zip(values[0],v))>1e-5 for v in values[1:])],'moving_morphs':{name:[min(v),max(v)] for name,v in morphs.items() if max(v)-min(v)>1e-5}}
if args.require_skin and not arms:report['errors'].append('Blender не импортировал armature')
if args.require_animation and max_delta<1e-6:report['errors'].append('После импорта в Blender вершины не меняются по времени')
if args.require_morphs and not report['blender_objects']['shape_keys']:report['errors'].append('Blender не импортировал shape keys')
report['passed']=not report['errors'];os.makedirs(os.path.dirname(os.path.abspath(args.report)),exist_ok=True);open(args.report,'w').write(json.dumps(report,ensure_ascii=False,indent=2));print(json.dumps(report,ensure_ascii=False,indent=2))
if report['errors']:raise RuntimeError('Проверка Blender не пройдена: '+', '.join(report['errors']))
