#pragma once
#include <cstddef>
#include <vector>
namespace FaceRig {
class SparseMatrix;
struct DirectSolverStats {
    size_t factorizations = 0, directSolves = 0, referenceFallbacks = 0, zeroColumns = 0;
    double maximumRelativeNormalResidual = 0;
};
DirectSolverStats directSolverStats();
void resetDirectSolverStats();
void solveLeastSquaresCGReference(const SparseMatrix&, const std::vector<double>&,
                                  std::vector<double>&, int, double);
}
