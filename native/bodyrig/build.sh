#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p build
"${CXX:-g++}" -std=c++17 -O2 -Wall -Wextra -Icompat -I../facerig/vendor -Ivendor/QtMeshEditor/src \
 main.cpp adapter/InverseDistance.cpp adapter/SkinTokensLocalise.cpp vendor/QtMeshEditor/src/GeodesicVoxelBind.cpp vendor/QtMeshEditor/src/SkinWeightsPost.cpp -o build/qtmesh-bodyrig
