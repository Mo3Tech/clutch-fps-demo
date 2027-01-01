// Test bench for the soldiers. window.show({ cols, cells: [...] }) simulates every cell from scratch and renders once.
// cell: { team, variant, hold, gun, lod, steps: [{ t, speed, dir, yaw, yawRate, pitch, crouch, ... }], cam: { az, el, dist, y, fov }, hit, aim, die, label }
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { loadSoldiers, createSoldier } from '../art/soldier.js';
import { B } from '../art/soldier-rig.js';
import * as weaponsModule from '../art/weapons.js';

const D = Math.PI / 180;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight); document.body.appendChild(renderer.domElement);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.42;
const overlay = document.createElement('canvas'); overlay.width = innerWidth; overlay.height = innerHeight; overlay.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none'; document.body.appendChild(overlay);
const ink = overlay.getContext('2d');

// ---- light: warm sun, blue sky, sandstone bounce
const scene = new THREE.Scene();
const sky = new THREE.Scene(), skyMat = new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: 'varying vec3 d; void main(){ vec3 n = normalize(d); vec3 c = n.y > 0. ? mix(vec3(1.25,1.2,1.1), vec3(.32,.55,1.05), pow(n.y,.55)) : mix(vec3(.9,.75,.55), vec3(.55,.44,.32), min(1., -n.y*2.)); gl_FragColor = vec4(c*1.15, 1.); }' });
sky.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat));
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(sky, 0, 0.1, 1000).texture; scene.background = new THREE.Color(0xa9b6c4);
const sun = new THREE.DirectionalLight(0xffe2b8, 10); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 2; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.25;
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 110, bottom: -90, near: 10, far: 900 }); scene.add(sun, sun.target);

const tile = document.createElement('canvas'); tile.width = tile.height = 128; { const c = tile.getContext('2d'); c.fillStyle = '#b9a27c'; c.fillRect(0, 0, 128, 128); c.fillStyle = '#ad9670'; c.fillRect(0, 0, 64, 64); c.fillRect(64, 64, 64, 64); }
const tex = new THREE.CanvasTexture(tile); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(125, 125); tex.anisotropy = 8;
const floor = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor); // 16 unit squares
const boxes = []; const wallMat = new THREE.MeshStandardMaterial({ color: 0xc2a87e, roughness: 0.9 });
function setBoxes(list) { for (const b of boxes) scene.remove(b.mesh); boxes.length = 0; for (const [x0, y0, z0, x1, y1, z1] of list || []) { const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), wallMat); m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.castShadow = m.receiveShadow = true; scene.add(m); boxes.push({ mesh: m, b: [x0, y0, z0, x1, y1, z1] }); } }

// ---- stub world: floor at y = 0 plus boxes, swept sphere as an inflated box
const hit = { fraction: 1, nx: 0, ny: 1, nz: 0 }; let traces = 0;
export function trace(ax, ay, az, bx, by, bz, r) {
  traces++; hit.fraction = 1; hit.nx = hit.nz = 0; hit.ny = 1;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  if (by < r && dy < 0) hit.fraction = Math.max(0, (ay - r) / -dy);
  for (const { b } of boxes) {
    let t0 = -1, t1 = 1, n = -1, s = 0; const o = [ax, ay, az], d = [dx, dy, dz]; let miss = false;
    for (let k = 0; k < 3; k++) {
      const lo = b[k] - r, hi = b[k + 3] + r;
      if (Math.abs(d[k]) < 1e-9) { if (o[k] < lo || o[k] > hi) { miss = true; break; } continue; }
      let a = (lo - o[k]) / d[k], c = (hi - o[k]) / d[k], sg = -1; if (a > c) { const q = a; a = c; c = q; sg = 1; }
      if (a > t0) { t0 = a; n = k; s = sg; } if (c < t1) t1 = c;
    }
    if (!miss && n >= 0 && t0 <= t1 && t0 >= 0 && t0 < hit.fraction) { hit.fraction = t0; hit.nx = hit.ny = hit.nz = 0; hit[['nx', 'ny', 'nz'][n]] = s; }
  }
  return hit;
}

// ---- stand-in gun in case the real models are missing
function dummyGun(len = 34, pistol) {
  const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.5, metalness: 0.4 });
  const box = (w, h, l, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), m); b.position.set(x, y, z); b.castShadow = true; g.add(b); };
  if (pistol) { box(1.1, 1.3, 7.2, 0, 1.6, -2.2); box(1, 3.6, 1.5, 0, -0.9, 0.3); } else {
    box(1.2, 3.4, 1.5, 0, -1, 0.3); box(1.5, 2.6, 8, 0, 2, -3); box(1.7, 1.9, 9, 0, 2, -11.5); box(0.7, 0.7, 7, 0, 2.2, -19); box(1.1, 5, 2, 0, -1, -4.6); box(1.2, 2.8, 8, 0, 1.3, 6); box(1, 1.3, 3.4, 0, 4, -3);
  }
  g.userData = { anchors: { leftHand: { pos: pistol ? new THREE.Vector3(-0.9, -0.9, -0.7) : new THREE.Vector3(0, 1.5, -11.5) }, muzzle: { pos: new THREE.Vector3(0, 2.2, pistol ? -6 : -22.5) } }, length: len }; return g;
}
const GUNS = { rifle: 'ak47', sniper: 'awp', shotgun: 'nova', smg: 'mp9', pistol: 'glock', knife: 'knife', nade: 'he', c4: 'c4' };
function gun(hold, id) {
  const make = weaponsModule.createWeaponModel;
  for (const name of id ? [id] : [GUNS[hold]]) { if (make) { try { const g = make(name, { lod: 'world' }); if (g) return g; } catch (e) { console.warn('weapon ' + name + ': ' + e.message); } } }
  return hold === 'knife' || hold === 'nade' || hold === 'c4' ? null : dummyGun(34, hold === 'pistol');
}

// ---- hitboxes from the game, in local space
const HB = (c, kneel) => {
  const cap = (a, b, r) => [a, b, r];
  if (c < 0.5) {
    const out = [cap([0, 64.5, -3], [0, 67.5, -3.5], 4.6), cap([-4, 57, 0], [4, 57, 0], 6), cap([-4.5, 50, 0], [4.5, 50, 0], 7), cap([-3.5, 42, 1], [3.5, 42, 1], 6.5), cap([-3.5, 36, 1], [3.5, 36, 1], 6.5)];
    for (const s of [-1, 1]) out.push(cap([4 * s, 36, 0], [5 * s, 19, -2], 4.2), cap([5 * s, 19, -2], [5 * s, 3, 1], 3.4)); return out;
  }
  return [cap([0, 46.5, -3.8], [0, 49.5, -4.2], 4.6), cap([-4, 40.5, 0], [4, 40.5, 0], 6), cap([-4.5, 35, 0], [4.5, 35, 0], 7), cap([-3.5, 28, 2], [3.5, 28, 2], 6.5), cap([-3.5, 20, 3], [3.5, 20, 3], 6.5)];
};
const lineMat = new THREE.LineBasicMaterial({ color: 0xff2020, depthTest: false, transparent: true, opacity: 0.55 }), hbGroup = new THREE.Group(); hbGroup.visible = false; scene.add(hbGroup);
function drawHit(crouch) {
  hbGroup.clear();
  for (const [a, b, r] of HB(crouch)) {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), g = new THREE.CapsuleGeometry(r, d.length(), 4, 12);
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(g, 1), lineMat); l.position.copy(A).addScaledVector(d, 0.5); l.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); l.renderOrder = 10; hbGroup.add(l);
  }
}
const aimLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]), new THREE.LineBasicMaterial({ color: 0x00ff60, depthTest: false })); aimLine.visible = false; aimLine.renderOrder = 11; scene.add(aimLine);

// ---- simulation of one cell
const pool = new Map(), cam = new THREE.PerspectiveCamera(30, 1, 2, 6000);
function soldier(team, variant, key) {
  const k = team + variant + (key || ''); if (!pool.has(k)) { const s = createSoldier({ team, variant }); pool.set(k, s); scene.add(s.root); } return pool.get(k);
}
const state = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, onGround: true, crouch: 0, reload: -1, fireKick: 0, action: null, flashed: 0 });
function simulate(s, st, steps, fps = 60) {
  const h = 1 / fps;
  for (const p of steps) {
    if (p.yaw !== undefined) st.yaw = p.yaw * D; if (p.pitch !== undefined) st.pitch = p.pitch * D;
    for (const k of ['onGround', 'action', 'flashed', 'fireKick', 'vy', 'y']) if (p[k] !== undefined) st[k] = p[k];
    const n = Math.max(1, Math.round((p.t || 0) * fps)), c0 = st.crouch;
    for (let i = 1; i <= n; i++) {
      if (p.yawRate) st.yaw += p.yawRate * D * h; if (p.crouch !== undefined) st.crouch = c0 + (p.crouch - c0) * Math.min(1, i / Math.max(1, n * 0.25)); if (p.fade && st.fireKick > 0) st.fireKick = Math.max(0, st.fireKick - h * 9);
      if (p.reload) st.reload = p.reload[0] + (p.reload[1] - p.reload[0]) * i / n; else st.reload = -1;
      if (p.speed !== undefined) { const a = st.yaw + (p.dir || 0) * D, tx = -Math.sin(a) * p.speed, tz = -Math.cos(a) * p.speed, k = p.snap ? 1 : 1 - Math.exp(-h * 11); st.vx += (tx - st.vx) * k; st.vz += (tz - st.vz) * k; }
      if (!st.onGround) { st.vy -= 800 * h; st.y += st.vy * h; if (st.y <= 0) { st.y = 0; st.onGround = true; } } else st.vy = 0;
      st.x += st.vx * h; st.z += st.vz * h; s.update(h, st);
    }
  }
}
function runCell(c, key) {
  const s = soldier(c.team || 'CT', c.variant || 0, key); s.reset(); s.setLod(c.lod || 0);
  const hold = c.hold || 'rifle'; if (s.__gun !== hold + (c.gun || '')) { s.__gun = hold + (c.gun || ''); s.__g = gun(hold, c.gun); } s.setWeapon(c.nogun ? null : s.__g, hold);
  const st = state(); if (c.at) { st.x = c.at[0]; st.y = c.at[1] || 0; st.z = c.at[2]; } if (c.crouch0) st.crouch = c.crouch0;
  s.update(0, Object.assign({}, st, { yaw: ((c.steps && c.steps[0] && c.steps[0].yaw) || 0) * D })); simulate(s, st, c.steps || [{ t: 0.5 }], c.fps);
  if (c.die) { if (c.die.nogun !== false) s.setWeapon(null, hold); s.die(c.die, trace); const n = Math.round((c.die.t || 0) * 60); for (let i = 0; i < n; i++) s.update(1 / 60, null); }
  return { s, st };
}
function aimCamera(c, s, st, aspect) {
  const k = c.cam || {}, az = (k.az || 0) * D + (k.world ? 0 : st.yaw), el = (k.el === undefined ? 6 : k.el) * D, dist = k.dist || 190, y = k.y === undefined ? 36 : k.y;
  const p = s.anim.P, tx = (k.follow ? p[0] : 0) + st.x + (k.x || 0), ty = st.y * 0.4 + y + (k.follow ? p[1] - 30 : 0), tz = (k.follow ? p[2] : 0) + st.z + (k.z || 0);
  cam.fov = k.fov || 26; cam.aspect = aspect; cam.position.set(tx - Math.sin(az) * Math.cos(el) * dist, ty + Math.sin(el) * dist, tz - Math.cos(az) * Math.cos(el) * dist); cam.lookAt(tx, ty, tz); cam.updateProjectionMatrix();
  const sa = (k.sun === undefined ? 40 : k.sun) * D + (k.world ? 0 : st.yaw) + (k.az || 0) * D; sun.target.position.set(tx, 30, tz); sun.position.set(tx - Math.sin(sa) * 260, 330, tz - Math.cos(sa) * 260); sun.target.updateMatrixWorld();
}
window.show = (o = {}) => {
  const cells = o.cells || [{}], cols = o.cols || Math.min(cells.length, 4), rows = Math.ceil(cells.length / cols), W = Math.floor(innerWidth / cols), H = Math.floor(innerHeight / rows);
  setBoxes(o.boxes); ink.clearRect(0, 0, overlay.width, overlay.height); ink.font = '12px sans-serif'; ink.fillStyle = '#fff'; ink.strokeStyle = 'rgba(0,0,0,.6)'; ink.lineWidth = 3;
  renderer.setScissorTest(true); const info = [];
  cells.forEach((c, i) => {
    for (const s of pool.values()) s.root.visible = false;
    const list = (c.group || [c]).map((g, j) => runCell(Object.assign({}, c, g, { group: null }), c.group ? '#' + j : '')), { s, st } = list[c.focus || 0]; for (const l of list) l.s.root.visible = true;
    hbGroup.visible = !!c.hit; if (c.hit) { drawHit(st.crouch); hbGroup.position.set(st.x, st.y, st.z); hbGroup.rotation.y = st.yaw; }
    aimLine.visible = !!c.aim; if (c.aim) { s.getMuzzle(aimLine.position); aimLine.rotation.set(st.pitch, st.yaw, 0, 'YXZ'); aimLine.scale.setScalar(120); }
    aimCamera(c, s, st, W / H); const x = (i % cols) * W, y = Math.floor(i / cols) * H;
    renderer.setViewport(x, innerHeight - y - H, W, H); renderer.setScissor(x, innerHeight - y - H, W, H); renderer.render(scene, cam);
    if (c.label) { ink.strokeText(c.label, x + 6, y + 15); ink.fillText(c.label, x + 6, y + 15); }
    const h = s.getHead(new THREE.Vector3()); info.push({ label: c.label, head: [h.x - st.x, h.y - st.y, h.z - st.z].map(v => +v.toFixed(1)), pelvis: [...s.anim.P.slice(0, 3)].map(v => +v.toFixed(1)) });
  });
  return info;
};

// ---- measurements
window.slide = (speed = 230, dir = 0, crouch = 0, secs = 2) => { // how far do planted feet move in the world?
  const s = soldier('CT', 0); s.reset(); s.setWeapon(null, 'rifle'); const st = state(); st.crouch = crouch; simulate(s, st, [{ t: 1, speed, dir, crouch }]);
  const last = [null, null]; let worst = 0, sum = 0, n = 0, stretch = 0;
  for (let i = 0; i < secs * 60; i++) {
    simulate(s, st, [{ t: 1 / 60, speed, dir }]);
    for (let k = 0; k < 2; k++) {
      const f = s.anim.feet[k], b = (k ? B.footR : B.footL) * 3, x = f.x + st.x, z = f.z + st.z; s.anim.ankle(f);
      stretch = Math.max(stretch, Math.hypot(s.anim.tx - s.anim.P[b], s.anim.ty - s.anim.P[b + 1], s.anim.tz - s.anim.P[b + 2]));
      if (f.down && last[k]) { const d = Math.hypot(x - last[k][0], z - last[k][1]); worst = Math.max(worst, d); sum += d; n++; } last[k] = f.down ? [x, z] : null;
    }
  }
  return { avg: +(sum / Math.max(1, n)).toFixed(3), worst: +worst.toFixed(3), ikMiss: +stretch.toFixed(2) };
};
window.perf = (n = 10, frames = 2000) => {
  const list = []; for (let i = 0; i < n; i++) { const s = soldier(i & 1 ? 'T' : 'CT', i >> 1); s.reset(); const st = state(); st.x = i * 50; list.push([s, st]); }
  const one = f => { for (let i = 0; i < n; i++) { const [s, st] = list[i], a = f * 0.02 + i; st.yaw = a * 0.3; st.pitch = Math.sin(a) * 0.3; st.vx = Math.sin(a) * 230; st.vz = Math.cos(a) * 230; st.x += st.vx / 60; st.z += st.vz / 60; st.crouch = i % 3 === 0 ? 1 : 0; s.update(1 / 60, st); } };
  for (let f = 0; f < 400; f++) one(f); const t = performance.now(); for (let f = 0; f < frames; f++) one(f); const anim = (performance.now() - t) / frames;
  for (const [s] of list) s.die({ dx: 1, dy: 0, dz: 0.3, force: 1, group: 'chest' }, trace); traces = 0; const t2 = performance.now(); for (let f = 0; f < 90; f++) for (const [s] of list) s.update(1 / 60); const doll = (performance.now() - t2) / 90, tr = traces / 90;
  for (let f = 0; f < 200; f++) for (const [s] of list) s.update(1 / 60); const t3 = performance.now(); for (let f = 0; f < 1000; f++) for (const [s] of list) s.update(1 / 60);
  return { soldiers: n, animMsPerFrame: +anim.toFixed(4), ragdollMsPerFrame: +doll.toFixed(4), tracesPerFrame: Math.round(tr), asleepMsPerFrame: +((performance.now() - t3) / 1000).toFixed(5) };
};
window.sim = { soldier, simulate, state, trace, setBoxes, B, THREE, renderer, scene, cam, runCell };

(async () => {
  await loadSoldiers();
  const prep = weaponsModule['load' + 'Weapons']; if (prep) await prep();
  window.show({ cols: 2, cells: [{ team: 'CT', cam: { az: 20 } }, { team: 'T', cam: { az: 20 } }] }); window.__ready = true;
})();
