// Standalone transport adapter for the QtMeshEditor 3.77.0 core; see ADAPTATIONS.json.
#include "FaceRig/ArkitTemplate.h"
#include "FaceRig/FaceRigger.h"
#include "adapter/Landmarks.h"
#ifdef FACERIG_DIRECT_SOLVER
#include "adapter/SparseSolveDirect.h"
#endif
#include <nlohmann/json.hpp>
#include <algorithm>
#include <cmath>
#include <filesystem>
#include <iostream>
#include <iterator>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>
using Json=nlohmann::json;
Json runSelfTests();
namespace {
constexpr const char* kCommit="c27032eb4378b50ea73c05b290a6b3ef34dab2ac";
Json engine(){
 Json solver={{"scope","deformation-transfer normal equations"},{"maxReferenceIterations",12000},{"relativeNormalTolerance",1e-9},{"regularization",false}};
#ifdef FACERIG_DIRECT_SOLVER
 solver["backend"]="Eigen::SimplicialLDLT";solver["library"]="Eigen 3.4.0";solver["cachedFactorization"]=true;solver["referenceFallback"]="QtMeshEditor Jacobi-preconditioned CG";solver["sameConstraints"]=true;solver["bitIdenticalToReference"]=false;
 const auto stats=FaceRig::directSolverStats();solver["factorizations"]=stats.factorizations;solver["directSolves"]=stats.directSolves;solver["referenceFallbacks"]=stats.referenceFallbacks;solver["zeroColumns"]=stats.zeroColumns;solver["maximumRelativeNormalResidual"]=stats.maximumRelativeNormalResidual;
#else
 solver["backend"]="QtMeshEditor Jacobi-preconditioned CG";solver["cachedFactorization"]=false;solver["sourceVerbatim"]=true;
#endif
 Json nricp={{"sourceVerbatim",true},{"affineWarmStartCorrection",false},{"stiffnessLevels",6},{"iterationsPerLevel",3},{"cgIterations",400},{"cgTolerance",1e-6},{"sameObjectiveAndSchedule",true}};
#ifdef FACERIG_NRICP_WARMSTART_FIXED
 nricp["sourceVerbatim"]=false;nricp["affineWarmStartCorrection"]=true;nricp["patch"]="0001-nricp-affine-warm-start.patch";
#endif
 return {{"name","QtMeshEditor FaceRig"},{"tag","3.77.0"},{"commit",kCommit},{"algorithm","NRICP + deformation transfer + RBF + Horn orientation"},{"solver",solver},{"nricp",nricp}};
}
void require(bool condition,const char* message){if(!condition)throw std::runtime_error(message);}
std::array<float,3> point(const Json& j){require(j.is_array()&&j.size()==3,"Ожидается точка из трёх координат.");auto p=j.get<std::array<float,3>>();for(float v:p)require(std::isfinite(v),"Ориентир содержит некорректную координату.");return p;}
std::vector<std::array<float,3>> points(const Json& j){require(j.is_array(),"Ожидается массив точек.");std::vector<std::array<float,3>> result;for(const auto& v:j)result.push_back(point(v));return result;}
std::vector<char> validity(const Json& j,std::size_t n){require(j.is_array()&&j.size()==n,"Число признаков достоверности не совпадает с точками.");std::vector<char> r;for(const auto& v:j){if(v.is_boolean())r.push_back(v.get<bool>()?1:0);else r.push_back(v.get<double>()!=0?1:0);}return r;}
Json anchorsJson(const std::vector<FaceRig::NricpLandmark>& anchors){Json out=Json::array();for(const auto& a:anchors)out.push_back({{"templateVertex",a.tmplVertex},{"userPos",a.target}});return out;}
std::vector<NativeFace::Marker> readMarkers(const Json& j,const FaceRig::ArkitTemplate& tmpl){
 require(j.is_array(),"Ожидается массив ручных ориентиров.");std::vector<NativeFace::Marker> out;
 for(const auto& m:j){NativeFace::Marker x;x.mediapipeIndex=m.at("mediapipeIndex").get<int>();x.tmplVertex=m.at("templateVertex").get<int>();x.userPos=point(m.at("userPos"));x.placed=m.value("placed",true);require(x.tmplVertex>=0&&x.tmplVertex<tmpl.vertexCount(),"Индекс ориентира выходит за пределы шаблона.");out.push_back(x);}return out;
}
Json templateInfo(const FaceRig::ArkitTemplate& tmpl){
 Json markers=Json::array();if(tmpl.vertexCount()==26719)for(const auto& item:NativeFace::markerCatalog()){const std::size_t p=std::size_t(item.tmplVertex)*3;markers.push_back({{"name",item.name},{"mediapipeIndex",item.mediapipeIndex},{"templateVertex",item.tmplVertex},{"userPos",{tmpl.neutral()[p],tmpl.neutral()[p+1],tmpl.neutral()[p+2]}}});}
 return {{"ok",true},{"engine",engine()},{"positions",tmpl.neutral()},{"indices",tmpl.faces()},{"shapeNames",tmpl.shapeNames()},{"templateAnchors",markers},{"vertexCount",tmpl.vertexCount()},{"shapeCount",tmpl.shapeCount()}};
}
Json process(const Json& request,const FaceRig::ArkitTemplate& tmpl){
 const auto operation=request.value("operation",std::string("rig"));
 if(operation=="template")return templateInfo(tmpl);
 if(operation=="markers")return {{"ok",true},{"engine",engine()},{"landmarks",anchorsJson(NativeFace::anchorsFromMarkers(readMarkers(request.at("markers"),tmpl),tmpl))}};
 if(operation=="anchors"){
  const auto tp=points(request.at("templatePoints")),up=points(request.at("userPoints"));
  const auto tv=validity(request.at("templateValid"),tp.size()),uv=validity(request.at("userValid"),up.size());
  double residual=1e9;const auto anchors=NativeFace::automaticAnchors(tmpl,tp,tv,up,uv,&residual);
  return {{"ok",true},{"engine",engine()},{"landmarks",anchorsJson(anchors)},{"residual",residual},{"accepted",!anchors.empty()}};
 }
 require(operation=="rig","Неизвестная операция лицевого авторига.");
 const auto positions=request.at("positions").get<std::vector<float>>();
 const auto indices=request.at("indices").get<std::vector<int>>();
 const auto weights=request.at("mask").get<std::vector<float>>();
 require(positions.size()>=9&&positions.size()%3==0,"Недостаточно корректных вершин модели.");
 require(positions.size()/3<=5000000,"Модель превышает предел в пять миллионов вершин.");
 require(indices.size()>=3&&indices.size()%3==0,"Ожидаются треугольники модели.");
 for(float v:positions)require(std::isfinite(v),"Модель содержит некорректные координаты.");
 const auto count=positions.size()/3;require(weights.size()==count,"Маска лица не совпадает с вершинами модели.");
 std::vector<char> mask(count,0);std::size_t included=0;
 for(std::size_t i=0;i<count;i++){require(std::isfinite(weights[i])&&weights[i]>=0&&weights[i]<=1,"Маска лица должна содержать значения от нуля до единицы.");if(weights[i]>0){mask[i]=1;included++;}}
 for(int i:indices)require(i>=0&&std::size_t(i)<count,"Индекс треугольника выходит за пределы модели.");
 require(included>=3,"Выделите область лица минимум из трёх вершин.");
 bool surface=false;
 for(std::size_t i=0;i<indices.size();i+=3){const auto a=std::size_t(indices[i]),b=std::size_t(indices[i+1]),c=std::size_t(indices[i+2]);if(!mask[a]||!mask[b]||!mask[c])continue;
  const double ux=positions[b*3]-positions[a*3],uy=positions[b*3+1]-positions[a*3+1],uz=positions[b*3+2]-positions[a*3+2];
  const double vx=positions[c*3]-positions[a*3],vy=positions[c*3+1]-positions[a*3+1],vz=positions[c*3+2]-positions[a*3+2];
  if(std::hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx)>0){surface=true;break;}}
 require(surface,"В выделенной области нет целого невырожденного треугольника. Увеличьте область лица.");
 // This guard is deliberately BEFORE the unmodified core: upstream otherwise
 // silently fits the entire mesh when an explicit mask has no usable surface.
 std::vector<FaceRig::NricpLandmark> anchors;
 if(request.contains("markers"))anchors=NativeFace::anchorsFromMarkers(readMarkers(request.at("markers"),tmpl),tmpl);
 else if(request.contains("landmarks"))for(const auto& a:request.at("landmarks")){const int index=a.at("templateVertex").get<int>();require(index>=0&&index<tmpl.vertexCount(),"Индекс ориентира выходит за пределы шаблона.");anchors.push_back({index,point(a.at("userPos"))});}
 FaceRig::FaceRigOptions options;const Json opts=request.value("options",Json::object());
 options.amplitude=opts.value("amplitude",1.0);options.maxShapes=opts.value("maxShapes",0);options.maxFitResidualPct=opts.value("maxFitResidualPct",8.0);options.deltaEpsPct=opts.value("deltaEpsPct",.02);
 require(std::isfinite(options.amplitude)&&std::isfinite(options.maxFitResidualPct)&&std::isfinite(options.deltaEpsPct),"Параметры расчёта должны быть конечными числами.");
 require(options.maxShapes>=0&&options.maxFitResidualPct>0&&options.deltaEpsPct>=0,"Некорректные параметры расчёта.");
 if(opts.contains("faceDirHint"))options.faceDirHint=point(opts.at("faceDirHint"));
 std::set<std::string> requested;
 if(opts.contains("names")){for(const auto& name:opts.at("names"))requested.insert(name.get<std::string>());require(!requested.empty(),"Выберите выражения для пересчёта.");
  const int maximum=options.maxShapes>0?std::min(options.maxShapes,tmpl.shapeCount()):tmpl.shapeCount();
  for(const auto& name:requested){bool found=false;for(int i=0;i<maximum;i++)if(tmpl.shapes()[std::size_t(i)].name==name)found=true;require(found,"Выбранное выражение отсутствует в расчётном наборе шаблона.");}}
 const auto progress=[](int done,int total,const char* phase){std::cerr<<Json({{"progress",{{"done",done},{"total",total},{"phase",phase}}}}).dump()<<'\n'<<std::flush;return true;};
 // The source core reports its first fitting update only after a complete
 // stiffness level. Report this worker's validated start before that possibly
 // long computation so the UI can show progress and cancel immediately.
 // done=0 denotes startup, not a completed numerical iteration.
 const int shapeTotal=options.maxShapes>0?std::min(options.maxShapes,tmpl.shapeCount()):tmpl.shapeCount();
 progress(0,int(FaceRig::NricpOptions{}.stiffness.size())+shapeTotal,"Fitting face template…");
 const auto result=FaceRig::buildFaceRig(positions,indices,tmpl,options,mask,anchors,progress);
 if(!result.ok){
  Json failure={{"ok",false},{"code","fit_failed"},{"error","Исходный алгоритм QtMeshEditor не смог привязать лицевой шаблон."},{"detail",result.error},{"engine",engine()}};
  // Upstream fields default to zero before fitting; do not report those as
  // measured residuals. This exact error is emitted only after the fit gate.
  const bool gateFailure=result.error.rfind("mesh does not fit the human face template (mean residual ",0)==0;
  failure["fitMetricsAvailable"]=gateFailure;
  if(gateFailure)failure["metrics"]={{"fitMeanResidualPct",result.fitMeanResidualPct},{"fitMaxResidualPct",result.fitMaxResidualPct},{"maxFitResidualPct",options.maxFitResidualPct},{"maxMeanResidualPct",options.maxFitResidualPct*.25},{"threshold",options.maxFitResidualPct},{"stage","fit-quality-gate"}};
  return failure;
 }
 Json shapes=Json::array();for(const auto& shape:result.shapes){if(!requested.empty()&&!requested.count(shape.name))continue;
  require(shape.userDeltas.size()==positions.size(),"Размер рассчитанного выражения не совпадает с моделью.");
  for(std::size_t i=0;i<count;i++)for(int k=0;k<3;k++){const auto v=shape.userDeltas[i*3+std::size_t(k)];require(std::isfinite(v),"Алгоритм вернул некорректную деформацию.");require(mask[i]||v==0.f,"Алгоритм затронул вершины вне выделенной области.");}
  shapes.push_back({{"name",shape.name},{"deltas",shape.userDeltas},{"nonZeroVerts",shape.nonZeroVerts},{"maxDisp",shape.maxDisp}});}
 return {{"ok",true},{"engine",engine()},{"shapes",shapes},{"metrics",{{"fitMeanResidualPct",result.fitMeanResidualPct},{"fitMaxResidualPct",result.fitMaxResidualPct},{"orientationSource",result.orientationSource},{"orientationAngleDeg",result.orientationAngleDeg},{"userVertexCount",result.userVertexCount},{"templateVertexCount",tmpl.vertexCount()},{"templateShapeCount",tmpl.shapeCount()},{"selectedVertices",included},{"anchorCount",anchors.size()}}}};
}
int run(const std::vector<std::string>& args){
 try{
  if(std::find(args.begin(),args.end(),"--version")!=args.end()){std::cout<<engine().dump()<<'\n';return 0;}
  if(std::find(args.begin(),args.end(),"--self-test")!=args.end()){const auto report=runSelfTests();std::cout<<report.dump()<<'\n';return report.at("passed").get<bool>()?0:1;}
  std::string file;bool info=false;
  for(std::size_t i=1;i<args.size();i++){if(args[i]=="--template"&&i+1<args.size())file=args[++i];else if(args[i]=="--template-info")info=true;else throw std::runtime_error("Неизвестный параметр запуска лицевого авторига.");}
  require(!file.empty(),"Не указан файл оригинального шаблона ARKit.");
  FaceRig::ArkitTemplate tmpl;std::string error;
  if(!tmpl.load(file,&error)){std::cout<<Json({{"ok",false},{"code","template_load_failed"},{"error","Не удалось загрузить оригинальный шаблон ARKit."},{"detail",error},{"engine",engine()}}).dump()<<'\n';return 1;}
  if(info){std::cout<<templateInfo(tmpl).dump()<<'\n';return 0;}
  const auto request=Json::parse(std::istreambuf_iterator<char>(std::cin),std::istreambuf_iterator<char>());
  const auto response=process(request,tmpl);std::cout<<response.dump()<<'\n';return response.at("ok").get<bool>()?0:1;
 }catch(const std::exception& e){std::cout<<Json({{"ok",false},{"code","invalid_request"},{"error","Не удалось выполнить запрос лицевого авторига."},{"detail",e.what()},{"engine",engine()}}).dump()<<'\n';return 1;}
}
}
#ifdef _WIN32
int wmain(int argc,wchar_t** argv){std::ios::sync_with_stdio(false);std::vector<std::string> args;for(int i=0;i<argc;i++)args.push_back(std::filesystem::path(argv[i]).u8string());return run(args);}
#else
int main(int argc,char** argv){std::ios::sync_with_stdio(false);return run(std::vector<std::string>(argv,argv+argc));}
#endif
