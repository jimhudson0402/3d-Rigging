#pragma once
// Pure-data declarations used by the unmodified QtMeshEditor 3.77.0 binders.
// Copyright (c) 2012-2023 QtMeshEditor. MIT, vendor/QtMeshEditor/License.
#include <vector>
struct SkinWeightsOptions {
 int maxInfluencesPerVertex = 4;
 double falloff = 4.0;
 double maxInfluenceDistance = 0.5;
 int voxelResolution = 64;
 int smoothIterations = 3;
};
class SkinWeights {
public:
 struct BoneSegment { double headX, headY, headZ; double tailX, tailY, tailZ; };
 struct VertexWeights {
  int boneIndices[8] = {-1,-1,-1,-1,-1,-1,-1,-1};
  double weights[8] = {0,0,0,0,0,0,0,0};
  int count = 0;
 };
 static bool computeWeights(const float*,int,const std::vector<BoneSegment>&,const SkinWeightsOptions&,std::vector<VertexWeights>&);
};
