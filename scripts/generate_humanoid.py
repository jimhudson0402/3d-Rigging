import bpy, math, json, os
from mathutils import Vector
out=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'validation')
os.makedirs(out,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
# glTF +Y up, +Z forward is Blender +Z up, -Y forward.
parts=[]
def ellipsoid(name,center,scale,segments=48,rings=24):
 bpy.ops.mesh.primitive_uv_sphere_add(segments=segments,ring_count=rings,location=center);o=bpy.context.object;o.name=name;o.scale=scale;bpy.ops.object.transform_apply(location=False,rotation=False,scale=True);parts.append(o);return o
def limb(name,a,b,r):
 a=Vector(a);b=Vector(b);o=ellipsoid(name,(a+b)/2,(r,r,(b-a).length/2+r));o.rotation_euler=(b-a).to_track_quat('Z','Y').to_euler();bpy.ops.object.transform_apply(location=False,rotation=True,scale=False)
ellipsoid('Грудь',(0,0,1.35),(.22,.12,.27));ellipsoid('Таз',(0,0,1.02),(.18,.12,.17));ellipsoid('Живот',(0,0,1.16),(.15,.11,.17));ellipsoid('Шея',(0,0,1.63),(.07,.07,.10));ellipsoid('Голова',(0,-.005,1.83),(.14,.125,.19),64,48)
for side in [-1,1]:
 x=side
 ellipsoid('Плечо',(x*.24,0,1.49),(.10,.10,.10))
 limb('Плечевая кость',(x*.25,0,1.49),(x*.50,0,1.49),.07)
 ellipsoid('Локоть',(x*.52,0,1.49),(.065,.065,.065))
 limb('Предплечье',(x*.53,0,1.49),(x*.78,0,1.49),.055)
 ellipsoid('Кисть',(x*.88,-.005,1.49),(.13,.04,.06))
 limb('Бедро',(x*.10,0,1.0),(x*.11,0,.62),.09)
 ellipsoid('Колено',(x*.11,0,.60),(.075,.075,.075))
 limb('Голень',(x*.11,0,.58),(x*.12,0,.19),.065)
 ellipsoid('Стопа',(x*.12,-.065,.10),(.075,.16,.07))
 ellipsoid('Глаз',(x*.051,-.116,1.865),(.025,.019,.016),32,16)
 ellipsoid('Бровь',(x*.051,-.116,1.905),(.04,.012,.007),32,16)
ellipsoid('Нос',(0,-.135,1.825),(.02,.025,.035),32,16)
ellipsoid('Верхняя губа',(0,-.124,1.765),(.045,.012,.009),32,16)
ellipsoid('Нижняя губа',(0,-.125,1.751),(.045,.012,.009),32,16)
# A two-tone checker with asymmetric corner colors makes V flips detectable.
size=512;img=bpy.data.images.new('UV_проверка_верх_красный_низ_синий',width=size,height=size,alpha=True)
pixels=[]
for y in range(size):
 for x in range(size):
  c=.82 if ((x//64+y//64)%2)==0 else .30
  rgb=(c,c,c)
  if y>448:rgb=(.95,.15,.12) if x<256 else (.15,.9,.20)
  elif y<64:rgb=(.15,.25,.95) if x<256 else (.95,.85,.10)
  pixels.extend((*rgb,1))
img.pixels=pixels;img.filepath_raw=out+'/humanoid-checker.png';img.file_format='PNG';img.save();img.pack()
mat=bpy.data.materials.new('Материал с проверочной UV-текстурой');mat.use_nodes=True;nt=mat.node_tree;tex=nt.nodes.new('ShaderNodeTexImage');tex.image=img;nt.links.new(tex.outputs['Color'],nt.nodes.get('Principled BSDF').inputs['Base Color']);nt.nodes.get('Principled BSDF').inputs['Roughness'].default_value=.8
bpy.ops.object.select_all(action='DESELECT')
for o in parts:o.select_set(True)
bpy.context.view_layer.objects.active=parts[0];bpy.ops.object.join();o=bpy.context.object;o.name='TestHumanoid';o.data.materials.clear();o.data.materials.append(mat)
for f in o.data.polygons:f.use_smooth=True
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
bpy.ops.export_scene.gltf(filepath=out+'/humanoid-unrigged.glb',export_format='GLB',export_yup=True,export_animations=False)
open(out+'/humanoid-provenance.json','w').write(json.dumps({'created_by':'procedural Blender fixture generated for this task','license':'CC0-1.0','blender':bpy.app.version_string,'body_vertices':len(o.data.vertices),'polygons':len(o.data.polygons),'unrigged':True,'front_gltf':'+Z','up_gltf':'+Y','purpose':'pipeline regression, not production humanoid quality validation','texture_asymmetry':'top-left red; top-right green; bottom-left blue; bottom-right yellow'},ensure_ascii=False,indent=2))
print('GENERATED',len(o.data.vertices),len(o.data.polygons))
