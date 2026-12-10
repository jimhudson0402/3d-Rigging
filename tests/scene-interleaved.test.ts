import {test} from 'node:test';
import assert from 'node:assert/strict';
import {InterleavedBufferAttribute, SkinnedMesh} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {exportGlb, importModel, importScene} from '../app/scene.ts';

/** Hand-built valid interleaved GLB: using GLTFExporter to create this fixture
 * would silently pack the attributes and fail to exercise the actual bug.
 */
function interleavedFixture() {
  const positions = new Float32Array([0,0,0, 1,0,0, 0,1,0]);
  const normals = new Float32Array([0,0,1, 0,0,1, 0,0,1]);
  const uv = new Float32Array([.125,.75, .625,.25, .875,.5]);
  const joints = new Uint8Array([0,1,0,0, 1,0,0,0, 1,0,0,0]);
  const weights = new Uint8Array([255,0,0,0, 255,0,0,0, 128,127,0,0]);
  const deltas = new Float32Array([.1,-.2,.3, -.4,.5,.6, .7,.8,-.9]);
  const deltaNormals = new Float32Array([.01,.02,.03, .04,.05,.06, .07,.08,.09]);
  const vertexBuffer = new Float32Array(24), skinBuffer = new Uint8Array(24), morphBuffer = new Float32Array(18);
  for (let vertex = 0; vertex < 3; vertex++) {
    vertexBuffer.set(positions.subarray(vertex*3, vertex*3+3), vertex*8);
    vertexBuffer.set(normals.subarray(vertex*3, vertex*3+3), vertex*8+3);
    vertexBuffer.set(uv.subarray(vertex*2, vertex*2+2), vertex*8+6);
    skinBuffer.set(joints.subarray(vertex*4, vertex*4+4), vertex*8);
    skinBuffer.set(weights.subarray(vertex*4, vertex*4+4), vertex*8+4);
    morphBuffer.set(deltas.subarray(vertex*3, vertex*3+3), vertex*6);
    morphBuffer.set(deltaNormals.subarray(vertex*3, vertex*3+3), vertex*6+3);
  }
  const bindMatrices = new Float32Array(32);
  for (let joint = 0; joint < 2; joint++) for (let axis = 0; axis < 4; axis++) bindMatrices[joint*16+axis*5] = 1;
  const chunks = [Buffer.from(vertexBuffer.buffer), Buffer.from(skinBuffer.buffer), Buffer.from(morphBuffer.buffer),
    Buffer.from(bindMatrices.buffer), Buffer.from(new Uint16Array([0,1,2,0]).buffer)];
  const offsets = [0]; for (const chunk of chunks) offsets.push(offsets.at(-1)! + chunk.length);
  const document = {
    asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0,1]}],
    nodes: [{name: 'StridedFace', mesh: 0, skin: 0}, {name: 'Hips', children: [2]}, {name: 'Head'}],
    skins: [{joints: [1,2], skeleton: 1, inverseBindMatrices: 8}],
    meshes: [{weights: [.2], extras: {targetNames: ['jawOpen']}, primitives: [{indices: 7,
      attributes: {POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, JOINTS_0: 3, WEIGHTS_0: 4}, targets: [{POSITION: 5, NORMAL: 6}]}]}],
    buffers: [{byteLength: offsets.at(-1)}],
    bufferViews: [
      {buffer: 0, byteOffset: offsets[0], byteLength: chunks[0].length, byteStride: 32, target: 34962},
      {buffer: 0, byteOffset: offsets[1], byteLength: chunks[1].length, byteStride: 8, target: 34962},
      {buffer: 0, byteOffset: offsets[2], byteLength: chunks[2].length, byteStride: 24, target: 34962},
      {buffer: 0, byteOffset: offsets[3], byteLength: chunks[3].length},
      {buffer: 0, byteOffset: offsets[4], byteLength: 6, target: 34963},
    ],
    accessors: [
      {bufferView: 0, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0,0,0], max: [1,1,0]},
      {bufferView: 0, byteOffset: 12, componentType: 5126, count: 3, type: 'VEC3'},
      {bufferView: 0, byteOffset: 24, componentType: 5126, count: 3, type: 'VEC2'},
      {bufferView: 1, byteOffset: 0, componentType: 5121, count: 3, type: 'VEC4'},
      {bufferView: 1, byteOffset: 4, componentType: 5121, count: 3, type: 'VEC4', normalized: true},
      {bufferView: 2, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-.4,-.2,-.9], max: [.7,.8,.6]},
      {bufferView: 2, byteOffset: 12, componentType: 5126, count: 3, type: 'VEC3'},
      {bufferView: 4, byteOffset: 0, componentType: 5123, count: 3, type: 'SCALAR'},
      {bufferView: 3, byteOffset: 0, componentType: 5126, count: 2, type: 'MAT4'},
    ],
  };
  const json = Buffer.from(JSON.stringify(document)), padded = Buffer.alloc(Math.ceil(json.length/4)*4, 32); json.copy(padded);
  const binary = Buffer.concat(chunks), glb = Buffer.alloc(12+8+padded.length+8+binary.length);
  glb.write('glTF'); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(padded.length, 12); glb.write('JSON', 16); padded.copy(glb, 20);
  glb.writeUInt32LE(binary.length, 20+padded.length); glb.write('BIN\0', 24+padded.length); binary.copy(glb, 28+padded.length);
  return {glb: glb.buffer.slice(glb.byteOffset, glb.byteOffset+glb.byteLength), positions, normals, uv, joints, weights, deltas, deltaNormals};
}

test('shared import packs real interleaved GLB vertex, skin and morph data with exact typed values, then round-trips', async () => {
  const f = interleavedFixture();
  const raw = await new GLTFLoader().parseAsync(f.glb, '');
  const strided = raw.scene.getObjectByName('StridedFace') as SkinnedMesh;
  for (const name of ['position','normal','uv','skinIndex','skinWeight']) assert.ok(strided.geometry.getAttribute(name) instanceof InterleavedBufferAttribute, name);
  assert.ok(strided.geometry.morphAttributes.position![0] instanceof InterleavedBufferAttribute);
  assert.ok(strided.geometry.morphAttributes.normal![0] instanceof InterleavedBufferAttribute);
  assert.equal(strided.geometry.attributes.position.array.length, 24, 'raw native-array consumption would include normals and UV');

  const validate = (mesh: SkinnedMesh) => {
    assert.ok(mesh.isSkinnedMesh); assert.equal(mesh.skeleton.bones.length, 2);
    assert.deepEqual(mesh.morphTargetDictionary, {jawOpen: 0}); assert.ok(mesh.geometry.morphTargetsRelative);
    const expected = {position: f.positions, normal: f.normals, uv: f.uv, skinIndex: f.joints, skinWeight: f.weights};
    for (const [name, source] of Object.entries(expected)) {
      const attribute = mesh.geometry.getAttribute(name);
      assert.ok(!(attribute instanceof InterleavedBufferAttribute), name);
      assert.equal(attribute.array.constructor, source.constructor, name+' component type');
      assert.equal(attribute.array.length, attribute.count*attribute.itemSize, name+' packed length');
      assert.deepEqual(Buffer.from(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength), Buffer.from(source.buffer), name+' bytes');
    }
    assert.equal(mesh.geometry.attributes.skinWeight.normalized, true);
    assert.equal(mesh.geometry.attributes.skinIndex.normalized, false);
    for (const [name, source] of Object.entries({position: f.deltas, normal: f.deltaNormals})) {
      const attribute = mesh.geometry.morphAttributes[name as 'position'|'normal']![0];
      assert.ok(!(attribute instanceof InterleavedBufferAttribute)); assert.equal(attribute.array.length, 9);
      assert.deepEqual(Array.from(attribute.array), Array.from(source), name+' morph deltas');
    }
    assert.deepEqual(Array.from(mesh.geometry.index!.array), [0,1,2]);
  };
  const imported = await importModel(f.glb, 'strided.glb'); validate(imported.getObjectByName('StridedFace') as SkinnedMesh);
  const sceneBytes = new TextEncoder().encode(JSON.stringify({format: 'rig-studio-project', version: 1,
    model: Buffer.from(f.glb).toString('base64'), editorState: {marker: 'preserved'}})).buffer;
  const project = await importScene(sceneBytes); validate(project.root.getObjectByName('StridedFace') as SkinnedMesh);
  assert.deepEqual(project.editorState, {marker: 'preserved'});
  class Reader {
    result: ArrayBuffer | string | null = null; onload: (()=>void) | null = null; onloadend: (()=>void) | null = null;
    readAsArrayBuffer(blob: Blob) {void blob.arrayBuffer().then(value => {this.result=value;this.onload?.();this.onloadend?.();});}
    readAsDataURL(blob: Blob) {void blob.arrayBuffer().then(value => {this.result=`data:${blob.type};base64,${Buffer.from(value).toString('base64')}`;this.onload?.();this.onloadend?.();});}
  }
  Object.assign(globalThis, {FileReader: Reader});
  const reimported = await importModel(await exportGlb(imported), 'roundtrip.glb');
  validate(reimported.getObjectByName('StridedFace') as SkinnedMesh);
});
