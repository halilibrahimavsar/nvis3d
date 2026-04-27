import type { CityGraph, CityNode } from "../model.ts";

export interface Placement {
  id: string;
  x: number;   // merkez x
  z: number;   // merkez z
  w: number;   // genişlik (x)
  d: number;   // derinlik (z)
  y: number;   // taban y
  h: number;   // yükseklik
  color: [number, number, number];
  kind: CityNode["kind"];
  node: CityNode;
  /** Etiketin üzerinde gösterileceği dünya Y'si (sınıf plinth + metodlar tepesi gibi durumlar için). */
  labelY?: number;
  /** Metodlar için iç kat sayısı — cyclomatic'in görsel karşılığı. */
  floors?: number;
  /** Sınıfın çatı düzleminde metod alanı var mı — paketteki gibi kenarlık çizmek için. */
  hasRoofCity?: boolean;
}

const PAD = 2.6;
const MIN_TILE = 2;

export type LayoutArrangement = "archipelago" | "grid" | "circular" | "single";
export type SizeMetric = "loc" | "cyclomatic" | "churn" | "fanIn" | "fanOut" | "coupling" | "impact";

export interface LayoutOptions {
  arrangement: LayoutArrangement;
  /** method/sınıf yüksekliği için kullanılan metrik */
  heightMetric: SizeMetric;
  /** treemap içinde ağırlık olarak kullanılan metrik */
  widthMetric: SizeMetric;
  /** Genel ölçek çarpanı */
  heightScale: number;
}

export const DEFAULT_LAYOUT: LayoutOptions = {
  arrangement: "archipelago",
  heightMetric: "loc",
  widthMetric: "loc",
  heightScale: 1.0,
};

function metricValue(n: CityNode, k: SizeMetric): number {
  const m = n.metrics;
  switch (k) {
    case "loc": return Math.max(1, m.loc);
    case "cyclomatic": return Math.max(1, m.cyclomatic);
    case "churn": return Math.max(1, m.churn || 1);
    case "fanIn": return Math.max(1, m.fanIn);
    case "fanOut": return Math.max(1, m.fanOut);
    case "coupling": return Math.max(1, m.fanIn + m.fanOut);
    case "impact": return Math.max(0.5, m.impact);
  }
}

/**
 * Hiyerarşik squarified treemap.
 * Paketler zemin plakaları, modüller onların içinde, sınıflar bina olarak
 * modülün üstüne dikilir; metodlar sınıfın katları olarak yığılır.
 */
export function layout(graph: CityGraph, opts: LayoutOptions = DEFAULT_LAYOUT): Placement[] {
  const out: Placement[] = [];
  const root = graph.nodes[graph.rootId];
  const children = root.childrenIds.map(id => graph.nodes[id]).filter(c => c.metrics.loc > 0);

  const arrangement = (children.length <= 1) ? "single" : opts.arrangement;

  if (arrangement === "single") {
    const rootSize = Math.max(80, Math.sqrt(root.metrics.loc) * 3.5);
    layoutPackage(graph, root, -rootSize / 2, -rootSize / 2, rootSize, rootSize, 0, out, opts);
  } else {
    const islandData = children.map(c => ({
      node: c,
      size: Math.max(30, Math.sqrt(metricValue(c, opts.widthMetric)) * 4.2),
    }));
    const count = islandData.length;

    if (arrangement === "archipelago") {
      const spacing = 120;
      const radius = Math.sqrt(count) * spacing * 0.45;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        const dist = radius + (Math.random() - 0.5) * 40;
        const ix = Math.cos(angle) * dist, iz = Math.sin(angle) * dist;
        const s = islandData[i].size;
        layoutPackage(graph, islandData[i].node, ix - s / 2, iz - s / 2, s, s, 0, out, opts);
      }
    } else if (arrangement === "circular") {
      // Daire çevresi: ada büyüklüğüne göre yarıçap, eşit aralık
      const totalSize = islandData.reduce((a, b) => a + b.size, 0);
      const radius = Math.max(120, totalSize * 0.42);
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        const ix = Math.cos(angle) * radius, iz = Math.sin(angle) * radius;
        const s = islandData[i].size;
        layoutPackage(graph, islandData[i].node, ix - s / 2, iz - s / 2, s, s, 0, out, opts);
      }
    } else if (arrangement === "grid") {
      // Sıralanmış grid: paket adına göre stabil
      const sorted = [...islandData].sort((a, b) => a.node.name.localeCompare(b.node.name));
      const cols = Math.ceil(Math.sqrt(sorted.length));
      const cellMax = Math.max(...sorted.map(s => s.size));
      const cell = cellMax + 30;
      const totalW = cols * cell;
      for (let i = 0; i < sorted.length; i++) {
        const r = Math.floor(i / cols), c = i % cols;
        const ix = c * cell - totalW / 2 + cell / 2;
        const iz = r * cell - (Math.ceil(sorted.length / cols) * cell) / 2 + cell / 2;
        const s = sorted[i].size;
        layoutPackage(graph, sorted[i].node, ix - s / 2, iz - s / 2, s, s, 0, out, opts);
      }
    }
  }
  
  // Update world bounds
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of out) {
    minX = Math.min(minX, p.x - p.w / 2);
    maxX = Math.max(maxX, p.x + p.w / 2);
    minZ = Math.min(minZ, p.z - p.d / 2);
    maxZ = Math.max(maxZ, p.z + p.d / 2);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y + p.h);
  }
  if (out.length === 0) { minX = 0; maxX = 0; minY = 0; maxY = 0; minZ = 0; maxZ = 0; }
  graph.worldBounds = { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  
  return out;
}


function layoutPackage(
  g: CityGraph, node: CityNode,
  x: number, z: number, w: number, d: number, depth: number,
  out: Placement[], opts: LayoutOptions = DEFAULT_LAYOUT
) {
  node.spatial = {
    center: [x + w / 2, depth * 0.05 + 0.2, z + d / 2],
    size: [w, 0.4, d],
    boundingSphereRadius: Math.sqrt(w * w + d * d) / 2
  };

  out.push({
    id: node.id, x: x + w / 2, z: z + d / 2,
    w, d, y: depth * 0.05, h: 0.4,
    color: [0, 0, 0], kind: "package", node
  });

  const children = node.childrenIds.map(id => g.nodes[id]).filter(c => c.metrics.loc > 0);
  if (children.length === 0) return;

  const ix = x + PAD, iz = z + PAD, iw = Math.max(0.1, w - 2 * PAD), id_ = Math.max(0.1, d - 2 * PAD);
  const rects = squarify(children.map(c => ({ id: c.id, weight: metricValue(c, opts.widthMetric) })), ix, iz, iw, id_);

  for (const r of rects) {
    const child = g.nodes[r.id];
    if (child.kind === "package") {
      layoutPackage(g, child, r.x, r.z, r.w, r.d, depth + 1, out, opts);
    } else if (child.kind === "module") {
      layoutModule(g, child, r.x, r.z, r.w, r.d, depth + 1, out, opts);
    }
  }
}

function layoutModule(
  g: CityGraph, node: CityNode,
  x: number, z: number, w: number, d: number, depth: number,
  out: Placement[], opts: LayoutOptions = DEFAULT_LAYOUT
) {
  node.spatial = {
    center: [x + w / 2, depth * 0.05 + 0.125, z + d / 2],
    size: [w, 0.25, d],
    boundingSphereRadius: Math.sqrt(w * w + d * d) / 2
  };

  out.push({
    id: node.id, x: x + w / 2, z: z + d / 2,
    w, d, y: depth * 0.05, h: 0.25,
    color: [0, 0, 0], kind: "module", node
  });

  const classes = node.childrenIds.map(id => g.nodes[id]).filter(c => c.kind === "class");
  if (classes.length === 0) return;

  const ix = x + PAD * 0.5, iz = z + PAD * 0.5;
  const iw = Math.max(0.1, w - PAD), id_ = Math.max(0.1, d - PAD);
  const rects = squarify(classes.map(c => ({ id: c.id, weight: Math.sqrt(metricValue(c, opts.widthMetric)) * (1 + c.metrics.fanIn * 0.3) })), ix, iz, iw, id_);

  for (const r of rects) {
    const cls = g.nodes[r.id];
    layoutClass(g, cls, r.x, r.z, r.w, r.d, depth + 1, out, opts);
  }
}

function layoutClass(
  g: CityGraph, node: CityNode,
  x: number, z: number, w: number, d: number, depth: number,
  out: Placement[], opts: LayoutOptions = DEFAULT_LAYOUT
) {
  const color: [number, number, number] = [0, 0, 0];
  const methods = node.childrenIds.map(id => g.nodes[id]).filter(m => m.kind === "method");
  const methodsLoc = methods.reduce((a, m) => a + Math.max(1, m.metrics.loc), 0);
  const declLoc = Math.max(1, node.metrics.loc - methodsLoc); // alanlar + constructor + class overhead
  const hasRoofCity = methods.length > 0;
  const hScale = opts.heightScale ?? 1;

  // Class taban "plinth": bina değil, bir plaka. Kısa ama tüm ayak izini kaplar.
  const classH = metricValue(node, opts.heightMetric);
  const plinthH = hasRoofCity
    ? Math.max(0.8, Math.log2(1 + declLoc) * 0.9) * hScale
    : Math.max(1.5, Math.log2(1 + classH) * 3) * hScale;

  // Sınıf plakasının ayak izi — tahsis edilen alanı neredeyse tamamen kapla
  const plateW = Math.max(MIN_TILE * 0.6, w * 0.96);
  const plateD = Math.max(MIN_TILE * 0.6, d * 0.96);
  const bx = x + (w - plateW) / 2;
  const bz = z + (d - plateD) / 2;
  const baseY = depth * 0.05;

  const classY = baseY;
  node.spatial = {
    center: [bx + plateW / 2, classY + plinthH / 2, bz + plateD / 2],
    size: [plateW, plinthH, plateD],
    boundingSphereRadius: Math.sqrt(plateW * plateW + plateD * plateD + plinthH * plinthH) / 2
  };

  const classPlacement: Placement = {
    id: node.id,
    x: bx + plateW / 2, z: bz + plateD / 2,
    w: plateW, d: plateD,
    y: classY, h: plinthH,
    color, kind: "class", node,
    hasRoofCity
  };
  out.push(classPlacement);

  if (!hasRoofCity) {
    classPlacement.labelY = baseY + plinthH + 1.2;
    return;
  }

  // Çatıda metodlar kendi şehirciklerini kurar — squarified treemap
  const pad = 0.35;
  const ix = bx + pad, iz = bz + pad;
  const iw = Math.max(0.1, plateW - 2 * pad);
  const id_ = Math.max(0.1, plateD - 2 * pad);
  const rects = squarify(
    methods.map(m => ({ id: m.id, weight: Math.max(1, Math.sqrt(metricValue(m, opts.widthMetric)) * 4) })),
    ix, iz, iw, id_
  );

  const roofY = baseY + plinthH;
  let maxTop = roofY;

  for (const r of rects) {
    const m = g.nodes[r.id];
    const mH = Math.max(0.6, Math.log2(1 + metricValue(m, opts.heightMetric)) * 1.8) * hScale;
    const mPad = Math.min(r.w, r.d) * 0.08;
    const mw = Math.max(0.2, r.w - 2 * mPad);
    const md = Math.max(0.2, r.d - 2 * mPad);
    const mx = r.x + mPad + mw / 2;
    const mz = r.z + mPad + md / 2;
    maxTop = Math.max(maxTop, roofY + mH);

    const methodY = roofY;
    m.spatial = {
      center: [mx, methodY + mH / 2, mz],
      size: [mw, mH, md],
      boundingSphereRadius: Math.sqrt(mw * mw + md * md + mH * mH) / 2
    };

    out.push({
      id: m.id,
      x: mx, z: mz, w: mw, d: md,
      y: methodY, h: mH,
      color: [0, 0, 0], kind: "method", node: m,
      floors: Math.min(8, Math.max(0, m.metrics.cyclomatic - 1)),
      labelY: methodY + mH + 0.6
    });
  }

  classPlacement.labelY = maxTop + 1.4;
}

function packageColor(depth: number): [number, number, number] {
  const shades: [number, number, number][] = [
    [0.10, 0.13, 0.18],
    [0.12, 0.16, 0.22],
    [0.14, 0.19, 0.26],
    [0.16, 0.22, 0.30]
  ];
  return shades[Math.min(depth, shades.length - 1)];
}

function healthColor(complexityRatio: number, tags: string[]): [number, number, number] {
  const t = Math.min(1, complexityRatio / 0.4);
  // yeşil (0.3, 0.8, 0.4) → sarı → kırmızı (0.9, 0.2, 0.2)
  const r = 0.3 + (0.9 - 0.3) * t;
  const g = 0.8 - (0.8 - 0.2) * t;
  const b = 0.4 - (0.4 - 0.2) * t;
  if (tags.includes("god-class")) return [Math.min(1, r + 0.1), g * 0.8, b * 0.8];
  return [r, g, b];
}

// --- squarified treemap ---

interface Item { id: string; weight: number; }
interface Rect { id: string; x: number; z: number; w: number; d: number; }

function squarify(items: Item[], x: number, z: number, w: number, d: number): Rect[] {
  const total = items.reduce((a, b) => a + b.weight, 0) || 1;
  const scale = (w * d) / total;
  const sorted = [...items].sort((a, b) => b.weight - a.weight);
  const out: Rect[] = [];
  layoutRow(sorted, [], scale, x, z, w, d, out);
  return out;
}

function layoutRow(
  remaining: Item[], row: Item[], scale: number,
  x: number, z: number, w: number, d: number,
  out: Rect[]
) {
  if (remaining.length === 0 && row.length === 0) return;
  const shorter = Math.min(w, d);
  if (remaining.length === 0) {
    emitRow(row, scale, x, z, w, d, out);
    return;
  }
  const next = remaining[0];
  const withNext = [...row, next];
  if (row.length === 0 || worst(withNext, shorter, scale) <= worst(row, shorter, scale)) {
    layoutRow(remaining.slice(1), withNext, scale, x, z, w, d, out);
  } else {
    const used = emitRow(row, scale, x, z, w, d, out);
    if (w <= d) {
      layoutRow(remaining, [], scale, x, z + used, w, d - used, out);
    } else {
      layoutRow(remaining, [], scale, x + used, z, w - used, d, out);
    }
  }
}

function worst(row: Item[], shorter: number, scale: number): number {
  if (row.length === 0) return Infinity;
  const areas = row.map(r => r.weight * scale);
  const sum = areas.reduce((a, b) => a + b, 0);
  const max = Math.max(...areas), min = Math.min(...areas);
  const s2 = shorter * shorter;
  const sum2 = sum * sum;
  return Math.max((s2 * max) / sum2, sum2 / (s2 * min));
}

function emitRow(
  row: Item[], scale: number,
  x: number, z: number, w: number, d: number,
  out: Rect[]
): number {
  const areas = row.map(r => r.weight * scale);
  const sum = areas.reduce((a, b) => a + b, 0);
  if (w <= d) {
    const h = sum / w;
    let cx = x;
    for (let i = 0; i < row.length; i++) {
      const rw = areas[i] / h;
      out.push({ id: row[i].id, x: cx, z, w: rw, d: h });
      cx += rw;
    }
    return h;
  } else {
    const rw = sum / d;
    let cz = z;
    for (let i = 0; i < row.length; i++) {
      const rh = areas[i] / rw;
      out.push({ id: row[i].id, x, z: cz, w: rw, d: rh });
      cz += rh;
    }
    return rw;
  }
}
