// Extracted unchanged from QtMeshEditor 3.77.0 SkinWeights.cpp ML localise loop.
// Copyright (c) 2012-2023 QtMeshEditor. MIT; vendor/QtMeshEditor/License.
#include "SkinWeights.h"
#include <algorithm>
#include <cstddef>
#include <vector>
void localiseSkinTokens(std::vector<SkinWeights::VertexWeights>& outWeights,
                       const std::vector<SkinWeights::VertexWeights>& gvb,
                       const std::vector<std::vector<int>>& allowed) {
 using VertexWeights=SkinWeights::VertexWeights;
 const int vertexCount=int(outWeights.size());
                    for (int v = 0; v < vertexCount; ++v) {
                        VertexWeights& vw = outWeights[std::size_t(v)];
                        const auto& ok = allowed[std::size_t(v)];
                        VertexWeights kept;
                        double sum = 0.0;
                        for (int k = 0; k < vw.count; ++k) {
                            if (std::find(ok.begin(), ok.end(),
                                          vw.boneIndices[k]) == ok.end())
                                continue;
                            kept.boneIndices[kept.count] = vw.boneIndices[k];
                            kept.weights[kept.count]     = vw.weights[k];
                            sum += vw.weights[k];
                            ++kept.count;
                        }
                        if (kept.count > 0 && sum > 0.0) {
                            for (int k = 0; k < kept.count; ++k)
                                kept.weights[k] /= sum;
                            vw = kept;
                        } else if (std::size_t(v) < gvb.size()
                                   && gvb[std::size_t(v)].count > 0) {
                            vw = gvb[std::size_t(v)];
                        }
                    }
}
