// Derived adapter for the exact QtMeshEditor 3.77.0 sparse least-squares system.
// Original CSR routines and solveLeastSquaresCGReference below retain upstream
// arithmetic verbatim. Added code caches a direct factorization; pristine source
// and SHA256 provenance remain in vendor/QtMeshEditor and UPSTREAM.json.
// QtMeshEditor copyright Fernando Tonon and contributors, MIT (vendor license).
// Adapter copyright 2026 3d-Rigging contributors, MIT.
#include "FaceRig/SparseSolve.h"
#include "SparseSolveDirect.h"
#include <Eigen/SparseCholesky>
#include <chrono>
#include <cmath>
#include <iostream>
#include <iomanip>
#include <memory>
#include <unordered_map>


namespace FaceRig {
namespace {
using Clock = std::chrono::steady_clock;
using Matrix = Eigen::SparseMatrix<double>;
struct CachedSystem {
    Matrix reduced;
    Eigen::SimplicialLDLT<Matrix, Eigen::Lower, Eigen::AMDOrdering<int>> factor;
    std::vector<int> active;
    bool attempted = false, usable = false;
};
// One native helper handles one rig request, then exits. Matrices and their
// caches therefore share the process lifetime; fromTriplets replaces any entry
// at a reused address. NonRigidICP has its own original solver and is untouched.
thread_local std::unordered_map<const SparseMatrix*, std::unique_ptr<CachedSystem>> systems;
thread_local DirectSolverStats stats;
void rememberMatrix(const SparseMatrix* key, int rows, int cols,
                    const std::vector<std::array<double, 3>>& trip) {
    Matrix full(rows, cols);
    std::vector<Eigen::Triplet<double>> entries;
    entries.reserve(trip.size());
    for (const auto& t : trip) entries.emplace_back(int(t[0]), int(t[1]), t[2]);
    full.setFromTriplets(entries.begin(), entries.end());
    full.prune([](int, int, double value) { return value != 0.0; });
    auto cache = std::make_unique<CachedSystem>();
    std::vector<int> inverse(size_t(cols), -1);
    for (int col = 0; col < cols; ++col) {
        if (full.outerIndexPtr()[col] == full.outerIndexPtr()[col+1]) continue;
        inverse[size_t(col)] = int(cache->active.size());
        cache->active.push_back(col);
    }
    entries.clear();
    entries.reserve(size_t(full.nonZeros()));
    for (int col = 0; col < full.outerSize(); ++col)
        for (Matrix::InnerIterator it(full, col); it; ++it)
            entries.emplace_back(it.row(), inverse[size_t(it.col())], it.value());
    cache->reduced.resize(rows, int(cache->active.size()));
    cache->reduced.setFromTriplets(entries.begin(), entries.end());
    cache->reduced.makeCompressed();
    stats.zeroColumns += size_t(cols) - cache->active.size();
    systems[key] = std::move(cache);
}
double norm(const std::vector<double>& vector) {
    double sum = 0.0; for (double v : vector) sum += v*v; return std::sqrt(sum);
}
std::vector<double> normalResidual(const SparseMatrix& A,
        const std::vector<double>& b, const std::vector<double>& x) {
    std::vector<double> values, residual;
    A.mul(x, values);
    for (size_t i = 0; i < values.size(); ++i) values[i] = b[i] - values[i];
    A.mulT(values, residual);
    return residual;
}
void prepare(CachedSystem& cache) {
    if (cache.attempted) return;
    cache.attempted = true;
    if (cache.active.empty()) return;
    const auto began = Clock::now();
    Matrix normal = cache.reduced.transpose() * cache.reduced;
    normal.makeCompressed();
    cache.factor.compute(normal);
    cache.usable = cache.factor.info() == Eigen::Success;
    if (cache.usable) {
        const auto pivots = cache.factor.vectorD();
        for (Eigen::Index i = 0; i < pivots.size(); ++i)
            if (!(pivots[i] > 0) || !std::isfinite(pivots[i])) cache.usable = false;
    }
    ++stats.factorizations;
    std::cerr << "{\"solverFactor\":{\"backend\":\"Eigen::SimplicialLDLT\",\"rows\":"
              << cache.reduced.rows() << ",\"activeColumns\":" << cache.reduced.cols()
              << ",\"normalNonZeros\":" << normal.nonZeros()
              << ",\"usable\":" << (cache.usable ? "true" : "false")
              << ",\"elapsedMs\":" << std::chrono::duration<double, std::milli>(Clock::now()-began).count() << "}}\n";
}
} // namespace
DirectSolverStats directSolverStats() { return stats; }
void resetDirectSolverStats() { stats = {}; }


void SparseMatrix::fromTriplets(int r, int c,
                                const std::vector<std::array<double, 3>>& trip)
{
    rows = r;
    cols = c;
    std::vector<int> cnt(size_t(r) + 1, 0);
    for (const auto& t : trip)
        cnt[size_t(t[0]) + 1]++;
    for (int i = 0; i < r; ++i)
        cnt[size_t(i) + 1] += cnt[size_t(i)];
    m_rowPtr = cnt;
    m_col.resize(trip.size());
    m_val.resize(trip.size());
    std::vector<int> cur = m_rowPtr;
    for (const auto& t : trip) {
        const int rr = int(t[0]);
        const int dst = cur[size_t(rr)]++;
        m_col[size_t(dst)] = int(t[1]);
        m_val[size_t(dst)] = t[2];
    }
    rememberMatrix(this, r, c, trip);
}

void SparseMatrix::mul(const std::vector<double>& x, std::vector<double>& y) const
{
    y.assign(size_t(rows), 0.0);
    for (int r = 0; r < rows; ++r) {
        double s = 0;
        for (int k = m_rowPtr[size_t(r)]; k < m_rowPtr[size_t(r) + 1]; ++k)
            s += m_val[size_t(k)] * x[size_t(m_col[size_t(k)])];
        y[size_t(r)] = s;
    }
}

void SparseMatrix::mulT(const std::vector<double>& x, std::vector<double>& y) const
{
    y.assign(size_t(cols), 0.0);
    for (int r = 0; r < rows; ++r) {
        const double xr = x[size_t(r)];
        for (int k = m_rowPtr[size_t(r)]; k < m_rowPtr[size_t(r) + 1]; ++k)
            y[size_t(m_col[size_t(k)])] += m_val[size_t(k)] * xr;
    }
}

void SparseMatrix::diagOfNormalEquations(std::vector<double>& out) const
{
    out.assign(size_t(cols), 0.0);
    for (int r = 0; r < rows; ++r)
        for (int k = m_rowPtr[size_t(r)]; k < m_rowPtr[size_t(r) + 1]; ++k)
            out[size_t(m_col[size_t(k)])] += m_val[size_t(k)] * m_val[size_t(k)];
}

void solveLeastSquaresCGReference(const SparseMatrix& A, const std::vector<double>& b,
                         std::vector<double>& x, int maxIters, double tol)
{
    std::vector<double> Ax, r, p, Ap, AtAp;
    A.mul(x, Ax);
    std::vector<double> resid(size_t(A.rows));
    for (int i = 0; i < A.rows; ++i)
        resid[size_t(i)] = b[size_t(i)] - Ax[size_t(i)];
    A.mulT(resid, r);                     // r = Aᵀ(b - Ax)

    // JACOBI PRECONDITIONER: M = diag(AᵀA). CG on the normal equations
    // squares the condition number, and this system is badly scaled — the
    // deformation-transfer matrix mixes per-triangle gradient rows with a
    // handful of anchor rows, so unpreconditioned CG crawled: measured on a
    // 27k-vertex head it burned 12000 iterations WITHOUT reaching tol, and
    // the truncated answer was not merely small but distorted (per-vertex
    // amplitude scattered 0.22-1.41 of target). Diagonal scaling is O(nnz)
    // to build, one divide per iteration, and needs no extra storage beyond
    // this vector.
    std::vector<double> invDiag(size_t(A.cols), 0.0);
    A.diagOfNormalEquations(invDiag);
    for (double& d : invDiag)
        d = d > 1e-300 ? 1.0 / d : 1.0;   // a zero column must not divide

    std::vector<double> z(size_t(A.cols));
    for (int i = 0; i < A.cols; ++i)
        z[size_t(i)] = invDiag[size_t(i)] * r[size_t(i)];
    p = z;
    double rz = 0;
    for (int i = 0; i < A.cols; ++i)
        rz += r[size_t(i)] * z[size_t(i)];
    double rs = 0;
    for (double v : r)
        rs += v * v;
    const double rs0 = rs;
    if (rs0 <= 0.0)
        return;
    for (int it = 0; it < maxIters && rs > tol * tol * rs0; ++it) {
        A.mul(p, Ap);
        A.mulT(Ap, AtAp);                 // AtAp = AᵀA p
        double pAp = 0;
        for (int i = 0; i < A.cols; ++i)
            pAp += p[size_t(i)] * AtAp[size_t(i)];
        if (pAp <= 1e-30)
            break;
        const double a = rz / pAp;
        for (int i = 0; i < A.cols; ++i) {
            x[size_t(i)] += a * p[size_t(i)];
            r[size_t(i)] -= a * AtAp[size_t(i)];
        }
        double rsn = 0, rzn = 0;
        for (int i = 0; i < A.cols; ++i) {
            z[size_t(i)] = invDiag[size_t(i)] * r[size_t(i)];
            rsn += r[size_t(i)] * r[size_t(i)];
            rzn += r[size_t(i)] * z[size_t(i)];
        }
        const double beta = rzn / (rz > 1e-300 ? rz : 1e-300);
        for (int i = 0; i < A.cols; ++i)
            p[size_t(i)] = z[size_t(i)] + beta * p[size_t(i)];
        rs = rsn;
        rz = rzn;
    }
}

// Computational adaptation only: same CSR A, b, gauge constraints and unknowns.
// A direct factorization is reused for every axis/expression. Exact zero columns
// have no constraints, so their caller-provided warm-start values remain intact.
// No diagonal regularization, geometry simplification or quality reduction.
void solveLeastSquaresCG(const SparseMatrix& A, const std::vector<double>& b,
                         std::vector<double>& x, int maxIters, double tol) {
    const auto began = Clock::now();
    const auto initial = x;
    auto residual = normalResidual(A, b, x);
    const double initialNorm = norm(residual);
    if (initialNorm <= 0.0) return;
    auto found = systems.find(&A);
    bool direct = found != systems.end();
    if (direct) { prepare(*found->second); direct = found->second->usable; }
    int refinement = 0;
    double remaining = initialNorm;
    if (direct) {
        auto& cache = *found->second;
        for (; refinement < 6 && remaining > tol*initialNorm; ++refinement) {
            Eigen::VectorXd rhs(Eigen::Index(cache.active.size()));
            for (size_t i = 0; i < cache.active.size(); ++i) rhs[Eigen::Index(i)] = residual[size_t(cache.active[i])];
            const Eigen::VectorXd correction = cache.factor.solve(rhs);
            if (cache.factor.info() != Eigen::Success || !correction.allFinite()) { direct = false; break; }
            for (size_t i = 0; i < cache.active.size(); ++i) x[size_t(cache.active[i])] += correction[Eigen::Index(i)];
            residual = normalResidual(A, b, x);
            remaining = norm(residual);
            if (!std::isfinite(remaining)) { direct = false; break; }
        }
        // Never silently accept a worse stopping criterion than the original
        // call. Singular/ill-conditioned cases retain the exact upstream CG.
        if (!(remaining <= tol*initialNorm)) direct = false;
    }
    if (!direct) {
        x = initial;
        solveLeastSquaresCGReference(A, b, x, maxIters, tol);
        remaining = norm(normalResidual(A, b, x));
        ++stats.referenceFallbacks;
    } else ++stats.directSolves;
    const double relative = remaining / initialNorm;
    stats.maximumRelativeNormalResidual = std::max(stats.maximumRelativeNormalResidual, relative);
    std::cerr << std::setprecision(17) << "{\"solverSolve\":{\"backend\":\""
              << (direct ? "Eigen::SimplicialLDLT" : "originalCG")
              << "\",\"relativeNormalResidual\":" << relative
              << ",\"initialNormalResidual\":" << initialNorm
              << ",\"normalResidual\":" << remaining
              << ",\"requestedTolerance\":" << tol
              << ",\"refinementSteps\":" << refinement
              << ",\"elapsedMs\":" << std::chrono::duration<double, std::milli>(Clock::now()-began).count() << "}}\n";
}
}  // namespace FaceRig
