import * as THREE from 'three';

/**
 * The hero: a wall of pins that rises to spell GOURISH.
 * Every pin is a spring joined to its neighbours, so the pointer leaves a wake
 * and a click sends a ripple through the name.
 */

const LETTER_HEIGHT = 5.2;
const STEP = 1 / 60;

export interface PinWallOptions {
  canvas: HTMLCanvasElement;
  host: HTMLElement;
  night: boolean;
  reducedMotion: boolean;
}

const vertexShader = /* glsl */ `
  attribute vec3 pin;    // x, y, scale
  attribute vec4 state;  // height, letter, heat, shade
  varying vec3 vView;
  varying vec4 vState;
  varying float vDrop;
  void main() {
    float top = state.x;
    float z = position.z < 0.1 ? -5.0 : top - (1.0 - position.z);
    vDrop = top - z;
    vState = state;
    vec4 view = modelViewMatrix * vec4(position.xy * pin.z + pin.xy, z, 1.0);
    vView = view.xyz;
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 ground;
  uniform vec3 pinColor;
  uniform vec3 letterColor;
  uniform vec3 heatColor;
  uniform float day;
  varying vec3 vView;
  varying vec4 vState;
  varying float vDrop;
  void main() {
    vec3 normal = normalize(cross(dFdx(vView), dFdy(vView)));
    vec3 light = normalize(vec3(-0.55, 0.65, 0.6));
    float diffuse = max(dot(normal, light), 0.0);
    float shine = pow(max(dot(normal, normalize(light + vec3(0.0, 0.0, 1.0))), 0.0), 24.0);
    vec3 paint = mix(pinColor, letterColor, vState.y);
    paint = mix(paint, heatColor, smoothstep(0.12, 0.42, vState.z));
    float field = day * (1.0 - vState.y); // keeps the yellow wall bright by day
    vec3 color = paint * mix(0.34 + 0.8 * diffuse, 0.7 + 0.42 * diffuse, field) + shine * 0.12;
    color *= mix(mix(0.42, 0.62, field), 1.0, vState.w);
    vec3 low = mix(ground * mix(0.55, 0.74, day), paint * 0.3, day * vState.y);
    color = mix(low, color, exp(-max(vDrop - 0.3, 0.0) * 0.42));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

export class PinWall {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(22, 1, 1, 1000);
  private readonly board = new THREE.Group();
  private readonly material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      ground: { value: new THREE.Color() },
      pinColor: { value: new THREE.Color() },
      letterColor: { value: new THREE.Color() },
      heatColor: { value: new THREE.Color('#f9b516') },
      day: { value: 1 },
    },
  });
  private mesh?: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  private cols = 0;
  private rows = 0;
  private letters = new Float32Array(0);
  private height = new Float32Array(0);
  private speed = new Float32Array(0);
  private heat = new Float32Array(0);
  private state!: THREE.InstancedBufferAttribute;

  private readonly pointer = new THREE.Vector2();
  private readonly lean = new THREE.Vector2();
  private readonly touch = { x: 0, y: 0, strength: 0 };
  private readonly tilt = { x: -0.5, y: 0.16 };
  private time = 0;
  private owed = 0;
  private last = 0;
  private frame = 0;
  private visible = true;
  private size = '';
  private slowFrames = 0;
  private readonly cleanup: (() => void)[] = [];

  static async create(options: PinWallOptions): Promise<PinWall> {
    await document.fonts.load("900 100px 'Sofia Sans Extra Condensed Variable'", 'GOURISH');
    return new PinWall(options);
  }

  private constructor(private readonly options: PinWallOptions) {
    this.renderer = new THREE.WebGLRenderer({ canvas: options.canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene.add(this.board);
    this.setNight(options.night);
    this.resize();

    const { host } = options;
    const move = (event: PointerEvent) => this.point(event);
    const leave = () => (this.touch.strength = 0);
    const press = (event: MouseEvent) => {
      if ((event.target as Element).closest('a, button')) return;
      this.point(event);
      this.ripple(this.touch.x, this.touch.y);
    };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    host.addEventListener('click', press);
    const resize = new ResizeObserver(() => this.resize());
    resize.observe(host);
    const watch = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting;
      this.start();
    });
    watch.observe(host);
    this.cleanup.push(
      () => host.removeEventListener('pointermove', move),
      () => host.removeEventListener('pointerleave', leave),
      () => host.removeEventListener('click', press),
      () => resize.disconnect(),
      () => watch.disconnect(),
    );
    this.start();
  }

  setNight(night: boolean): void {
    const set = (name: string, color: string) => (this.material.uniforms[name].value as THREE.Color).set(color);
    this.material.uniforms['day'].value = night ? 0 : 1;
    set('ground', night ? '#16386b' : '#f9b516');
    set('pinColor', night ? '#2f5c9e' : '#ffc02e');
    set('letterColor', night ? '#ffffff' : '#234a86');
    set('heatColor', night ? '#f9b516' : '#ffffff');
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.cleanup.forEach((fn) => fn());
    this.mesh?.geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.options.host;
    if (!width || !height || this.size === `${width}x${height}`) return;
    this.size = `${width}x${height}`;
    const narrow = width < 760;
    const spacing = narrow ? width / 58 : Math.max(8, width / 158);
    const band = narrow ? 385 : height * 0.66; // the space above the text

    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const unitsHigh = height / spacing;
    this.camera.position.set(0, 0, unitsHigh / 2 / Math.tan((this.camera.fov * Math.PI) / 360));
    this.camera.far = this.camera.position.z * 3;
    this.camera.updateProjectionMatrix();

    this.tilt.x = narrow ? -0.36 : -0.5;
    this.tilt.y = narrow ? 0.1 : 0.16;
    this.board.position.set(0, unitsHigh / 2 - (band * (narrow ? 0.56 : 0.55)) / spacing, 0);
    this.cols = Math.ceil((width / spacing) * 1.3);
    this.rows = Math.ceil(((band / spacing) * 1.5) / Math.cos(this.tilt.x));
    this.build(narrow ? ['GOU', 'RISH'] : ['GOURISH'], width / spacing, band / spacing / Math.cos(this.tilt.x));
    this.start();
  }

  private build(lines: string[], viewCols: number, viewRows: number): void {
    const { cols, rows } = this;
    const count = cols * rows;
    this.letters = this.sampleText(lines, viewCols, viewRows);
    this.height = new Float32Array(count);
    this.speed = new Float32Array(count);
    this.heat = new Float32Array(count);
    this.time = this.options.reducedMotion ? 99 : 0;
    if (this.options.reducedMotion) for (let i = 0; i < count; i++) this.height[i] = this.letters[i] * LETTER_HEIGHT;

    const pins = new Float32Array(count * 3);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 3;
        // Pins thin out towards the bottom so the text below sits on a plain surface.
        const below = (r - rows / 2) / viewRows;
        const fade = 1 - THREE.MathUtils.smoothstep(below, 0.3, 0.5);
        pins[i] = c - (cols - 1) / 2;
        pins[i + 1] = (rows - 1) / 2 - r;
        pins[i + 2] = fade;
      }

    const pin = new THREE.LatheGeometry(
      [new THREE.Vector2(0.45, 0), new THREE.Vector2(0.45, 0.82), new THREE.Vector2(0.33, 1), new THREE.Vector2(0, 1)],
      8,
    );
    pin.rotateX(Math.PI / 2);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = pin.index;
    geometry.setAttribute('position', pin.getAttribute('position'));
    geometry.setAttribute('pin', new THREE.InstancedBufferAttribute(pins, 3));
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.state.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('state', this.state);
    // Rows run top to bottom, so the fully faded ones at the end can be skipped.
    geometry.instanceCount = Math.min(rows, Math.ceil(rows / 2 + viewRows * 0.5)) * cols;

    if (this.mesh) {
      this.board.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.material.side = THREE.DoubleSide;
    this.mesh.frustumCulled = false;
    this.board.add(this.mesh);
  }

  /** Draw the name, then read how much of each pin it covers. */
  private sampleText(lines: string[], viewCols: number, viewRows: number): Float32Array<ArrayBuffer> {
    const { cols, rows } = this;
    const k = 6;
    const canvas = document.createElement('canvas');
    canvas.width = cols * k;
    canvas.height = rows * k;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#fff';
    const target = viewCols * (lines.length > 1 ? 0.84 : 0.82) * k;
    const room = (viewRows * (lines.length > 1 ? 0.72 : 0.64) * k) / lines.length;
    const capHeight = room * 0.93;
    lines.forEach((line, n) => {
      g.save();
      g.font = "900 200px 'Sofia Sans Extra Condensed Variable'";
      g.letterSpacing = '10px';
      const box = g.measureText(line);
      const inkWidth = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
      const sy = capHeight / box.actualBoundingBoxAscent;
      const sx = Math.min(target / inkWidth, sy * 1.5);
      const middle = canvas.height / 2 + (n - (lines.length - 1) / 2) * room;
      g.translate(canvas.width / 2, middle + capHeight / 2);
      g.scale(sx, sy);
      g.fillText(line, 5, 0);
      g.restore();
    });
    const pixels = g.getImageData(0, 0, canvas.width, canvas.height).data;
    const out = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        let sum = 0;
        for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) sum += pixels[((r * k + y) * canvas.width + c * k + x) * 4 + 3];
        out[r * cols + c] = THREE.MathUtils.smoothstep(sum / (k * k * 255), 0.48, 0.52);
      }
    return out;
  }

  private point(event: MouseEvent): void {
    const rect = this.options.canvas.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.pointer, this.camera);
    ray.ray.applyMatrix4(this.board.matrixWorld.clone().invert());
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -2), new THREE.Vector3());
    if (!hit) return;
    this.touch.x = hit.x + (this.cols - 1) / 2;
    this.touch.y = (this.rows - 1) / 2 - hit.y;
    this.touch.strength = 1;
  }

  private ripple(x: number, y: number): void {
    this.around(x, y, 7, (i, near) => {
      this.speed[i] -= 95 * near;
      this.heat[i] = Math.max(this.heat[i], near);
    });
  }

  private around(x: number, y: number, radius: number, each: (index: number, near: number) => void): void {
    const reach = Math.ceil(radius * 2);
    const c0 = Math.round(x);
    const r0 = Math.round(y);
    for (let r = Math.max(0, r0 - reach); r <= Math.min(this.rows - 1, r0 + reach); r++)
      for (let c = Math.max(0, c0 - reach); c <= Math.min(this.cols - 1, c0 + reach); c++) {
        const d2 = (c - x) ** 2 + (r - y) ** 2;
        each(r * this.cols + c, Math.exp(-d2 / (radius * radius)));
      }
  }

  private simulate(): void {
    const { cols, rows, height, speed, heat, letters } = this;
    this.time += STEP;
    const t = this.time;
    const calm = this.options.reducedMotion;
    if (this.touch.strength) {
      this.around(this.touch.x, this.touch.y, 5.5, (i, near) => {
        speed[i] += near * 2.6;
        heat[i] += (near - heat[i]) * 0.16 * near;
      });
    }
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        // The name rises from left to right when the page opens.
        const rise = calm ? 1 : THREE.MathUtils.smoothstep(t * 1.15 - 0.2, c / cols, c / cols + 0.28);
        const swell = calm ? 0 : Math.sin(c * 0.085 + t * 0.8 + Math.sin(r * 0.07 + t * 0.35) * 1.6) * 0.45;
        const target = letters[i] * LETTER_HEIGHT * rise + swell * (1 - letters[i] * 0.6);
        const h = height[i];
        const spread =
          (c > 0 ? height[i - 1] - letters[i - 1] * LETTER_HEIGHT * rise : 0) +
          (c < cols - 1 ? height[i + 1] - letters[i + 1] * LETTER_HEIGHT * rise : 0) +
          (r > 0 ? height[i - cols] - letters[i - cols] * LETTER_HEIGHT * rise : 0) +
          (r < rows - 1 ? height[i + cols] - letters[i + cols] * LETTER_HEIGHT * rise : 0);
        const own = h - letters[i] * LETTER_HEIGHT * rise;
        speed[i] = (speed[i] + ((target - h) * 26 + (spread - own * 4) * 190) * STEP) * 0.955;
        heat[i] *= 0.972;
      }
    for (let i = 0; i < height.length; i++) height[i] = Math.max(-4, Math.min(11, height[i] + speed[i] * STEP));
  }

  private start(): void {
    if (this.frame || !this.visible) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frame = this.visible ? requestAnimationFrame(this.tick) : 0;
    const gap = now - this.last;
    // On slower graphics hardware, trade sharpness for smooth motion.
    this.slowFrames = gap > 30 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    if (this.slowFrames > 25 && this.renderer.getPixelRatio() > 1) this.renderer.setPixelRatio(1);
    const dt = Math.min(gap / 1000, 0.05);
    this.last = now;
    this.owed += dt;
    while (this.owed >= STEP) {
      this.simulate();
      this.owed -= STEP;
    }

    const { cols, rows, height, heat, letters } = this;
    const out = this.state.array as Float32Array;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const h = height[i];
        // Light comes from the top left, so taller pins there cast a shadow.
        let cover = 0;
        for (let s = 1; s <= 4 && r - s >= 0 && c - s >= 0; s++) cover = Math.max(cover, height[i - s * cols - s] - h - s * 0.95);
        const risen = Math.min(1, Math.max(0, h / (LETTER_HEIGHT * 0.6)));
        const o = i * 4;
        out[o] = h;
        out[o + 1] = letters[i] * risen;
        out[o + 2] = Math.min(1, heat[i]);
        out[o + 3] = 1 - Math.min(1, Math.max(0, cover) * 0.6);
      }
    this.state.needsUpdate = true;

    if (!this.options.reducedMotion) this.lean.lerp(this.pointer, 1 - Math.exp(-dt * 2.5));
    this.board.rotation.set(this.tilt.x + this.lean.y * 0.05, this.tilt.y + this.lean.x * 0.09, 0);
    this.renderer.render(this.scene, this.camera);
  };
}
