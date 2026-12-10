// IO-only adaptation of QtMeshEditor 3.77.0 ArkitTemplate::load.
// Copyright (c) 2012-2023 QtMeshEditor. MIT, see ../vendor/QtMeshEditor/License.
// The QMFRT1 format, bounds checks, finite-coordinate checks and transactional
// assignment are retained. Qt QFile/QString/QtEndian are replaced by C++17 IO.
// Network/model discovery is intentionally owned by the application, not core.
#include "FaceRig/ArkitTemplate.h"
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <limits>

namespace FaceRig {
namespace {
std::uint32_t readU32(const char*& p) {
 const auto* u=reinterpret_cast<const unsigned char*>(p);p+=4;
 return std::uint32_t(u[0])|(std::uint32_t(u[1])<<8)|(std::uint32_t(u[2])<<16)|(std::uint32_t(u[3])<<24);
}
std::int32_t readI32(const char*& p){const auto u=readU32(p);std::int32_t v;std::memcpy(&v,&u,4);return v;}
float readF32(const char*& p){const auto u=readU32(p);float v;std::memcpy(&v,&u,4);return v;}
}
QStringList ArkitTemplate::shapeNames() const {QStringList result;for(const auto& s:m_shapes)result.push_back(s.name);return result;}
bool ArkitTemplate::load(const QString& path, QString* error) {
 auto fail=[&](const std::string& msg){if(error)*error=msg;return false;};
 std::ifstream input(std::filesystem::u8path(path),std::ios::binary);
 if(!input)return fail("cannot open template");
 const std::string blob((std::istreambuf_iterator<char>(input)),std::istreambuf_iterator<char>());
 if(blob.size()<20)return fail("template too small / truncated");
 if(std::memcmp(blob.data(),"QMFRT1\0\0",8)!=0)return fail("bad magic (not an arkit_template.bin)");
 const char* p=blob.data()+8;const int V=readI32(p),F=readI32(p),S=readI32(p);
 if(V<=0||F<=0||S<=0||V>5000000||S>128)return fail("implausible template header");
 const std::uint64_t needed=20+std::uint64_t(V)*12+std::uint64_t(F)*12+std::uint64_t(S)*(32+std::uint64_t(V)*12);
 if(blob.size()<needed)return fail("template truncated");
 std::vector<float> neutral(std::size_t(V)*3,0.f);for(float& v:neutral){v=readF32(p);if(!std::isfinite(v))return fail("non-finite neutral position");}
 std::vector<int> faces(std::size_t(F)*3,0);for(int& f:faces){f=readI32(p);if(f<0||f>=V)return fail("face index out of range");}
 std::vector<ArkitShape> shapes;shapes.reserve(S);
 for(int s=0;s<S;s++){
  const char* zero=static_cast<const char*>(std::memchr(p,0,32));ArkitShape shape;shape.name.assign(p,zero?std::size_t(zero-p):32);p+=32;
  shape.deltas.resize(std::size_t(V)*3);for(float& d:shape.deltas){d=readF32(p);if(!std::isfinite(d))return fail("non-finite shape delta");}shapes.push_back(std::move(shape));
 }
 m_vertexCount=V;m_faceCount=F;m_neutral=std::move(neutral);m_faces=std::move(faces);m_shapes=std::move(shapes);return true;
}
// These upstream convenience functions are not used by the standalone helper.
// Defining them without a network fallback prevents accidental implicit fetches.
QString ArkitTemplate::modelPath(){return {};}
bool ArkitTemplate::present(){return false;}
QString ArkitTemplate::ensureModelBlocking(){return {};}
}
