import * as THREE from "three";
import type { CityGraph, CityNode } from "../model.ts";
import type { Placement } from "./layout.ts";

export class Atmosphere {
  private smokeParticles: THREE.Points | null = null;
  private smokeData: { pos: THREE.Vector3; velocity: THREE.Vector3; life: number; maxLife: number; index: number }[] = [];
  
  private lightningGroup = new THREE.Group();
  private lastLightning = 0;
  
  private sea: THREE.Mesh | null = null;
  private bridgesGroup = new THREE.Group();

  constructor(private scene: THREE.Scene) {
    this.scene.add(this.lightningGroup);
    this.scene.add(this.bridgesGroup);
    this.initSmoke();
    this.initSea();
  }

  private initSea() {
    // Premium Digital Sea: Animated Grid + Specular
    const size = 5000;
    const geo = new THREE.PlaneGeometry(size, size, 100, 100);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x162438,
      roughness: 0.3,
      metalness: 0.8,
      emissive: 0x1a2e4e,
      emissiveIntensity: 0.3,
      wireframe: false,
      transparent: true,
      opacity: 0.8
    });
    
    // Add grid lines for "digital" feel
    const gridGeo = new THREE.PlaneGeometry(size, size, 50, 50);
    const gridMat = new THREE.MeshBasicMaterial({
      color: 0x1e88e5,
      wireframe: true,
      transparent: true,
      opacity: 0.1
    });
    const grid = new THREE.Mesh(gridGeo, gridMat);
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = -1.45;
    this.scene.add(grid);

    this.sea = new THREE.Mesh(geo, mat);
    this.sea.rotation.x = -Math.PI / 2;
    this.sea.position.y = -1.5;
    this.scene.add(this.sea);
  }

  private initSmoke() {
    const count = 2000;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const alpha = new Float32Array(count);
    
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("alpha", new THREE.BufferAttribute(alpha, 1));

    const mat = new THREE.PointsMaterial({
      size: 1.5,
      color: 0x888888,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });

    this.smokeParticles = new THREE.Points(geo, mat);
    this.scene.add(this.smokeParticles);
  }

  public update(dt: number, time: number, graph: CityGraph | null, placements: Placement[], worldOffset: THREE.Vector2) {
    this.updateSmoke(dt, placements, worldOffset);
    this.updateLightning(time, placements, worldOffset);
    this.updateDayNight(time);
    this.updateSea(time);
    if (graph && this.bridgesGroup.children.length === 0) {
      this.updateBridges(graph, placements, worldOffset);
    }
  }

  private updateSea(time: number) {
    if (!this.sea) return;
    const pos = this.sea.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = Math.sin(x * 0.05 + time) * 0.2 + Math.cos(y * 0.05 + time) * 0.2;
      pos.setZ(i, z);
    }
    pos.needsUpdate = true;
  }

  private updateDayNight(time: number) {
    const cycle = (Math.sin(time * 0.15) + 1) / 2; // Slightly faster cycle
    const skyColor = new THREE.Color(0x0a101a).lerp(new THREE.Color(0x2a3a50), cycle);
    this.scene.background = skyColor;
    if (this.scene.fog) {
      this.scene.fog.color = skyColor;
      (this.scene.fog as THREE.Fog).far = 1500; // Increase visibility range
    }
  }

  private updateBridges(graph: CityGraph, placements: Placement[], worldOffset: THREE.Vector2) {
    this.bridgesGroup.clear();
    const islands = placements.filter(p => p.kind === "package" && p.node.parentId === graph.rootId);
    if (islands.length < 2) return;

    const connections = new Map<string, number>();
    for (const e of graph.edges) {
      const fromNode = graph.nodes[e.from];
      const toNode = graph.nodes[e.to];
      if (!fromNode || !toNode) continue;
      
      const fromIsland = this.getIslandId(fromNode, graph);
      const toIsland = this.getIslandId(toNode, graph);
      
      if (fromIsland && toIsland && fromIsland !== toIsland) {
        const key = [fromIsland, toIsland].sort().join(":");
        connections.set(key, (connections.get(key) || 0) + 1);
      }
    }

    for (const [key, strength] of connections.entries()) {
      if (strength < 5) continue;
      const [idA, idB] = key.split(":");
      const pA = placements.find(p => p.id === idA);
      const pB = placements.find(p => p.id === idB);
      if (!pA || !pB) continue;
      this.createBridge(pA, pB, strength, worldOffset);
    }
  }

  private getIslandId(node: CityNode, graph: CityGraph): string | null {
    let cur: CityNode | undefined = node;
    while (cur && cur.parentId !== graph.rootId) {
      cur = graph.nodes[cur.parentId!];
    }
    return cur ? cur.id : null;
  }

  private createBridge(pA: Placement, pB: Placement, strength: number, worldOffset: THREE.Vector2) {
    const start = new THREE.Vector3(pA.x - worldOffset.x, -0.5, pA.z - worldOffset.y);
    const end = new THREE.Vector3(pB.x - worldOffset.x, -0.5, pB.z - worldOffset.y);
    const mid = start.clone().lerp(end, 0.5);
    mid.y -= 10;
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const geo = new THREE.TubeGeometry(curve, 20, 0.8 + Math.log10(strength), 8, false);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1a2433,
      emissive: 0x4488ff,
      emissiveIntensity: 0.5,
      transparent: true,
      opacity: 0.8
    });
    const bridge = new THREE.Mesh(geo, mat);
    this.bridgesGroup.add(bridge);
  }

  private updateSmoke(dt: number, placements: Placement[], worldOffset: THREE.Vector2) {
    if (!this.smokeParticles) return;
    const posAttr = this.smokeParticles.geometry.getAttribute("position") as THREE.BufferAttribute;
    const sources = placements.filter(p => (p.kind === "class" || p.kind === "method") && p.node.metrics.cyclomatic > 8);
    if (this.smokeData.length < 1500 && sources.length > 0) {
      const source = sources[Math.floor(Math.random() * sources.length)];
      this.smokeData.push({
        pos: new THREE.Vector3(source.x - worldOffset.x + (Math.random() - 0.5), source.y + source.h, source.z - worldOffset.y + (Math.random() - 0.5)),
        velocity: new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.5 + Math.random() * 0.5, (Math.random() - 0.5) * 0.2),
        life: 0,
        maxLife: 2 + Math.random() * 3,
        index: this.smokeData.length
      });
    }
    for (let i = this.smokeData.length - 1; i >= 0; i--) {
      const p = this.smokeData[i];
      p.life += dt;
      if (p.life > p.maxLife) {
        this.smokeData.splice(i, 1);
        continue;
      }
      p.pos.add(p.velocity.clone().multiplyScalar(dt));
      posAttr.setXYZ(i, p.pos.x, p.pos.y, p.pos.z);
    }
    posAttr.needsUpdate = true;
  }

  private updateLightning(time: number, placements: Placement[], worldOffset: THREE.Vector2) {
    if (time - this.lastLightning < 2.5) return;
    const hotspots = placements.filter(p => (p.kind === "class" || p.kind === "method") && (p.node.metrics.churn ?? 0) > 15);
    if (hotspots.length === 0) return;
    this.lastLightning = time;
    const target = hotspots[Math.floor(Math.random() * hotspots.length)];
    this.createLightning(target, worldOffset);
  }

  private createLightning(p: Placement, worldOffset: THREE.Vector2) {
    const start = new THREE.Vector3(p.x - worldOffset.x + (Math.random()-0.5)*20, 250, p.z - worldOffset.y + (Math.random()-0.5)*20);
    const end = new THREE.Vector3(p.x - worldOffset.x, p.y + p.h, p.z - worldOffset.y);
    const points: THREE.Vector3[] = [start];
    const segments = 12;
    for (let i = 1; i < segments; i++) {
      const pos = start.clone().lerp(end, i / segments);
      pos.x += (Math.random() - 0.5) * 15;
      pos.z += (Math.random() - 0.5) * 15;
      points.push(pos);
    }
    points.push(end);
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const mat = new THREE.LineBasicMaterial({ color: 0x88ccff, transparent: true, opacity: 1 });
    const line = new THREE.Line(geo, mat);
    this.lightningGroup.add(line);
    let alpha = 1;
    const fade = () => {
      alpha -= 0.1;
      mat.opacity = alpha;
      if (alpha > 0) requestAnimationFrame(fade);
      else {
        this.lightningGroup.remove(line);
        geo.dispose();
        mat.dispose();
      }
    };
    fade();
  }

  public clear() {
    this.smokeData = [];
    this.lightningGroup.clear();
    this.bridgesGroup.clear();
  }
}
