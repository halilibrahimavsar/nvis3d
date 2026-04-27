import type { CityGraph, CityNode } from "../model.ts";

export type ColorMode = "complexity" | "package" | "size" | "coupling" | "temporal" | "widget";


/** Kategorik palet — 12 dengeli ton, birbirinden kolay ayırt edilebilir. */
const CATEGORICAL: [number, number, number][] = [
  [0.26, 0.62, 0.92], // mavi
  [0.95, 0.55, 0.25], // turuncu
  [0.38, 0.78, 0.45], // yeşil
  [0.85, 0.35, 0.75], // macenta
  [0.98, 0.82, 0.28], // sarı
  [0.45, 0.55, 0.92], // mor-mavi
  [0.92, 0.30, 0.38], // kırmızı
  [0.30, 0.82, 0.82], // turkuaz
  [0.70, 0.55, 0.35], // toprak
  [0.62, 0.85, 0.30], // çim
  [0.95, 0.45, 0.55], // pembe
  [0.50, 0.70, 0.95]  // gök
];

export interface PaletteContext {
  /** nodeId → kategorik paket renk indeksi (0..11) */
  packageColorIdx: Map<string, number>;
  /** normalizasyon için global max değerler */
  maxLoc: number;
  maxCoupling: number;
  maxComplexityRatio: number;
  maxChurn: number;
}


export function buildPalette(graph: CityGraph): PaletteContext {
  const ctx: PaletteContext = {
    packageColorIdx: new Map(),
    maxLoc: 1,
    maxCoupling: 1,
    maxComplexityRatio: 0.5,
    maxChurn: 1
  };


  // Üst seviye paketlere kategorik renk ata; alt ağaçlar kalıtsal alır.
  const root = graph.nodes[graph.rootId];
  const topPkgs = root.childrenIds
    .map(id => graph.nodes[id])
    .filter(n => n.kind === "package");

  // İsme göre stabil sıralama — her çalıştırmada aynı renk
  topPkgs.sort((a, b) => a.name.localeCompare(b.name));
  topPkgs.forEach((pkg, i) => {
    const idx = i % CATEGORICAL.length;
    assignRecursive(graph, pkg.id, idx, ctx);
  });

  // Kök altında doğrudan duran modüller (lib/ altındaki dosyalar) için nötr ton
  for (const id of root.childrenIds) {
    const n = graph.nodes[id];
    if (n.kind !== "package" && !ctx.packageColorIdx.has(id)) {
      assignRecursive(graph, id, 0, ctx);
    }
  }

  // Globaller
  for (const n of Object.values(graph.nodes)) {
    if (n.kind === "class" || n.kind === "method") {
      ctx.maxLoc = Math.max(ctx.maxLoc, n.metrics.loc);
      ctx.maxCoupling = Math.max(ctx.maxCoupling, n.metrics.fanIn + n.metrics.fanOut);
      const r = n.metrics.cyclomatic / Math.max(1, n.metrics.loc);
      ctx.maxComplexityRatio = Math.max(ctx.maxComplexityRatio, r);
      ctx.maxChurn = Math.max(ctx.maxChurn, n.metrics.churn);
    }
  }

  return ctx;
}

function assignRecursive(graph: CityGraph, nodeId: string, idx: number, ctx: PaletteContext) {
  ctx.packageColorIdx.set(nodeId, idx);
  const n = graph.nodes[nodeId];
  for (const cid of n.childrenIds) assignRecursive(graph, cid, idx, ctx);
}

/** Kategorik kök rengi — mahalle plakası. Derinlikle hafif koyulaşır ama görünür kalır. */
export function packageBaseColor(idx: number, depth: number): [number, number, number] {
  const [r, g, b] = CATEGORICAL[idx % CATEGORICAL.length];
  // Daha parlak temel: 0.65 → 1.05, derinlik düşüşü daha yumuşak (0.78 → 0.86)
  const k = Math.pow(0.86, depth) * 1.05;
  return [r * k, g * k, b * k];
}

/** Modül rengi — parent paket rengiyle uyumlu, biraz daha açık ton (sokak görünür kalsın). */
export function moduleColor(idx: number, depth: number): [number, number, number] {
  const [r, g, b] = CATEGORICAL[idx % CATEGORICAL.length];
  const k = Math.pow(0.86, depth) * 0.6;
  // Modül plakası paketin daha sıcak, daha açık varyantı
  return [Math.min(1, r * k + 0.06), Math.min(1, g * k + 0.07), Math.min(1, b * k + 0.09)];
}

export function colorFor(n: CityNode, mode: ColorMode, ctx: PaletteContext): [number, number, number] {
  if (n.kind !== "class" && n.kind !== "method") {
    const idx = ctx.packageColorIdx.get(n.id) ?? 0;
    return packageBaseColor(idx, 0);
  }

  switch (mode) {
    case "complexity": {
      const ratio = n.metrics.cyclomatic / Math.max(1, n.metrics.loc);
      const t = Math.min(1, ratio / 0.35);
      return lerpGradient(t, [
        [0.30, 0.80, 0.45], // temiz yeşil
        [0.95, 0.85, 0.30], // sarı
        [0.95, 0.35, 0.20]  // kırmızı
      ]);
    }
    case "package": {
      const idx = ctx.packageColorIdx.get(n.id) ?? 0;
      const [r, g, b] = CATEGORICAL[idx % CATEGORICAL.length];
      // Sınıflar daha canlı, metodlar biraz soluk
      const k = n.kind === "method" ? 0.7 : 1.0;
      return [r * k, g * k, b * k];
    }
    case "size": {
      const t = Math.min(1, Math.log2(1 + n.metrics.loc) / Math.log2(1 + ctx.maxLoc));
      return lerpGradient(t, [
        [0.18, 0.22, 0.55], // koyu mor-mavi
        [0.25, 0.60, 0.90], // orta mavi
        [0.50, 0.85, 0.95], // turkuaz
        [0.98, 0.95, 0.85]  // beyaz-sıcak
      ]);
    }
    case "coupling": {
      const total = n.metrics.fanIn + n.metrics.fanOut;
      const t = Math.min(1, total / Math.max(4, ctx.maxCoupling));
      return lerpGradient(t, [
        [0.15, 0.20, 0.30],
        [0.30, 0.50, 0.75],
        [0.75, 0.45, 0.85],
        [0.95, 0.85, 0.30]
      ]);
    }
    case "widget": {
      // Widget türüne göre belirgin renkler. Widget olmayan: nötr gri
      const tag = n.tags.find(t => t.startsWith("widget:"));
      if (!tag) return [0.22, 0.25, 0.30];
      const sub = tag.slice(7);
      const widgetColors: Record<string, [number, number, number]> = {
        "stateless":             [0.95, 0.30, 0.55],
        "stateful":              [0.55, 0.30, 0.95],
        "state":                 [0.40, 0.20, 0.75],
        "consumer":              [0.20, 0.85, 0.65],
        "consumer-stateful":     [0.10, 0.65, 0.85],
        "hook":                  [0.95, 0.65, 0.20],
        "hook-consumer":         [0.95, 0.45, 0.10],
        "inherited":             [0.85, 0.85, 0.30],
        "render-object":         [0.60, 0.40, 0.20],
        "preferred-size":        [0.45, 0.55, 0.65],
        "hook-consumer-stateful":[0.95, 0.20, 0.30],
      };
      return widgetColors[sub] ?? [0.95, 0.30, 0.55];
    }
    case "temporal": {
      const t = Math.min(1, n.metrics.churn / Math.max(1, ctx.maxChurn));
      return lerpGradient(t, [
        [0.20, 0.30, 0.50], // stabil koyu mavi
        [0.40, 0.80, 0.90], // açık mavi
        [1.00, 0.80, 0.20], // sarı (aktif)
        [1.00, 0.20, 0.10], // parlak kırmızı (kaynıyor)
        [1.00, 0.00, 0.60]  // mor-pembe (ekstrem)
      ]);
    }
  }

}

function lerpGradient(t: number, stops: [number, number, number][]): [number, number, number] {
  t = Math.max(0, Math.min(1, t));
  const scaled = t * (stops.length - 1);
  const i = Math.floor(scaled);
  const f = scaled - i;
  const a = stops[i];
  const b = stops[Math.min(stops.length - 1, i + 1)];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** Legend için — mod'un renk skalası için CSS gradient stringi. */
export function modeGradientCss(mode: ColorMode): string {
  const samples: string[] = [];
  const fakeNode = (loc: number, cyc: number, fi: number, fo: number): CityNode => ({
    id: "x", kind: "class", name: "", qualifiedName: "", path: "", parentId: null,
    childrenIds: [], lang: "dart", metrics: { 
      loc, cyclomatic: cyc, fanIn: fi, fanOut: fo,
      complexityScore: cyc / Math.max(1, loc),
      impact: 0,
      churn: 0,
      lastModified: 0
    }, 

    spatial: { center: [0, 0, 0], size: [1, 1, 1], boundingSphereRadius: 1 },
    tags: [],
    lodLevel: 1
  });
  const ctx: PaletteContext = { packageColorIdx: new Map(), maxLoc: 500, maxCoupling: 10, maxComplexityRatio: 0.5, maxChurn: 20 };
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    let c: [number, number, number];
    if (mode === "complexity") c = colorFor(fakeNode(100, Math.round(t * 35), 0, 0), mode, ctx);
    else if (mode === "size") c = colorFor(fakeNode(Math.round(Math.pow(2, t * 9)), 0, 0, 0), mode, ctx);
    else if (mode === "coupling") c = colorFor(fakeNode(100, 0, Math.round(t * 5), Math.round(t * 5)), mode, ctx);
    else if (mode === "temporal") {
      const fn = fakeNode(100, 0, 0, 0);
      fn.metrics.churn = t * 20;
      c = colorFor(fn, mode, { ...ctx, maxChurn: 20 });
    }
    else c = [0.5, 0.5, 0.9];

    samples.push(`rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`);
  }
  return `linear-gradient(to right, ${samples.join(",")})`;
}

export function modeLabels(mode: ColorMode): [string, string] {
  switch (mode) {
    case "complexity": return ["temiz", "riskli"];
    case "size": return ["küçük", "devasa"];
    case "coupling": return ["bağımsız", "merkezi"];
    case "temporal": return ["stabil", "akışkan"];
    case "package": return ["", ""];
    case "widget": return ["", ""];
  }

}

export function categoricalSwatches(graph: CityGraph, ctx: PaletteContext): { name: string; color: string }[] {
  const root = graph.nodes[graph.rootId];
  const items: { name: string; color: string }[] = [];
  const seen = new Set<number>();
  for (const cid of root.childrenIds) {
    const n = graph.nodes[cid];
    if (n.kind !== "package") continue;
    const idx = ctx.packageColorIdx.get(cid);
    if (idx === undefined || seen.has(idx)) continue;
    seen.add(idx);
    const [r, g, b] = CATEGORICAL[idx % CATEGORICAL.length];
    items.push({
      name: n.name,
      color: `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`
    });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}
