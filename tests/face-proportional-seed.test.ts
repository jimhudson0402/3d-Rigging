import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closestSurfacePoint, seedProportionalMarkers } from '../app/rig/face-detection.ts';
import { FACE_MARKER_CATALOG, ICT_TEMPLATE_VERTEX_COUNT } from '../app/rig/face-landmarks.ts';

const layers = [0,0,0, 1,0,0, 0,1,0, 0,0,1, 1,0,1, 0,1,1];
const triangles = [0,1,2, 3,4,5];

test('A proportional landmark stays on its own surface behind an overlapping front layer', () => {
  assert.deepEqual(closestSurfacePoint([.25,.25,0],layers,triangles),[.25,.25,0]);
  assert.deepEqual(closestSurfacePoint([.25,.25,.1],layers,triangles),[.25,.25,0]);
  assert.deepEqual(closestSurfacePoint([.25,.25,.9],layers,triangles),[.25,.25,1]);
});

test('Closest-surface projection ignores invalid or degenerate triangles', () => {
  assert.deepEqual(closestSurfacePoint([.25,.25,.1],layers,[0,0,0,-1,1,2,...triangles]),[.25,.25,0]);
  assert.equal(closestSurfacePoint([.25,.25,.1],layers,[0,0,0]),null);
});

test('All thirteen manual defaults preserve a matching layered surface, including yaw and scale', () => {
  const template = new Float32Array(ICT_TEMPLATE_VERTEX_COUNT*3);template.set(layers);
  for(const marker of FACE_MARKER_CATALOG)template.set([.25,.25,0],marker.templateVertex*3);
  for(const marker of seedProportionalMarkers(template,template,triangles))assert.deepEqual(marker.userPos,[.25,.25,0]);
  const turned = new Float32Array(template.length);
  for(let i=0;i<template.length;i+=3)turned.set([10+2*template[i+2],20+2*template[i+1],30-2*template[i]],i);
  for(const marker of seedProportionalMarkers(template,turned,triangles,[1,0,0]))assert.deepEqual(marker.userPos,[10,20.5,29.5]);
});
