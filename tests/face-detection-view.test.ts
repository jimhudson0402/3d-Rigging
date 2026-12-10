import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {compactFaceRegion,faceTriangles} from '../app/face-detection-view';

test('face ROI compacts local coordinates and retains each surviving material group',()=>{
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute([
  -20,-100,0,20,-100,0,0,-80,0, // unselected body: must not enlarge head defaults
  -1,10,0,1,10,0,0,12,0,       // first face material
  0,10,1,1,10,1,0,12,1,        // second face material
 ],3));geometry.setIndex([0,1,2,3,4,5,6,7,8]);geometry.addGroup(0,6,0);geometry.addGroup(6,3,1);
 const mesh=new T.Mesh(geometry,[new T.MeshBasicMaterial(),new T.MeshBasicMaterial()]);mesh.position.set(100,50,5);mesh.updateMatrixWorld();
 const mask=new Float32Array([0,0,0,1,1,1,1,1,1]),region=compactFaceRegion(mesh,mask);
 assert.deepEqual(Array.from(faceTriangles(mesh,mask)),[3,4,5,6,7,8]);
 assert.deepEqual(region.sourceVertices,[3,4,5,6,7,8]);assert.deepEqual(Array.from(region.indices),[0,1,2,3,4,5]);
 assert.deepEqual(region.groups,[{start:0,count:3,materialIndex:0},{start:3,count:3,materialIndex:1}]);
 const ys=Array.from(region.positions).filter((_,i)=>i%3===1);assert.equal(Math.min(...ys),10);assert.equal(Math.max(...ys),12);
 // Mesh placement must not be baked twice by the detection camera/projection.
 assert.deepEqual(Array.from(region.positions.slice(0,3)),[-1,10,0]);
});

test('face ROI remaps shared vertices and drops partially selected triangles',()=>{
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,1,0,9,9,9],3));geometry.setIndex([0,1,2,1,3,2,2,3,4]);
 const region=compactFaceRegion(new T.Mesh(geometry),new Float32Array([1,1,1,1,0]));
 assert.deepEqual(region.sourceVertices,[0,1,2,3]);assert.deepEqual(Array.from(region.indices),[0,1,2,1,3,2]);assert.equal(region.positions.length,12);
});
