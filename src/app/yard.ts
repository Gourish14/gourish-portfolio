import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as CANNON from 'cannon-es';

/**
 * The hero: a container yard where the stacks spell GOURISH.
 * A gantry crane follows the pointer, and a click drops its container.
 */

const W = 1;
const H = 1.06;
const D = 2.5;
const PITCH = 1.03;
const MAX_DROPS = 14;

const GLYPHS: Record<string, string[]> = {
  G: ['1111', '1000', '1011', '1001', '1111'],
  O: ['1111', '1001', '1001', '1001', '1111'],
  U: ['1001', '1001', '1001', '1001', '1111'],
  R: ['1110', '1001', '1110', '1001', '1001'],
  I: ['1', '1', '1', '1', '1'],
  S: ['1111', '1000', '1111', '0001', '1111'],
  H: ['1001', '1001', '1111', '1001', '1001'],
};

/** Paint for each letter, in order. */
const PAINT = ['#d2342a', '#1769b5', '#f2f5f4', '#0c8a5e', '#e2447f', '#1769b5', '#d2342a'];
const DROP_PAINT = ['#f2f5f4', '#e2447f', '#0c8a5e', '#1769b5', '#d2342a'];

interface Box {
  letter: number;
  color: THREE.Color;
  slot: THREE.Vector3;
  body: CANNON.Body;
  delay: number;
  fromPos: THREE.Vector3;
  fromQuat: THREE.Quaternion;
}

export interface YardOptions {
  canvas: HTMLCanvasElement;
  host: HTMLElement;
  night: boolean;
  reducedMotion: boolean;
  onMessyChange: (messy: boolean) => void;
}

export class Yard {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(24, 1, 1, 300);
  private readonly world = new CANNON.World({ gravity: new CANNON.Vec3(0, -22, 0) });
  private readonly sun = new THREE.DirectionalLight('#fff6e0', 3);
  private readonly sky = new THREE.HemisphereLight('#ffffff', '#e8b04a', 1.7);
  private readonly lamps: THREE.PointLight[] = [];
  private readonly craneMaterial = new THREE.MeshLambertMaterial();
  private readonly shadowMaterial = new THREE.ShadowMaterial();
  private readonly lineMaterial = new THREE.MeshBasicMaterial({ transparent: true });
  private readonly geometry = containerGeometry();
  private readonly material = new THREE.MeshLambertMaterial({ map: doorTexture() });

  private mesh!: THREE.InstancedMesh;
  private boxes: Box[] = [];
  private readonly drops: { mesh: THREE.Mesh; body: CANNON.Body }[] = [];
  private readonly crane = new THREE.Group();
  private readonly trolley = new THREE.Group();
  private readonly cable: THREE.Mesh;
  private readonly held: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private readonly lines = new THREE.Group();

  private rows: number[] = [0];
  private span = 16;
  private dropHeight = 9.2;
  private narrow: boolean | null = null;
  private trolleyX = 0;
  private trolleyTarget = 0;
  private craneZ = 0;
  private hook = 1;
  private swing = 0;
  private dropCount = 0;

  private phase: 'loading' | 'idle' | 'physics' | 'restacking' = 'loading';
  private phaseStart = 0;
  private pointer = new THREE.Vector2();
  private look = new THREE.Vector2();
  private readonly home = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private frame = 0;
  private last = 0;
  private visible = true;
  private readonly cleanup: (() => void)[] = [];

  constructor(private readonly options: YardOptions) {
    const { canvas, host } = options;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.world.allowSleep = true;
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.defaultContactMaterial.friction = 0.45;
    this.world.defaultContactMaterial.restitution = 0.08;
    const ground = new CANNON.Body({ type: CANNON.Body.STATIC, shape: new CANNON.Plane() });
    ground.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(ground);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target, this.sky, this.lines);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), this.shadowMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.cable = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.9), this.craneMaterial);
    this.held = new THREE.Mesh(this.geometry, this.material.clone());
    this.held.castShadow = true;
    this.scene.add(this.crane);
    for (let i = 0; i < 3; i++) {
      const lamp = new THREE.PointLight('#ffd58a', 0, 0, 1.6);
      this.lamps.push(lamp);
      this.crane.add(lamp);
    }

    this.setNight(options.night);
    this.resize();

    const listen = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (event: HTMLElementEventMap[K]) => void,
    ) => {
      host.addEventListener(type, handler);
      this.cleanup.push(() => host.removeEventListener(type, handler));
    };
    listen('pointermove', (event) => this.point(event));
    canvas.addEventListener('click', (event) => {
      this.point(event);
      this.trolleyX = this.trolleyTarget;
      this.drop();
    });

    const resize = new ResizeObserver(() => this.resize());
    resize.observe(host);
    const watch = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      if (this.visible) this.start();
    });
    watch.observe(host);
    this.cleanup.push(() => resize.disconnect(), () => watch.disconnect());

    this.start();
  }

  setNight(night: boolean): void {
    this.sun.color.set(night ? '#9dbbe8' : '#fff6e0');
    this.sun.intensity = night ? 0.75 : 2.9;
    this.sky.color.set(night ? '#7fa4d8' : '#ffffff');
    this.sky.groundColor.set(night ? '#10294a' : '#f0bd58');
    this.sky.intensity = night ? 0.9 : 1.75;
    this.lamps.forEach((lamp) => (lamp.intensity = night ? 120 : 0));
    this.craneMaterial.color.set(night ? '#f9b516' : '#17325c');
    this.shadowMaterial.color.set(night ? '#06142a' : '#7a3d00');
    this.shadowMaterial.opacity = night ? 0.5 : 0.36;
    this.lineMaterial.color.set('#ffffff');
    this.lineMaterial.opacity = night ? 0.16 : 0.6;
  }

  /** Let go of the container on the hook. */
  drop(): void {
    if (this.phase === 'loading' || this.phase === 'restacking' || this.hook < 0.9) return;
    if (this.phase === 'idle') {
      this.phase = 'physics';
      this.options.onMessyChange(true);
    }
    if (this.drops.length >= MAX_DROPS) {
      const old = this.drops.shift()!;
      this.scene.remove(old.mesh);
      this.world.removeBody(old.body);
    }
    const mesh = new THREE.Mesh(this.geometry, this.held.material.clone());
    mesh.castShadow = mesh.receiveShadow = true;
    this.held.getWorldPosition(mesh.position);
    const body = this.makeBody(mesh.position, 7);
    const lean = Math.random() < 0.5 ? -1 : 1;
    body.quaternion.setFromEuler(0.14, 0.3 - Math.random() * 0.6, this.swing + lean * 0.35);
    body.velocity.set(lean * 2.5, -17, 0);
    this.world.addBody(body);
    this.scene.add(mesh);
    this.drops.push({ mesh, body });
    this.hook = 0;
    this.dropCount++;
    this.held.material.color.set(DROP_PAINT[this.dropCount % DROP_PAINT.length]);
    this.start();
  }

  /** For the button: aim at a random letter, then drop. */
  dropAnywhere(): void {
    const box = this.boxes[Math.floor(Math.random() * this.boxes.length)];
    if (!box) return;
    this.trolleyTarget = this.trolleyX = box.slot.x;
    this.craneZ = box.slot.z;
    this.placeCrane(0);
    this.drop();
  }

  restack(): void {
    if (this.phase !== 'physics') return;
    this.phase = 'restacking';
    this.phaseStart = performance.now();
    for (const box of this.boxes) {
      box.fromPos.copy(box.body.position as unknown as THREE.Vector3);
      box.fromQuat.copy(box.body.quaternion as unknown as THREE.Quaternion);
    }
    this.start();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.cleanup.forEach((fn) => fn());
    this.renderer.dispose();
  }

  // ---------------------------------------------------------------- set-up

  private build(narrow: boolean): void {
    this.narrow = narrow;
    for (const box of this.boxes) this.world.removeBody(box.body);
    for (const drop of this.drops) {
      this.world.removeBody(drop.body);
      this.scene.remove(drop.mesh);
    }
    this.drops.length = 0;
    this.boxes = [];
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.dispose();
    }

    const words = narrow ? ['GOU', 'RISH'] : ['GOURISH'];
    this.rows = narrow ? [-5.4, 4.4] : [0];
    this.dropHeight = narrow ? 15.6 : 9.2;
    this.span = 0;
    let letter = 0;
    words.forEach((word, row) => {
      const gap = 1;
      const columns = [...word].reduce((sum, ch) => sum + GLYPHS[ch][0].length + gap, -gap);
      this.span = Math.max(this.span, columns * PITCH);
      let column = 0;
      for (const ch of word) {
        const glyph = GLYPHS[ch];
        const paint = new THREE.Color(PAINT[letter]);
        glyph.forEach((line, r) =>
          [...line].forEach((cell, c) => {
            if (cell !== '1') return;
            const level = glyph.length - 1 - r;
            const slot = new THREE.Vector3(
              (column + c - (columns - 1) / 2) * PITCH,
              H / 2 + level * H,
              this.rows[row] + (Math.random() - 0.5) * 0.1,
            );
            const body = this.makeBody(slot, 1);
            const index = letter;
            body.addEventListener('wakeup', () => {
              if (this.phase !== 'physics') return;
              for (const other of this.boxes) if (other.letter === index) other.body.wakeUp();
            });
            this.world.addBody(body);
            body.sleep();
            this.boxes.push({
              letter,
              slot,
              body,
              color: paint.clone().offsetHSL(0, 0, (Math.random() - 0.5) * 0.05),
              delay: level * 190 + letter * 70 + Math.random() * 120,
              fromPos: slot.clone(),
              fromQuat: new THREE.Quaternion(),
            });
          }),
        );
        column += glyph[0].length + gap;
        letter++;
      }
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, this.boxes.length);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.boxes.forEach((box, i) => this.mesh.setColorAt(i, box.color));
    this.scene.add(this.mesh);

    this.buildCrane();
    this.buildLines();

    const reach = this.span / 2 + 8;
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 90 });
    this.sun.position.set(-16, 26, 18);
    this.sun.shadow.camera.updateProjectionMatrix();

    this.craneZ = this.rows[this.rows.length - 1];
    this.trolleyX = this.trolleyTarget = this.span * 0.22;
    this.held.material.color.set(DROP_PAINT[0]);
    this.options.onMessyChange(false);
    this.phase = this.options.reducedMotion ? 'idle' : 'loading';
    this.phaseStart = performance.now();
  }

  private buildCrane(): void {
    this.crane.children.filter((c) => !(c instanceof THREE.PointLight)).forEach((c) => this.crane.remove(c));
    const beam = (w: number, h: number, d: number, x: number, y: number, z: number, parent: THREE.Object3D = this.crane) => {
      const part = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.craneMaterial);
      part.position.set(x, y, z);
      part.castShadow = true;
      parent.add(part);
      return part;
    };
    const side = this.span / 2 + 1.3;
    const cableOnly = this.narrow; // on phones the gantry would cover the back row
    const top = this.dropHeight + 1.4;
    for (const x of cableOnly ? [] : [-side, side]) {
      for (const z of [-2, 2]) {
        beam(0.34, top, 0.34, x, top / 2, z);
        beam(0.6, 0.45, 1, x, 0.22, z);
      }
      beam(0.3, 0.3, 4, x, 1.1, 0);
      beam(0.3, 0.3, 4, x, top - 2, 0);
      const brace = beam(0.16, 5.6, 0.16, x, 4.6, 0);
      brace.rotation.x = Math.atan2(4, 6.2);
    }
    for (const z of cableOnly ? [] : [-1, 1]) beam(side * 2 + 1.6, 0.5, 0.3, 0, top, z);
    const ties = Math.round(side);
    for (let i = 0; !cableOnly && i <= ties; i++) beam(0.14, 0.2, 2, -side + (i * side * 2) / ties, top + 0.1, 0);
    this.lamps.forEach((lamp, i) => lamp.position.set((i - 1) * side * 0.75, top - 0.6, 4.5));

    this.trolley.clear();
    if (!cableOnly) {
      beam(1.5, 0.55, 2.5, 0, top + 0.45, 0, this.trolley);
      beam(0.8, 0.8, 0.8, 0.9, top - 0.5, 1.2, this.trolley);
    }
    this.trolley.add(this.cable, this.held);
    this.crane.add(this.trolley);
  }

  private buildLines(): void {
    this.lines.clear();
    const flat = (w: number, d: number, x: number, z: number) => {
      const line = new THREE.Mesh(new THREE.PlaneGeometry(w, d), this.lineMaterial);
      line.rotation.x = -Math.PI / 2;
      line.position.set(x, 0.01, z);
      this.lines.add(line);
    };
    for (const z of this.rows) {
      flat(this.span + 1.2, 0.07, 0, z + D / 2 + 0.45);
      flat(this.span + 1.2, 0.07, 0, z - D / 2 - 0.45);
    }
  }

  private makeBody(position: THREE.Vector3, mass: number): CANNON.Body {
    const body = new CANNON.Body({
      mass,
      shape: new CANNON.Box(new CANNON.Vec3(W / 2, H / 2, D / 2)),
      position: new CANNON.Vec3(position.x, position.y, position.z),
      linearDamping: 0.05,
      angularDamping: 0.12,
    });
    body.allowSleep = true;
    body.sleepSpeedLimit = 0.25;
    body.sleepTimeLimit = 0.6;
    return body;
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.options.host;
    if (!width || !height) return;
    const narrow = width < 760;
    if (narrow !== this.narrow) this.build(narrow);

    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.clearViewOffset();

    // Back the camera off until the crane and stacks fit the space above the text.
    const direction = narrow ? new THREE.Vector3(0.2, 0.74, 1) : new THREE.Vector3(0.34, 0.3, 1);
    direction.normalize();
    this.aim.set(0, narrow ? 2.6 : 4.6, 0);
    const side = this.span / 2 + (narrow ? 0.5 : 1.9);
    const corners: THREE.Vector3[] = [];
    for (const x of [-side, side])
      for (const y of [0, narrow ? 5.3 : this.dropHeight + 2.2])
        for (const z of [this.rows[0] - 1.6, this.rows[this.rows.length - 1] + 2.4]) corners.push(new THREE.Vector3(x, y, z));

    const room = narrow ? 0.6 : 0.64;
    let low = 0;
    let high = 0;
    for (let distance = 20; distance < 160; distance += 1) {
      this.home.copy(this.aim).addScaledVector(direction, distance);
      this.camera.position.copy(this.home);
      this.camera.lookAt(this.aim);
      this.camera.updateMatrixWorld();
      this.camera.updateProjectionMatrix();
      const seen = corners.map((corner) => corner.clone().project(this.camera));
      low = Math.min(...seen.map((p) => p.y));
      high = Math.max(...seen.map((p) => p.y));
      const wide = Math.max(...seen.map((p) => Math.abs(p.x)));
      if (wide < (narrow ? 0.93 : 0.95) && (high - low) / 2 < room) break;
    }
    const topGap = narrow ? Math.max(120, height * 0.17) : 72;
    const currentTop = ((1 - high) / 2) * height;
    this.camera.setViewOffset(width, height, 0, currentTop - topGap, width, height);
    this.start();
  }

  // ------------------------------------------------------------- animation

  private point(event: MouseEvent): void {
    const rect = this.options.canvas.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.pointer, this.camera);
    const hit = new THREE.Vector3();
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -this.rows[i]);
      if (!ray.ray.intersectPlane(plane, hit)) continue;
      if (i > 0 && hit.y > 5.6) continue;
      const limit = this.span / 2;
      this.trolleyTarget = THREE.MathUtils.clamp(hit.x, -limit, limit);
      this.craneZ = this.rows[i];
      break;
    }
  }

  private start(): void {
    if (this.frame || !this.visible) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frame = this.visible ? requestAnimationFrame(this.tick) : 0;
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    const elapsed = now - this.phaseStart;

    if (this.phase === 'physics') this.world.step(1 / 60, dt, 3);

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    let settled = true;

    this.boxes.forEach((box, i) => {
      position.copy(box.slot);
      rotation.identity();
      if (this.phase === 'loading') {
        const t = THREE.MathUtils.clamp((elapsed - box.delay) / 520, 0, 1);
        if (t < 1) settled = false;
        position.y += (1 - t * t) * 22;
      } else if (this.phase === 'physics') {
        position.copy(box.body.position as unknown as THREE.Vector3);
        rotation.copy(box.body.quaternion as unknown as THREE.Quaternion);
      } else if (this.phase === 'restacking') {
        const t = THREE.MathUtils.clamp((elapsed - box.delay * 0.8) / 620, 0, 1);
        if (t < 1) settled = false;
        const e = t * t * (3 - 2 * t);
        position.lerpVectors(box.fromPos, box.slot, e);
        position.y += Math.sin(Math.PI * e) * 2.4;
        rotation.slerpQuaternions(box.fromQuat, new THREE.Quaternion(), e);
      }
      this.mesh.setMatrixAt(i, matrix.compose(position, rotation, one));
    });
    this.mesh.instanceMatrix.needsUpdate = true;

    for (const { mesh, body } of this.drops) {
      mesh.position.copy(body.position as unknown as THREE.Vector3);
      mesh.quaternion.copy(body.quaternion as unknown as THREE.Quaternion);
      if (this.phase === 'restacking') mesh.scale.setScalar(Math.max(0.001, 1 - elapsed / 350));
    }

    if (settled && this.phase === 'loading') this.phase = 'idle';
    if (settled && this.phase === 'restacking') this.finishRestack();

    this.placeCrane(dt);

    if (!this.options.reducedMotion) {
      this.look.lerp(this.pointer, 1 - Math.exp(-dt * 3));
      this.camera.position.set(this.home.x + this.look.x * 3.2, this.home.y + this.look.y * 1.2, this.home.z);
      this.camera.lookAt(this.aim);
    }
    this.renderer.render(this.scene, this.camera);
  };

  private placeCrane(dt: number): void {
    const ease = 1 - Math.exp(-dt * 5);
    const before = this.trolleyX;
    this.trolleyX += (this.trolleyTarget - this.trolleyX) * ease;
    this.crane.position.z += (this.craneZ - this.crane.position.z) * (dt ? ease : 1);
    this.trolley.position.x = this.trolleyX;
    const speed = dt ? (this.trolleyX - before) / dt : 0;
    this.swing += (THREE.MathUtils.clamp(-speed * 0.02, -0.3, 0.3) - this.swing) * ease;

    this.hook = Math.min(1, this.hook + dt / 0.7);
    const top = this.dropHeight + (this.narrow ? 14 : 1.2);
    const y = THREE.MathUtils.lerp(top + 0.4, this.dropHeight - 1.3, this.hook);
    const offset = Math.sin(this.swing) * 2;
    this.held.position.set(offset, y, 0);
    this.held.rotation.z = this.swing;
    this.held.visible = this.hook > 0.08;
    const length = Math.max(0.1, top - y - H / 2);
    this.cable.scale.set(0.25, length, 1);
    this.cable.position.set(offset / 2, top - length / 2, 0);
    this.cable.rotation.z = this.swing;
    this.trolley.updateMatrixWorld(true);
  }

  private finishRestack(): void {
    for (const drop of this.drops) {
      this.world.removeBody(drop.body);
      this.scene.remove(drop.mesh);
    }
    this.drops.length = 0;
    this.phase = 'idle';
    for (const box of this.boxes) {
      box.body.position.set(box.slot.x, box.slot.y, box.slot.z);
      box.body.quaternion.set(0, 0, 0, 1);
      box.body.velocity.setZero();
      box.body.angularVelocity.setZero();
      box.body.aabbNeedsUpdate = true;
      box.body.sleep();
    }
    this.options.onMessyChange(false);
  }
}

// ------------------------------------------------------------------ shapes

/** One container: corrugated sides and roof, corner posts, and a door at the front. */
function containerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const plain = (geometry: THREE.BufferGeometry) => {
    const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.02, 0.98);
    parts.push(geometry.index ? geometry.toNonIndexed() : geometry);
  };
  const frame = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const box = new THREE.BoxGeometry(w, h, d);
    box.translate(x, y, z);
    plain(box);
  };
  const p = 0.07;
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) frame(p, H, p, (x * (W - p)) / 2, 0, (z * (D - p)) / 2);
    for (const y of [-1, 1]) frame(p, p, D, (x * (W - p)) / 2, (y * (H - p)) / 2, 0);
  }
  for (const z of [-1, 1])
    for (const y of [-1, 1]) frame(W, p, p, 0, (y * (H - p)) / 2, (z * (D - p)) / 2);

  // Corrugation profile running front to back: [z, depth]
  const ribs = 11;
  const inner = D - p * 2;
  const step = inner / ribs;
  const profile: [number, number][] = [];
  for (let i = 0; i < ribs; i++) {
    const z = -inner / 2 + i * step;
    profile.push([z, 0.055], [z + step * 0.3, 0.055], [z + step * 0.45, 0.008], [z + step * 0.85, 0.008]);
  }
  profile.push([inner / 2, 0.055]);
  const ribbed = (place: (z: number, depth: number, across: number) => [number, number, number], flip: boolean) => {
    const points: number[] = [];
    for (let i = 0; i < profile.length - 1; i++) {
      const [z1, d1] = profile[i];
      const [z2, d2] = profile[i + 1];
      const a = place(z1, d1, -1);
      const b = place(z2, d2, -1);
      const c = place(z2, d2, 1);
      const d = place(z1, d1, 1);
      points.push(...(flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]).flat());
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((points.length / 3) * 2).fill(0), 2));
    geometry.computeVertexNormals();
    plain(geometry);
  };
  ribbed((z, d, s) => [W / 2 - d, (s * H) / 2, z], true);
  ribbed((z, d, s) => [-W / 2 + d, (s * H) / 2, z], false);
  ribbed((z, d, s) => [(s * W) / 2, H / 2 - d, z], false);

  const back = new THREE.PlaneGeometry(W, H);
  back.rotateY(Math.PI);
  back.translate(0, 0, -D / 2 + 0.03);
  plain(back);

  const door = new THREE.PlaneGeometry(W - p, H - p);
  door.translate(0, 0, D / 2 - 0.025);
  const uv = door.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.125 + uv.getX(i) * 0.875, uv.getY(i) * 0.875);
  parts.push(door.toNonIndexed());

  return mergeGeometries(parts);
}

/** Door artwork, tinted by each container's paint. The white margin colours everything else. */
function doorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, size, size);
  g.translate(64, 64);
  const s = 448;
  g.fillStyle = '#eee';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 5; i++) {
    const y = 34 + i * 84;
    g.fillStyle = '#c9c9c9';
    g.fillRect(14, y, s / 2 - 26, 40);
    g.fillRect(s / 2 + 12, y, s / 2 - 26, 40);
    g.fillStyle = '#fff';
    g.fillRect(14, y + 40, s / 2 - 26, 7);
    g.fillRect(s / 2 + 12, y + 40, s / 2 - 26, 7);
  }
  g.fillStyle = '#555';
  g.fillRect(s / 2 - 4, 0, 8, s);
  for (const x of [62, 164, 284, 386]) {
    g.fillStyle = '#8a8a8a';
    g.fillRect(x - 3, 0, 18, s);
    g.fillStyle = '#fff';
    g.fillRect(x - 3, 0, 11, s);
    g.fillStyle = '#777';
    for (const y of [22, 130, 320, 412]) g.fillRect(x - 10, y, 30, 16);
    g.fillRect(x - 2, 262, 46, 13);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
