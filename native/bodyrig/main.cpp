// Transport for the original QtMeshEditor 3.77.0 GeodesicVoxel/SkinWeightsPost.
// Only data adaptation and validation live here; numerical source is vendored.
#include "GeodesicVoxelBind.h"
#include "SkinWeightsPost.h"
#include <nlohmann/json.hpp>
#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>
using Json=nlohmann::json;
void localiseSkinTokens(std::vector<SkinWeights::VertexWeights>&,const std::vector<SkinWeights::VertexWeights>&,const std::vector<std::vector<int>>&);
namespace {
Json engine(){return {{"name","QtMeshEditor BodyRig"},{"tag","3.77.0"},{"commit","c27032eb4378b50ea73c05b290a6b3ef34dab2ac"},{"algorithm","GeodesicVoxelBind + original fallback + SkinWeightsPost"}};}
void require(bool condition,const char* message){if(!condition)throw std::runtime_error(message);}
int integer(const Json& value,const char* message){require(value.is_number_integer(),message);const auto n=value.get<std::int64_t>();require(n>=std::numeric_limits<int>::min()&&n<=std::numeric_limits<int>::max(),message);return int(n);}
double number(const Json& value,const char* message){require(value.is_number(),message);const double n=value.get<double>();require(std::isfinite(n),message);return n;}
void progress(int done,const char* phase){std::cerr<<Json({{"progress",{{"done",done},{"total",3},{"phase",phase}}}}).dump()<<'\n'<<std::flush;}
Json process(const Json& request){
 require(request.is_object(),"Ожидается объект запроса авторига тела.");
 const auto& inputPositions=request.at("positions");require(inputPositions.is_array()&&inputPositions.size()>=3&&inputPositions.size()%3==0,"Ожидается массив координат xyz.");
 const std::size_t count=inputPositions.size()/3;require(count<=5000000,"Модель превышает предел в пять миллионов вершин.");
 std::vector<float> positions;positions.reserve(inputPositions.size());
 for(const auto& item:inputPositions){const double v=number(item,"Модель содержит некорректную координату.");require(std::abs(v)<=std::numeric_limits<float>::max(),"Координата превышает точность модели.");positions.push_back(float(v));}
 const auto& inputIndices=request.at("indices");require(inputIndices.is_array()&&inputIndices.size()%3==0,"Ожидается полный список треугольников.");
 std::vector<std::uint32_t> indices;indices.reserve(inputIndices.size());
 for(const auto& item:inputIndices){const int v=integer(item,"Некорректный индекс треугольника.");require(v>=0&&std::size_t(v)<count,"Индекс треугольника выходит за пределы модели.");indices.push_back(std::uint32_t(v));}
 const auto& joints=request.at("joints");const auto& points=joints.at("positions");const auto& names=joints.at("names");const auto& inputParents=joints.at("parents");
 require(points.is_array()&&!points.empty()&&points.size()<=65535,"Ожидается скелет из 1–65535 костей.");const std::size_t boneCount=points.size();
 require(names.is_array()&&names.size()==boneCount&&inputParents.is_array()&&inputParents.size()==boneCount,"Имена, родители и позиции костей должны совпадать по размеру.");
 std::vector<int> parents;std::vector<std::array<double,3>> heads;std::vector<std::vector<std::size_t>> children(boneCount);
 for(std::size_t b=0;b<boneCount;b++){
  require(names[b].is_string(),"Имя кости должно быть строкой.");require(points[b].is_array()&&points[b].size()==3,"Позиция кости должна содержать три координаты.");
  heads.push_back({number(points[b][0],"Некорректная позиция кости."),number(points[b][1],"Некорректная позиция кости."),number(points[b][2],"Некорректная позиция кости.")});
  const int p=integer(inputParents[b],"Родитель кости должен быть целым числом.");require(p>=-1&&p<int(boneCount)&&p!=int(b),"Некорректный родитель кости.");parents.push_back(p);if(p>=0)children[std::size_t(p)].push_back(b);
 }
 // Detect cycles even when imported palette order is not depth-first.
 std::vector<unsigned char> visited(boneCount,0);
 for(std::size_t b=0;b<boneCount;b++){int v=int(b);std::vector<int> path;while(v>=0&&visited[std::size_t(v)]==0){visited[std::size_t(v)]=1;path.push_back(v);v=parents[std::size_t(v)];}require(v<0||visited[std::size_t(v)]!=1,"Скелет содержит цикл родительских связей.");for(int entry:path)visited[std::size_t(entry)]=2;}
 std::vector<SkinWeights::BoneSegment> segments;segments.reserve(boneCount);
 for(std::size_t b=0;b<boneCount;b++){auto tail=heads[b];if(!children[b].empty()){tail={0,0,0};for(auto child:children[b])for(int axis=0;axis<3;axis++)tail[axis]+=heads[child][axis]/double(children[b].size());}segments.push_back({heads[b][0],heads[b][1],heads[b][2],tail[0],tail[1],tail[2]});}
 SkinWeightsOptions opts;const Json options=request.value("options",Json::object());require(options.is_object(),"Параметры привязки должны быть объектом.");
 if(options.contains("voxelResolution"))opts.voxelResolution=integer(options.at("voxelResolution"),"Некорректное разрешение вокселей.");
 if(options.contains("smoothIterations"))opts.smoothIterations=integer(options.at("smoothIterations"),"Некорректное число сглаживаний.");
 if(options.contains("maxInfluencesPerVertex"))opts.maxInfluencesPerVertex=integer(options.at("maxInfluencesPerVertex"),"Некорректное число влияний.");
 if(options.contains("falloff"))opts.falloff=number(options.at("falloff"),"Некорректная степень спада веса.");
 if(options.contains("maxInfluenceDistance"))opts.maxInfluenceDistance=number(options.at("maxInfluenceDistance"),"Некорректная дальность влияния.");
 require(opts.voxelResolution>=8&&opts.voxelResolution<=256,"Разрешение вокселей должно быть от 8 до 256.");
 require(opts.smoothIterations>=0&&opts.smoothIterations<=100,"Число сглаживаний должно быть от 0 до 100.");
 require(opts.maxInfluencesPerVertex>=1&&opts.maxInfluencesPerVertex<=4,"Для экспорта GLB поддерживаются 1–4 влияния на вершину.");
 require(opts.falloff>=.5&&opts.falloff<=16&&opts.maxInfluenceDistance>=0,"Некорректные параметры спада или дальности влияния.");
 std::vector<SkinWeights::VertexWeights> mlWeights;const bool hasMl=request.contains("skinTokensWeights");
 if(hasMl){
  const auto& input=request.at("skinTokensWeights");require(input.is_array()&&input.size()==count,"Число весов SkinTokens не совпадает с моделью.");mlWeights.resize(count);
  for(std::size_t v=0;v<count;v++){const auto& source=input[v];auto& row=mlWeights[v];row.count=integer(source.at("count"),"Некорректное число весов SkinTokens.");require(row.count>0&&row.count<=8,"SkinTokens должен вернуть 1–8 влияний.");const auto& ids=source.at("jointIndices");const auto& ws=source.at("weights");require(ids.is_array()&&ws.is_array()&&ids.size()>=std::size_t(row.count)&&ws.size()>=std::size_t(row.count),"Неполная строка весов SkinTokens.");double sum=0;for(int k=0;k<row.count;k++){row.boneIndices[k]=integer(ids[k],"Некорректный индекс SkinTokens.");row.weights[k]=number(ws[k],"Некорректный вес SkinTokens.");require(row.boneIndices[k]>=0&&std::size_t(row.boneIndices[k])<boneCount&&row.weights[k]>=0,"SkinTokens вернул вес вне допустимых границ.");sum+=row.weights[k];}require(std::isfinite(sum)&&sum>0,"SkinTokens вернул пустой набор влияний.");}
 }
 progress(0,"Подготовка исходной привязки QtMeshEditor");
 std::vector<SkinWeights::VertexWeights> weights;std::vector<std::vector<int>> allowed;
 const auto result=GeodesicVoxelBind::compute(positions.data(),int(count),indices.data(),indices.size(),segments,opts,weights,&allowed);
 std::string algorithm="geodesic-voxel",fallbackReason;std::size_t filled=0;
 if(hasMl){
  algorithm="skintokens";auto gvb=std::move(weights);weights=std::move(mlWeights);
  // Preserve actual upstream behavior: if the volume field cannot be built,
  // retain ML rows and report localisation failure; never invent geo weights.
  if(result.ok&&allowed.size()==count)localiseSkinTokens(weights,gvb,allowed);
  else allowed.clear();
 }else if(!result.ok){
  // Original SkinWeights algorithm-aware overload: only a valid numerical
  // no-volume/no-seed failure falls back. Invalid requests were rejected above.
  algorithm="inverse-distance";fallbackReason=result.error;allowed.clear();
  require(SkinWeights::computeWeights(positions.data(),int(count),segments,opts,weights),"Исходный алгоритм не смог вычислить веса.");
 }else if(result.verticesWithoutGeodesicWeights>0){
  std::vector<SkinWeights::VertexWeights> inverse;require(SkinWeights::computeWeights(positions.data(),int(count),segments,opts,inverse),"Не удалось привязать отделённые части модели.");
  for(std::size_t v=0;v<count;v++)if(weights[v].count==0){weights[v]=inverse[v];filled++;}
 }
 progress(1,"Сглаживание и объединение швов");
 if(opts.smoothIterations>0&&!indices.empty()){const auto adjacency=SkinWeightsPost::buildAdjacency(int(count),indices.data(),indices.size());SkinWeightsPost::laplacianSmooth(weights,adjacency,opts.smoothIterations,{});}
 const int unified=SkinWeightsPost::unifyCoLocated(weights,positions,0.0f,{});
 SkinWeightsPost::pruneAndRenormalize(weights,opts.maxInfluencesPerVertex);
 const double bleed=allowed.empty()?-1:SkinWeightsPost::bleedFraction(weights,allowed);
 std::vector<std::uint16_t> flatIndices(count*4,0);std::vector<float> flatWeights(count*4,0);
 require(weights.size()==count,"Число рассчитанных весов не совпадает с моделью.");
 for(std::size_t v=0;v<count;v++){const auto& row=weights[v];require(row.count>0&&row.count<=4,"Алгоритм вернул некорректное число влияний.");double sum=0;for(int k=0;k<row.count;k++){require(row.boneIndices[k]>=0&&std::size_t(row.boneIndices[k])<boneCount&&std::isfinite(row.weights[k])&&row.weights[k]>=0,"Алгоритм вернул некорректный вес.");flatIndices[v*4+std::size_t(k)]=std::uint16_t(row.boneIndices[k]);flatWeights[v*4+std::size_t(k)]=float(row.weights[k]);sum+=row.weights[k];}require(std::abs(sum-1)<1e-5,"Сумма рассчитанных весов отличается от единицы.");}
 progress(3,"Веса тела рассчитаны");
 return {{"ok",true},{"engine",engine()},{"rig",joints},{"indices",flatIndices},{"weights",flatWeights},{"algorithmUsed",algorithm},{"fallbackReason",fallbackReason},{"metrics",{{"grid",{result.gridX,result.gridY,result.gridZ}},{"surfaceVoxels",result.surfaceVoxels},{"interiorVoxels",result.interiorVoxels},{"bonesWithoutSeeds",result.bonesWithoutSeeds},{"verticesWithoutGeodesicWeights",result.verticesWithoutGeodesicWeights},{"inverseDistanceFilledVertices",filled},{"localisationApplied",hasMl&&result.ok&&allowed.size()==count},{"localisationFailureReason",hasMl&&!result.ok?result.error:std::string()},{"seamVerticesUnified",unified},{"bleedFraction",bleed}}}};
}
}
int main(int argc,char** argv){
 try{if(argc==2&&std::string(argv[1])=="--version"){std::cout<<engine().dump()<<'\n';return 0;}require(argc==1,"Неизвестный параметр запуска авторига тела.");Json request;std::cin>>request;std::cout<<process(request).dump()<<'\n';return 0;}
 catch(const std::exception& e){std::cout<<Json({{"ok",false},{"code","bodyrig_failed"},{"error",std::string("Не удалось рассчитать привязку тела: ")+e.what()},{"engine",engine()}}).dump()<<'\n';return 1;}
}
