#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
solver=vendor/QtMeshEditor/src/FaceRig/SparseSolve.cpp
output=build/qtmesh-facerig-reference
options=()
if [[ "${FACERIG_DIRECT_SOLVER:-1}" == "1" ]]; then
 solver=adapter/SparseSolveDirect.cpp
 output=build/qtmesh-facerig
 options=(-Ivendor/eigen -DFACERIG_DIRECT_SOLVER=1 -DEIGEN_MPL2_ONLY=1)
fi
temporary="$output.new.$$"
trap 'rm -f "$temporary"' EXIT
"${CXX:-g++}" -std=c++17 -O2 -Wall -Wextra -Icompat -Ivendor -Ivendor/QtMeshEditor/src -I. \
 "${options[@]}" \
 main.cpp adapter/ArkitTemplate.cpp adapter/Landmarks.cpp tests/self_test.cpp \
 vendor/QtMeshEditor/src/FaceRig/{FaceRigger,NonRigidICP,DeformationTransfer,FaceRigAlign}.cpp "$solver" \
 vendor/QtMeshEditor/src/Mocap/FaceCapPose.cpp -o "$temporary"
mv "$temporary" "$output"
