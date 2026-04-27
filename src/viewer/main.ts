import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { CityGraph, CityNode } from "../model.ts";
import { layout, DEFAULT_LAYOUT, type Placement, type LayoutOptions, type LayoutArrangement, type SizeMetric } from "./layout.ts";
import { FlyController, flyTo } from "./fly.ts";
import {
  buildPalette, colorFor, packageBaseColor, moduleColor,
  modeGradientCss, modeLabels, categoricalSwatches,
  type ColorMode, type PaletteContext
} from "./palette.ts";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { Atmosphere } from "./atmosphere.ts";
import { highlightDart } from "./highlight.ts";
import { TreePanel } from "./treePanel.ts";
import { installShortcuts } from "./shortcuts.ts";
// @ts-ignore — Vite worker import
import AnalyzerWorker from "../analyzer/worker.ts?worker";




const worldOffset = new THREE.Vector2(0, 0);

// --- DOM ---

const app = document.getElementById("app")!;
const info = document.getElementById("info")!;
const pickBtn = document.getElementById("pick-btn") as HTMLButtonElement;
const dirPicker = document.getElementById("dir-picker") as HTMLInputElement;
const flyBtn = document.getElementById("fly-btn") as HTMLButtonElement;

const statusEl = document.getElementById("status")!;
const searchEl = document.getElementById("search") as HTMLInputElement;
const codeModal = document.getElementById("code-modal")!;
const codeTitle = document.getElementById("code-title")!;
const codeSub = document.getElementById("code-sub")!;
const codeBody = document.getElementById("code-body")!;
const codeEditorEl = document.getElementById("code-editor")!;
const breadcrumb = document.getElementById("breadcrumb")!;
const modeBtns = document.getElementById("mode-btns")!;
const modeGradient = document.getElementById("mode-gradient")!;
const modeScale = document.getElementById("mode-scale")!;
const modeHint = document.getElementById("mode-hint")!;
const pkgList = document.getElementById("pkg-list")!;
const tourBtn = document.getElementById("tour-btn") as HTMLButtonElement;
const progressBar = document.getElementById("progress-bar")!;
const progressFill = progressBar.querySelector(".fill") as HTMLElement;
const codeFindEl = document.getElementById("code-find") as HTMLInputElement;
const codeFindInfo = document.getElementById("code-find-info")!;
const codeFindPrev = document.getElementById("code-find-prev") as HTMLButtonElement;
const codeFindNext = document.getElementById("code-find-next") as HTMLButtonElement;
const codeCopy = document.getElementById("code-copy") as HTMLButtonElement;
const sidebarEl = document.getElementById("sidebar")!;
const loadingOverlay = document.getElementById("loading-overlay")!;
const loPhase = document.getElementById("lo-phase-text")!;
const loFill = document.getElementById("lo-fill") as HTMLElement;
const loMeta = document.getElementById("lo-meta")!;
function showLoading(phase: string, pct: number, meta = "") {
  loadingOverlay.classList.add("visible");
  loPhase.textContent = phase;
  loFill.style.width = Math.max(0, Math.min(100, pct)) + "%";
  loMeta.textContent = meta;
}
function hideLoading() { loadingOverlay.classList.remove("visible"); }
document.getElementById("code-close")!.addEventListener("click", () => codeModal.classList.remove("visible"));

let tourMode = false;
let tourIndex = 0;
let tourTimer: any = null;

const pkgToBldgInstances = new Map<string, number[]>();
const bldgColors: THREE.Color[] = [];

// --- Three.js ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x222222); // Biraz daha açık renk
scene.fog = new THREE.Fog(0x0a101a, 350, 1500);

const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 3500);
camera.position.set(80, 110, 160);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = false; // performans: gölgesiz ama emissive + HDR tonlama
renderer.toneMapping = THREE.NoToneMapping; // Let OutputPass handle it
renderer.toneMappingExposure = 1.0;
app.appendChild(renderer.domElement);
(window as any).v3dRenderer = renderer;


const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(window.innerWidth, window.innerHeight);
labelRenderer.domElement.style.position = "absolute";
labelRenderer.domElement.style.top = "0";
labelRenderer.domElement.style.left = "0";
labelRenderer.domElement.style.pointerEvents = "none";
app.appendChild(labelRenderer.domElement);



// Debug globals
// Debug globals placeholder
(window as any).v3d = { scene, camera, renderer };


// --- Post Processing (DISABLED) ---
// --- Post Processing ---
const composer = new EffectComposer(renderer);
composer.setSize(window.innerWidth, window.innerHeight); 
composer.addPass(new RenderPass(scene, camera));
// Bloom'u nazik tut — yüksek değerler "yapay güneş" hâlesi yaratıyor.
// strength=0.35, radius=0.6, threshold=0.85 → sadece gerçekten parlak vurgular bloom alır.
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.35, 0.6, 0.85);
composer.addPass(bloomPass);
(window as any).bloomPass = bloomPass; // Konsoldan ayar yapılabilir
composer.addPass(new OutputPass());





const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 0, 0);
// Touchpad odaklı ayarlar
controls.zoomSpeed = 0.6;
controls.rotateSpeed = 0.55;
controls.panSpeed = 0.9;
controls.screenSpacePanning = true;
controls.zoomToCursor = true;
controls.minDistance = 2;
controls.maxDistance = 2500;
controls.maxPolarAngle = Math.PI * 0.495;
controls.mouseButtons = {
  LEFT: THREE.MOUSE.ROTATE,
  MIDDLE: THREE.MOUSE.DOLLY,
  RIGHT: THREE.MOUSE.PAN,
};
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
controls.keyPanSpeed = 18;
controls.listenToKeyEvents(window as any);

// Touchpad: shift+sürükle = pan (laptop kullanıcıları için sağ-tık şartı kalksın)
let touchpadPanActive = false;
renderer.domElement.addEventListener("pointerdown", (e: PointerEvent) => {
  if (e.shiftKey && e.pointerType === "mouse" && e.button === 0) {
    touchpadPanActive = true;
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  }
});
window.addEventListener("pointerup", () => {
  if (touchpadPanActive) {
    touchpadPanActive = false;
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  }
});

const fly = new FlyController(camera, controls.target);

// Complete debug globals
(window as any).v3d = { scene, camera, renderer, composer, controls, fly };
(window as any).worldOffset = worldOffset;


// Aydınlatma — hafif mavi gökyüzü + sıcak anahtar ışık + karşı dolgu
scene.add(new THREE.HemisphereLight(0xa8c8ff, 0x0a0d14, 0.7));
const key = new THREE.DirectionalLight(0xfff2d6, 0.85);
key.position.set(120, 200, 90);
scene.add(key);
const fill = new THREE.DirectionalLight(0x4a7fb8, 0.45);
fill.position.set(-80, 60, -120);
scene.add(fill);

// Zemin: koyu disk + ince cadde ızgarası
const groundMat = new THREE.MeshBasicMaterial({ color: 0x05080d, transparent: true, opacity: 0.95 });
const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 64), groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.6;
scene.add(ground);
const grid = new THREE.GridHelper(1600, 160, 0x223040, 0x12181f);
(grid.material as THREE.Material).transparent = true;
(grid.material as THREE.Material).opacity = 0.45;
grid.position.y = -0.5;
scene.add(grid);
// İkinci, daha kalın ana cadde ızgarası
const avenueGrid = new THREE.GridHelper(1600, 16, 0x3a4a5c, 0x1a2330);
(avenueGrid.material as THREE.Material).transparent = true;
(avenueGrid.material as THREE.Material).opacity = 0.55;
avenueGrid.position.y = -0.48;
scene.add(avenueGrid);

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
});

interface MeshEntry {
  mesh: THREE.Mesh;
  placement: Placement;
  outline?: THREE.LineSegments;
  floorLines?: THREE.LineSegments;
  baseEmissive: number;
  labelEl?: HTMLDivElement;
  labelObj?: CSS2DObject;
  labelAnchor?: THREE.Object3D;
  statsEl?: HTMLDivElement;
  pkgLabelObj?: CSS2DObject;
  sourceObj?: CSS2DObject;
  sourceAnchor?: THREE.Object3D;
  dimmed: boolean;
}
const meshes: MeshEntry[] = [];
const meshById = new Map<string, MeshEntry>();
let graph: CityGraph | null = null;
let palette: PaletteContext | null = null;
let colorMode: ColorMode = "complexity";
let edgeLines: THREE.Object3D | null = null;
let flowParticles: THREE.Points | null = null;
let particleData: { curve: THREE.QuadraticBezierCurve3; progress: number; speed: number; col: number[] }[] = [];
const animatedEntries: MeshEntry[] = []; // hotspot nabız


// --- Instancing ---
let bldgInstances: THREE.InstancedMesh | null = null;
const bldgInstanceToId = new Map<number, string>();
const idToBldgInstance = new Map<string, number>();
const _tempMatrix = new THREE.Matrix4();
const _tempColor = new THREE.Color();

let placements: Placement[] = [];
let layoutOpts: LayoutOptions = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem("nvis3d.layout") || "null");
    if (saved && typeof saved === "object") return { ...DEFAULT_LAYOUT, ...saved };
  } catch {}
  return { ...DEFAULT_LAYOUT };
})();
function persistLayout() {
  try { localStorage.setItem("nvis3d.layout", JSON.stringify(layoutOpts)); } catch {}
}
function syncMapConfigUI() {
  document.querySelectorAll<HTMLButtonElement>("#map-arrangement button").forEach(b => b.classList.toggle("active", b.dataset.arr === layoutOpts.arrangement));
  document.querySelectorAll<HTMLButtonElement>("#map-height button").forEach(b => b.classList.toggle("active", b.dataset.h === layoutOpts.heightMetric));
  document.querySelectorAll<HTMLButtonElement>("#map-width button").forEach(b => b.classList.toggle("active", b.dataset.w === layoutOpts.widthMetric));
  const slider = document.getElementById("map-height-scale") as HTMLInputElement | null;
  const out = document.getElementById("map-height-scale-val");
  if (slider) slider.value = String(layoutOpts.heightScale);
  if (out) out.textContent = layoutOpts.heightScale.toFixed(2) + "×";
}
function bindMapConfig() {
  document.querySelectorAll<HTMLButtonElement>("#map-arrangement button").forEach(b => {
    b.addEventListener("click", () => { layoutOpts.arrangement = b.dataset.arr as LayoutArrangement; persistLayout(); syncMapConfigUI(); rebuildLayout(); });
  });
  document.querySelectorAll<HTMLButtonElement>("#map-height button").forEach(b => {
    b.addEventListener("click", () => { layoutOpts.heightMetric = b.dataset.h as SizeMetric; persistLayout(); syncMapConfigUI(); rebuildLayout(); });
  });
  document.querySelectorAll<HTMLButtonElement>("#map-width button").forEach(b => {
    b.addEventListener("click", () => { layoutOpts.widthMetric = b.dataset.w as SizeMetric; persistLayout(); syncMapConfigUI(); rebuildLayout(); });
  });
  const slider = document.getElementById("map-height-scale") as HTMLInputElement | null;
  let sliderTimer: any = null;
  slider?.addEventListener("input", () => {
    layoutOpts.heightScale = parseFloat(slider.value);
    syncMapConfigUI();
    clearTimeout(sliderTimer);
    sliderTimer = setTimeout(() => { persistLayout(); rebuildLayout(); }, 250);
  });
  document.getElementById("map-reset")?.addEventListener("click", () => {
    layoutOpts = { ...DEFAULT_LAYOUT };
    persistLayout();
    syncMapConfigUI();
    rebuildLayout();
  });
  syncMapConfigUI();
}
bindMapConfig();

// === Faz 4: Komut paleti (Ctrl+P) ===
const paletteModal = document.getElementById("palette-modal") as HTMLElement;
const paletteInput = document.getElementById("palette-input") as HTMLInputElement;
const paletteResults = document.getElementById("palette-results") as HTMLElement;
const paletteCount = document.getElementById("palette-count") as HTMLElement;
let paletteItems: { id: string; name: string; path: string; kind: string; score: number }[] = [];
let paletteSel = 0;

function openPalette() {
  if (!graph) return;
  paletteModal.style.display = "flex";
  paletteInput.value = "";
  paletteInput.focus();
  runPalette("");
}
function closePalette() {
  paletteModal.style.display = "none";
}
function fuzzyScore(q: string, s: string): number {
  if (!q) return 0;
  s = s.toLowerCase(); q = q.toLowerCase();
  let qi = 0, si = 0, score = 0, run = 0;
  while (qi < q.length && si < s.length) {
    if (s[si] === q[qi]) { score += 2 + run; run += 1; qi++; }
    else { run = 0; }
    si++;
  }
  if (qi < q.length) return -1;
  // Tam eşleşme bonusu
  const idx = s.indexOf(q);
  if (idx >= 0) score += 10 + Math.max(0, 5 - idx);
  return score;
}
function runPalette(q: string) {
  if (!graph) return;
  const all = Object.values(graph.nodes).filter(n => n.kind !== "package");
  const items: { id: string; name: string; path: string; kind: string; score: number }[] = [];
  if (!q.trim()) {
    // Boşken en yüksek impact'leri göster
    for (const n of all) items.push({ id: n.id, name: n.name, path: n.path, kind: n.kind, score: n.metrics.impact });
    items.sort((a, b) => b.score - a.score);
  } else {
    for (const n of all) {
      const s1 = fuzzyScore(q, n.name);
      const s2 = fuzzyScore(q, n.qualifiedName) * 0.6;
      const s3 = fuzzyScore(q, n.path) * 0.3;
      const score = Math.max(s1, s2, s3);
      if (score > 0) items.push({ id: n.id, name: n.name, path: n.path, kind: n.kind, score });
    }
    items.sort((a, b) => b.score - a.score);
  }
  paletteItems = items.slice(0, 50);
  paletteSel = 0;
  renderPalette(q);
}
function renderPalette(q: string) {
  if (paletteItems.length === 0) {
    paletteResults.innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-dim);font-style:italic">eşleşme yok</div>`;
    paletteCount.textContent = "";
    return;
  }
  const kindIcons: Record<string, string> = { module: "📄", class: "◇", method: "ƒ", function: "ƒ" };
  const kindColors: Record<string, string> = { module: "color:#c8d1dc;background:rgba(200,209,220,0.1)", class: "color:#ffcf6b;background:rgba(255,207,107,0.1)", method: "color:#c792ea;background:rgba(199,146,234,0.1)", function: "color:#c792ea;background:rgba(199,146,234,0.1)" };
  const ql = q.toLowerCase();
  function hl(s: string) {
    if (!ql) return escapeHtml(s);
    const i = s.toLowerCase().indexOf(ql);
    if (i < 0) return escapeHtml(s);
    return escapeHtml(s.slice(0, i)) + `<mark>${escapeHtml(s.slice(i, i + ql.length))}</mark>` + escapeHtml(s.slice(i + ql.length));
  }
  paletteResults.innerHTML = paletteItems.map((it, i) => `
    <div class="pi-row${i === paletteSel ? " sel" : ""}" data-i="${i}">
      <span class="pi-icon">${kindIcons[it.kind] || "•"}</span>
      <span class="pi-name">${hl(it.name)}</span>
      <span class="pi-kind" style="${kindColors[it.kind] || ""}">${it.kind}</span>
      <span class="pi-path">${escapeHtml(it.path)}</span>
    </div>
  `).join("");
  paletteCount.textContent = `${paletteItems.length} sonuç`;
  paletteResults.querySelectorAll<HTMLElement>(".pi-row").forEach(row => {
    row.addEventListener("click", (e) => {
      paletteSel = parseInt(row.dataset.i!, 10);
      activatePaletteSelection(e.shiftKey);
    });
    row.addEventListener("mouseenter", () => {
      paletteSel = parseInt(row.dataset.i!, 10);
      paletteResults.querySelectorAll(".pi-row").forEach(r => r.classList.remove("sel"));
      row.classList.add("sel");
    });
  });
  // Seçili satırı görünür kıl
  const cur = paletteResults.querySelector(".pi-row.sel") as HTMLElement | null;
  cur?.scrollIntoView({ block: "nearest" });
}
function activatePaletteSelection(showSrc = false) {
  const it = paletteItems[paletteSel];
  if (!it || !graph) return;
  const n = graph.nodes[it.id];
  closePalette();
  enterFocus(it.id);
  showInfo(n);
  if (showSrc && n.span && graph.sources[n.path]) showSource(n);
}
paletteInput.addEventListener("input", () => runPalette(paletteInput.value));
paletteInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); closePalette(); }
  else if (e.key === "ArrowDown") { e.preventDefault(); paletteSel = Math.min(paletteItems.length - 1, paletteSel + 1); renderPalette(paletteInput.value); }
  else if (e.key === "ArrowUp")   { e.preventDefault(); paletteSel = Math.max(0, paletteSel - 1); renderPalette(paletteInput.value); }
  else if (e.key === "Enter")     { e.preventDefault(); activatePaletteSelection(e.shiftKey); }
});
paletteModal.addEventListener("click", (e) => { if (e.target === paletteModal) closePalette(); });
window.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p" && !codeModal.classList.contains("visible")) {
    e.preventDefault();
    openPalette();
  }
});
document.getElementById("palette-btn")?.addEventListener("click", openPalette);

// === Screenshot ===
document.getElementById("screenshot-btn")?.addEventListener("click", () => {
  try {
    // Bir kare zorla render et (composer kullanılıyor)
    composer.render();
    const url = renderer.domElement.toDataURL("image/png");
    const a = document.createElement("a");
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    a.href = url;
    a.download = `nvis3d-${ts}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    showToast("📸 Ekran görüntüsü kaydedildi");
  } catch (err) {
    showToast("⚠ Ekran görüntüsü alınamadı");
    console.warn(err);
  }
});

// === Saved Views (localStorage) ===
interface SavedView {
  name: string;
  cam: [number, number, number];
  tgt: [number, number, number];
  focusId?: string | null;
  colorMode?: ColorMode;
}
function loadSavedViews(): SavedView[] {
  try { return JSON.parse(localStorage.getItem("nvis3d.views") || "[]"); } catch { return []; }
}
function persistViews(views: SavedView[]) {
  try { localStorage.setItem("nvis3d.views", JSON.stringify(views)); } catch {}
}
function renderSavedViews() {
  const el = document.getElementById("saved-views");
  if (!el) return;
  const views = loadSavedViews();
  if (views.length === 0) { el.innerHTML = ""; return; }
  el.innerHTML = views.map((v, i) => `
    <button class="view-chip" data-i="${i}" title="Bu görünüme zıpla — sağ tık: sil"
      style="background:rgba(255,207,107,0.12);border:1px solid rgba(255,207,107,0.3);color:#ffcf6b;padding:4px 10px;border-radius:14px;cursor:pointer;font:inherit;font-size:11px">⭐ ${escapeHtml(v.name)}</button>
  `).join("");
  el.querySelectorAll<HTMLButtonElement>(".view-chip").forEach(b => {
    b.addEventListener("click", () => {
      const v = loadSavedViews()[parseInt(b.dataset.i!, 10)];
      if (!v) return;
      flyTo(camera, controls.target, controls.target,
        { center: new THREE.Vector3(...v.tgt), radius: 30 }, 800);
      // Hedeflenen kamera ofsetini de uygula
      const t0 = performance.now();
      const startCam = camera.position.clone();
      const endCam = new THREE.Vector3(...v.cam);
      function step() {
        const p = Math.min(1, (performance.now() - t0) / 800);
        const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        camera.position.lerpVectors(startCam, endCam, e);
        if (p < 1) requestAnimationFrame(step);
      }
      step();
      if (v.colorMode) {
        colorMode = v.colorMode;
        modeBtns.querySelectorAll("button").forEach(bb => bb.classList.toggle("active", (bb as HTMLElement).dataset.mode === colorMode));
        recolorAll(); updateLegend();
      }
      if (v.focusId && graph?.nodes[v.focusId]) { enterFocus(v.focusId); showInfo(graph.nodes[v.focusId]); }
      showToast(`⭐ "${v.name}" yüklendi`);
    });
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const views = loadSavedViews();
      views.splice(parseInt(b.dataset.i!, 10), 1);
      persistViews(views); renderSavedViews();
      showToast("görünüm silindi");
    });
  });
}
document.getElementById("save-view-btn")?.addEventListener("click", () => {
  const name = prompt("Görünüm adı:", focusedId && graph ? graph.nodes[focusedId].name : "Görünüm");
  if (!name) return;
  const views = loadSavedViews();
  views.push({
    name,
    cam: [camera.position.x, camera.position.y, camera.position.z],
    tgt: [controls.target.x, controls.target.y, controls.target.z],
    focusId: focusedId,
    colorMode,
  });
  persistViews(views);
  renderSavedViews();
  showToast(`⭐ "${name}" kaydedildi`);
});
renderSavedViews();
function rebuildLayout() {
  if (!graph) return;
  showToast("🗺 Harita yeniden hesaplanıyor…", 1200);
  // Kamera durumunu koru
  const camPos = camera.position.clone();
  const tgt = controls.target.clone();
  clearScene();
  build();
  if (graph.worldBounds) {
    const b = graph.worldBounds;
    const dx = b.max[0] - b.min[0], dy = b.max[1] - b.min[1], dz = b.max[2] - b.min[2];
    fly.setWorldScale(Math.sqrt(dx * dx + dy * dy + dz * dz));
  }
  treePanel.setGraph(graph);
  camera.position.copy(camPos);
  controls.target.copy(tgt);
}
const atmosphere = new Atmosphere(scene);



function setStatus(s: string) { statusEl.textContent = s; }

function clearScene() {
  exitFocus();
  for (const m of meshes) {
    if (m.mesh) {
      scene.remove(m.mesh);
      (m.mesh.material as THREE.Material).dispose?.();
    }
    if (m.outline) { scene.remove(m.outline); (m.outline.geometry as THREE.BufferGeometry).dispose(); (m.outline.material as THREE.Material).dispose?.(); }
    if (m.floorLines) { scene.remove(m.floorLines); (m.floorLines.geometry as THREE.BufferGeometry).dispose(); (m.floorLines.material as THREE.Material).dispose?.(); }
    if (m.labelAnchor) scene.remove(m.labelAnchor);
    if (m.sourceAnchor) scene.remove(m.sourceAnchor);
  }
  if (bldgInstances) {
    scene.remove(bldgInstances);
    bldgInstances.geometry.dispose();
    (bldgInstances.material as THREE.Material).dispose();
    bldgInstances = null;
  }
  meshes.length = 0;
  meshById.clear();
  bldgInstanceToId.clear();
  idToBldgInstance.clear();
  pkgToBldgInstances.clear();
  bldgColors.length = 0;
  animatedEntries.length = 0;
  if (edgeLines) { scene.remove(edgeLines); edgeLines = null; }
  if (flowParticles) {
    scene.remove(flowParticles);
    flowParticles.geometry.dispose();
    (flowParticles.material as THREE.Material).dispose();
    flowParticles = null;
    particleData = [];
  }
  atmosphere.clear();
}


/** Metod binasının içine cyclomatic'e göre N yatay kat çizgisi üretir. */
function makeFloorLines(mesh: THREE.Mesh, floors: number): THREE.LineSegments | null {
  if (floors < 1) return null;
  const w = mesh.scale.x, h = mesh.scale.y, d = mesh.scale.z;
  const positions: number[] = [];
  const hx = w / 2, hz = d / 2;
  for (let i = 1; i <= floors; i++) {
    const y = -h / 2 + (h * i) / (floors + 1);
    positions.push(-hx, y, -hz,  hx, y, -hz);
    positions.push( hx, y, -hz,  hx, y,  hz);
    positions.push( hx, y,  hz, -hx, y,  hz);
    positions.push(-hx, y,  hz, -hx, y, -hz);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 });
  const lines = new THREE.LineSegments(geom, mat);
  lines.position.copy(mesh.position);
  return lines;
}

function build() {
  if (!graph) return;
  palette = buildPalette(graph);
  placements = layout(graph, layoutOpts);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const edgeGeoCache = new THREE.EdgesGeometry(boxGeo);

  // Instancing hazırlığı
  const bldgPlacements = placements.filter(p => p.kind === "class" || p.kind === "method");
  const pkgPlacements = placements.filter(p => p.kind === "package" || p.kind === "module");

  if (bldgPlacements.length > 0) {
    const bldgMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.4,
      metalness: 0.3,
      emissive: 0x112233,
      emissiveIntensity: 0.2
    });
    bldgInstances = new THREE.InstancedMesh(boxGeo, bldgMat, bldgPlacements.length);
    bldgInstances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bldgInstances.frustumCulled = false; // Önemli: Instance'lar çok dağılıksa tüm mesh'in cull edilmesini engeller
    scene.add(bldgInstances);
  }

  let cx = 0, cz = 0, n = 0;
  for (const p of placements) if (p.kind === "package" && p.node.tags.includes("root")) { cx = p.x; cz = p.z; n++; }
  if (n === 0 && placements.length > 0) { 
    for (const p of placements) { cx += p.x; cz += p.z; } 
    cx /= placements.length; 
    cz /= placements.length; 
  }
  
  // NaN kontrolü
  if (isNaN(cx)) cx = 0;
  if (isNaN(cz)) cz = 0;
  
  worldOffset.set(cx, cz);
  console.log(`[viewer] worldOffset: ${cx.toFixed(2)}, ${cz.toFixed(2)} | Binalar: ${bldgPlacements.length}`);


  // 1. Paketler ve Modüller (Normal Mesh - sayıları az olduğu için)
  for (const p of pkgPlacements) {
    const baseColor = computeColor(p);
    const color = new THREE.Color(...baseColor);
    const isTopPkg = p.kind === "package" && !p.node.tags.includes("root") && p.node.parentId === graph.rootId;
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: p.kind === "module" ? 0.7 : 0.85,
      metalness: p.kind === "module" ? 0.15 : 0.05,
      emissive: color.clone().multiplyScalar(p.kind === "module" ? 0.18 : 0.12),
      emissiveIntensity: 0.7,
    });
    const mesh = new THREE.Mesh(boxGeo, mat);
    mesh.scale.set(Math.max(0.01, p.w), Math.max(0.05, p.h), Math.max(0.01, p.d));
    mesh.position.set(p.x - cx, p.y + p.h / 2, p.z - cz);
    mesh.userData = { id: p.id, placement: p };
    scene.add(mesh);

    // Kaldırım/Cadde: üst-seviye paket altına biraz daha geniş, sıcak gri bir taban plakası
    if (isTopPkg) {
      const sidewalkPad = 1.4;
      const sidewalkH = 0.18;
      const sidewalkMat = new THREE.MeshStandardMaterial({
        color: 0x2a313d,
        roughness: 0.9,
        metalness: 0.0,
        emissive: 0x0a0d14,
        emissiveIntensity: 0.4,
      });
      const sidewalk = new THREE.Mesh(boxGeo, sidewalkMat);
      sidewalk.scale.set(p.w + sidewalkPad * 2, sidewalkH, p.d + sidewalkPad * 2);
      sidewalk.position.set(p.x - cx, p.y - sidewalkH / 2 + 0.02, p.z - cz);
      scene.add(sidewalk);

      // Mahallenin ışıklı sınır şeridi (sokak çizgisi)
      const stripeGeo = new THREE.BufferGeometry();
      const w = p.w / 2 + sidewalkPad * 0.5;
      const dh = p.d / 2 + sidewalkPad * 0.5;
      const y = p.y + 0.05;
      const cxw = p.x - cx, czw = p.z - cz;
      stripeGeo.setAttribute("position", new THREE.Float32BufferAttribute([
        cxw - w, y, czw - dh,  cxw + w, y, czw - dh,
        cxw + w, y, czw - dh,  cxw + w, y, czw + dh,
        cxw + w, y, czw + dh,  cxw - w, y, czw + dh,
        cxw - w, y, czw + dh,  cxw - w, y, czw - dh,
      ], 3));
      const stripeMat = new THREE.LineBasicMaterial({
        color: color.clone().multiplyScalar(2.0),
        transparent: true, opacity: 0.85,
      });
      scene.add(new THREE.LineSegments(stripeGeo, stripeMat));
    }

    const entry: MeshEntry = { mesh, placement: p, baseEmissive: 0x000000, dimmed: false };

    const edgeCol = p.kind === "package"
      ? new THREE.Color(...packageBaseColor(palette.packageColorIdx.get(p.id) ?? 0, 0)).multiplyScalar(5.5)
      : new THREE.Color(...moduleColor(palette.packageColorIdx.get(p.id) ?? 0, 0)).multiplyScalar(3.0);
    const outlineMat = new THREE.LineBasicMaterial({
      color: edgeCol,
      transparent: true,
      opacity: p.kind === "package" ? 0.85 : 0.55
    });
    const outline = new THREE.LineSegments(edgeGeoCache, outlineMat);
    outline.scale.copy(mesh.scale);
    outline.position.copy(mesh.position);
    scene.add(outline);
    entry.outline = outline;

    // Paket etiketleri
    const isTop = p.kind === "package" && !p.node.tags.includes("root") && p.node.parentId === graph.rootId;
    if (p.kind === "package" && !p.node.tags.includes("root")) {
      const lbl = document.createElement("div");
      lbl.className = "pkg-label" + (isTop ? "" : " sub");
      lbl.textContent = p.node.name;
      const obj = new CSS2DObject(lbl);
      obj.position.set(0, 0.8, 0);
      mesh.add(obj);
      entry.pkgLabelObj = obj;
    }

    meshes.push(entry);
    meshById.set(p.id, entry);
  }

  // 2. Binalar (Instanced Mesh)
  let bIdx = 0;
  for (const p of bldgPlacements) {
    const color = new THREE.Color(...computeColor(p));
    const pos = new THREE.Vector3(p.x - cx, p.y + p.h / 2, p.z - cz);
    const scale = new THREE.Vector3(Math.max(0.01, p.w), Math.max(0.05, p.h), Math.max(0.01, p.d));
    
    _tempMatrix.compose(pos, new THREE.Quaternion(), scale);
    bldgInstances!.setMatrixAt(bIdx, _tempMatrix);
    
    // Hafif emissive ekleyerek binaların "parlamasını" sağlıyoruz
    const emissive = color.clone().multiplyScalar(0.15);
    bldgInstances!.setColorAt(bIdx, color);
    bldgColors[bIdx] = color.clone();
    // Not: InstancedMesh'te her örnek için farklı emissive desteklenmez (custom shader gerek).
    // Şimdilik ana materyale global bir emissive veriyoruz.

    const entry: MeshEntry = { 
      mesh: null as any, // Instanced olduğu için ana mesh yok
      placement: p, 
      baseEmissive: 0x000000, 
      dimmed: false 
    };

    bldgInstanceToId.set(bIdx, p.id);
    idToBldgInstance.set(p.id, bIdx);

    // Ada (ada kökü) eşleştirmesi
    let curr: CityNode | undefined = p.node;
    while (curr && curr.parentId && curr.parentId !== graph.rootId) {
      curr = graph.nodes[curr.parentId];
    }
    if (curr && curr.id) {
      if (!pkgToBldgInstances.has(curr.id)) pkgToBldgInstances.set(curr.id, []);
      pkgToBldgInstances.get(curr.id)!.push(bIdx);
    }

    // Bina etiketleri
    if (!p.node.tags.includes("synthetic")) {
      const wrapper = document.createElement("div");
      wrapper.className = "bldg-label" + (p.kind === "method" ? " method" : "");
      wrapper.innerHTML = `
        <div class="name">${escapeHtml(p.node.name)}</div>
        <div class="stats">
          <div class="r"><b>LOC</b><span>${p.node.metrics.loc}</span></div>
          <div class="r"><b>cyc</b><span>${p.node.metrics.cyclomatic}</span></div>
          <div class="r"><b>fan-in/out</b><span>${p.node.metrics.fanIn} / ${p.node.metrics.fanOut}</span></div>
          ${p.node.tags.length ? `<div class="tags">${p.node.tags.map(t => `<span class="${t}">${t}</span>`).join("")}</div>` : ""}
        </div>
      `;
      const obj = new CSS2DObject(wrapper);
      const anchor = new THREE.Object3D();
      anchor.position.copy(pos);
      anchor.position.y += scale.y / 2 + 0.8;
      if (p.labelY !== undefined) anchor.position.y = p.labelY;

      scene.add(anchor);
      anchor.add(obj);
      entry.labelEl = wrapper;
      entry.labelObj = obj;
      entry.labelAnchor = anchor;
      entry.statsEl = wrapper.querySelector(".stats") as HTMLDivElement;
    }

    // Metod iç katları (yakınlaşınca normal mesh olarak eklenecek, şimdilik atlıyoruz veya gizli mesh tutuyoruz)
    // Performans için kat çizgilerini sadece odaklanınca veya çok yaklaşınca üretebiliriz.

    if (p.node.tags.includes("hotspot") || p.node.tags.includes("god-class")) {
      animatedEntries.push(entry);
    }

    meshes.push(entry);
    meshById.set(p.id, entry);
    bIdx++;
  }

  if (bldgInstances) bldgInstances.instanceMatrix.needsUpdate = true;
  if (bldgInstances) bldgInstances.instanceColor!.needsUpdate = true;

  drawEdges(cx, cz);
  updateLegend();
  console.log(`[viewer] ${meshes.length} düğüm (Instanced: ${bldgPlacements.length})`);
}

function computeColor(p: Placement): [number, number, number] {
  if (!palette) return [0.3, 0.3, 0.3];
  const idx = palette.packageColorIdx.get(p.id) ?? 0;
  const depth = (p.node.qualifiedName.match(/\//g) || []).length;
  if (p.kind === "package") return packageBaseColor(idx, depth);
  if (p.kind === "module") return moduleColor(idx, depth);
  return colorFor(p.node, colorMode, palette);
}

function recolorAll() {
  for (const entry of meshes) {
    const [r, g, b] = computeColor(entry.placement);
    const instIdx = idToBldgInstance.get(entry.placement.id);
    if (instIdx !== undefined && bldgInstances) {
      _tempColor.setRGB(r, g, b);
      bldgInstances.setColorAt(instIdx, _tempColor);
    } else if (entry.mesh) {
      (entry.mesh.material as THREE.MeshStandardMaterial).color.setRGB(r, g, b);
    }
  }
  if (bldgInstances && bldgInstances.instanceColor) bldgInstances.instanceColor.needsUpdate = true;
}

function drawEdges(cx: number, cz: number) {
  if (!graph) return;
  const positions: number[] = [];
  const colors: number[] = [];
  const getTop = (id: string): THREE.Vector3 | null => {
    const entry = meshById.get(id);
    if (!entry) return null;
    const p = entry.placement;
    const pos = new THREE.Vector3(p.x - cx, p.y + p.h / 2, p.z - cz);
    return new THREE.Vector3(pos.x, pos.y + p.h / 2 + 0.2, pos.z);
  };
  for (const e of graph.edges) {
    const a = getTop(e.from);
    const b = getTop(e.to);
    if (!a || !b) continue;
    const mid = a.clone().lerp(b, 0.5);
    mid.y += a.distanceTo(b) * 0.15;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const pts = curve.getPoints(16);
    const col =
      e.kind === "extends"    ? [1.0, 0.7, 0.28] :
      e.kind === "implements" ? [0.4, 0.78, 1.0] :
      e.kind === "mixes"      ? [0.69, 0.54, 1.0] :
                                [0.5, 0.5, 0.55];
    for (let i = 0; i < pts.length - 1; i++) {
      positions.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
      colors.push(...col, ...col);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55 });
  edgeLines = new THREE.LineSegments(geom, mat);
  scene.add(edgeLines);

  // 2. Flow Particles
  const pPos: number[] = [];
  const pCol: number[] = [];
  particleData = [];
  
  // Her 3 kenardan birine parçacık ekle (yoğunluk kontrolü)
  for (let i = 0; i < graph.edges.length; i++) {
    if (i % 3 !== 0) continue;
    const e = graph.edges[i];
    const a = getTop(e.from);
    const b = getTop(e.to);
    if (!a || !b) continue;

    const mid = a.clone().lerp(b, 0.5);
    mid.y += a.distanceTo(b) * 0.15;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    
    const col =
      e.kind === "extends"    ? [1.0, 0.9, 0.4] :
      e.kind === "implements" ? [0.6, 0.9, 1.0] :
      [0.8, 0.8, 1.0];

    particleData.push({
      curve,
      progress: Math.random(),
      speed: 0.002 + Math.random() * 0.005,
      col
    });
    pPos.push(0, 0, 0);
    pCol.push(...col);
  }

  if (particleData.length > 0) {
    const pGeom = new THREE.BufferGeometry();
    pGeom.setAttribute("position", new THREE.Float32BufferAttribute(pPos, 3));
    pGeom.setAttribute("color", new THREE.Float32BufferAttribute(pCol, 3));
    const pMat = new THREE.PointsMaterial({
      size: 0.25,
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    flowParticles = new THREE.Points(pGeom, pMat);
    scene.add(flowParticles);
  }
}


// --- Odaklanma (drill-in) ---
let focusedId: string | null = null;
const focusSubtree = new Set<string>();

function collectSubtree(id: string) {
  focusSubtree.add(id);
  const n = graph?.nodes[id];
  if (!n) return;
  for (const c of n.childrenIds) collectSubtree(c);
}

function ancestorsOf(id: string): string[] {
  if (!graph) return [];
  const out: string[] = [];
  let cur: string | null = id;
  while (cur) {
    out.unshift(cur);
    cur = graph.nodes[cur]?.parentId ?? null;
  }
  return out;
}

function setMeshDimmed(entry: MeshEntry, dim: boolean) {
  if (entry.dimmed === dim) return;
  entry.dimmed = dim;

  if (entry.mesh) {
    const mat = entry.mesh.material as THREE.MeshStandardMaterial;
    mat.transparent = dim;
    mat.opacity = dim ? 0.07 : 1.0;
    mat.depthWrite = !dim;
  }

  // Instanced bina için: rengi karartarak dim efekti
  const instIdx = idToBldgInstance.get(entry.placement.id);
  if (instIdx !== undefined && bldgInstances) {
    const base = bldgColors[instIdx];
    if (base) {
      const c = dim ? base.clone().multiplyScalar(0.12) : base;
      bldgInstances.setColorAt(instIdx, c);
      if (bldgInstances.instanceColor) bldgInstances.instanceColor.needsUpdate = true;
    }
  }

  if (entry.outline) {
    (entry.outline.material as THREE.LineBasicMaterial).opacity = dim ? 0.04 : (entry.placement.kind === "package" ? 0.7 : 0.35);
  }
  if (entry.floorLines) {
    (entry.floorLines.material as THREE.LineBasicMaterial).opacity = dim ? 0.05 : 0.35;
  }
}

function enterFocus(id: string) {
  if (!graph || !graph.nodes[id]) return;
  focusedId = id;
  focusSubtree.clear();
  collectSubtree(id);
  // Atalar da görünür kalsın (paket plakası vs.)
  for (const a of ancestorsOf(id)) focusSubtree.add(a);

  for (const m of meshes) setMeshDimmed(m, !focusSubtree.has(m.placement.id));
  if (edgeLines) edgeLines.visible = false;
  focusOn(id);
  showCallOrbit(id);
  updateBreadcrumb();
}

function exitFocus() {
  focusedId = null;
  focusSubtree.clear();
  for (const m of meshes) setMeshDimmed(m, false);
  if (edgeLines) edgeLines.visible = true;
  clearCallOrbit();
  updateBreadcrumb();
}

function updateBreadcrumb() {
  if (!graph) { breadcrumb.classList.add("empty"); return; }
  const targetId = focusedId ?? nearestNodeId;
  if (!targetId) { breadcrumb.classList.add("empty"); return; }
  const path = ancestorsOf(targetId);
  const focused = focusedId !== null;
  const parts: string[] = [];
  if (focused) parts.push(`<span class="focus-badge">odak</span>`);
  path.forEach((id, i) => {
    const n = graph!.nodes[id];
    const isLast = i === path.length - 1;
    parts.push(`<span class="crumb${isLast ? " current" : ""}" data-id="${id}">${escapeHtml(n.name || "(root)")}</span>`);
    if (!isLast) parts.push(`<span class="sep">›</span>`);
  });
  if (focused) parts.push(`<button class="exit" id="crumb-exit">çık (ESC)</button>`);
  breadcrumb.innerHTML = parts.join("");
  breadcrumb.classList.remove("empty");
  breadcrumb.querySelectorAll(".crumb").forEach(el => {
    el.addEventListener("click", () => {
      const id = (el as HTMLElement).dataset.id;
      if (!id) return;
      if (id === graph!.rootId) exitFocus();
      else enterFocus(id);
    });
  });
  document.getElementById("crumb-exit")?.addEventListener("click", exitFocus);
}

// --- Kaynak kodu paneli (yakın metodlarda) ---
function ensureSourcePanel(entry: MeshEntry) {
  if (entry.sourceObj || !graph) return;
  const p = entry.placement;
  if (p.kind !== "method" || !p.node.span) return;
  const src = graph.sources[p.node.path];
  if (!src) return;
  
  const cx = worldOffset.x, cz = worldOffset.y;
  const lines = src.split("\n");

  const from = p.node.span.startLine, to = p.node.span.endLine;
  const div = document.createElement("div");
  div.className = "code-float";
  let html = `<div class="header">${escapeHtml(p.node.name)}  ·  ${escapeHtml(p.node.path)}:${from}</div>`;
  for (let i = from; i <= to; i++) {
    html += `<div class="l"><span class="ln">${i}</span><span class="ct">${highlightDart(escapeHtml(lines[i - 1] ?? ""))}</span></div>`;
  }
  div.innerHTML = html;

  const obj = new CSS2DObject(div);
  const anchor = new THREE.Object3D();
  
  // Instance veya mesh farketmeksizin yerleşimden hesapla
  const pos = new THREE.Vector3(p.x - cx, p.y + p.h / 2, p.z - cz);
  const offset = p.w * 0.6 + 1.2;

  anchor.position.set(pos.x + offset, pos.y, pos.z);
  
  scene.add(anchor);
  anchor.add(obj);
  entry.sourceObj = obj;
  entry.sourceAnchor = anchor;
}

function disposeSourcePanel(entry: MeshEntry) {
  if (!entry.sourceObj || !entry.sourceAnchor) return;
  entry.sourceAnchor.remove(entry.sourceObj);
  scene.remove(entry.sourceAnchor);
  entry.sourceObj = undefined;
  entry.sourceAnchor = undefined;
}

// --- Şu an neye bakıyoruz? (kameranın baktığı en yakın bina) ---
let nearestNodeId: string | null = null;
let nearestCheckTimer = 0;
function updateNearest() {
  if (!graph || meshes.length === 0) return;
  // Her ~250ms bir hesap — performans
  if (performance.now() - nearestCheckTimer < 250) return;
  nearestCheckTimer = performance.now();
  // Kameranın baktığı yön üzerinde bir nokta seç (orbit target zaten o noktanın etrafında)
  const target = controls.target;
  let bestId: string | null = null;
  let bestScore = Infinity;
  for (const e of meshes) {
    if (e.placement.kind !== "class" && e.placement.kind !== "method") continue;
    const dx = (e.placement.x - worldOffset.x) - target.x;
    const dy = (e.placement.y + e.placement.h / 2) - target.y;
    const dz = (e.placement.z - worldOffset.y) - target.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestScore) { bestScore = d2; bestId = e.placement.id; }
  }

  if (bestId !== nearestNodeId) {
    nearestNodeId = bestId;
    if (!focusedId) updateBreadcrumb();
  }
}

const _frustum = new THREE.Frustum();
const _projScreenMatrix = new THREE.Matrix4();
const MAX_VISIBLE_LABELS = 140;
let labelCandidates: { entry: MeshEntry; dist: number; detailed: boolean }[] = [];

function applyLabelDeclutter() {
  if (labelCandidates.length === 0) return;
  // Sınıflara önceliği ver (LOC * 1000 / dist^2). Sınıflar metodlardan önce gelsin.
  labelCandidates.sort((a, b) => {
    const ka = a.entry.placement.kind === "class" ? 2 : 1;
    const kb = b.entry.placement.kind === "class" ? 2 : 1;
    if (ka !== kb) return kb - ka;
    const sa = (a.entry.placement.node.metrics.loc + 1) / (a.dist * a.dist + 1);
    const sb = (b.entry.placement.node.metrics.loc + 1) / (b.dist * b.dist + 1);
    return sb - sa;
  });
  const limit = Math.min(MAX_VISIBLE_LABELS, labelCandidates.length);
  for (let i = 0; i < limit; i++) {
    const c = labelCandidates[i];
    if (c.entry.labelObj) c.entry.labelObj.visible = true;
  }
  labelCandidates.length = 0;
}

// --- LOD + frustum culling ---
function updateLOD() {
  labelCandidates.length = 0;
  const camPos = camera.position;
  _projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_projScreenMatrix);

  let bldgUpdated = false;

  for (const entry of meshes) {
    const { mesh, placement, labelEl, labelObj, pkgLabelObj } = entry;
    const instIdx = idToBldgInstance.get(placement.id);
    
    const cx = worldOffset.x, cz = worldOffset.y;
    const dx = (placement.x - cx) - camPos.x;
    const dy = (placement.y + placement.h / 2) - camPos.y;
    const dz = (placement.z - cz) - camPos.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);


    const pos = new THREE.Vector3(placement.x - cx, placement.y + placement.h / 2, placement.z - cz);
    const inFrustum = _frustum.containsPoint(pos);

    let visible = inFrustum;
    if (placement.kind === "method") visible = visible && dist < 400; // Artırıldı
    else if (placement.kind === "class") visible = visible && dist < 1200; // Artırıldı
    else if (placement.kind === "module") visible = visible && dist < 2000; // Artırıldı

    if (instIdx !== undefined && bldgInstances) {
      if (!visible) {
        _tempMatrix.makeScale(0, 0, 0);
        bldgInstances.setMatrixAt(instIdx, _tempMatrix);
      } else {
        const scale = new THREE.Vector3(Math.max(0.01, placement.w), Math.max(0.05, placement.h), Math.max(0.01, placement.d));
        _tempMatrix.compose(pos, new THREE.Quaternion(), scale);
        bldgInstances.setMatrixAt(instIdx, _tempMatrix);
      }
      bldgUpdated = true;
    } else if (mesh) {
      mesh.visible = visible;
    }

    if (entry.outline) entry.outline.visible = visible;
    if (entry.floorLines) entry.floorLines.visible = visible && dist < 90 && !entry.dimmed;

    if (placement.kind === "method") {
      if (visible && dist < 35 && !entry.dimmed) ensureSourcePanel(entry);
      else if (entry.sourceObj) disposeSourcePanel(entry);
    }

    if (labelObj && labelEl) {
      let nameMax = 0, detailMax = 0;
      if (placement.kind === "class") { nameMax = 300; detailMax = 100; }
      else if (placement.kind === "method") { nameMax = 100; detailMax = 40; }
      const showLabel = visible && dist < nameMax && !entry.dimmed;
      const showDetailed = visible && dist < detailMax && !entry.dimmed;

      // Etiket-aday listesine ekle (declutter ileride uygulayacak)
      if (showLabel && !entry.sourceObj) {
        labelCandidates.push({ entry, dist, detailed: showDetailed });
        // Görünürlüğü declutter sonrası ayarlanacak; varsayılan olarak gizle
        labelObj.visible = false;
        if (showDetailed) labelEl.classList.add("detailed");
        else labelEl.classList.remove("detailed");
      } else {
        labelObj.visible = false;
        labelEl.classList.remove("detailed");
      }
    }

    if (pkgLabelObj) {
      const isTop = placement.node.parentId === graph?.rootId;
      const baseVisible = isTop ? dist < 1200 : (dist < 300 && dist > 25);
      pkgLabelObj.visible = baseVisible && !entry.dimmed;
    }
  }

  if (bldgUpdated && bldgInstances) bldgInstances.instanceMatrix.needsUpdate = true;
  applyLabelDeclutter();
}

// --- nabız animasyonu ---
function updatePulse(t: number) {
  const wave = (Math.sin(t * 3) + 1) / 2; // 0..1
  for (const entry of animatedEntries) {
    if (!entry.mesh || !entry.mesh.visible) continue;
    const mat = entry.mesh.material as THREE.MeshStandardMaterial;
    if (!mat) continue;
    const strong = entry.placement.node.tags.includes("god-class");
    const peak = strong ? 0.55 : 0.30;
    const color = new THREE.Color(strong ? 0xff2a20 : 0xff7a30);
    mat.emissive.copy(color).multiplyScalar(peak * wave);
  }
}

// --- hover ---
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let hovered: MeshEntry | null = null;
let hoveredIslandId: string | null = null;
renderer.domElement.addEventListener("pointermove", ev => {
  pointer.x = (ev.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(ev.clientY / window.innerHeight) * 2 + 1;
});
function updateHover() {
  if (meshes.length === 0) return;
  raycaster.setFromCamera(pointer, camera);
  
  const targets = [];
  if (bldgInstances) targets.push(bldgInstances);
  meshes.forEach(m => { if (m.mesh && m.mesh.visible) targets.push(m.mesh); });
  
  const hits = raycaster.intersectObjects(targets);
  let newHover: MeshEntry | null = null;
  
  if (hits.length > 0) {
    const hit = hits[0];
    if (hit.object === bldgInstances && hit.instanceId !== undefined) {
      newHover = meshById.get(bldgInstanceToId.get(hit.instanceId)!) ?? null;
    } else {
      newHover = meshById.get(hit.object.userData.id) ?? null;
    }
  }

  if (newHover === hovered) return;
  
  // Önceki adayı temizle
  if (hoveredIslandId) {
    const indices = pkgToBldgInstances.get(hoveredIslandId) || [];
    for (const idx of indices) {
      bldgInstances?.setColorAt(idx, bldgColors[idx]);
    }
    if (bldgInstances) bldgInstances.instanceColor!.needsUpdate = true;
    const pkg = meshById.get(hoveredIslandId);
    if (pkg && pkg.mesh) (pkg.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x000000);
    hoveredIslandId = null;
  }

  const setEmissive = (e: MeshEntry, val: number) => {
    if (e.mesh) (e.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(val);
  };

  if (hovered && !animatedEntries.includes(hovered)) setEmissive(hovered, 0x000000);
  hovered = newHover;
  if (hovered && !animatedEntries.includes(hovered)) setEmissive(hovered, 0x2c3d55);
  
  // Yeni adayı belirle ve parlat
  if (hovered) {
    let curr: CityNode | undefined = hovered.placement.node;
    while (curr && curr.parentId && curr.parentId !== graph!.rootId) {
      curr = graph!.nodes[curr.parentId];
    }
    if (curr && pkgToBldgInstances.has(curr.id)) {
      hoveredIslandId = curr.id;
      const indices = pkgToBldgInstances.get(hoveredIslandId)!;
      for (const idx of indices) {
        const c = bldgColors[idx].clone().add(new THREE.Color(0x223344));
        bldgInstances?.setColorAt(idx, c);
      }
      if (bldgInstances) bldgInstances.instanceColor!.needsUpdate = true;
      const pkg = meshById.get(hoveredIslandId);
      if (pkg && pkg.mesh) (pkg.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x1a2a3a);
    }
  }

  renderer.domElement.style.cursor = hovered ? "pointer" : "default";
}

// --- tık + çift tık ---
// Sürükleme vs tıklama ayrımı — touchpad'de küçük hareketler bile click event'i tetiklediği için
// pointerdown→pointerup arasında belirli pikselden fazla yer değiştirmiş ya da çok süre geçmişse
// bunu drag say ve click'i bastır.
const CLICK_MAX_MOVE_PX = 5;
const CLICK_MAX_MS = 350;
let pointerDown: { x: number; y: number; t: number; id: number } | null = null;
let suppressNextClick = false;
renderer.domElement.addEventListener("pointerdown", ev => {
  if (ev.button !== 0) return;
  pointerDown = { x: ev.clientX, y: ev.clientY, t: performance.now(), id: ev.pointerId };
  suppressNextClick = false;
});
renderer.domElement.addEventListener("pointermove", ev => {
  if (!pointerDown || ev.pointerId !== pointerDown.id) return;
  const dx = ev.clientX - pointerDown.x;
  const dy = ev.clientY - pointerDown.y;
  if (dx * dx + dy * dy > CLICK_MAX_MOVE_PX * CLICK_MAX_MOVE_PX) suppressNextClick = true;
});
renderer.domElement.addEventListener("pointerup", ev => {
  if (!pointerDown || ev.pointerId !== pointerDown.id) return;
  const dt = performance.now() - pointerDown.t;
  if (dt > CLICK_MAX_MS) suppressNextClick = true;
  pointerDown = null;
});
renderer.domElement.addEventListener("pointercancel", () => { pointerDown = null; suppressNextClick = true; });
renderer.domElement.addEventListener("click", ev => {
  if (suppressNextClick) { suppressNextClick = false; return; }
  pointer.x = (ev.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(ev.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  
  const targets = [];
  if (bldgInstances) targets.push(bldgInstances);
  meshes.forEach(m => { if (m.mesh && m.mesh.visible) targets.push(m.mesh); });

  const hits = raycaster.intersectObjects(targets);
  if (hits.length === 0) {
    info.classList.remove("visible");
    if (focusedId) exitFocus();
    return;
  }
  
  let id: string;
  const hit = hits[0];
  if (hit.object === bldgInstances && hit.instanceId !== undefined) {
    id = bldgInstanceToId.get(hit.instanceId)!;
  } else {
    id = hit.object.userData.id;
  }

  const node = graph?.nodes[id];
  if (node) {
    showInfo(node);
    enterFocus(id);
    treePanel.selectExternal(id);
  }
});
renderer.domElement.addEventListener("dblclick", ev => {
  pointer.x = (ev.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(ev.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  const targets = [];
  if (bldgInstances) targets.push(bldgInstances);
  meshes.forEach(m => { if (m.mesh && m.mesh.visible) targets.push(m.mesh); });

  const hits = raycaster.intersectObjects(targets);
  if (hits.length === 0) return;

  let dblId: string;
  const hit = hits[0];
  if (hit.object === bldgInstances && hit.instanceId !== undefined) {
    dblId = bldgInstanceToId.get(hit.instanceId)!;
  } else {
    dblId = hit.object.userData.id;
    focusOn(dblId);
  }
  // Çift tık: kaynağı editörde aç
  const node = graph?.nodes[dblId];
  if (node && node.span && graph && graph.sources[node.path]) {
    showSource(node);
  }
});

function focusOn(id: string) {
  const entry = meshById.get(id);
  if (!entry) return;
  const p = entry.placement;
  const pos = new THREE.Vector3(p.x - worldOffset.x, p.y + p.h / 2, p.z - worldOffset.y);
  const radius = Math.max(p.w, p.h, p.d) * 0.9;
  flyTo(camera, controls.target, controls.target, { center: pos, radius });
}

// --- info ---
function showInfo(n: CityNode) {
  const hasCode = !!n.span && graph && !!graph.sources[n.path];
  const tags = n.tags.map(t => `<span class="tag ${t}">${t}</span>`).join("");
  info.innerHTML = `
    <h3>${escapeHtml(n.name)}</h3>
    <div><span class="k">kind:</span> ${n.kind} ${tags}</div>
    <div><span class="k">path:</span> ${escapeHtml(n.path || "(root)")}</div>
    ${n.span ? `<div><span class="k">satırlar:</span> ${n.span.startLine}–${n.span.endLine}</div>` : ""}
    <div><span class="k">LOC:</span> ${n.metrics.loc} · <span class="k">cyc:</span> ${n.metrics.cyclomatic} · <span class="k">fan:</span> ${n.metrics.fanIn}/${n.metrics.fanOut}</div>
    ${hasCode ? `<button id="view-src">📜 Kaynak kodu</button>` : ""}
    <button id="focus-btn" class="ghost">🎯 Odakla</button>
  `;
  info.classList.add("visible");
  info.classList.remove("empty");
  document.getElementById("focus-btn")?.addEventListener("click", () => focusOn(n.id));
  if (hasCode) document.getElementById("view-src")?.addEventListener("click", () => showSource(n));
  // Info sekmesini aktifleştir + rail butonunda rozet göster
  activateSection("info");
  document.querySelector('#rail .rail-btn[data-sec="info"]')?.classList.add("has-badge");
}

let currentSource: { lines: string[]; from: number; rawText: string; node?: CityNode } | null = null;

// --- Monaco editör (lazy + CDN) ---
let monacoEditor: any = null;
let monacoApi: any = null;
let monacoLoading: Promise<any> | null = null;
let monacoSpanDecorations: string[] = [];

function loadMonaco(): Promise<any> {
  if (monacoApi) return Promise.resolve(monacoApi);
  if (monacoLoading) return monacoLoading;
  monacoLoading = new Promise((resolve, reject) => {
    const ready = () => {
      const req = (window as any).require;
      if (!req) { reject(new Error("monaco loader yok")); return; }
      req(["vs/editor/editor.main"], (m: any) => {
        monacoApi = m;
        // Dart dilini kaydet (basit Monarch tanımı)
        if (!m.languages.getLanguages().some((l: any) => l.id === "dart")) {
          m.languages.register({ id: "dart", extensions: [".dart"] });
          m.languages.setMonarchTokensProvider("dart", {
            defaultToken: "",
            keywords: [
              "abstract","as","assert","async","await","break","case","catch","class","const",
              "continue","covariant","default","deferred","do","dynamic","else","enum","export",
              "extends","extension","external","factory","false","final","finally","for","Function",
              "get","hide","if","implements","import","in","interface","is","late","library","mixin",
              "new","null","on","operator","part","required","rethrow","return","sealed","set","show",
              "static","super","switch","sync","this","throw","true","try","typedef","var","void",
              "while","with","yield"
            ],
            typeKeywords: ["bool","int","double","num","String","List","Map","Set","Future","Stream","Object","Iterable","Widget","BuildContext","StatelessWidget","StatefulWidget","State","Key"],
            operators: ["=","??","?","!",":",">=","<=","==","!=","&&","||","+","-","*","/","%","~/","<<",">>","&","|","^","~","=>","..","?."],
            symbols: /[=><!~?:&|+\-*\/\^%]+/,
            tokenizer: {
              root: [
                [/@?[a-zA-Z_]\w*/, { cases: { "@keywords": "keyword", "@typeKeywords": "type", "@default": "identifier" } }],
                [/\/\/.*$/, "comment"],
                [/\/\*/, "comment", "@comment"],
                [/"([^"\\]|\\.)*$/, "string.invalid"],
                [/'([^'\\]|\\.)*$/, "string.invalid"],
                [/"/, { token: "string.quote", bracket: "@open", next: "@string_double" }],
                [/'/, { token: "string.quote", bracket: "@open", next: "@string_single" }],
                [/\d+\.\d+([eE][\-+]?\d+)?/, "number.float"],
                [/0[xX][0-9a-fA-F]+/, "number.hex"],
                [/\d+/, "number"],
                [/[{}()\[\]]/, "@brackets"],
                [/@symbols/, { cases: { "@operators": "operator", "@default": "" } }],
                [/[;,.]/, "delimiter"],
                [/@[a-zA-Z_]\w*/, "annotation"],
              ],
              comment: [
                [/[^\/*]+/, "comment"],
                [/\*\//, "comment", "@pop"],
                [/[\/*]/, "comment"],
              ],
              string_double: [
                [/[^\\"$]+/, "string"],
                [/\$\{[^}]*\}/, "variable"],
                [/\$[a-zA-Z_]\w*/, "variable"],
                [/\\./, "string.escape"],
                [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }],
              ],
              string_single: [
                [/[^\\'$]+/, "string"],
                [/\$\{[^}]*\}/, "variable"],
                [/\$[a-zA-Z_]\w*/, "variable"],
                [/\\./, "string.escape"],
                [/'/, { token: "string.quote", bracket: "@close", next: "@pop" }],
              ],
            },
          } as any);
        }
        // Karanlık tema (mevcut renk paleti ile uyumlu)
        m.editor.defineTheme("nvis3d-dark", {
          base: "vs-dark",
          inherit: true,
          rules: [
            { token: "keyword", foreground: "c792ea" },
            { token: "type", foreground: "82aaff" },
            { token: "string", foreground: "c3e88d" },
            { token: "number", foreground: "f78c6c" },
            { token: "comment", foreground: "5d6c79", fontStyle: "italic" },
            { token: "annotation", foreground: "ffcb6b" },
            { token: "variable", foreground: "f07178" },
          ],
          colors: {
            "editor.background": "#090c12",
            "editor.foreground": "#e6e6e6",
            "editorLineNumber.foreground": "#3a4452",
            "editorLineNumber.activeForeground": "#89d5ff",
            "editor.selectionBackground": "#1e88e555",
            "editor.lineHighlightBackground": "#0f1622",
            "editorCursor.foreground": "#89d5ff",
            "editorIndentGuide.background": "#141c28",
          },
        });
        resolve(m);
      });
    };
    if ((window as any).__monacoLoaderReady) ready();
    else window.addEventListener("monaco-loader-ready", ready, { once: true });
  });
  return monacoLoading;
}

function showSource(n: CityNode) {
  if (!graph) return;
  const src = graph.sources[n.path];
  if (!src) return;
  const lines = src.split("\n");
  const spanFrom = n.span?.startLine ?? 1;
  const spanTo = n.span?.endLine ?? lines.length;
  codeTitle.textContent = n.name;
  codeSub.textContent = n.span
    ? `${n.path}  ·  satır ${spanFrom}–${spanTo}  ·  ${lines.length} satır toplam`
    : `${n.path}  ·  ${lines.length} satır`;
  currentSource = { lines: lines.slice(), from: 1, rawText: src, node: n };
  codeFindEl.value = "";
  codeFindInfo.textContent = "";
  codeModal.classList.add("visible");

  // Monaco'yu yükle ve editöre kaynağı yerleştir
  loadMonaco().then(m => {
    if (!monacoEditor) {
      codeBody.style.display = "none";
      monacoEditor = m.editor.create(codeEditorEl as HTMLElement, {
        value: src,
        language: "dart",
        theme: "nvis3d-dark",
        readOnly: true,
        automaticLayout: true,
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        fontSize: 13,
        lineHeight: 20,
        minimap: { enabled: true, renderCharacters: false, maxColumn: 80 },
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        renderLineHighlight: "all",
        folding: true,
        bracketPairColorization: { enabled: true } as any,
        guides: { bracketPairs: true, indentation: true } as any,
        wordWrap: "off",
        padding: { top: 12, bottom: 12 },
      });
      // Ctrl+F → Monaco'nun yerleşik bul widget'ı
      monacoEditor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyF, () => {
        monacoEditor.getAction("actions.find")?.run();
      });
    } else {
      monacoEditor.setValue(src);
      m.editor.setModelLanguage(monacoEditor.getModel(), "dart");
    }

    // Span'ı highlight + ortala + kıvır(unfold)
    const range = new m.Range(spanFrom, 1, spanTo, 1);
    monacoSpanDecorations = monacoEditor.deltaDecorations(monacoSpanDecorations, n.span ? [{
      range,
      options: {
        isWholeLine: true,
        className: "editor-span-hl",
        linesDecorationsClassName: "editor-span-glyph",
        minimap: { color: "#ffcf6b", position: 1 },
        overviewRuler: { color: "#ffcf6b", position: 4 },
      },
    }] : []);
    requestAnimationFrame(() => {
      monacoEditor.revealRangeInCenter(range, 1 /* Smooth */);
      monacoEditor.setPosition({ lineNumber: spanFrom, column: 1 });
      monacoEditor.focus();
    });
  }).catch(err => {
    // Fallback: eski <pre> tabanlı görüntüleyici
    console.warn("[viewer] Monaco yüklenemedi, fallback kullanılıyor:", err);
    codeEditorEl.setAttribute("style", "display:none");
    codeBody.style.display = "";
    renderFallbackSource(n, lines, spanFrom, spanTo);
  });
}

function renderFallbackSource(n: CityNode, lines: string[], spanFrom: number, spanTo: number) {
  codeBody.innerHTML = "";
  const from = 1, to = lines.length;
  const frag = document.createDocumentFragment();
  for (let i = from; i <= to; i++) {
    const raw = lines[i - 1] ?? "";
    const inside = i >= spanFrom && i <= spanTo;
    const div = document.createElement("div");
    div.className = "line" + (inside ? " hl" : "");
    div.innerHTML = `<span class="ln">${i}</span><span class="ct">${highlightDart(escapeHtml(raw))}</span>`;
    frag.appendChild(div);
  }
  codeBody.appendChild(frag);
  // Seçili span'ı görüntü alanının ortasına getir
  requestAnimationFrame(() => {
    const targetLine = codeBody.children[spanFrom - 1] as HTMLElement | undefined;
    if (targetLine) targetLine.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
  });
}

// Dosyada bul (Ctrl+F)
let findMatches: HTMLElement[] = [];
let findIdx = -1;
function clearFindHighlights() {
  for (const div of Array.from(codeBody.children) as HTMLElement[]) {
    const ct = div.querySelector(".ct");
    if (!ct) continue;
    // Yeniden renklendir (mark'ları sil)
    const lineNo = parseInt(div.querySelector(".ln")?.textContent || "0", 10);
    if (currentSource && lineNo >= currentSource.from) {
      const raw = currentSource.lines[lineNo - currentSource.from] ?? "";
      ct.innerHTML = highlightDart(escapeHtml(raw));
    }
  }
  findMatches = [];
  findIdx = -1;
}
function runFind(q: string) {
  clearFindHighlights();
  if (!q || !currentSource) { codeFindInfo.textContent = ""; return; }
  const ql = q.toLowerCase();
  for (const div of Array.from(codeBody.children) as HTMLElement[]) {
    const ct = div.querySelector(".ct") as HTMLElement | null;
    if (!ct) continue;
    const text = ct.textContent || "";
    const lower = text.toLowerCase();
    let i = 0, idx: number;
    if ((idx = lower.indexOf(ql, i)) < 0) continue;
    // Düz metni mark ile yeniden inşa et (sözdizim kaybı kabul, eşleşme önemli)
    let html = "";
    let cursor = 0;
    while ((idx = lower.indexOf(ql, cursor)) >= 0) {
      html += highlightDart(escapeHtml(text.slice(cursor, idx)));
      html += `<mark>${escapeHtml(text.slice(idx, idx + q.length))}</mark>`;
      cursor = idx + q.length;
    }
    html += highlightDart(escapeHtml(text.slice(cursor)));
    ct.innerHTML = html;
    ct.querySelectorAll("mark").forEach(m => findMatches.push(m as HTMLElement));
  }
  if (findMatches.length > 0) { findIdx = 0; focusFind(); }
  codeFindInfo.textContent = findMatches.length ? `${findIdx + 1}/${findMatches.length}` : "yok";
}
function focusFind() {
  findMatches.forEach(m => m.style.outline = "");
  const m = findMatches[findIdx];
  if (m) {
    m.style.outline = "2px solid #ff7a30";
    m.scrollIntoView({ block: "center" });
    codeFindInfo.textContent = `${findIdx + 1}/${findMatches.length}`;
  }
}
function monacoFind(q: string, dir: 1 | -1 = 1) {
  if (!monacoEditor) { runFind(q); return; }
  if (!q) {
    monacoEditor.deltaDecorations(monacoEditor.__nvisFindDeco || [], []);
    monacoEditor.__nvisFindDeco = [];
    codeFindInfo.textContent = "";
    return;
  }
  const model = monacoEditor.getModel();
  const matches = model.findMatches(q, true, false, false, null, false);
  const decos = matches.map((m: any) => ({
    range: m.range,
    options: { className: "editor-span-hl", inlineClassName: "editor-find-match", overviewRuler: { color: "#ff7a30", position: 4 } },
  }));
  monacoEditor.__nvisFindDeco = monacoEditor.deltaDecorations(monacoEditor.__nvisFindDeco || [], decos);
  if (matches.length === 0) { codeFindInfo.textContent = "yok"; return; }
  const cursor = monacoEditor.getPosition();
  let idx = 0;
  if (cursor) {
    idx = matches.findIndex((mm: any) =>
      mm.range.startLineNumber > cursor.lineNumber ||
      (mm.range.startLineNumber === cursor.lineNumber && mm.range.startColumn >= cursor.column)
    );
    if (idx < 0) idx = 0;
    if (dir === -1) idx = (idx - 1 + matches.length) % matches.length;
  }
  const r = matches[idx].range;
  monacoEditor.revealRangeInCenter(r, 1);
  monacoEditor.setSelection(r);
  codeFindInfo.textContent = `${idx + 1}/${matches.length}`;
}
codeFindEl.addEventListener("input", () => monacoFind(codeFindEl.value, 1));
codeFindEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); monacoFind(codeFindEl.value, e.shiftKey ? -1 : 1); }
});
codeFindNext.addEventListener("click", () => monacoFind(codeFindEl.value, 1));
codeFindPrev.addEventListener("click", () => monacoFind(codeFindEl.value, -1));
codeCopy.addEventListener("click", async () => {
  const text = monacoEditor ? monacoEditor.getValue() : (currentSource?.rawText ?? "");
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    const old = codeCopy.textContent;
    codeCopy.textContent = "✓ Kopyalandı";
    setTimeout(() => { codeCopy.textContent = old; }, 1200);
  } catch {
    codeCopy.textContent = "✗ kopyalanamadı";
  }
});
window.addEventListener("keydown", (e) => {
  if (codeModal.classList.contains("visible") && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    if (monacoEditor) {
      e.preventDefault();
      monacoEditor.focus();
      monacoEditor.getAction("actions.find")?.run();
    } else {
      e.preventDefault();
      codeFindEl.focus();
      codeFindEl.select();
    }
  }
});

// --- arama ---
let searchMatches: MeshEntry[] = [];
searchEl.addEventListener("input", () => {
  const q = searchEl.value.trim().toLowerCase();
  recolorAll();
  if (!q) { searchMatches = []; setStatus(graph ? `${Object.keys(graph.nodes).length} düğüm` : ""); return; }
  searchMatches = meshes.filter(e =>
    (e.placement.kind === "class" || e.placement.kind === "method") &&
    e.placement.node.name.toLowerCase().includes(q)
  );
  const gold = new THREE.Color(0xffcf6b);
  for (const e of searchMatches) {
    const inst = idToBldgInstance.get(e.placement.id);
    if (inst !== undefined && bldgInstances) {
      bldgInstances.setColorAt(inst, gold);
    } else if (e.mesh) {
      (e.mesh.material as THREE.MeshStandardMaterial).color.setHex(0xffcf6b);
    }
  }
  if (bldgInstances && bldgInstances.instanceColor) bldgInstances.instanceColor.needsUpdate = true;
  setStatus(`${searchMatches.length} eşleşme`);
});
searchEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && searchMatches.length > 0) {
    const first = searchMatches[0];
    focusOn(first.placement.id);
    showInfo(first.placement.node);
  }
});

// --- renk modu butonları ---
modeBtns.querySelectorAll("button").forEach(btn => {
  btn.addEventListener("click", () => {
    colorMode = (btn as HTMLElement).dataset.mode as ColorMode;
    modeBtns.querySelectorAll("button").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    recolorAll();
    updateLegend();
  });
});

function updateLegend() {
  if (colorMode === "package" || colorMode === "widget") {
    modeGradient.style.display = "none";
    modeScale.style.display = "none";
    modeHint.textContent = colorMode === "widget"
      ? "Pembe: Stateless · Mor: Stateful · Yeşil: ConsumerWidget · Sarı: Hook"
      : "Her üst paket kendi rengini alır.";
  } else {
    modeGradient.style.display = "block";
    modeScale.style.display = "flex";
    modeGradient.style.background = modeGradientCss(colorMode);
    const [lo, hi] = modeLabels(colorMode);
    modeScale.innerHTML = `<span>${lo}</span><span>${hi}</span>`;
    modeHint.textContent = ({
      complexity: "cyclomatic / LOC oranı",
      size: "log(1 + LOC)",
      coupling: "fan-in + fan-out",
      temporal: "Git churn (değişim sıklığı)",
      package: "",
      widget: "",
    } as Record<string, string>)[colorMode] ?? "";
  }
  // paket listesi
  if (graph && palette) {
    const items = categoricalSwatches(graph, palette);
    pkgList.innerHTML = items.map(i =>
      `<div class="row"><div class="sw" style="background:${i.color}"></div>${escapeHtml(i.name)}</div>`
    ).join("") || `<div class="row" style="color:#8490a0;font-style:italic">— yok —</div>`;
  }
  updatePubspecPanel();
  updateWidgetPanel();
}

function updatePubspecPanel() {
  const el = document.getElementById("pubspec-panel");
  if (!el) return;
  if (!graph?.pubspec) { el.innerHTML = ""; return; }
  const p = graph.pubspec;
  const dep = (n: string) => `<span style="display:inline-block;background:rgba(30,136,229,0.15);color:#89d5ff;padding:2px 8px;border-radius:10px;font-size:10px;margin:2px 4px 2px 0;border:1px solid rgba(30,136,229,0.25)">${escapeHtml(n)}</span>`;
  el.innerHTML = `
    <h4>Pubspec ${p.flutterSdk ? '<span style="font-size:9px;background:#1e88e5;color:#fff;padding:1px 6px;border-radius:8px;margin-left:6px">FLUTTER</span>' : ""}</h4>
    ${p.name ? `<div class="row"><span class="k">paket:</span> ${escapeHtml(p.name)} ${p.version ? `<span style="color:#8490a0">${escapeHtml(p.version)}</span>` : ""}</div>` : ""}
    ${p.description ? `<div class="mini" style="margin:4px 0 8px">${escapeHtml(p.description)}</div>` : ""}
    <div style="font-size:10px;color:#89d5ff;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;opacity:0.7;margin-top:8px">Bağımlılıklar (${p.dependencies.length})</div>
    <div style="margin-top:6px">${p.dependencies.map(dep).join("") || '<span style="color:#8490a0;font-style:italic;font-size:11px">— yok —</span>'}</div>
    ${p.devDependencies.length ? `<div style="font-size:10px;color:#89d5ff;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;opacity:0.7;margin-top:10px">Dev (${p.devDependencies.length})</div><div style="margin-top:6px">${p.devDependencies.map(dep).join("")}</div>` : ""}
  `;
}

function updateWidgetPanel() {
  const el = document.getElementById("widget-panel");
  if (!el) return;
  if (!graph) { el.innerHTML = ""; return; }
  const widgets = Object.values(graph.nodes).filter(n => n.kind === "class" && n.tags.includes("widget"));
  if (widgets.length === 0) { el.innerHTML = ""; return; }
  const groups: Record<string, typeof widgets> = {};
  for (const w of widgets) {
    const sub = w.tags.find(t => t.startsWith("widget:"))?.slice(7) || "other";
    (groups[sub] = groups[sub] || []).push(w);
  }
  const items = Object.entries(groups).sort((a, b) => b[1].length - a[1].length).map(([k, list]) => {
    const top = list.slice(0, 24).sort((a, b) => b.metrics.loc - a.metrics.loc);
    return `<div style="margin-top:8px">
      <div style="font-size:10px;color:#ec4899;font-weight:700;text-transform:uppercase;letter-spacing:0.1em">${escapeHtml(k)} <span style="color:#8490a0;font-weight:400">(${list.length})</span></div>
      <div style="margin-top:4px;max-height:140px;overflow-y:auto">
        ${top.map(w => `<div class="row widget-row" data-id="${w.id}" style="cursor:pointer;font-size:11px;padding:2px 4px;border-radius:3px"><span style="color:#ec4899">⬢</span> ${escapeHtml(w.name)} <span style="color:#8490a0;font-size:10px">${w.metrics.loc}L</span></div>`).join("")}
        ${list.length > top.length ? `<div class="mini">+${list.length - top.length} daha…</div>` : ""}
      </div>
    </div>`;
  }).join("");
  el.innerHTML = `<h4>Flutter Widget'ları (${widgets.length})</h4>${items}`;
  el.querySelectorAll(".widget-row").forEach(row => {
    row.addEventListener("click", () => {
      const id = (row as HTMLElement).dataset.id;
      if (id && graph!.nodes[id]) {
        focusOn(id);
        showInfo(graph!.nodes[id]);
        enterFocus(id);
      }
    });
    row.addEventListener("mouseenter", () => { (row as HTMLElement).style.background = "rgba(236,72,153,0.1)"; });
    row.addEventListener("mouseleave", () => { (row as HTMLElement).style.background = ""; });
  });
}

// --- uçuş ---
flyBtn.addEventListener("click", () => {
  fly.enabled = !fly.enabled;
  flyBtn.classList.toggle("toggled", fly.enabled);
  if (fly.enabled) {
    showToast("✈ Uçuş aktif — WASD: hareket · Space/Ctrl: yukarı/aşağı · Shift: hızlı");
    setStatus("✈ Uçuş modu açık");
  } else {
    showToast("Uçuş kapalı");
    setStatus("");
  }
});

function showToast(text: string, ms = 2400) {
  let t = document.getElementById("nvis-toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "nvis-toast";
    t.style.cssText = "position:fixed;bottom:30px;left:50%;transform:translateX(-50%);z-index:300;background:rgba(8,12,18,0.92);color:#fff;padding:10px 18px;border-radius:24px;border:1px solid rgba(30,136,229,0.5);box-shadow:0 8px 28px rgba(0,0,0,0.5);font:13px/1.4 system-ui,sans-serif;backdrop-filter:blur(10px);opacity:0;transition:opacity .25s,transform .25s;pointer-events:none";
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.style.opacity = "1";
  t.style.transform = "translate(-50%, 0)";
  clearTimeout((t as any)._tm);
  (t as any)._tm = setTimeout(() => { t!.style.opacity = "0"; }, ms);
}
window.addEventListener("click", (e) => {
  console.log("[viewer] Global click at:", e.clientX, e.clientY, "Target:", e.target);
}, true); // Use capture phase to see it first

// Not: pickBtn (label) tıklaması dirPicker'ı 'for' özniteliği ile otomatik tetikler.



// Bazı tarayıcılarda label→input zinciri kopabilir; açıkça tetikle.
pickBtn.addEventListener("click", (e) => {
  e.preventDefault();
  console.log("[picker] pick button clicked");
  dirPicker.click();
});

let activeWorker: Worker | null = null;
dirPicker.addEventListener("change", async () => {
  console.log("[picker] change event:", dirPicker.files?.length, "files");
  const inputFiles = Array.from(dirPicker.files || []);
  if (inputFiles.length === 0) {
    setStatus("hata: dosya seçilmedi (tarayıcınızda dizin seçimi desteklenmiyor olabilir)");
    return;
  }

  try {
    pickBtn.style.pointerEvents = "none";
    pickBtn.style.opacity = "0.5";

    const firstPath = (inputFiles[0] as any).webkitRelativePath || "";
    const rootName = firstPath.split("/")[0] || "seçilen-klasör";

    const dartFiles = inputFiles.filter(f => f.name.endsWith(".dart"));
    if (dartFiles.length === 0) {
      setStatus("hata: seçilen klasörde .dart dosyası bulunamadı");
      pickBtn.style.pointerEvents = "auto";
      pickBtn.style.opacity = "1";
      dirPicker.value = "";
      return;
    }

    showLoading("dosyalar okunuyor…", 0, `0 / ${dartFiles.length}`);
    setStatus(`${dartFiles.length} Dart dosyası okunuyor…`);
    progressBar.classList.add("visible");
    progressFill.style.width = "0%";

    // Dosyaları gruplar halinde oku (bellek ve UI tepki süresi için)
    const total = dartFiles.length;
    const texts = new Array<string>(total);
    const BATCH = 64;
    for (let i = 0; i < total; i += BATCH) {
      const slice = dartFiles.slice(i, i + BATCH);
      const out = await Promise.all(slice.map(f => f.text()));
      for (let j = 0; j < out.length; j++) texts[i + j] = out[j];
      const done = Math.min(total, i + BATCH);
      const pct = Math.round((done / total) * 40); // okuma %0–40
      showLoading("dosyalar okunuyor…", pct, `${done} / ${total}`);
      progressFill.style.width = pct + "%";
      setStatus(`okunuyor… ${done}/${total}`);
      // Bir sonraki frame'e izin ver
      await new Promise(r => setTimeout(r, 0));
    }

    const payload = dartFiles.map((f, i) => ({
      relPath: (f as any).webkitRelativePath.replace(/^[^/]+\//, ""),
      lang: "dart",
      text: texts[i]
    }));

    // pubspec.yaml'i bul ve parse et (Flutter projesi tespiti)
    let pubspecText: string | null = null;
    const pubspec = inputFiles.find(f => {
      const rp = ((f as any).webkitRelativePath || "").replace(/^[^/]+\//, "");
      return rp === "pubspec.yaml" || rp.endsWith("/pubspec.yaml");
    });
    if (pubspec) {
      try { pubspecText = await pubspec.text(); } catch {}
    }

    showLoading("ayrıştırılıyor…", 42, `0 / ${total}`);
    setStatus(`${total} dosya ayrıştırılıyor…`);

    if (activeWorker) activeWorker.terminate();
    activeWorker = new AnalyzerWorker();
    const w = activeWorker!;
    await new Promise<void>((resolve, reject) => {
      w.onmessage = (ev: MessageEvent) => {
        const msg = ev.data;
        if (msg.kind === "progress") {
          // Ayrıştırma %40–90
          const innerPct = msg.parsed / Math.max(1, msg.total);
          const pct = 40 + Math.round(innerPct * 50);
          showLoading("ayrıştırılıyor…", pct, `${msg.parsed} / ${msg.total}`);
          progressFill.style.width = pct + "%";
          setStatus(`ayrıştırılıyor… ${msg.parsed}/${msg.total}`);
        } else if (msg.kind === "done") {
          graph = msg.graph;
          if (graph && pubspecText) graph.pubspec = parsePubspec(pubspecText);
          showLoading("3B sahne kuruluyor…", 92, "yerleşim hesaplanıyor");
          // Sonraki frame'de yoğun build işini yap
          requestAnimationFrame(() => {
            try {
              clearScene();
              build();
              // Uçuş hızını dünya köşegenine göre ölçekle
              if (graph!.worldBounds) {
                const b = graph!.worldBounds;
                const dx = b.max[0] - b.min[0], dy = b.max[1] - b.min[1], dz = b.max[2] - b.min[2];
                fly.setWorldScale(Math.sqrt(dx * dx + dy * dy + dz * dz));
              }
              treePanel.setGraph(graph);
              showLoading("hazır", 100, `${Object.keys(graph!.nodes).length} düğüm · ${graph!.edges.length} kenar`);
              progressFill.style.width = "100%";
              setStatus(`✓ ${Object.keys(graph!.nodes).length} düğüm · ${graph!.edges.length} kenar`);
              setTimeout(() => { progressBar.classList.remove("visible"); hideLoading(); }, 350);
              resolve();
            } catch (err: any) { reject(err); }
          });
        } else if (msg.kind === "error") {
          hideLoading();
          progressBar.classList.remove("visible");
          reject(new Error(msg.message));
        }
      };
      w.onerror = (e) => { hideLoading(); progressBar.classList.remove("visible"); reject(new Error(e.message || "worker error")); };
      w.postMessage({ rootName, files: payload });
    });
  } catch (e: any) {
    hideLoading();
    setStatus(`hata: ${e?.message ?? e}`);
  } finally {
    pickBtn.style.pointerEvents = "auto";
    pickBtn.style.opacity = "1";
    dirPicker.value = "";
  }
});



window.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (codeModal.classList.contains("visible")) codeModal.classList.remove("visible");
    else if (focusedId) exitFocus();
    if (tourMode) stopTour();
  }
});

// --- Hiyerarşik drill-in / drill-out (Enter / Backspace) ---
// Enter: seçili düğümün ilk çocuğuna dal. Backspace: ebeveyne çık.
function pickDrillChild(id: string): string | null {
  if (!graph) return null;
  const node = graph.nodes[id];
  if (!node || !node.childrenIds.length) return null;
  // En yüksek "impact" çocuğu seç (yoksa LOC, yoksa ilki)
  let best: string | null = null;
  let bestScore = -Infinity;
  for (const cid of node.childrenIds) {
    const c = graph.nodes[cid];
    if (!c) continue;
    const s = (c.metrics?.impact ?? 0) * 100 + (c.metrics?.loc ?? 0);
    if (s > bestScore) { bestScore = s; best = cid; }
  }
  return best;
}
function drillIn() {
  if (!graph) return;
  const cur = focusedId ?? graph.rootId;
  const next = pickDrillChild(cur);
  if (!next) return;
  enterFocus(next);
  const n = graph.nodes[next];
  if (n) showInfo(n);
  if (n && n.span && graph.sources[n.path]) showSource(n);
}
function drillOut() {
  if (!graph || !focusedId) return;
  const parent = graph.nodes[focusedId]?.parentId;
  if (parent && parent !== graph.rootId) enterFocus(parent);
  else exitFocus();
}
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (codeModal.classList.contains("visible")) return;
  if (e.key === "Enter")     { e.preventDefault(); drillIn(); }
  if (e.key === "Backspace") { e.preventDefault(); drillOut(); }
});

// --- Method-call orbit: odaklanılan düğüm bir method ise, "calls" kenarlarını altın çizgilerle vurgula ---
let callOrbitGroup: THREE.Group | null = null;
function clearCallOrbit() {
  if (!callOrbitGroup) return;
  scene.remove(callOrbitGroup);
  callOrbitGroup.traverse(o => {
    const any = o as any;
    if (any.geometry) any.geometry.dispose?.();
    if (any.material) any.material.dispose?.();
  });
  callOrbitGroup = null;
}
function showCallOrbit(id: string) {
  clearCallOrbit();
  if (!graph) return;
  const node = graph.nodes[id];
  if (!node || node.kind !== "method") return;
  const srcEntry = meshById.get(id);
  if (!srcEntry) return;
  const sp = srcEntry.placement;
  const a = new THREE.Vector3(sp.x - worldOffset.x, sp.y + sp.h / 2, sp.z - worldOffset.y);

  callOrbitGroup = new THREE.Group();
  const mat = new THREE.LineBasicMaterial({ color: 0xffcf6b, transparent: true, opacity: 0.85 });
  let count = 0;
  for (const e of graph.edges) {
    if (e.kind !== "calls") continue;
    const otherId = e.from === id ? e.to : (e.to === id ? e.from : null);
    if (!otherId) continue;
    const other = meshById.get(otherId);
    if (!other) continue;
    const op = other.placement;
    const b = new THREE.Vector3(op.x - worldOffset.x, op.y + op.h / 2, op.z - worldOffset.y);
    // Yay (Bezier) — yükseklik bağa göre
    const mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y += a.distanceTo(b) * 0.25 + 4;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const pts = curve.getPoints(28);
    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    callOrbitGroup.add(new THREE.Line(geom, mat));
    count++;
    if (count > 64) break;
  }
  if (count > 0) scene.add(callOrbitGroup);
  else { callOrbitGroup = null; }
}

window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key.toLowerCase() === "t") {
    if (tourMode) stopTour(); else startTour();
  }
  if (e.key.toLowerCase() === "f") {
    fly.enabled = !fly.enabled;
    flyBtn.classList.toggle("toggled", fly.enabled);
  }
});

tourBtn.addEventListener("click", () => {
  if (tourMode) stopTour();
  else startTour();
});

function startTour() {
  if (!placements || placements.length === 0) return;
  tourMode = true;
  tourIndex = 0;
  tourBtn.classList.add("toggled");
  fly.enabled = false;
  flyBtn.classList.remove("toggled");
  nextTourStep();
}

function stopTour() {
  tourMode = false;
  tourBtn.classList.remove("toggled");
  if (tourTimer) clearTimeout(tourTimer);
}

function nextTourStep() {
  if (!tourMode || !placements || !graph) return;

  // Tur durakları: en üst seviye paketler (kökün doğrudan çocukları). Yoksa tüm paketleri kullan.
  let islands = placements.filter(p => p.kind === "package" && p.node.parentId === graph!.rootId);
  if (islands.length === 0) islands = placements.filter(p => p.kind === "package");
  if (islands.length === 0) { stopTour(); return; }

  const p = islands[tourIndex % islands.length];
  const center = new THREE.Vector3(p.x - worldOffset.x, p.y + p.h / 2, p.z - worldOffset.y);
  const radius = Math.max(p.w, p.d, p.h) * 0.9;
  flyTo(camera, controls.target, controls.target, { center, radius }, 2200);
  setStatus(`🎥 Tur ${(tourIndex % islands.length) + 1}/${islands.length} · ${p.node.name}`);

  tourIndex++;
  tourTimer = setTimeout(nextTourStep, 4500);
}

// --- Pubspec parser (basit YAML) ---
function parsePubspec(yaml: string): import("../model.ts").PubspecInfo {
  const out: import("../model.ts").PubspecInfo = { dependencies: [], devDependencies: [] };
  const lines = yaml.split("\n");
  let section: "deps" | "devDeps" | "flutter" | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^([a-zA-Z_][\w-]*):\s*(.*)$/);
    if (m && !line.startsWith(" ")) {
      const key = m[1], val = m[2].trim();
      if (key === "name") out.name = val.replace(/['"]/g, "");
      else if (key === "version") out.version = val.replace(/['"]/g, "");
      else if (key === "description") out.description = val.replace(/^["']|["']$/g, "");
      else if (key === "dependencies") section = "deps";
      else if (key === "dev_dependencies") section = "devDeps";
      else if (key === "flutter") section = "flutter";
      else section = null;
      continue;
    }
    const dep = line.match(/^\s\s([a-zA-Z_][\w-]*):/);
    if (dep) {
      const name = dep[1];
      if (name === "sdk" && section === "flutter") {
        const sdkLine = lines[i].match(/sdk:\s*['"]?([^'"\s]+)/);
        if (sdkLine) out.flutterSdk = sdkLine[1];
      }
      if (section === "deps" && name !== "flutter") out.dependencies.push(name);
      else if (section === "devDeps") out.devDependencies.push(name);
    }
  }
  return out;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  try {
    const dt = clock.getDelta();
    const time = clock.getElapsedTime();
    
    fly.update();
    controls.update();
    updateNearest();
    updateLOD();
    updateHover();
    updatePulse(time);
    atmosphere.update(dt, time, graph, placements, worldOffset);

  // Parçacık hareketi
  if (flowParticles && particleData.length > 0) {
    const posAttr = flowParticles.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < particleData.length; i++) {
      const p = particleData[i];
      p.progress += p.speed;
      if (p.progress > 1) p.progress = 0;
      const point = p.curve.getPointAt(p.progress);
      posAttr.setXYZ(i, point.x, point.y, point.z);
    }
    posAttr.needsUpdate = true;
  }

    if (composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
    labelRenderer.render(scene, camera);
  } catch (err) {
    if (Math.random() < 0.001) console.error("[viewer] Render error:", err);
  }
}


// --- Birleşik sol rail kontrolcüsü ---
const railContainer = document.getElementById("rail-container")!;
const railBtns = railContainer.querySelectorAll<HTMLButtonElement>("#rail .rail-btn[data-sec]");
const railSections = railContainer.querySelectorAll<HTMLElement>(".rail-section");
const railCollapseBtn = document.getElementById("rail-collapse")!;
const railHelpBtn = document.getElementById("rail-help")!;

function activateSection(name: string) {
  let opened = false;
  railSections.forEach(s => {
    const match = s.dataset.sec === name;
    s.classList.toggle("active", match);
    if (match) opened = true;
  });
  railBtns.forEach(b => b.classList.toggle("active", b.dataset.sec === name));
  if (opened) railContainer.classList.remove("collapsed");
}
function toggleSection(name: string) {
  const btn = Array.from(railBtns).find(b => b.dataset.sec === name);
  if (!btn) return;
  if (btn.classList.contains("active") && !railContainer.classList.contains("collapsed")) {
    railContainer.classList.add("collapsed");
    btn.classList.remove("active");
    railSections.forEach(s => s.classList.remove("active"));
  } else {
    activateSection(name);
  }
}
railBtns.forEach(b => {
  b.addEventListener("click", () => toggleSection(b.dataset.sec!));
});
railCollapseBtn.addEventListener("click", () => {
  railContainer.classList.toggle("collapsed");
});
railHelpBtn.addEventListener("click", () => {
  // Yardım overlayını aç (shortcuts modülünden ?-tuşu davranışı)
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "?" }));
});
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (e.key === "1") toggleSection("hud");
  else if (e.key === "2") toggleSection("sidebar");
  else if (e.key === "3") toggleSection("info");
  else if (e.key === "4") toggleSection("legend");
});

// Yan menü (proje ağacı)
const treePanel = new TreePanel(sidebarEl, {
  onSelect: (id) => {
    const n = graph?.nodes[id];
    if (!n) return;
    showInfo(n);
    enterFocus(id);
    focusOn(id);
    treePanel.selectExternal(id);
    if (n.span && graph && graph.sources[n.path]) showSource(n);
  },
  onFocus: (id) => focusOn(id),
});

// Klavye kısayolları yardımı
installShortcuts({
  searchEl,
  codeModal,
  isCodeOpen: () => codeModal.classList.contains("visible"),
});

// --- Sidebar Resize ---
const railResize = document.getElementById("rail-resize")!;
const railPane = document.getElementById("rail-pane")!;
let isResizing = false;

// Load saved width
const savedWidth = localStorage.getItem("nvis3d.railWidth");
if (savedWidth) {
  railPane.style.width = savedWidth + "px";
}

railResize.addEventListener("mousedown", () => {
  isResizing = true;
  document.body.classList.add("resizing-rail");
  railResize.classList.add("dragging");
});

window.addEventListener("mousemove", (e) => {
  if (!isResizing) return;
  // Calculate new width: mouseX - rail offset (12px container left + 52px rail width)
  const newWidth = Math.max(240, Math.min(window.innerWidth - 100, e.clientX - 64));
  railPane.style.width = newWidth + "px";
});

window.addEventListener("mouseup", () => {
  if (!isResizing) return;
  isResizing = false;
  document.body.classList.remove("resizing-rail");
  railResize.classList.remove("dragging");
  localStorage.setItem("nvis3d.railWidth", parseInt(railPane.style.width).toString());
  window.dispatchEvent(new Event("resize"));
});

// 'S' ile rail'i daralt/genişlet
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey) {
    railContainer.classList.toggle("collapsed");
  }
});

console.log("[viewer] Initializing animate loop...");
animate();

setStatus("bir Flutter projesi seçin →");
