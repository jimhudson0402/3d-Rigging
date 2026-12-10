// Actual ICT template identity test for deformation transfer itself, before
// NRICP and nearest-surface resampling can change corresponding vertex identity.
#include "FaceRig/ArkitTemplate.h"
#include "FaceRig/DeformationTransfer.h"
#ifndef FACERIG_REFERENCE_TRANSFER_TEST
#include "adapter/SparseSolveDirect.h"
#endif
#include <nlohmann/json.hpp>
#include <algorithm>
#include <cmath>
#include <iostream>
#include <stdexcept>
int main(int argc,char** argv){
 using Json=nlohmann::json;
 try{
  if(argc<2||argc>3)throw std::runtime_error("Usage: qtmesh-facerig-transfer-test arkit_template.bin [shapeName]");
  FaceRig::ArkitTemplate tmpl;std::string error;if(!tmpl.load(argv[1],&error))throw std::runtime_error(error);
  FaceRig::DeformationTransfer transfer;if(!transfer.init(tmpl.neutral(),tmpl.faces(),tmpl.neutral()))throw std::runtime_error("Cannot initialize identity transfer");
  Json shapes=Json::array();double worst=0;
  for(const auto& shape:tmpl.shapes()){
   if(argc==3&&shape.name!=argv[2])continue;
   const auto result=transfer.transfer(shape.deltas);if(result.size()!=shape.deltas.size())throw std::runtime_error("Invalid transfer output");
   double difference=0,power=0,maxAbsolute=0;
   for(size_t i=0;i<result.size();++i){const double d=double(result[i])-shape.deltas[i];difference+=d*d;power+=double(shape.deltas[i])*shape.deltas[i];maxAbsolute=std::max(maxAbsolute,std::abs(d));}
   const double relative=std::sqrt(difference/std::max(power,1e-30));worst=std::max(worst,relative);shapes.push_back({{"name",shape.name},{"relativeRmsError",relative},{"maximumAbsoluteError",maxAbsolute}});
  }
  bool passed=worst<0.001&&!shapes.empty();
  Json report={{"passed",passed},{"scope","Exact real-template deformation transfer before NRICP/resampling"},{"shapeCount",shapes.size()},{"worstRelativeRmsError",worst},{"shapes",shapes}};
#ifndef FACERIG_REFERENCE_TRANSFER_TEST
  const auto stats=FaceRig::directSolverStats();
  passed=passed&&stats.referenceFallbacks==0&&stats.factorizations==1&&stats.maximumRelativeNormalResidual<=1e-9;
  report["passed"]=passed;report["factorizations"]=stats.factorizations;report["directSolves"]=stats.directSolves;report["referenceFallbacks"]=stats.referenceFallbacks;report["maximumRelativeNormalResidual"]=stats.maximumRelativeNormalResidual;report["solver"]="Eigen::SimplicialLDLT";
#else
  report["solver"]="originalCG";
#endif
  std::cout<<report.dump()<<'\n';return passed?0:1;
 }catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}
}
