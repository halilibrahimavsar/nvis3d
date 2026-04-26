import type { CityGraph, CityNode } from "../model.ts";

export interface TreePanelHooks {
  onSelect: (id: string) => void;
  onFocus: (id: string) => void;
}

export class TreePanel {
  private root: HTMLElement;
  private list: HTMLElement;
  private filter: HTMLInputElement;
  private toggle: HTMLElement;
  private graph: CityGraph | null = null;
  private hooks: TreePanelHooks;
  private expanded = new Set<string>();
  private selectedId: string | null = null;
  private nodeById = new Map<string, HTMLElement>();

  constructor(root: HTMLElement, hooks: TreePanelHooks) {
    this.root = root;
    this.hooks = hooks;
    this.list = root.querySelector(".tree-list")!;
    this.filter = root.querySelector(".tree-filter") as HTMLInputElement;
    this.toggle = root.querySelector(".tree-toggle")!;
    this.toggle.addEventListener("click", () => {
      root.classList.toggle("collapsed");
    });
    this.filter.addEventListener("input", () => this.render());
  }

  setGraph(g: CityGraph | null) {
    this.graph = g;
    this.expanded.clear();
    if (g) {
      // Kökü ve birinci seviye paketleri otomatik aç
      this.expanded.add(g.rootId);
      const rootNode = g.nodes[g.rootId];
      if (rootNode) for (const cid of rootNode.childrenIds) this.expanded.add(cid);
    }
    this.render();
  }

  selectExternal(id: string | null) {
    if (this.selectedId === id) return;
    if (this.selectedId) {
      const prev = this.nodeById.get(this.selectedId);
      prev?.classList.remove("selected");
    }
    this.selectedId = id;
    if (id) {
      // Atalarını aç
      let cur: string | null = id;
      while (cur && this.graph) {
        const node: CityNode | undefined = this.graph.nodes[cur];
        if (!node) break;
        if (node.parentId) this.expanded.add(node.parentId);
        cur = node.parentId;
      }
      this.render();
      const el = this.nodeById.get(id);
      el?.classList.add("selected");
      el?.scrollIntoView({ block: "nearest" });
    }
  }

  private render() {
    if (!this.graph) { this.list.innerHTML = `<div class="tree-empty">— proje yüklenmedi —</div>`; return; }
    const q = this.filter.value.trim().toLowerCase();
    this.list.innerHTML = "";
    this.nodeById.clear();
    const root = this.graph.nodes[this.graph.rootId];
    if (!root) return;
    for (const cid of root.childrenIds) this.renderNode(cid, 0, q);
  }

  private renderNode(id: string, depth: number, q: string) {
    if (!this.graph) return;
    const n = this.graph.nodes[id];
    if (!n) return;
    const matches = !q || n.name.toLowerCase().includes(q) || this.subtreeMatches(n, q);
    if (!matches) return;
    const hasChildren = n.childrenIds.length > 0;
    const isOpen = this.expanded.has(id) || (q && this.subtreeMatches(n, q));

    const row = document.createElement("div");
    row.className = `tree-row k-${n.kind}`;
    row.style.paddingLeft = `${6 + depth * 12}px`;
    if (id === this.selectedId) row.classList.add("selected");

    const arrow = document.createElement("span");
    arrow.className = "tree-arrow";
    arrow.textContent = hasChildren ? (isOpen ? "▾" : "▸") : "·";
    if (hasChildren) {
      arrow.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.expanded.has(id)) this.expanded.delete(id);
        else this.expanded.add(id);
        this.render();
      });
    }
    row.appendChild(arrow);

    const icon = document.createElement("span");
    icon.className = "tree-icon";
    icon.textContent = ({ package: "📦", module: "📄", class: "🏛", method: "ƒ", function: "ƒ" } as any)[n.kind] || "•";
    row.appendChild(icon);

    const name = document.createElement("span");
    name.className = "tree-name";
    name.textContent = n.name || "(root)";
    if (q) {
      const idx = n.name.toLowerCase().indexOf(q);
      if (idx >= 0) {
        name.innerHTML = escapeHtml(n.name.slice(0, idx)) +
          `<mark>${escapeHtml(n.name.slice(idx, idx + q.length))}</mark>` +
          escapeHtml(n.name.slice(idx + q.length));
      }
    }
    row.appendChild(name);

    row.addEventListener("click", () => this.hooks.onSelect(id));
    row.addEventListener("dblclick", () => this.hooks.onFocus(id));

    this.list.appendChild(row);
    this.nodeById.set(id, row);

    if (hasChildren && isOpen) {
      for (const cid of n.childrenIds) this.renderNode(cid, depth + 1, q);
    }
  }

  private subtreeMatches(n: CityNode, q: string): boolean {
    if (!q) return true;
    if (n.name.toLowerCase().includes(q)) return true;
    if (!this.graph) return false;
    for (const cid of n.childrenIds) {
      const c = this.graph.nodes[cid];
      if (c && this.subtreeMatches(c, q)) return true;
    }
    return false;
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
