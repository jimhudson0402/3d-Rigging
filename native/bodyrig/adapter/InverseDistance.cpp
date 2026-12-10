// Extracted unchanged from QtMeshEditor 3.77.0 src/SkinWeights.cpp.
// Copyright (c) 2012-2023 QtMeshEditor. MIT; vendor/QtMeshEditor/License.
#include "SkinWeights.h"
#include <algorithm>
#include <cmath>
#include <limits>
#include <vector>
namespace {

// ─── Geometry helpers ───────────────────────────────────────────────────────

struct Vec3 {
    double x = 0, y = 0, z = 0;
    Vec3 operator-(const Vec3& o) const { return { x - o.x, y - o.y, z - o.z }; }
    double dot(const Vec3& o) const { return x * o.x + y * o.y + z * o.z; }
    double lengthSq() const { return x * x + y * y + z * z; }
};

// Distance from point P to segment AB. If A==B, falls through to
// point-point distance. Returns squared distance to avoid an
// unnecessary sqrt — comparisons and inverse-weighting work fine
// against the squared value (we apply `pow(d, -falloff/2)` at the
// inverse step).
double distSqPointSegment(const Vec3& p, const Vec3& a, const Vec3& b)
{
    const Vec3 ab = b - a;
    const double abLenSq = ab.lengthSq();
    if (abLenSq < 1e-18) {
        // A == B (leaf or single-point bone) → point distance.
        return (p - a).lengthSq();
    }
    const Vec3 ap = p - a;
    const double t = std::clamp(ap.dot(ab) / abLenSq, 0.0, 1.0);
    const Vec3 closest = { a.x + t * ab.x, a.y + t * ab.y, a.z + t * ab.z };
    return (p - closest).lengthSq();
}

// ─── Top-K-with-min-heap helper ─────────────────────────────────────────────

// Push (boneIdx, weight) into the per-vertex top-K array,
// maintaining a sorted-descending order so the smallest weight is
// always at index `K-1`. This is O(K) per push but K is tiny
// (typically 4) — overall O(V·B·K) which is fine for asset-time
// processing.
void pushTopK(SkinWeights::VertexWeights& vw, int maxK,
              int boneIdx, double weight)
{
    if (vw.count < maxK) {
        // Slot available — insert in sorted position.
        int i = vw.count;
        while (i > 0 && vw.weights[i - 1] < weight) {
            vw.weights[i]     = vw.weights[i - 1];
            vw.boneIndices[i] = vw.boneIndices[i - 1];
            --i;
        }
        vw.weights[i]     = weight;
        vw.boneIndices[i] = boneIdx;
        ++vw.count;
        return;
    }
    // Array full — replace smallest if our new weight beats it.
    if (weight <= vw.weights[maxK - 1]) return;
    int i = maxK - 1;
    while (i > 0 && vw.weights[i - 1] < weight) {
        vw.weights[i]     = vw.weights[i - 1];
        vw.boneIndices[i] = vw.boneIndices[i - 1];
        --i;
    }
    vw.weights[i]     = weight;
    vw.boneIndices[i] = boneIdx;
}

} // namespace

// ─── Public API ────────────────────────────────────────────────────────────

bool SkinWeights::computeWeights(const float* vertexPositions,
                                  int vertexCount,
                                  const std::vector<BoneSegment>& bones,
                                  const SkinWeightsOptions& opts,
                                  std::vector<VertexWeights>& outWeights)
{
    outWeights.clear();
    if (!vertexPositions || vertexCount < 1 || bones.empty()) return false;

    const int maxK = std::clamp(opts.maxInfluencesPerVertex, 1, 8);
    const double falloffOver2 = std::max(0.5, opts.falloff) * 0.5;

    // Compute the bounding box for the distance-cap calculation.
    double minX = std::numeric_limits<double>::max(), minY = minX, minZ = minX;
    double maxX = -minX, maxY = -minX, maxZ = -minX;
    for (int i = 0; i < vertexCount; ++i) {
        const float* p = vertexPositions + 3 * i;
        minX = std::min<double>(minX, p[0]); maxX = std::max<double>(maxX, p[0]);
        minY = std::min<double>(minY, p[1]); maxY = std::max<double>(maxY, p[1]);
        minZ = std::min<double>(minZ, p[2]); maxZ = std::max<double>(maxZ, p[2]);
    }
    const double diag = std::sqrt((maxX - minX) * (maxX - minX) +
                                   (maxY - minY) * (maxY - minY) +
                                   (maxZ - minZ) * (maxZ - minZ));
    const double maxDistSq = (opts.maxInfluenceDistance > 0)
        ? std::pow(opts.maxInfluenceDistance * diag, 2.0)
        : std::numeric_limits<double>::infinity();

    outWeights.resize(vertexCount);

    for (int v = 0; v < vertexCount; ++v) {
        const float* p = vertexPositions + 3 * v;
        const Vec3 pos { p[0], p[1], p[2] };
        VertexWeights& vw = outWeights[v];

        for (size_t b = 0; b < bones.size(); ++b) {
            const auto& seg = bones[b];
            const Vec3 head { seg.headX, seg.headY, seg.headZ };
            const Vec3 tail { seg.tailX, seg.tailY, seg.tailZ };
            const double distSq = distSqPointSegment(pos, head, tail);
            if (distSq > maxDistSq) continue;
            // Inverse-distance weight: w_b = 1 / (distSq^(falloff/2))
            // == 1 / d^falloff. Add a tiny epsilon to dist to avoid
            // a divide-by-zero on vertices that sit exactly on a
            // bone segment.
            const double w = 1.0 / std::pow(distSq + 1e-12, falloffOver2);
            pushTopK(vw, maxK, static_cast<int>(b), w);
        }

        // Normalize so the kept weights sum to 1.
        double sum = 0.0;
        for (int i = 0; i < vw.count; ++i) sum += vw.weights[i];
        if (sum > 0.0) {
            for (int i = 0; i < vw.count; ++i) vw.weights[i] /= sum;
        } else if (!bones.empty()) {
            // Vertex outside every bone's influence radius — pin to
            // bone 0 with weight 1.0 so it still moves with the rig.
            vw.boneIndices[0] = 0;
            vw.weights[0]     = 1.0;
            vw.count          = 1;
        }
    }

    return true;
}

