import {
  AnimationClip, Bone, BufferAttribute, BufferGeometry, Group, InterleavedBufferAttribute, InterpolateLinear, LoadingManager, Mesh,
  NumberKeyframeTrack, Object3D, Quaternion, QuaternionKeyframeTrack,
  SkinnedMesh, VectorKeyframeTrack,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { deinterleaveGeometry } from 'three/addons/utils/BufferGeometryUtils.js';

export interface BoneTransform {
  position: number[];
  quaternion: number[];
  scale: number[];
}
export interface Keyframe {
  frame: number;
  bones: Record<string, BoneTransform>;
  morphs: Record<string, number[]>;
}
export interface SceneProject {
  root: Group;
  clips: AnimationClip[];
  editorState: any;
}

/** Stable names are saved in glTF; UUIDs are deliberately used only for runtime tracks. */
export function ensureUniqueNames(root: Object3D): void {
  const used = new Set<string>();
  root.traverse((object) => {
    const base = (object.name || (object instanceof Bone ? 'Кость' : object instanceof Mesh ? 'Сетка' : 'Узел'))
      .replace(/[\[\].:\/]/g, '_');
    let name = base;
    for (let suffix = 2; used.has(name); suffix++) name = `${base}_${suffix}`;
    object.name = name;
    used.add(name);
  });
}

function objectsByName(root: Object3D): Map<string, Object3D> {
  const result = new Map<string, Object3D>();
  root.traverse((object) => result.set(object.name, object));
  return result;
}

function glbMetadata(data: ArrayBuffer): any | null {
  if (data.byteLength < 20) return null;
  const view = new DataView(data);
  if (view.getUint32(0, true) !== 0x46546c67) return null;
  if (view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== data.byteLength) {
    throw new Error('Файл GLB повреждён или имеет неподдерживаемую версию.');
  }
  const length = view.getUint32(12, true);
  if (20 + length > data.byteLength || view.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error('Файл GLB не содержит корректного описания сцены.');
  }
  try { return JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, length))); }
  catch { throw new Error('Не удалось прочитать описание сцены GLB.'); }
}

/** Native rigging and editor tools consume tightly packed attribute.array data.
 * Normalize once at the shared GLB/FBX import boundary, including scene projects.
 * Three preserves component types/normalization; retain names and usage as well.
 */
function normalizeImportedGeometry(geometry: BufferGeometry): void {
  const attributes = {...geometry.attributes};
  const morphs = Object.fromEntries(Object.entries(geometry.morphAttributes).map(([name, values]) => [name, values?.slice()]));
  deinterleaveGeometry(geometry);
  const restoreMetadata = (source: BufferAttribute | InterleavedBufferAttribute, packed: BufferAttribute | InterleavedBufferAttribute) => {
    if (source instanceof InterleavedBufferAttribute && packed instanceof BufferAttribute) {
      packed.name = source.name;
      packed.setUsage(source.data.usage);
    }
  };
  for (const [name, source] of Object.entries(attributes)) restoreMetadata(source, geometry.attributes[name]);
  for (const [name, values] of Object.entries(geometry.morphAttributes)) {
    if (values) for (let i = 0; i < values.length; i++) restoreMetadata(morphs[name]![i], values[i]);
  }
}

/** Local import. Embedded image data are retained and never rewritten to '*0.png'. */
export async function importModel(data: ArrayBuffer, name: string): Promise<Group> {
  const extension = name.split('.').pop()?.toLowerCase();
  if (extension !== 'glb' && extension !== 'fbx') {
    throw new Error('Поддерживается импорт файлов GLB и FBX.');
  }
  const warnings: string[] = [];
  const manager = new LoadingManager();
  let resourcesStarted = false;
  const resourcesReady = new Promise<void>((resolve) => {
    manager.onStart = () => { resourcesStarted = true; };
    manager.onLoad = resolve;
  });
  manager.onError = () => {
    if (!warnings.includes('Не удалось загрузить одну из текстур. Используйте модель со встроенными изображениями.')) {
      warnings.push('Не удалось загрузить одну из текстур. Используйте модель со встроенными изображениями.');
    }
  };
  // Uploaded models must not cause arbitrary network requests. This editor accepts
  // embedded resources; desktop file access is only available through its picker.
  manager.setURLModifier((url) => {
    if (/^(data:|blob:)/i.test(url)) return url;
    warnings.push('В модели найдена внешняя текстура. Для переноса используйте встроенные изображения.');
    return 'data:application/octet-stream;base64,';
  });
  let root: Group;
  try {
    if (extension === 'glb') {
      const metadata = glbMetadata(data);
      if (!metadata) throw new Error('Выбранный файл не является GLB.');
      if ((metadata.images || []).some((image: any) => image.uri && !String(image.uri).startsWith('data:'))) {
        warnings.push('GLB ссылается на внешний файл изображения. Текстура отсутствует в самом GLB.');
      }
      if (metadata.extensionsRequired?.includes('KHR_draco_mesh_compression')) {
        throw new Error('Этот GLB использует сжатие Draco. Сохраните модель без сжатия Draco.');
      }
      const gltf = await new GLTFLoader(manager).parseAsync(data, '');
      root = gltf.scene;
      root.animations = gltf.animations;
    } else {
      root = new FBXLoader(manager).parse(data, '');
      // FBX records centimeters per source unit; Three retains that metadata
      // without applying it. glTF uses meters. Scale the complete imported
      // hierarchy together so bones, bind matrices and animation stay aligned.
      const centimetersPerUnit = Number(root.userData.unitScaleFactor);
      if (Number.isFinite(centimetersPerUnit) && centimetersPerUnit > 0) {
        root.scale.multiplyScalar(centimetersPerUnit / 100);
      }
      // FBXLoader.parse returns before TextureLoader has decoded embedded images.
      // Wait so immediate export and import warnings reflect the complete model.
      if (resourcesStarted) await resourcesReady;
    }
  } catch (error) {
    if (error instanceof Error && /[А-Яа-яЁё]/.test(error.message)) throw error;
    throw new Error(`Не удалось открыть ${extension.toUpperCase()}. Проверьте целостность файла и наличие встроенных ресурсов.`);
  }
  const meshes: Mesh[] = [];
  const normalizedGeometries = new Set<BufferGeometry>();
  root.traverse((object) => {
    if (object instanceof Mesh && object.geometry.getAttribute('position')?.count) {
      if (!normalizedGeometries.has(object.geometry)) {
        normalizeImportedGeometry(object.geometry);
        normalizedGeometries.add(object.geometry);
      }
      meshes.push(object);
    }
  });
  if (meshes.length === 0) throw new Error('В файле нет полигональной модели.');
  // Remap imported animation bindings before renaming any potentially duplicate
  // node names. glTF loader's clips normally already use names unique in its parser.
  const originalNames = new Map<Object3D, string>();
  root.traverse((object) => originalNames.set(object, object.name));
  ensureUniqueNames(root);
  for (const clip of root.animations) {
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf('.');
      if (dot < 0) continue;
      const target = track.name.slice(0, dot);
      const object = [...originalNames].find(([candidate, oldName]) => oldName === target || candidate.uuid === target)?.[0];
      if (object) track.name = object.uuid + track.name.slice(dot);
    }
  }
  root.updateMatrixWorld(true);
  root.userData.importWarnings = [...new Set(warnings)];
  root.userData.sourceFileName = name;
  return root;
}

export function captureKey(root: Object3D, frame: number): Keyframe {
  if (!Number.isFinite(frame) || frame < 0) throw new Error('Номер кадра должен быть неотрицательным.');
  ensureUniqueNames(root);
  const key: Keyframe = { frame: Math.round(frame), bones: {}, morphs: {} };
  root.traverse((object) => {
    if (object instanceof Bone) {
      key.bones[object.name] = {
        position: object.position.toArray(), quaternion: object.quaternion.toArray(), scale: object.scale.toArray(),
      };
    }
    if (object instanceof Mesh && object.morphTargetInfluences?.length) {
      key.morphs[object.name] = [...object.morphTargetInfluences];
    }
  });
  return key;
}

export function applyKey(root: Object3D, key: Keyframe): void {
  const byName = objectsByName(root);
  for (const [name, transform] of Object.entries(key.bones)) {
    const object = byName.get(name);
    if (!(object instanceof Bone)) continue;
    object.position.fromArray(transform.position);
    object.quaternion.fromArray(transform.quaternion).normalize();
    object.scale.fromArray(transform.scale);
  }
  for (const [name, values] of Object.entries(key.morphs)) {
    const object = byName.get(name);
    if (!(object instanceof Mesh) || !object.morphTargetInfluences) continue;
    for (let i = 0; i < object.morphTargetInfluences.length; i++) {
      object.morphTargetInfluences[i] = values[i] ?? 0;
    }
  }
  root.updateMatrixWorld(true);
  root.traverse((object) => { if (object instanceof SkinnedMesh) object.skeleton.update(); });
}

export function makeClip(root: Object3D, keys: Keyframe[], fps = 30): AnimationClip {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('Частота кадров должна быть больше нуля.');
  ensureUniqueNames(root);
  const deduplicated = new Map<number, Keyframe>();
  for (const key of keys) {
    if (!Number.isFinite(key.frame) || key.frame < 0) throw new Error('В клипе найден некорректный номер кадра.');
    deduplicated.set(key.frame, key);
  }
  const ordered = [...deduplicated.values()].sort((a, b) => a.frame - b.frame);
  const tracks: (NumberKeyframeTrack | VectorKeyframeTrack | QuaternionKeyframeTrack)[] = [];
  if (ordered.length === 0) return new AnimationClip('Клип', 0, tracks);
  const byName = objectsByName(root);
  const boneNames = new Set(ordered.flatMap((key) => Object.keys(key.bones)));
  const morphNames = new Set(ordered.flatMap((key) => Object.keys(key.morphs)));
  for (const name of boneNames) {
    const bone = byName.get(name);
    if (!(bone instanceof Bone)) continue;
    const samples = ordered.filter((key) => key.bones[name]);
    const times = samples.map((key) => key.frame / fps);
    const positions = samples.flatMap((key) => key.bones[name].position);
    const scales = samples.flatMap((key) => key.bones[name].scale);
    const quaternions: number[] = [];
    let previous: Quaternion | undefined;
    for (const key of samples) {
      const q = new Quaternion().fromArray(key.bones[name].quaternion).normalize();
      if (previous && q.dot(previous) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      quaternions.push(...q.toArray());
      previous = q;
    }
    tracks.push(new VectorKeyframeTrack(`${bone.uuid}.position`, times, positions, InterpolateLinear));
    tracks.push(new QuaternionKeyframeTrack(`${bone.uuid}.quaternion`, times, quaternions, InterpolateLinear));
    tracks.push(new VectorKeyframeTrack(`${bone.uuid}.scale`, times, scales, InterpolateLinear));
  }
  for (const name of morphNames) {
    const mesh = byName.get(name);
    if (!(mesh instanceof Mesh) || !mesh.morphTargetInfluences?.length) continue;
    const count = mesh.morphTargetInfluences.length;
    const samples = ordered.filter((key) => key.morphs[name]);
    const values = samples.flatMap((key) => Array.from({ length: count }, (_, i) => key.morphs[name][i] ?? 0));
    tracks.push(new NumberKeyframeTrack(`${mesh.uuid}.morphTargetInfluences`, samples.map((key) => key.frame / fps), values, InterpolateLinear));
  }
  return new AnimationClip('Клип', ordered.at(-1)!.frame / fps, tracks);
}

/** Export the model root only, excluding viewport lights, grids and gizmos. */
export async function exportGlb(root: Object3D, clips: AnimationClip[] = []): Promise<ArrayBuffer> {
  ensureUniqueNames(root);
  root.updateMatrixWorld(true);
  try {
    const result = await new GLTFExporter().parseAsync(root, {
      binary: true,
      animations: clips.filter((clip) => clip.tracks.length > 0),
      onlyVisible: false,
      trs: true,
      // Textures are embedded in buffer views by GLTFExporter; its UV conversion
      // respects texture.flipY. Do not flip UVs again or manufacture texture URIs.
    });
    if (!(result instanceof ArrayBuffer)) throw new Error('Экспорт не создал двоичный файл GLB.');
    const metadata = glbMetadata(result);
    if ((metadata?.images || []).some((image: any) => image.uri && !String(image.uri).startsWith('data:'))) {
      throw new Error('Экспорт создал внешнюю ссылку на текстуру. Файл не сохранён.');
    }
    return result;
  } catch (error) {
    if (error instanceof Error && /[А-Яа-яЁё]/.test(error.message)) throw error;
    throw new Error('Не удалось экспортировать GLB. Проверьте материалы, текстуры и привязку скелета.');
  }
}

function toBase64(bytes: Uint8Array): string {
  let result = '';
  const chunkSize = 32768;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    result += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(result);
}

function fromBase64(encoded: string): ArrayBuffer {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export async function exportScene(root: Object3D, clips: AnimationClip[], editorState: any): Promise<ArrayBuffer> {
  const glb = await exportGlb(root, clips);
  const document = {
    format: 'rig-studio-project', version: 1,
    model: toBase64(new Uint8Array(glb)), editorState,
  };
  return new TextEncoder().encode(JSON.stringify(document, (_key, value) => {
    if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>);
    return value;
  })).buffer;
}

export async function importScene(data: ArrayBuffer): Promise<SceneProject> {
  let document: any;
  try { document = JSON.parse(new TextDecoder().decode(data)); }
  catch { throw new Error('Не удалось прочитать файл проекта.'); }
  if (document.format !== 'rig-studio-project' || document.version !== 1 || typeof document.model !== 'string') {
    throw new Error('Формат проекта не поддерживается.');
  }
  let glb: ArrayBuffer;
  try { glb = fromBase64(document.model); }
  catch { throw new Error('Встроенная модель проекта повреждена.'); }
  const root = await importModel(glb, 'scene.glb');
  return { root, clips: root.animations, editorState: document.editorState ?? {} };
}
