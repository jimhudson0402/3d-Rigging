export interface SurfaceRegionMap {
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly componentCount: number;
  /** Number of distinct quantized-position groups, before triangle union. */
  readonly weldCount: number;
  readonly weldedVertexCount: number;
  readonly tolerance: number;
  /** First source vertex in each coincident-position group; not a component ID. */
  readonly weldRepresentative: Int32Array;
  readonly vertexComponents: Uint32Array;
  readonly faceComponents: Uint32Array;
  /** Sorted exact source IDs, including UV/normal seam copies. Treat as read-only. */
  readonly components: readonly Uint32Array[];
}

/** C++ std::llround: halfway values round away from zero, including negatives. */
const quantize = (value: number, tolerance: number) => {
  const scaled = value / tolerance;
  return scaled < 0 ? -Math.round(-scaled) : Math.round(scaled);
};

/**
 * Build once per rest geometry, then cache by geometry plus position/index
 * versions. This never changes the mesh, its mask, materials or vertex order.
 * Triangle connectivity is united across quantized coincident vertices with
 * the original SkinWeightsPost rule: max(1e-9, bbox diagonal * 1e-5).
 * No normals, camera visibility, distances between unrelated surfaces or
 * anatomical assumptions participate. Surfaces touching in the same quantized
 * position are connected; nearby surfaces in different bins stay separate.
 * Non-indexed geometry is supported with indices=null (three vertices per face).
 */
export function buildSurfaceRegionMap(positions: ArrayLike<number>, indices: ArrayLike<number> | null): SurfaceRegionMap {
  if (!positions || positions.length < 9 || positions.length % 3 || positions.length / 3 > 0x7fffffff) {
    throw new Error('Некорректные вершины для выделения связной области.');
  }
  const vertexCount = positions.length / 3, indexCount = indices === null ? vertexCount : indices?.length;
  if (!Number.isSafeInteger(indexCount) || indexCount < 3 || indexCount % 3) {
    throw new Error('Некорректные треугольники для выделения связной области.');
  }
  const minimum = [Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const value = positions[i];
    if (!Number.isFinite(value)) throw new Error('В геометрии области найдены некорректные координаты.');
    minimum[i % 3] = Math.min(minimum[i % 3], value); maximum[i % 3] = Math.max(maximum[i % 3], value);
  }
  const diagonal = Math.hypot(...maximum.map((value, axis) => value - minimum[axis]));
  if (!Number.isFinite(diagonal)) throw new Error('Диапазон координат области слишком велик.');
  const tolerance = Math.max(1e-9, diagonal * 1e-5);
  // Validate all triangle references before constructing any cached result.
  if (indices !== null) for (let i = 0; i < indexCount; i++) {
    if (!Number.isSafeInteger(indices[i]) || indices[i] < 0 || indices[i] >= vertexCount) {
      throw new Error('Индекс треугольника выходит за пределы геометрии.');
    }
  }
  const parent = new Int32Array(vertexCount), rank = new Uint8Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (vertex: number) => {
    let root = vertex;
    while (parent[root] !== root) root = parent[root];
    while (parent[vertex] !== vertex) {const next = parent[vertex]; parent[vertex] = root; vertex = next;}
    return root;
  };
  const unite = (a: number, b: number) => {
    let left = find(a), right = find(b);
    if (left === right) return;
    if (rank[left] < rank[right]) [left, right] = [right, left];
    parent[right] = left; if (rank[left] === rank[right]) rank[left]++;
  };
  const weldRepresentative = new Int32Array(vertexCount), welds = new Map<string, number>();
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const key = `${quantize(positions[vertex * 3], tolerance)},${quantize(positions[vertex * 3 + 1], tolerance)},${quantize(positions[vertex * 3 + 2], tolerance)}`;
    const representative = welds.get(key);
    if (representative === undefined) {welds.set(key, vertex); weldRepresentative[vertex] = vertex;}
    else {weldRepresentative[vertex] = representative; unite(vertex, representative);}
  }
  const at = (index: number) => indices === null ? index : indices[index];
  for (let triangle = 0; triangle < indexCount; triangle += 3) {unite(at(triangle), at(triangle + 1)); unite(at(triangle), at(triangle + 2));}
  const componentIds = new Map<number, number>(), lists: number[][] = [], vertexComponents = new Uint32Array(vertexCount);
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const root = find(vertex); let id = componentIds.get(root);
    if (id === undefined) {id = lists.length; componentIds.set(root, id); lists.push([]);}
    lists[id].push(vertex); vertexComponents[vertex] = id;
  }
  const triangleCount = indexCount / 3, faceComponents = new Uint32Array(triangleCount);
  for (let face = 0; face < triangleCount; face++) faceComponents[face] = vertexComponents[at(face * 3)];
  return {vertexCount, triangleCount, componentCount: lists.length, weldCount: welds.size,
    weldedVertexCount: vertexCount - welds.size, tolerance, weldRepresentative, vertexComponents,
    faceComponents, components: lists.map(vertices => Uint32Array.from(vertices))};
}

/** faceIndex is Three.Raycaster's triangle index, not an index-buffer offset. */
export function surfaceVerticesAtFace(regions: SurfaceRegionMap, hitFaceIndex: number): Uint32Array {
  if (!Number.isSafeInteger(hitFaceIndex) || hitFaceIndex < 0 || hitFaceIndex >= regions.triangleCount) {
    throw new Error('Не удалось определить треугольник выбранной области.');
  }
  return regions.components[regions.faceComponents[hitFaceIndex]];
}

/** Convenience for one-off selection; interactive callers should cache the map. */
export function connectedSurfaceVertices(positions: ArrayLike<number>, indices: ArrayLike<number> | null, hitFaceIndex: number): Uint32Array {
  return surfaceVerticesAtFace(buildSurfaceRegionMap(positions, indices), hitFaceIndex);
}
