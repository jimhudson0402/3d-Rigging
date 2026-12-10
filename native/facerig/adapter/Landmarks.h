#pragma once
#include "FaceRig/ArkitTemplate.h"
#include "FaceRig/NonRigidICP.h"
#include <array>
#include <string>
#include <vector>
namespace NativeFace {
struct Marker { int mediapipeIndex=-1; int tmplVertex=-1; std::array<float,3> userPos{0,0,0}; bool placed=false; };
struct CatalogEntry { const char* name; int mediapipeIndex; int tmplVertex; };
const std::vector<CatalogEntry>& markerCatalog();
std::vector<FaceRig::NricpLandmark> anchorsFromMarkers(const std::vector<Marker>& markers,const FaceRig::ArkitTemplate& tmpl);
std::vector<FaceRig::NricpLandmark> automaticAnchors(const FaceRig::ArkitTemplate& tmpl,
 const std::vector<std::array<float,3>>& templatePoints,const std::vector<char>& templateValid,
 const std::vector<std::array<float,3>>& userPoints,const std::vector<char>& userValid,
 double* residual=nullptr);
}
