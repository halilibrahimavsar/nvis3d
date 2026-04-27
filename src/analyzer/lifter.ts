import type { CityGraph, CityNode, CityEdge, Metrics, SpatialData } from "../model.ts";
import type { SourceFile } from "./adapter.ts";
import { dartAdapter, _internal } from "./dart-adapter.ts";
import { stableHash as hash } from "../hash.ts";
// Git metrikleri tarayıcıda mevcut değil; varsayılan sıfır değerler kullanılır.


const { countCyclomatic } = _internal;

// Dizin/dosya path işlemleri — Node ve tarayıcıda ortak (yalnızca POSIX ayırıcı).
function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}
function basename(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? p : p.slice(i + 1);
}
function joinNorm(a: string, b: string): string {
  const parts = (a ? a.split("/") : []).concat(b.split("/"));
  const out: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function emptyMetrics(): Metrics {
  return { loc: 0, cyclomatic: 0, fanIn: 0, fanOut: 0, complexityScore: 0, impact: 0, churn: 0, lastModified: 0 };
}


function emptySpatial(): SpatialData {
  return { center: [0, 0, 0], size: [1, 1, 1], boundingSphereRadius: 1 };
}

function ensurePackage(
  nodes: Record<string, CityNode>,
  rootId: string,
  dirRel: string
): string {
  if (!dirRel || dirRel === "." || dirRel === "") return rootId;
  const parts = dirRel.split("/");
  let parentId = rootId;
  let accum = "";
  for (const p of parts) {
    accum = accum ? `${accum}/${p}` : p;
    const id = hash("pkg:" + accum);
    if (!nodes[id]) {
      nodes[id] = {
        id,
        kind: "package",
        name: p,
        qualifiedName: accum,
        path: accum,
        parentId,
        childrenIds: [],
        lang: "dart",
        metrics: emptyMetrics(),
        spatial: emptySpatial(),
        tags: [],
        lodLevel: 1
      };
      nodes[parentId].childrenIds.push(id);
    }
    parentId = id;
  }
  return parentId;
}

export async function buildGraph(sourceRoot: string, files: SourceFile[]): Promise<CityGraph> {
  const nodes: Record<string, CityNode> = {};
  const edges: CityEdge[] = [];
  const sources: Record<string, string> = {};
  
  const gitMetrics: Record<string, { churn: number; lastModified: number }> = {};


  const rootId = hash("root:" + sourceRoot);
  nodes[rootId] = {
    id: rootId,
    kind: "package",
    name: basename(sourceRoot) || "root",
    qualifiedName: "",
    path: "",
    parentId: null,
    childrenIds: [],
    lang: "dart",
    metrics: emptyMetrics(),
    spatial: emptySpatial(),
    tags: ["root"],
    lodLevel: 0
  };

  // 1. pass: lift per file
  const classByQName = new Map<string, string>();      // "path.dart#ClassName" → nodeId
  const classByBareName = new Map<string, string[]>(); // "ClassName" → [nodeId, ...]
  const pendingRefs: { from: string; targetName: string; kind: CityEdge["kind"]; sameFile: string }[] = [];
  const pendingImports: { from: string; importPath: string; fromFileRel: string }[] = [];

  for (const f of files) {
    let src: string;
    try { src = await f.readText(); } catch { continue; }
    sources[f.relPath] = src;

    const parsed = dartAdapter.parseFile(src);
    const pkgId = ensurePackage(nodes, rootId, dirname(f.relPath));

    const moduleId = hash("mod:" + f.relPath);
    const git = gitMetrics[f.relPath] || { churn: 0, lastModified: 0 };
    nodes[moduleId] = {
      id: moduleId,
      kind: "module",
      name: basename(f.relPath),
      qualifiedName: f.relPath,
      path: f.relPath,
      parentId: pkgId,
      childrenIds: [],
      lang: "dart",
      metrics: { 
        ...emptyMetrics(), 
        loc: src.split("\n").length,
        churn: git.churn,
        lastModified: git.lastModified
      },
      spatial: emptySpatial(),
      tags: [],
      lodLevel: 2
    };

    nodes[pkgId].childrenIds.push(moduleId);

    for (const imp of parsed.imports) {
      pendingImports.push({ from: moduleId, importPath: imp.target, fromFileRel: f.relPath });
    }

    for (const cls of parsed.classes) {
      const classId = hash(`cls:${f.relPath}#${cls.name}`);
      const classLoc = cls.endLine - cls.startLine + 1;
      const methodMetrics = cls.methods.reduce(
        (a, m) => {
          a.cyc += countCyclomatic(m.body);
          return a;
        },
        { cyc: 0 }
      );
      nodes[classId] = {
        id: classId,
        kind: "class",
        name: cls.name,
        qualifiedName: `${f.relPath}#${cls.name}`,
        path: f.relPath,
        span: { startLine: cls.startLine, endLine: cls.endLine },
        parentId: moduleId,
        childrenIds: [],
        lang: "dart",
        metrics: { 
          ...emptyMetrics(),
          loc: classLoc, 
          cyclomatic: methodMetrics.cyc, 
          fanIn: 0, fanOut: 0,
          complexityScore: methodMetrics.cyc / Math.max(1, classLoc),
          impact: 0
        },
        spatial: emptySpatial(),
        tags: cls.kind === "class" ? [] : [cls.kind],
        lodLevel: 3
      };
      nodes[moduleId].childrenIds.push(classId);
      classByQName.set(nodes[classId].qualifiedName, classId);
      const bare = classByBareName.get(cls.name) ?? [];
      bare.push(classId);
      classByBareName.set(cls.name, bare);

      for (const m of cls.methods) {
        const methodId = hash(`mth:${f.relPath}#${cls.name}.${m.name}@${m.startLine}`);
        const mloc = m.endLine - m.startLine + 1;
        nodes[methodId] = {
          id: methodId,
          kind: "method",
          name: m.name,
          qualifiedName: `${f.relPath}#${cls.name}.${m.name}`,
          path: f.relPath,
          span: { startLine: m.startLine, endLine: m.endLine },
          parentId: classId,
          childrenIds: [],
          lang: "dart",
          metrics: { 
            ...emptyMetrics(),
            loc: mloc, 
            cyclomatic: countCyclomatic(m.body), 
            fanIn: 0, fanOut: 0,
            complexityScore: countCyclomatic(m.body) / Math.max(1, mloc),
            impact: 0
          },
          spatial: emptySpatial(),
          tags: [],
          lodLevel: 4
        };
        nodes[classId].childrenIds.push(methodId);
      }

      if (cls.extendsName) {
        pendingRefs.push({ from: classId, targetName: cls.extendsName, kind: "extends", sameFile: f.relPath });
        // Flutter widget tespiti
        const base = cls.extendsName.replace(/<.*$/, "").trim();
        const flutterWidgetBases: Record<string, string> = {
          StatelessWidget: "stateless",
          StatefulWidget: "stateful",
          State: "state",
          ConsumerWidget: "consumer",
          ConsumerStatefulWidget: "consumer-stateful",
          HookWidget: "hook",
          HookConsumerWidget: "hook-consumer",
          InheritedWidget: "inherited",
          RenderObjectWidget: "render-object",
          PreferredSizeWidget: "preferred-size",
          StatefulHookConsumerWidget: "hook-consumer-stateful",
        };
        if (flutterWidgetBases[base]) {
          nodes[classId].tags.push("widget", `widget:${flutterWidgetBases[base]}`);
        }
      }
      for (const mx of cls.mixinNames) pendingRefs.push({ from: classId, targetName: mx, kind: "mixes", sameFile: f.relPath });
      for (const it of cls.implementsNames) pendingRefs.push({ from: classId, targetName: it, kind: "implements", sameFile: f.relPath });
    }

    // Top-level fonksiyonlar: sentetik "<file>::top" sınıfı altında toplanır
    if (parsed.topLevelFunctions.length > 0) {
      const tlId = hash(`cls:${f.relPath}#__top__`);
      nodes[tlId] = {
        id: tlId,
        kind: "class",
        name: "(top-level)",
        qualifiedName: `${f.relPath}#__top__`,
        path: f.relPath,
        parentId: moduleId,
        childrenIds: [],
        lang: "dart",
        metrics: { ...emptyMetrics() },
        spatial: emptySpatial(),
        tags: ["synthetic"],
        lodLevel: 3
      };
      nodes[moduleId].childrenIds.push(tlId);
      let tlLoc = 0, tlCyc = 0;
      for (const fn of parsed.topLevelFunctions) {
        const fnId = hash(`mth:${f.relPath}#__top__.${fn.name}@${fn.startLine}`);
        const fnLoc = fn.endLine - fn.startLine + 1;
        const fnCyc = countCyclomatic(fn.body);
        tlLoc += fnLoc; tlCyc += fnCyc;
        nodes[fnId] = {
          id: fnId, kind: "method", name: fn.name,
          qualifiedName: `${f.relPath}#${fn.name}`, path: f.relPath,
          span: { startLine: fn.startLine, endLine: fn.endLine },
          parentId: tlId, childrenIds: [], lang: "dart",
          metrics: { 
            ...emptyMetrics(),
            loc: fnLoc, cyclomatic: fnCyc, fanIn: 0, fanOut: 0,
            complexityScore: fnCyc / Math.max(1, fnLoc),
            impact: 0
          },
          spatial: emptySpatial(),
          tags: [],
          lodLevel: 4
        };
        nodes[tlId].childrenIds.push(fnId);
      }
      nodes[tlId].metrics.loc = tlLoc;
      nodes[tlId].metrics.cyclomatic = tlCyc;
      nodes[tlId].metrics.complexityScore = tlCyc / Math.max(1, tlLoc);
    }
  }

  // 2. geçiş: referans çözme
  const seenEdge = new Set<string>();
  const pushEdge = (e: Omit<CityEdge, "id">) => {
    const id = hash(`${e.from}->${e.to}:${e.kind}`);
    if (seenEdge.has(id)) return;
    seenEdge.add(id);
    edges.push({ ...e, id });
  };

  for (const ref of pendingRefs) {
    const sameKey = `${ref.sameFile}#${ref.targetName}`;
    let targetId = classByQName.get(sameKey);
    if (!targetId) {
      const candidates = classByBareName.get(ref.targetName);
      if (candidates && candidates.length === 1) targetId = candidates[0];
    }
    if (targetId) {
      pushEdge({ from: ref.from, to: targetId, kind: ref.kind, weight: 1, confidence: 0.9 });
    }
  }

  for (const imp of pendingImports) {
    if (imp.importPath.startsWith("dart:") || imp.importPath.startsWith("package:")) continue;
    const fromDir = dirname(imp.fromFileRel);
    const resolved = joinNorm(fromDir, imp.importPath);
    const targetModuleId = hash("mod:" + resolved);
    if (nodes[targetModuleId]) {
      pushEdge({ from: imp.from, to: targetModuleId, kind: "imports", weight: 1, confidence: 1 });
    }
  }

  // Fan-in / fan-out (kabaca sınıf seviyesi)
  for (const e of edges) {
    if (nodes[e.from]) nodes[e.from].metrics.fanOut++;
    if (nodes[e.to]) nodes[e.to].metrics.fanIn++;
  }

  // Paket/modül LOC & cyclomatic toplamları (bottom-up)
  const order = topoChildrenFirst(nodes, rootId);
  for (const id of order) {
    const n = nodes[id];
    if (n.kind === "package" || n.kind === "module") {
      let loc = n.kind === "module" ? n.metrics.loc : 0;
      let cyc = 0;
      let churn = n.kind === "module" ? n.metrics.churn : 0;
      for (const cid of n.childrenIds) {
        const c = nodes[cid];
        if (n.kind === "package") loc += c.metrics.loc;
        cyc += c.metrics.cyclomatic;
        churn += c.metrics.churn;
      }
      n.metrics.loc = loc;
      n.metrics.cyclomatic = cyc;
      n.metrics.churn = churn;

    }
  }

  // Hotspot labels and impact calculation
  for (const n of Object.values(nodes)) {
    if (n.kind === "class") {
      const ratio = n.metrics.complexityScore;
      if (n.metrics.loc > 300) n.tags.push("god-class");
      if (ratio > 0.3) n.tags.push("hotspot");
      
      // Impact = size * (1 + coupling)
      n.metrics.impact = Math.log10(1 + n.metrics.loc) * (1 + n.metrics.fanIn * 0.5);
    }
  }

  return {
    rootId,
    nodes,
    edges,
    generatedAt: new Date().toISOString(),
    sourceRoot,
    sources
  };
}

function topoChildrenFirst(nodes: Record<string, CityNode>, rootId: string): string[] {
  const out: string[] = [];
  const visit = (id: string) => {
    const n = nodes[id];
    if (!n) return;
    for (const c of n.childrenIds) visit(c);
    out.push(id);
  };
  visit(rootId);
  return out;
}
