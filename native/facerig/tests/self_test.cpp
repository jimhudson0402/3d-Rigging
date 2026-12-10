// Meaningful numerical tests adapted from the upstream FaceRig *_test.cpp files.
// QtMeshEditor MIT Copyright (c) 2012-2023 QtMeshEditor, plus adapter authors.
#include "FaceRig/ArkitTemplate.h"
#include "FaceRig/FaceRigger.h"
#include "FaceRig/FaceRigAlign.h"
#include "FaceRig/NonRigidICP.h"
#include "FaceRig/DeformationTransfer.h"
#include "adapter/Landmarks.h"
#include <nlohmann/json.hpp>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <stdexcept>
using Json=nlohmann::json;
namespace {
struct Grid{std::vector<float> V;std::vector<int> F;};
Grid grid(int n){Grid g;for(int y=0;y<n;y++)for(int x=0;x<n;x++){const float fx=2.f*x/(n-1)-1,fy=2.f*y/(n-1)-1;g.V.insert(g.V.end(),{fx,fy,.12f*std::sin(1.5f*x)*std::cos(1.5f*y)});}for(int y=0;y<n-1;y++)for(int x=0;x<n-1;x++){const int a=y*n+x,b=a+1,c=(y+1)*n+x,d=c+1;g.F.insert(g.F.end(),{a,b,c,b,d,c});}return g;}
void check(bool pass,const char* why){if(!pass)throw std::runtime_error(why);}
std::vector<float> bump(const Grid& g){std::vector<float> d(g.V.size(),0);for(std::size_t i=0;i<g.V.size();i+=3)d[i+2]=.15f*std::exp(-4*(g.V[i]*g.V[i]+g.V[i+1]*g.V[i+1]));return d;}
void u32(std::ofstream& f,std::uint32_t u){for(int k=0;k<4;k++)f.put(char((u>>(k*8))&255));}
void f32(std::ofstream& f,float v){std::uint32_t u;std::memcpy(&u,&v,4);u32(f,u);}
void writeTemplate(const std::filesystem::path& path,const Grid& g){
 std::ofstream f(path,std::ios::binary);f.write("QMFRT1\0\0",8);u32(f,std::uint32_t(g.V.size()/3));u32(f,std::uint32_t(g.F.size()/3));u32(f,2);for(float v:g.V)f32(f,v);for(int i:g.F)u32(f,std::uint32_t(i));
 const auto smile=bump(g);std::vector<float> jaw(g.V.size(),0);for(std::size_t i=0;i<g.V.size();i+=3)if(g.V[i+1]<0)jaw[i+2]=.2f*g.V[i+1];
 const std::pair<const char*,std::vector<float>> shapes[]={{"mouthSmileLeft",smile},{"jawOpen",jaw}};
 for(const auto& shape:shapes){char name[32]{};std::memcpy(name,shape.first,std::strlen(shape.first));f.write(name,32);for(float v:shape.second)f32(f,v);}
}
}
Json runSelfTests(){
 Json checks=Json::array();auto test=[&](const char* name,const std::function<void()>& run){try{run();checks.push_back({{"name",name},{"passed",true}});}catch(const std::exception& e){checks.push_back({{"name",name},{"passed",false},{"error",e.what()}});}};
 const auto temp=std::filesystem::temp_directory_path()/std::filesystem::path("qtmesh-native-core-"+std::to_string(std::chrono::steady_clock::now().time_since_epoch().count())+".bin");
 const Grid source=grid(12);writeTemplate(temp,source);FaceRig::ArkitTemplate tmpl;std::string error;
 test("QMFRT1 loader preserves named shapes and rejects truncation",[&]{check(tmpl.load(temp.u8string(),&error),error.c_str());check(tmpl.shapeCount()==2&&tmpl.vertexCount()==144,"unexpected parsed template");check(tmpl.shapes()[1].name=="jawOpen","ARKit shape name changed");auto bad=temp;bad+=".truncated";{std::ofstream f(bad,std::ios::binary);f.write("QMFRT1\0\0",8);}FaceRig::ArkitTemplate t;check(!t.load(bad.u8string()),"truncated template accepted");std::filesystem::remove(bad);});
 test("NRICP fits different topology with measured residual",[&]{const auto user=grid(16);const auto fit=FaceRig::fit(source.V,source.F,user.V,user.F);check(fit.ok,"fit failed");check(fit.fitted.size()==source.V.size(),"correspondence topology changed");check(fit.meanResidual/fit.diag<.05,"fit residual too high");for(float v:fit.fitted)check(std::isfinite(v),"nonfinite fit");});
 test("deformation transfer reproduces identity shape within original 15 percent tolerance",[&]{const auto g=grid(10);FaceRig::DeformationTransfer dt;check(dt.init(g.V,g.F,g.V),"transfer init failed");const auto delta=bump(g),out=dt.transfer(delta);check(delta.size()==out.size(),"transfer size mismatch");double num=0,den=0;for(std::size_t i=0;i<delta.size();i++){num+=(out[i]-delta[i])*(out[i]-delta[i]);den+=delta[i]*delta[i];}check(std::sqrt(num/den)<.15,"identity transfer relative RMS exceeds 15 percent");});
 test("Horn orientation resolves 180 degree yaw and scale",[&]{const std::vector<std::array<float,3>> a={{-1,0,0},{1,0,0},{0,1,.4f},{0,-1,.3f},{0,0,1}};auto b=a;for(auto& p:b)p={-2*p[0]+3,2*p[1]-1,-2*p[2]+5};const auto fit=FaceRig::alignPoints(a,b);check(fit.ok&&std::abs(fit.angleDeg-180)<.5,"yaw not recovered");check(std::abs(fit.scale-2)<.01&&fit.residual<1e-3,"similarity incorrect");});
 test("RBF reproduces anchor translation across the entire mesh",[&]{const auto g=grid(8);const int pick[]={0,7,32,56,63};std::vector<FaceRig::NricpLandmark> a;for(int i:pick)a.push_back({i,{g.V[i*3]+.3f,g.V[i*3+1]-.2f,g.V[i*3+2]+.1f}});const auto w=FaceRig::rbfWarpByAnchors(g.V,a);check(w.size()==g.V.size(),"RBF failed");for(std::size_t i=0;i<w.size();i+=3){check(std::abs(w[i]-g.V[i]-.3f)<.01,"RBF x mismatch");check(std::abs(w[i+1]-g.V[i+1]+.2f)<.01,"RBF y mismatch");check(std::abs(w[i+2]-g.V[i+2]-.1f)<.01,"RBF z mismatch");}});
 test("complete original pipeline resamples to user mesh and leaves excluded hood exactly fixed",[&]{auto user=grid(16);const auto headCount=user.V.size()/3;user.V.insert(user.V.end(),{0,3,1,.2f,3,1,0,3.2f,1});user.F.insert(user.F.end(),{int(headCount),int(headCount+1),int(headCount+2)});std::vector<char> mask(user.V.size()/3,1);mask[headCount]=mask[headCount+1]=mask[headCount+2]=0;const auto r=FaceRig::buildFaceRig(user.V,user.F,tmpl,{},mask);check(r.ok,r.error.c_str());check(r.shapes.size()==2,"shape count mismatch");check(r.fitMeanResidualPct<5,"fit mean too high");for(const auto& sh:r.shapes){check(sh.nonZeroVerts>0&&sh.maxDisp>0,"empty transfer");check(sh.userDeltas.size()==user.V.size(),"resample vertex count wrong");for(std::size_t i=headCount*3;i<sh.userDeltas.size();i++)check(sh.userDeltas[i]==0,"excluded geometry moved");}
  double mass[2]={},sum[2]={};for(int s=0;s<2;s++)for(std::size_t i=0;i<headCount;i++){const auto& d=r.shapes[s].userDeltas;const double w=std::hypot(d[i*3],d[i*3+1],d[i*3+2]);mass[s]+=w*user.V[i*3+1];sum[s]+=w;}check(mass[1]/sum[1]<mass[0]/sum[0],"jaw displacement not concentrated below smile");});
 test("core progress cancellation exits before applying any morph",[&]{int calls=0;const auto r=FaceRig::buildFaceRig(source.V,source.F,tmpl,{}, {}, {},[&](int,int,const char*){calls++;return false;});check(!r.ok&&r.error=="cancelled"&&calls>0,"cancellation not honored");});
 test("automatic anchors use original nearest vertex and rotation-aware quality gate",[&]{std::vector<std::array<float,3>> t,u;for(std::size_t i=0;i<source.V.size()/3;i+=4){t.push_back({source.V[i*3],source.V[i*3+1],source.V[i*3+2]});u.push_back({-source.V[i*3]+1,source.V[i*3+1]+2,-source.V[i*3+2]+3});}std::vector<char> valid(t.size(),1);double residual=0;const auto a=NativeFace::automaticAnchors(tmpl,t,valid,u,valid,&residual);check(a.size()==t.size()&&residual<1e-4,"valid rotated anchors rejected");std::fill(valid.begin(),valid.end(),0);check(NativeFace::automaticAnchors(tmpl,t,valid,u,valid).empty(),"invalid detector points accepted");});
 std::error_code ignored;std::filesystem::remove(temp,ignored);bool passed=true;for(const auto& c:checks)passed=passed&&c.at("passed").get<bool>();return {{"passed",passed},{"testCount",checks.size()},{"checks",checks},{"sourceCommit","c27032eb4378b50ea73c05b290a6b3ef34dab2ac"}};
}
