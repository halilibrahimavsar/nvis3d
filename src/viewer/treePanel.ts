import type { CityGraph, CityNode } from "../model.ts";

export interface TreePanelHooks {
  onSelect: (id: string) => void;
  onFocus: (id: string) => void;
}

export class TreePanel {
  private root: HTMLElement;
  private list: HTMLElement;
  private filter: HTMLInputElement;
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
    
    this.filter.addEventListener("input", () => this.render());

    // New tree actions
    root.querySelector(".tree-expand-all")?.addEventListener("click", () => this.expandAll());
    root.querySelector(".tree-collapse-all")?.addEventListener("click", () => this.collapseAll());
    root.querySelector(".tree-reveal")?.addEventListener("click", () => this.revealSelected());
    
    // Sidebar toggle (handled in CSS/Main mostly, but keeping for compatibility)
    root.querySelector(".tree-toggle")?.addEventListener("click", () => {
      root.classList.toggle("collapsed");
    });
  }

  setGraph(g: CityGraph | null) {
    this.graph = g;
    this.expanded.clear();
    if (g) {
      // Auto-expand root and first level
      this.expanded.add(g.rootId);
      const rootNode = g.nodes[g.rootId];
      if (rootNode) for (const cid of rootNode.childrenIds) this.expanded.add(cid);
    }
    this.render();
  }

  selectExternal(id: string | null, forceReveal = false) {
    if (this.selectedId === id && !forceReveal) return;
    if (this.selectedId) {
      const prev = this.nodeById.get(this.selectedId);
      prev?.classList.remove("selected");
    }
    this.selectedId = id;
    if (id) {
      // Open ancestors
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

  expandAll() {
    if (!this.graph) return;
    Object.keys(this.graph.nodes).forEach(id => {
      if (this.graph!.nodes[id].childrenIds.length > 0) {
        this.expanded.add(id);
      }
    });
    this.render();
  }

  collapseAll() {
    this.expanded.clear();
    if (this.graph) this.expanded.add(this.graph.rootId);
    this.render();
  }

  revealSelected() {
    if (!this.selectedId) return;
    this.selectExternal(this.selectedId, true);
  }

  private render() {
    if (!this.graph) { 
      this.list.innerHTML = `<div class="tree-empty">— proje yüklenmedi —</div>`; 
      return; 
    }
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
    if (id === this.selectedId) row.classList.add("selected");
    if (n.tags.includes("widget")) row.classList.add("is-widget");
    if (n.tags.includes("hotspot")) row.classList.add("is-hotspot");

    // Indentation
    for (let i = 0; i < depth; i++) {
      const indent = document.createElement("span");
      indent.className = "tree-indent";
      indent.style.width = "12px";
      row.appendChild(indent);
    }

    // Arrow
    const arrow = document.createElement("span");
    arrow.className = "tree-arrow" + (isOpen ? " open" : "") + (hasChildren ? "" : " empty");
    arrow.textContent = "›";
    if (hasChildren) {
      arrow.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.expanded.has(id)) this.expanded.delete(id);
        else this.expanded.add(id);
        this.render();
      });
    }
    row.appendChild(arrow);

    // Icon
    const icon = document.createElement("span");
    icon.className = "tree-icon";
    icon.textContent = ({ package: "📦", module: "📄", class: "🏛", method: "ƒ", function: "ƒ" } as any)[n.kind] || "•";
    row.appendChild(icon);

    // Name
    const name = document.createElement("span");
    name.className = "tree-name";
    if (q) {
      const idx = n.name.toLowerCase().indexOf(q);
      if (idx >= 0) {
        name.innerHTML = escapeHtml(n.name.slice(0, idx)) +
          `<mark>${escapeHtml(n.name.slice(idx, idx + q.length))}</mark>` +
          escapeHtml(n.name.slice(idx + q.length));
      } else {
        name.textContent = n.name;
      }
    } else {
      name.textContent = n.name || "(root)";
    }
    row.appendChild(name);

    // Meta (e.g. LOC)
    if (n.metrics.loc > 0 && n.kind !== "package") {
      const meta = document.createElement("span");
      meta.className = "tree-meta";
      meta.textContent = String(n.metrics.loc);
      row.appendChild(meta);
    }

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

