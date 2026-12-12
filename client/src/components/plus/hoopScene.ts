import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";

/**
 * The 3D Swish hoop on the Swish+ page: one hoop per plan on a carousel, the
 * chosen one in front. Choosing another brings it round with a full spin.
 *
 * Carousel, lighting and gestures adapted from 21st.dev's Coin Plan Picker;
 * the coins are replaced by the Swish logo, redrawn as seven shapes and bent
 * into a hoop: the rim leans back like a real ring and the net curves round.
 */

export interface HoopLook {
  /** The rim, the two side blades and the curve along the bottom. */
  outside: string;
  /** The six blocks in the middle. */
  blocks: string;
  /** 0 matt plastic, 1 polished metal. */
  metalness: number;
  roughness: number;
  /** How much of the studio light it picks up. */
  shine: number;
}

/** What the page shares with the running scene. */
export interface HoopLive {
  active: number;
  /** Goes up to ask for a celebratory spin. */
  celebrate: number;
  pick: (index: number) => void;
  step: (dir: number) => void;
}

// The logo in its own 512 × 512 space (assets/swish-mark-512.png).
const CX = 256;
const CY = 251;
const RIM_Y = 114;
const RIM =
  "M104 112C104 94 172 80 256 80S408 94 408 112C408 137 340 155.5 256 155.5S104 137 104 112Z" +
  "M119.5 112C119.5 104 181 97 256 97S392.5 104 392.5 112C392.5 121 331 127.6 256 127.6S119.5 121 119.5 112Z";
// The left half of the net; the right half is its mirror image.
const BLADE_LEFT =
  "M108.5 147C144 188 163.5 236 163.5 284C163.5 322 154 352 138 382.5C170 356 188.5 320 188.5 276C188.5 222 158 176 108.5 147Z";
const BLOCKS_LEFT = [
  "M161.5 166C187 170 217 173 249.5 174V220.3C232 221 215 223 199.5 225.8C190 202 178 183 161.5 166Z",
  "M203 239C217 236.3 233 234.6 249.5 234.3V289.3C232 291 217 299 201.7 311.5C209 287 208.5 262 203 239Z",
  "M249.5 302.8C217 307 200 335 182.3 366.8C203 383 225 391 249.5 392.2Z",
];
const NET_BASE = "M175 377.7C199 396 226 405.3 256 405.3S313 396 336.5 377.7L343.7 385.8C318 409 288 422 256 422S194 409 168.3 385.8Z";

const UNIT = 2.3 / 342; // the logo is 342 tall; the hoop stands 2.3 units

function shapesOf(d: string): THREE.Shape[] {
  const data = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" d="${d}"/></svg>`);
  return data.paths.flatMap((path) => SVGLoader.createShapes(path));
}

const mirrored = (shape: THREE.Shape): THREE.Shape => {
  const flip = (p: THREE.Vector2) => new THREE.Vector2(CX * 2 - p.x, p.y);
  return new THREE.Shape(shape.getPoints(28).map(flip).reverse());
};

/** Extrudes flat shapes, then pushes each point in or out by `depthAt` so they wrap a hoop. */
function bent(shapes: THREE.Shape[], depth: number, depthAt: (x: number, y: number) => number): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shapes, {
    depth,
    bevelEnabled: true,
    bevelThickness: 4.5,
    bevelSize: 2.6,
    bevelOffset: -2.2,
    bevelSegments: 5,
    curveSegments: 40,
  });
  geo.translate(0, 0, -depth / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // The normals lean with the surface; worked out rather than averaged, so the faces stay smooth.
    const dx = (depthAt(x + 0.5, y) - depthAt(x - 0.5, y));
    const dy = (depthAt(x, y + 0.5) - depthAt(x, y - 0.5));
    n.set(nor.getX(i) - dx * nor.getZ(i), nor.getY(i) - dy * nor.getZ(i), nor.getZ(i)).normalize();
    pos.setXYZ(i, (x - CX) * UNIT, (CY - y) * UNIT, (z + depthAt(x, y)) * UNIT);
    nor.setXYZ(i, n.x, -n.y, n.z);
  }
  // Turning SVG's y the right way up mirrors the mesh, so each triangle is wound back.
  for (let i = 0; i < pos.count; i += 3) {
    for (const attr of [pos, nor]) {
      const b = [attr.getX(i + 1), attr.getY(i + 1), attr.getZ(i + 1)] as const;
      attr.setXYZ(i + 1, attr.getX(i + 2), attr.getY(i + 2), attr.getZ(i + 2));
      attr.setXYZ(i + 2, ...b);
    }
  }
  geo.computeBoundingSphere();
  return geo;
}

function hoopGeometry() {
  // The rim is a ring seen from just above: its lower edge is the near side.
  const rim = bent(shapesOf(RIM), 15, (_x, y) => (y - RIM_Y) * 1.7);
  const curve = (x: number) => 60 * (1 - ((x - CX) / 150) ** 2);
  const blade = shapesOf(BLADE_LEFT);
  const half = BLOCKS_LEFT.flatMap(shapesOf);
  const frame = bent([...blade, ...blade.map(mirrored), ...shapesOf(NET_BASE)], 20, curve);
  const blocks = bent([...half, ...half.map(mirrored)], 20, curve);
  return { rim, frame, blocks };
}

/** Studio lights, drawn rather than loaded: softboxes and strips for the hoop to reflect. */
function studio(renderer: THREE.WebGLRenderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new THREE.Scene();
  room.background = new THREE.Color(0x24262b);
  const trash: Array<{ dispose: () => void }> = [];
  const panel = (w: number, h: number, power: number, at: [number, number, number], color = 0xffffff) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...at);
    mesh.lookAt(0, 0, 0);
    room.add(mesh);
    trash.push(geo, mat);
  };
  panel(22, 12, 6, [0, 14, 4]);
  panel(3, 16, 11, [-14, 2, 8], 0xfff1e2);
  panel(3, 16, 8, [14, 3, 7], 0xe4eeff);
  panel(10, 7, 2, [-7, 5, 16]);
  panel(7, 6, 4, [8, 8, 15]);
  panel(26, 8, 2.6, [0, 6, -15]);
  panel(40, 40, 0.6, [0, -10, 0]);
  const target = pmrem.fromScene(room, 0.03);
  trash.forEach((t) => t.dispose());
  pmrem.dispose();
  return target;
}

export function createHoopScene(mount: HTMLDivElement, looks: HoopLook[], live: HoopLive): () => void {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%;outline:none;touch-action:pan-y";
  mount.appendChild(canvas);

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scene = new THREE.Scene();
  const env = studio(renderer);
  scene.environment = env.texture;
  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 60);
  camera.position.set(0, 0.15, 9);
  camera.lookAt(0, 0, 0);
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(-3, 5, 6);
  scene.add(key);

  const trash: Array<{ dispose: () => void }> = [env];
  const keep = <T extends { dispose: () => void }>(item: T) => (trash.push(item), item);
  const geo = hoopGeometry();
  Object.values(geo).forEach(keep);
  const hitGeo = keep(new THREE.PlaneGeometry(2.1, 2.5));
  const hitMat = keep(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));

  const count = looks.length;
  const stepAngle = (Math.PI * 2) / Math.max(count, 3);
  const SPREAD = 2.6; // how far out the other hoops sit
  const DEPTH = 2.4; // how far back

  const hoops = looks.map((look, index) => {
    const material = (color: string) =>
      keep(new THREE.MeshPhysicalMaterial({
        color, metalness: look.metalness, roughness: look.roughness,
        clearcoat: look.shine, clearcoatRoughness: 0.12, side: THREE.DoubleSide,
      }));
    const mats = [material(look.outside), material(look.blocks)];
    const group = new THREE.Group();
    const tilt = new THREE.Group();
    const spin = new THREE.Group();
    group.add(tilt);
    tilt.add(spin);
    spin.add(new THREE.Mesh(geo.rim, mats[0]), new THREE.Mesh(geo.frame, mats[0]), new THREE.Mesh(geo.blocks, mats[1]));
    const hit = new THREE.Mesh(hitGeo, hitMat);
    hit.userData.index = index;
    group.add(hit);
    scene.add(group);
    return { group, tilt, spin, hit, mats, shine: look.shine, spinAt: -10 };
  });

  /* ----- touch: swipe to change, tap a hoop to choose or spin it ----- */
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pointer = { x: 0, y: 0, down: false, downX: 0, downY: 0 };
  const hits = hoops.map((h) => h.hit);
  let elapsed = 0;
  const locate = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    pointer.x = ndc.x;
    pointer.y = ndc.y;
  };
  const onMove = (e: PointerEvent) => locate(e);
  const onGone = () => {
    pointer.down = false;
    pointer.x = 0;
    pointer.y = 0;
  };
  const onDown = (e: PointerEvent) => {
    locate(e);
    pointer.down = true;
    pointer.downX = e.clientX;
    pointer.downY = e.clientY;
  };
  const onUp = (e: PointerEvent) => {
    if (!pointer.down) return;
    pointer.down = false;
    const dx = e.clientX - pointer.downX;
    const dy = e.clientY - pointer.downY;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) return live.step(dx < 0 ? 1 : -1);
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    locate(e);
    raycaster.setFromCamera(ndc, camera);
    const found = raycaster.intersectObjects(hits, false)[0];
    if (!found) return;
    const index = found.object.userData.index as number;
    if (index === live.active) hoops[index].spinAt = elapsed;
    else live.pick(index);
  };
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onGone);
  canvas.addEventListener("pointercancel", onGone);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);

  let last = performance.now();
  let position = live.active;
  let lastActive = live.active;
  let lastCelebrate = live.celebrate;
  let tiltX = 0;
  let tiltY = 0;
  let raf = 0;
  let running = false;

  const draw = (dt: number) => {
    elapsed += dt;
    const now = elapsed;
    const ease = (k: number) => 1 - Math.exp(-dt * k);
    if (live.active !== lastActive || live.celebrate !== lastCelebrate) {
      lastActive = live.active;
      lastCelebrate = live.celebrate;
      if (hoops[lastActive]) hoops[lastActive].spinAt = now;
    }
    let diff = (live.active - position) % count;
    if (diff > count / 2) diff -= count;
    if (diff < -count / 2) diff += count;
    position += calm ? diff : diff * ease(5.2);
    tiltX += (pointer.y - tiltX) * ease(6);
    tiltY += (pointer.x - tiltY) * ease(6);

    hoops.forEach((hoop, i) => {
      let d = (i - position) % count;
      if (d > count / 2) d -= count;
      if (d < -count / 2) d += count;
      const angle = d * stepAngle;
      const front = Math.max(0, 1 - Math.abs(d));
      const sway = calm ? 0 : 1;
      hoop.group.position.set(Math.sin(angle) * SPREAD, Math.sin(now * 1.1 + i * 2.1) * 0.05 * sway, (Math.cos(angle) - 1) * DEPTH);
      hoop.group.scale.setScalar(0.78 + front * 0.42);
      hoop.tilt.rotation.set(0.1 - tiltX * 0.28 * front, -angle * 0.2 + tiltY * 0.4 * front, 0);
      const p = Math.min(1, (now - hoop.spinAt) / 1.15);
      const turn = calm ? 0 : (1 - Math.pow(1 - p, 3)) * Math.PI * 2;
      hoop.spin.rotation.y = turn + Math.sin(now * 0.8 + i) * 0.3 * front * sway;
      const power = 0.4 + front * 0.6;
      hoop.mats.forEach((mat) => (mat.envMapIntensity = power));
    });
    renderer.render(scene, camera);
  };
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const time = performance.now();
    const dt = Math.min((time - last) / 1000, 0.05);
    last = time;
    draw(dt);
  };
  const start = () => {
    if (running) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    running = false;
    cancelAnimationFrame(raf);
  };
  const resize = () => {
    const w = mount.clientWidth || 1;
    const h = mount.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw(0);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(mount);
  resize();
  // Nothing is drawn while the hoop is scrolled away or the app is in the background.
  const io = new IntersectionObserver(([entry]) => (entry.isIntersecting ? start() : stop()), { threshold: 0.05 });
  io.observe(mount);

  return () => {
    stop();
    ro.disconnect();
    io.disconnect();
    trash.forEach((t) => t.dispose());
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
}
