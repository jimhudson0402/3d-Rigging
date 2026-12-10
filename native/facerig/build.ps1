param([switch]$Reference)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
 New-Item -ItemType Directory -Force build | Out-Null
 $sources = @('main.cpp','adapter/ArkitTemplate.cpp','adapter/Landmarks.cpp','tests/self_test.cpp',
 'vendor/QtMeshEditor/src/FaceRig/FaceRigger.cpp','vendor/QtMeshEditor/src/FaceRig/NonRigidICP.cpp',
 'vendor/QtMeshEditor/src/FaceRig/DeformationTransfer.cpp',
 'vendor/QtMeshEditor/src/FaceRig/FaceRigAlign.cpp','vendor/QtMeshEditor/src/Mocap/FaceCapPose.cpp')
 $output = 'build/qtmesh-facerig-reference.exe'
 $solverOptions = @()
 if (!$Reference) {
  $sources += 'adapter/SparseSolveDirect.cpp'
  $output = 'build/qtmesh-facerig.exe'
  $solverOptions = @('/Ivendor/eigen', '/DFACERIG_DIRECT_SOLVER=1', '/DEIGEN_MPL2_ONLY=1')
 } else {
  $sources += 'vendor/QtMeshEditor/src/FaceRig/SparseSolve.cpp'
 }
 & cl /nologo /std:c++17 /O2 /MT /EHsc /utf-8 /W4 /Icompat /Ivendor /Ivendor/QtMeshEditor/src /I. @solverOptions @sources "/Fe$output" /Fobuild/
 if ($LASTEXITCODE -ne 0) { throw 'Native face core compilation failed.' }
} finally { Pop-Location }
