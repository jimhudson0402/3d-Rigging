// Independent numerical checks for the optional exact-system direct adapter.
#include "FaceRig/SparseSolve.h"
#include "adapter/SparseSolveDirect.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <vector>
using namespace FaceRig;
void require(bool ok, const char* message) { if (!ok) throw std::runtime_error(message); }
double difference(const std::vector<double>& a,const std::vector<double>& b) {
    double value=0; for(size_t i=0;i<a.size();++i)value=std::max(value,std::abs(a[i]-b[i])); return value;
}
void zeroColumnAndDuplicates() {
    resetDirectSolverStats(); SparseMatrix A;
    A.fromTriplets(3,3,{{0,0,1},{0,0,2},{0,1,1},{1,0,1},{1,1,-1},{2,1,4}});
    const std::vector<double> truth{2,-3,19}; std::vector<double> b; A.mul(truth,b);
    std::vector<double> actual{0,0,19},reference=actual;
    solveLeastSquaresCG(A,b,actual,12000,1e-9);
    solveLeastSquaresCGReference(A,b,reference,12000,1e-9);
    require(difference(actual,truth)<1e-9,"coalesced matrix solves the same constraints");
    require(difference(actual,reference)<1e-9,"direct and original CG agree");
    require(actual[2]==19,"unconstrained zero column retains warm start");
    auto s=directSolverStats(); require(s.zeroColumns==1&&s.directSolves==1&&s.referenceFallbacks==0,"zero-column direct path exercised");
}
void islandsAndCache() {
    resetDirectSolverStats(); SparseMatrix A; const int n=240,island=80;
    std::vector<std::array<double,3>> trip; int row=0;
    for(int i=0;i<n;++i){if(i%island){double w=1.0+(i%13)*7.0;trip.push_back({double(row),double(i-1),-w});trip.push_back({double(row++),double(i),w});}else trip.push_back({double(row++),double(i),1.0});}
    A.fromTriplets(row,n,trip);
    double worst=0;
    for(int pass=0;pass<3;++pass){std::vector<double> truth(size_t(n),0),actual(size_t(n),0),reference=actual,b;
      for(int i=0;i<n;++i)truth[size_t(i)]=std::sin(i*.027+pass*.4)+.003*i;
      A.mul(truth,b); solveLeastSquaresCG(A,b,actual,12000,1e-9); solveLeastSquaresCGReference(A,b,reference,12000,1e-9);
      require(difference(actual,truth)<1e-7,"island gauges preserve full displacement amplitude");
      worst=std::max(worst,difference(actual,reference)); require(worst<2e-6,"direct displacement agrees with converged original CG");
    }
    auto s=directSolverStats(); require(s.factorizations==1&&s.directSolves==3&&s.referenceFallbacks==0,"one factorization reused across RHS");
    require(s.maximumRelativeNormalResidual<=1e-9,"original residual tolerance retained");
}
void singularOriginalFallback() {
    resetDirectSolverStats(); SparseMatrix A; A.fromTriplets(1,2,{{0,0,1},{0,1,-1}});
    std::vector<double> actual{0,0},reference=actual,b{2};
    solveLeastSquaresCG(A,b,actual,12000,1e-9); solveLeastSquaresCGReference(A,b,reference,12000,1e-9);
    require(difference(actual,reference)<1e-12,"singular system preserves original CG behavior");
    require(directSolverStats().referenceFallbacks==1,"singular matrix uses original solver, no regularization");
}
int main(){try{zeroColumnAndDuplicates();islandsAndCache();singularOriginalFallback();std::cout<<"{\"passed\":true,\"checks\":[\"zeroColumnsAndDuplicateEntries\",\"sameConstraintsAndReferenceCG\",\"disconnectedIslandGauges\",\"factorCacheMultipleRhs\",\"originalResidualTolerance\",\"singularOriginalFallback\"]}\n";return 0;}catch(const std::exception& e){std::cerr<<e.what()<<'\n';return 1;}}
