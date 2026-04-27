export type NodeKind = "package" | "module" | "class" | "method" | "function";

export type EdgeKind = "imports" | "extends" | "implements" | "mixes" | "calls";

export interface Span {
  startLine: number;
  endLine: number;
}

export interface Metrics {
  loc: number;
  cyclomatic: number;
  fanIn: number;
  fanOut: number;
  /** Complexity relative to size (0..1+) */
  complexityScore: number;
  /** Heuristic score for visual priority */
  impact: number;
  /** Git churn: change frequency */
  churn: number;
  /** Last modified unix timestamp */
  lastModified: number;
}


export interface SpatialData {
  center: [number, number, number];
  size: [number, number, number];
  /** Used for LOD and Frustum culling */
  boundingSphereRadius: number;
}

export interface CityNode {
  id: string;
  kind: NodeKind;
  name: string;
  qualifiedName: string;
  path: string;
  span?: Span;
  parentId: string | null;
  childrenIds: string[];
  lang: string;
  metrics: Metrics;
  spatial: SpatialData;
  tags: string[];
  /** Level of Detail: 0 (World) to 4 (Code) */
  lodLevel: number;
}

export interface CityEdge {
  id: string;
  from: string;
  to: string;
  kind: EdgeKind;
  weight: number;
  confidence: number;
}

export interface CityGraph {
  rootId: string;
  nodes: Record<string, CityNode>;
  edges: CityEdge[];
  generatedAt: string;
  sourceRoot: string;
  /** relPath → full source for viewer display */
  sources: Record<string, string>;
  /** Optional pre-calculated world bounds */
  worldBounds?: { min: [number, number, number]; max: [number, number, number] };
  /** pubspec.yaml çıktısı — Flutter projeleri için */
  pubspec?: PubspecInfo;
}

export interface PubspecInfo {
  name?: string;
  version?: string;
  description?: string;
  flutterSdk?: string;
  dependencies: string[];
  devDependencies: string[];
}
