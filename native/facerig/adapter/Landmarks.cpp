// Extracted pure-data landmark pairing from QtMeshEditor 3.77.0
// src/FaceRig/FaceRigLandmarks.cpp. MIT Copyright (c) 2012-2023 QtMeshEditor.
// Rendering, MediaPipe inference and UI marker handling remain application-owned.
#include "Landmarks.h"
#include "FaceRig/FaceRigAlign.h"
#include <algorithm>
#include <cstdio>
#include <limits>
namespace NativeFace {
using FaceRig::NricpLandmark;
using FaceRig::ArkitTemplate;
namespace {
constexpr int pairs[][2]={{33,263},{133,362},{61,291},{105,334}};
int pairOf(int mp){for(const auto& p:pairs){if(p[0]==mp)return p[1];if(p[1]==mp)return p[0];}return -1;}
double constellationResidual(const std::vector<std::array<float,3>>& C,const std::vector<std::array<float,3>>& U){if(std::min(C.size(),U.size())<4)return 1e9;return FaceRig::rotationAwareResidual(C,U);}
}
const std::vector<CatalogEntry>& markerCatalog(){
 static const std::vector<CatalogEntry> catalog={
 {"nose",1,4841},{"chin",152,961},{"eyeOuterRight",33,2798},{"eyeOuterLeft",263,557},
 {"eyeInnerRight",133,3585},{"eyeInnerLeft",362,1370},{"mouthRight",61,6156},{"mouthLeft",291,5651},
 {"upperLip",13,5829},{"lowerLip",14,5945},{"browRight",105,2590},{"browLeft",334,349},{"forehead",10,2138}};
 return catalog;
}
std::vector<NricpLandmark> anchorsFromMarkers(const std::vector<Marker>& markers,
                                              const ArkitTemplate& tmpl)
{
    // Two candidate pairings: as placed, and with the left/right PAIR targets
    // swapped — a user may reasonably use either the character's or the
    // screen's left/right. Score both against the template constellation and
    // keep the one that agrees; a mirrored anchor set would ask the warp to
    // fold the template through itself and crush every shape.
    auto build = [&](bool swapped) {
        std::vector<NricpLandmark> anchors;
        for (const auto& m : markers) {
            if (!m.placed || m.tmplVertex < 0) continue;
            std::array<float,3> target = m.userPos;
            if (swapped) {
                const int j = pairOf(m.mediapipeIndex);
                if (j >= 0) {
                    // use the PAIRED marker's position instead
                    for (const auto& o : markers)
                        if (o.mediapipeIndex == j && o.placed) {
                            target = o.userPos;
                            break;
                        }
                }
            }
            anchors.push_back({m.tmplVertex, target});
        }
        return anchors;
    };
    auto residualOf = [&](const std::vector<NricpLandmark>& anchors) {
        std::vector<std::array<float,3>> C, U;
        const auto& tn = tmpl.neutral();
        const int tvc = tmpl.vertexCount();
        for (const auto& a : anchors) {
            if (a.tmplVertex < 0 || a.tmplVertex >= tvc) continue;
            C.push_back({tn[size_t(a.tmplVertex)*3],
                         tn[size_t(a.tmplVertex)*3+1],
                         tn[size_t(a.tmplVertex)*3+2]});
            U.push_back(a.target);
        }
        return constellationResidual(C, U);
    };

    std::vector<NricpLandmark> normal = build(false);
    if (!tmpl.valid()) return normal;
    std::vector<NricpLandmark> swapped = build(true);
    const double rn = residualOf(normal);
    const double rs = residualOf(swapped);
    // Swap only on a CLEAR win: with a rotation-aware residual a reflection
    // of a near-symmetric constellation differs from a 180-degree turn only
    // by its depth relief, so on a flat stylized face noise alone can put
    // the swapped pairing marginally ahead. Correctly placed markers must
    // never be mirror-swapped by a coin flip.
    if (rs < 0.5 * rn) {
        std::fprintf(stderr, "[facerig] markers look MIRRORED (residual %.3f "
                     "vs %.3f) — auto-swapping left/right pairs\n", rn, rs);
        return swapped;
    }
    return normal;
}


std::vector<NricpLandmark> automaticAnchors(const ArkitTemplate& tmpl,
 const std::vector<std::array<float,3>>& templatePoints,const std::vector<char>& templateValid,
 const std::vector<std::array<float,3>>& userPoints,const std::vector<char>& userValid,double* residual){
 // This is the data portion of buildLandmarkAnchors, upstream lines 596-635.
 std::vector<NricpLandmark> anchors;
 if(residual)*residual=1e9;
 if(std::count(templateValid.begin(),templateValid.end(),char(1))<20 ||
    std::count(userValid.begin(),userValid.end(),char(1))<20)return anchors;
 const int nl=int(std::min(templatePoints.size(),userPoints.size()));
 const int tvc=tmpl.vertexCount();const auto& tn=tmpl.neutral();
 for(int i=0;i<nl;i++){
  if(!templateValid[size_t(i)]||!userValid[size_t(i)])continue;
  const auto& tp=templatePoints[size_t(i)];
  int best=-1;float bestD=std::numeric_limits<float>::max();
  for(int vtx=0;vtx<tvc;vtx++){
   const float dx=tn[size_t(vtx)*3]-tp[0],dy=tn[size_t(vtx)*3+1]-tp[1],dz=tn[size_t(vtx)*3+2]-tp[2];
   const float d=dx*dx+dy*dy+dz*dz;if(d<bestD){bestD=d;best=vtx;}
  }
  if(best>=0)anchors.push_back({best,userPoints[size_t(i)]});
 }
 std::vector<std::array<float,3>> C,U;
 for(const auto& a:anchors){C.push_back({tn[size_t(a.tmplVertex)*3],tn[size_t(a.tmplVertex)*3+1],tn[size_t(a.tmplVertex)*3+2]});U.push_back(a.target);}
 const double resid=constellationResidual(C,U);if(residual)*residual=resid;
 if(resid>=.15)anchors.clear();
 return anchors;
}
} // namespace NativeFace
