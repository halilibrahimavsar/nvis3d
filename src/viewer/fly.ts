import * as THREE from "three";

/**
 * WASD/uçuş kontrolü — OrbitControls'un yanında çalışır.
 * Aktifken kamera ve orbit hedefi birlikte hareket eder; devre dışıyken olaylar yok sayılır.
 */
export class FlyController {
  enabled = false;
  baseSpeed = 60;              // birim / saniye (dünya boyutuna göre `setWorldScale` ile yükselt)
  boostMultiplier = 4;
  setWorldScale(diag: number) {
    // Dünya köşegenine göre uçuş hızı: küçük projede 60, büyükte 200+
    this.baseSpeed = Math.max(50, Math.min(260, diag * 0.18));
  }
  private keys = new Set<string>();
  private lastT = performance.now();
  private fwd = new THREE.Vector3();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private delta = new THREE.Vector3();

  constructor(
    private camera: THREE.PerspectiveCamera,
    private controlsTarget: THREE.Vector3
  ) {
    window.addEventListener("keydown", (e) => {
      if (!this.enabled) return;
      const t = document.activeElement?.tagName;
      if (t === "INPUT" || t === "TEXTAREA") return;
      this.keys.add(e.code);
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.keys.clear());
  }

  update() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    if (!this.enabled || this.keys.size === 0) return;

    this.camera.getWorldDirection(this.fwd);
    this.right.crossVectors(this.fwd, this.up).normalize();

    this.delta.set(0, 0, 0);
    if (this.keys.has("KeyW")) this.delta.add(this.fwd);
    if (this.keys.has("KeyS")) this.delta.sub(this.fwd);
    if (this.keys.has("KeyD")) this.delta.add(this.right);
    if (this.keys.has("KeyA")) this.delta.sub(this.right);
    if (this.keys.has("Space")) this.delta.add(this.up);
    if (this.keys.has("ShiftLeft") || this.keys.has("ControlLeft")) {
      // shift = hız; ctrl = aşağı
      if (this.keys.has("ControlLeft")) this.delta.sub(this.up);
    }

    if (this.delta.lengthSq() === 0) return;
    this.delta.normalize();
    const speed = this.baseSpeed * (this.keys.has("ShiftLeft") ? this.boostMultiplier : 1);
    this.delta.multiplyScalar(speed * dt);
    this.camera.position.add(this.delta);
    this.controlsTarget.add(this.delta);
  }
}

/** Kamera yumuşak geçişi — odaklamak istediğimiz bir binaya çerçeveler. */
export function flyTo(
  camera: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  orbitTarget: THREE.Vector3,
  focus: { center: THREE.Vector3; radius: number },
  durationMs = 600
) {
  const startCam = camera.position.clone();
  const startTgt = orbitTarget.clone();
  const dist = Math.max(focus.radius * 2.5, 6);
  // Kamera, merkezden biraz yukarıda ve geriye doğru konumlanır
  const dir = camera.position.clone().sub(focus.center).normalize();
  if (dir.lengthSq() < 1e-6) dir.set(0.5, 0.6, 0.8).normalize();
  dir.y = Math.max(dir.y, 0.35);
  dir.normalize();
  const endCam = focus.center.clone().add(dir.multiplyScalar(dist));
  const endTgt = focus.center.clone();

  const t0 = performance.now();
  function step() {
    const p = Math.min(1, (performance.now() - t0) / durationMs);
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; // easeInOutQuad
    camera.position.lerpVectors(startCam, endCam, e);
    orbitTarget.lerpVectors(startTgt, endTgt, e);
    target.copy(orbitTarget);
    if (p < 1) requestAnimationFrame(step);
  }
  step();
}
