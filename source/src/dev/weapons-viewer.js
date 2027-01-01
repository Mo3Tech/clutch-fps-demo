// Review page for weapons, hands and the first-person animator.
//   show(id, team, action, t)           first-person view at exactly that moment (t = seconds into the action)
//   sides(ids, lod), persp(ids, lod)    contact sheets of the models
//   fps(list)                           contact sheet of [id, team, action, t] first-person views
import * as THREE from 'three';
import { WEAPON_IDS, createWeaponModel, weaponTexturesReady, weaponData, createShellGeometry } from '../art/weapons.js';
import * as VM from '../art/viewmodel.js';
import * as HANDS from '../art/hands.js';

const W = innerWidth, H = innerHeight;
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(W, H); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.62; r.setScissorTest(true); r.autoClear = false; r.shadowMap.enabled = true;
document.body.appendChild(r.domElement);
const overlay = document.createElement('div'); overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;font:12px sans-serif;color:#fff;text-shadow:0 0 3px #000'; document.body.appendChild(overlay);
const label = (t, x, y) => { const d = document.createElement('div'); d.textContent = t; d.style.cssText = `position:absolute;left:${x + 5}px;top:${y + 3}px`; overlay.appendChild(d); };

// sky-ish environment: blue dome, warm ground, sand coloured walls, hot sun spot
const env = new THREE.Scene();
{
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#3f74b8'); g.addColorStop(0.42, '#a8c4de'); g.addColorStop(0.5, '#e6dcc6'); g.addColorStop(0.52, '#b79c74'); g.addColorStop(1, '#7c6645'); x.fillStyle = g; x.fillRect(0, 0, 512, 256);
  x.fillStyle = '#c9ab7c'; for (const [a, b, h] of [[20, 70, 50], [130, 50, 70], [230, 90, 40], [380, 60, 62], [470, 40, 30]]) x.fillRect(a, 134 - h, b, h); x.fillStyle = '#5a4630'; for (const a of [150, 260, 400]) x.fillRect(a, 104, 12, 26);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; env.background = t;
  env.add(new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide })));
  const sun = new THREE.Mesh(new THREE.SphereGeometry(2.2, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(60, 52, 40) })); sun.position.set(22, 30, 18); env.add(sun);
}
const envTex = new THREE.PMREMGenerator(r).fromScene(env, 0.01).texture;
const scene = new THREE.Scene(); scene.environment = envTex; scene.environmentIntensity = 1.1;
const sun = new THREE.DirectionalLight(0xffe2b8, 9); sun.position.set(30, 46, 34); scene.add(sun, sun.target);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 160 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05;
const holder = new THREE.Group(); scene.add(holder);

function clear(bg = 0x8f8a80) { r.setScissor(0, 0, W, H); r.setViewport(0, 0, W, H); r.setClearColor(bg); r.clear(); overlay.textContent = ''; }
function cell(i, cols, rows, cam, text, draw) {
  const w = W / cols, h = H / rows, x = (i % cols) * w, y = Math.floor(i / cols) * h;
  r.setViewport(x, H - y - h, w, h); r.setScissor(x, H - y - h, w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); draw(); label(text, x, y);
}
function models(ids, lod, cols, place) {
  clear(); const rows = Math.ceil(ids.length / cols), cam = new THREE.PerspectiveCamera(20, 1, 1, 1000);
  ids.forEach((id, i) => {
    const m = createWeaponModel(id, { lod }); holder.clear(); holder.add(m); const box = new THREE.Box3().setFromObject(m), c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
    cell(i, cols, rows, cam, `${id}  ${m.userData.tris} tris  L ${s.z.toFixed(1)}  ${s.x.toFixed(1)}x${s.y.toFixed(1)}`, () => {
      place(cam, c, s); r.render(scene, cam); window.__tris = Object.assign(window.__tris || {}, { [id + ':' + lod]: [m.userData.tris, r.info.render.calls] });
    });
  });
  holder.clear();
}
const fit = (cam, s, w, h) => Math.max(h / 2 / Math.tan(cam.fov * Math.PI / 360), w / 2 / Math.tan(cam.fov * Math.PI / 360) / cam.aspect);
window.sides = (ids = WEAPON_IDS, lod = 'view', cols = 4, side = 1) => models(ids, lod, cols, (cam, c, s) => { const d = fit(cam, s, s.z * 1.08, s.y * 1.2) + s.x; cam.position.set(c.x + side * d, c.y + d * 0.06, c.z); cam.lookAt(c); });
window.persp = (ids = WEAPON_IDS, lod = 'view', cols = 4, az = 40, el = 18, zoom = 1, at) => models(ids, lod, cols, (cam, c, s) => {
  const t = at ? new THREE.Vector3(at[2] || 0, at[1], -at[0]) : c, d = (at ? 1 : fit(cam, s, Math.max(s.z * 0.9, s.x), s.y * 1.25) * 1.05) * zoom, a = az * Math.PI / 180, e = el * Math.PI / 180;
  cam.position.set(t.x + Math.sin(a) * Math.cos(e) * d, t.y + Math.sin(e) * d, t.z + Math.cos(a) * Math.cos(e) * d); cam.lookAt(t);
});

// ---------------------------------------------------------------- first person
const vms = {}; const vcam = new THREE.PerspectiveCamera(50, W / H, 0.5, 300);
const bgTex = env.background;
function pose(id, team, action, t) {
  const vm = vms[team] ||= new VM.ViewModel({ team }); for (const k in vms) { scene.remove(vms[k].root); } scene.add(vm.root);
  vm.setWeapon(id, { instant: true }); const st = { speed01: 0, onGround: true, crouch: 0, yawRate: 0, pitchRate: 0, landed: 0, aimPunchPitch: 0, aimPunchYaw: 0 };
  const run = s => { const n = Math.max(1, Math.round(s * 120)); for (let i = 0; i < n; i++) vm.update(s / n, st); };
  run(0.5); const [a, arg] = String(action || 'idle').split(':');
  if (a === 'reload') vm.reload(+arg || 2.5, { empty: false }); else if (a === 'reloadEmpty') vm.reload(+arg || 3, { empty: true }); else if (a === 'fire') vm.fire(); else if (a === 'inspect') vm.inspect(); else if (a === 'draw') vm.setWeapon(id);
  else if (a === 'slash') vm.slash(false); else if (a === 'stab') vm.slash(true); else if (a === 'nade') vm.nade(arg); else if (a === 'throw') { vm.nade('prime'); run(0.6); vm.nade('throw'); } else if (a === 'plant') vm.plant(true); else if (a === 'shell') vm.reloadShell(+arg || 0.55);
  else if (a === 'walk') { st.speed01 = 1; } else if (a === 'turn') st.yawRate = 3; else if (a === 'crouch') st.crouch = 1; else if (a === 'spray') { for (let s = 0; s < t; s += 0.1) { vm.fire(); run(0.1); } t = 0; }
  if (t > 0) run(t); return vm;
}
window.show = (id = 'ak47', team = 'CT', action = 'idle', t = 0) => { clear(); const vm = pose(id, team, action, t); cell(0, 1, 1, vcam, `${id} ${team} ${action} ${t}`, () => { scene.background = bgTex; scene.backgroundBlurriness = 0.35; r.render(scene, vcam); scene.background = null; }); cross(1, 1, 0); scene.remove(vm.root); };
window.fps = (list, cols = 4) => { clear(); const rows = Math.ceil(list.length / cols); list.forEach((q, i) => { const [id, team = 'CT', action = 'idle', t = 0] = q, vm = pose(id, team, action, t); cell(i, cols, rows, vcam, `${id} ${team} ${action} ${t.toFixed(2)}`, () => { scene.background = bgTex; scene.backgroundBlurriness = 0.35; r.render(scene, vcam); scene.background = null; }); cross(cols, rows, i); scene.remove(vm.root); }); };
function cross(cols, rows, i) { const d = document.createElement('div'), w = W / cols, h = H / rows; d.style.cssText = `position:absolute;left:${(i % cols + 0.5) * w - 4}px;top:${(Math.floor(i / cols) + 0.5) * h - 4}px;width:8px;height:8px;border-radius:50%;border:1px solid #0f0;box-sizing:border-box`; overlay.appendChild(d); }
// third person view of the first-person rig: weapon + hands from any angle
window.rig = (list, cols = 3) => { clear(); const rows = Math.ceil(list.length / cols), cam = new THREE.PerspectiveCamera(24, 1, 0.5, 500); list.forEach((q, i) => { const [id, team, action, t, az, el, dist = 46, at] = q, vm = pose(id, team, action, t); cell(i, cols, rows, cam, `${id} ${team} ${action} ${t} az${az} el${el}`, () => {
  const g = vm.gun || vm.root, c = new THREE.Vector3(at ? at[2] || 0 : 0, at ? at[1] : 0, at ? -at[0] : -5).applyMatrix4(g.matrixWorld), a = az * Math.PI / 180, e = el * Math.PI / 180; cam.position.set(c.x + Math.sin(a) * Math.cos(e) * dist, c.y + Math.sin(e) * dist, c.z + Math.cos(a) * Math.cos(e) * dist); cam.lookAt(c); r.render(scene, cam); }); scene.remove(vm.root); }); };
// bare hands from several sides
window.handsView = (team = 'CT', pose = null, dist = 30) => { clear(); const cam = new THREE.PerspectiveCamera(24, 1, 0.5, 500), t0 = performance.now(), h = new HANDS.Hand(team, false); console.log('hand build ' + (performance.now() - t0).toFixed(0) + ' ms, ' + h.mesh.geometry.index.count / 3 + ' tris'); if (pose) h.setPose(pose); scene.add(h.group); [[90, 0], [-90, 0], [180, 30], [0, 70], [-130, 20], [130, 20]].forEach(([az, el], i) => cell(i, 3, 2, cam, team + ' az' + az + ' el' + el, () => { const a = az * Math.PI / 180, e = el * Math.PI / 180, c = new THREE.Vector3(0, 0, -2.6); cam.position.set(c.x + Math.sin(a) * Math.cos(e) * dist, c.y + Math.sin(e) * dist, c.z + Math.cos(a) * Math.cos(e) * dist); cam.lookAt(c); r.render(scene, cam); })); scene.remove(h.group); };
window.THREE = THREE; window.VMmod = VM; window.HANDS = HANDS; window.weaponData = weaponData; window.scene = scene; window.renderer = r; window.holder = holder; window.cellView = cell; window.clearView = clear;
window.bench = (id = 'ak47') => { const vm = vms.CT ||= new VM.ViewModel({ team: 'CT' }); vm.setWeapon(id, { instant: true }); const st = { speed01: 1, onGround: true, crouch: 0, yawRate: 1, pitchRate: 0.3, landed: 0, aimPunchPitch: 0, aimPunchYaw: 0 }; const t0 = performance.now(); for (let i = 0; i < 2000; i++) { if (i % 60 === 0) vm.fire(); vm.update(1 / 60, st); } return ((performance.now() - t0) / 2000).toFixed(4) + ' ms per update'; };
weaponTexturesReady.then(async () => { const t0 = performance.now(); for (const id of WEAPON_IDS) weaponData(id); console.log('all view models built in ' + (performance.now() - t0).toFixed(0) + ' ms'); window.__ready = true; });
