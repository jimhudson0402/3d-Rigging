import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Box3, Vector3} from 'three';
import {importModel} from '../app/scene.ts';

// A self-contained, project-owned ASCII FBX 7.4 triangle. Its mesh vertices and
// node translation describe the same physical object in each source unit.
// This goes through the real FBX parser, not a mocked conversion function.
function fbx(centimetersPerUnit:number):ArrayBuffer {
 const unitsPerMeter=100/centimetersPerUnit;
 const source=`; FBX 7.4.0 project-owned unit regression fixture
FBXHeaderExtension:  {
\tFBXHeaderVersion: 1003
\tFBXVersion: 7400
}
GlobalSettings:  {
\tVersion: 1000
\tProperties70:  {
\t\tP: "UpAxis", "int", "Integer", "",1
\t\tP: "UpAxisSign", "int", "Integer", "",1
\t\tP: "UnitScaleFactor", "double", "Number", "",${centimetersPerUnit}
\t}
}
Objects:  {
\tGeometry: 100, "Geometry::UnitTriangle", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: 0,0,0,${unitsPerMeter},0,0,0,${2*unitsPerMeter},0
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t}
\tModel: 200, "Model::UnitTriangle", "Mesh" {
\t\tVersion: 232
\t\tProperties70:  {
\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",${3*unitsPerMeter},0,0
\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,0
\t\t\tP: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
\t\t}
\t\tShading: T
\t\tCulling: "CullingOff"
\t}
}
Connections:  {
\tC: "OO",100,200
\tC: "OO",200,0
}
`;
 return new TextEncoder().encode(source).buffer;
}

for(const [unit,centimetersPerUnit] of [['centimeters',1],['meters',100],['millimeters',.1]] as const){
 test(`FBX ${unit} preserve physical mesh size and translated position in meters`,async()=>{
  const root=await importModel(fbx(centimetersPerUnit),'unit-triangle.fbx');
  const bounds=new Box3().setFromObject(root),size=bounds.getSize(new Vector3());
  assert.ok(Math.abs(size.x-1)<1e-6&&Math.abs(size.y-2)<1e-6,`size ${size.toArray()}`);
  assert.ok(Math.abs(bounds.min.x-3)<1e-6&&Math.abs(bounds.max.x-4)<1e-6,`translated bounds ${bounds.min.x}…${bounds.max.x}`);
  assert.equal(root.userData.unitScaleFactor,centimetersPerUnit);
 });
}
