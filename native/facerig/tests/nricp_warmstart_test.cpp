// Regression for the QtMeshEditor 3.77.0 affine warm-start defect.
// This checks vertex correspondence, not merely distance to the same surface:
// a surface fit can have a tiny residual while sliding an eyelid elsewhere.
#include "FaceRig/NonRigidICP.h"
#include <nlohmann/json.hpp>
#include <algorithm>
#include <cmath>
#include <iostream>
#include <vector>
using Json=nlohmann::json;
struct Mesh {std::vector<float> positions; std::vector<int> indices;};
Mesh surface(int n){Mesh m;for(int y=0;y<n;y++)for(int x=0;x<n;x++){const double a=2.*x/(n-1)-1,b=2.*y/(n-1)-1;m.positions.insert(m.positions.end(),{float(a+2.3),float(b+.8),float(.15*std::sin(a*2.7)*std::cos(b*1.3)+1.4)});}for(int y=0;y<n-1;y++)for(int x=0;x<n-1;x++){const int a=y*n+x,b=a+1,c=a+n,d=c+1;m.indices.insert(m.indices.end(),{a,b,c,b,d,c});}return m;}
int main(){Json report={{"passed",true},{"checks",Json::array()},{"sourceCommit","c27032eb4378b50ea73c05b290a6b3ef34dab2ac"},{"adaptation","NRICP affine translation warm start X-vhat"}};for(int n:{8,18,32}){const auto m=surface(n);const auto fit=FaceRig::fit(m.positions,m.indices,m.positions,m.indices);double sum=0,maximum=0;bool finite=fit.fitted.size()==m.positions.size();if(finite)for(std::size_t i=0;i<m.positions.size();i+=3){double d=0;for(int a=0;a<3;a++)d+=std::pow(double(fit.fitted[i+a])-m.positions[i+a],2);finite=finite&&std::isfinite(d);sum+=d;maximum=std::max(maximum,std::sqrt(d));}const double rms=std::sqrt(sum/(m.positions.size()/3));const bool passed=fit.ok&&finite&&maximum<1e-7;report["checks"].push_back({{"name","identity remains pointwise fixed on translated curved grid"},{"vertices",n*n},{"passed",passed},{"pointwiseRms",rms},{"pointwiseMaximum",maximum},{"surfaceMeanResidual",fit.meanResidual},{"schedule","original 6 levels x 3 iterations, 400 CG iterations, tolerance 1e-6"}});if(!passed)report["passed"]=false;}report["testCount"]=report["checks"].size();std::cout<<report.dump(2)<<'\n';return report["passed"].get<bool>()?0:1;}
