// Dev page: every prop on sand-coloured ground with a 72-unit person for scale.
//   window.showAll()                                   all props in rows
//   window.showRow(i)                                  one row, closer
//   window.showGrid(['Barrel_01', ...], opt)           close-ups, several views per prop in one image
//     opt: { cols, yaws: [deg...], pitch, mode: 'lit' | 'normal' | 'wire' | 'uv', zoom }
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { loadProps, PROP_INFO, PROP_NAMES } from '../art/props.js';

const W = innerWidth, H = innerHeight;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(W, H);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
const sunDir = new THREE.Vector3(-0.55, 0.75, 0.55).normalize();

// --- sky-like environment: blue sky, bright horizon, sand-coloured ground bounce
function makeEnvironment() {
  const env = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 d; void main(){ vec3 n = normalize(d); float h = n.y;
      vec3 sky = mix(vec3(1.35, 1.45, 1.55), vec3(0.30, 0.62, 1.45), pow(clamp(h, 0.0, 1.0), 0.55));
      vec3 ground = vec3(0.95, 0.74, 0.50); gl_FragColor = vec4(mix(ground, sky, smoothstep(-0.03, 0.03, h)), 1.0); }`
  }));
  env.add(dome);
  return new THREE.PMREMGenerator(renderer).fromScene(env, 0.02).texture;
}
scene.environment = makeEnvironment();
scene.environmentIntensity = 1.0;
scene.background = new THREE.Color(0x8fb6dd);

const sun = new THREE.DirectionalLight(0xffe8c4, 9);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.35;
scene.add(sun, sun.target);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xc9a877, roughness: 0.95 }));
ground.receiveShadow = true; scene.add(ground);
const wallMat = new THREE.MeshStandardMaterial({ color: 0xd8b98a, roughness: 0.95 });

const person = new THREE.Group();
{
  const mat = new THREE.MeshStandardMaterial({ color: 0x5f7fb8, roughness: 0.8 });
  const box = (w, h, d, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.y = y; m.castShadow = m.receiveShadow = true; person.add(m); };
  box(18, 36, 10, 18); box(22, 24, 12, 48); box(9, 12, 9, 66);
}

let props;   // filled at the bottom, the bundle has no top-level await
const normalMat = new THREE.MeshNormalMaterial(), wireMat = new THREE.MeshBasicMaterial({ color: 0x111111, wireframe: true });

function instance(name, mode = 'lit') {
  const p = props[name], g = new THREE.Group();
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mode === 'normal' ? normalMat : mat); m.castShadow = m.receiveShadow = true; g.add(m); if (mode === 'wire') g.add(new THREE.Mesh(geo, wireMat)); };
  add(p.geometry, p.material); if (p.foliage) add(p.foliage.geometry, p.foliage.material);
  return g;
}

let stage = new THREE.Group(); scene.add(stage);
function reset() { scene.remove(stage); stage = new THREE.Group(); scene.add(stage); scissor(false); }
function scissor(on) { renderer.setScissorTest(on); if (!on) { renderer.setViewport(0, 0, W, H); } }
function aimSun(center, r) { sun.position.copy(center).addScaledVector(sunDir, r * 3); sun.target.position.copy(center); const c = sun.shadow.camera; c.left = c.bottom = -r; c.right = c.top = r; c.near = r * 0.2; c.far = r * 6; c.updateProjectionMatrix(); }

// puts wall props on a wall and ceiling props under a beam
function mounted(name, g, x, z) {
  const { mount, size } = PROP_INFO[name];
  if (mount === 'wall') { const y = Math.max(size[1] / 2 + 6, 66); g.position.set(x, y, z); const w = new THREE.Mesh(new THREE.BoxGeometry(size[0] + 24, y + size[1] / 2 + 12, 6), wallMat); w.position.set(x, (y + size[1] / 2 + 12) / 2, z - 3); w.castShadow = w.receiveShadow = true; stage.add(w); }
  else if (mount === 'ceiling') { const y = Math.max(110, size[1] + 40); g.position.set(x, y, z); const w = new THREE.Mesh(new THREE.BoxGeometry(size[0] + 10, 6, 20), wallMat); w.position.set(x, y + 3, z); w.castShadow = w.receiveShadow = true; stage.add(w); }
  else g.position.set(x, 0, z);
  stage.add(g);
}

const ROWS = [];
{
  const width = n => Math.max(PROP_INFO[n].size[0], 14) + 22;
  const order = [...PROP_NAMES].sort((a, b) => PROP_INFO[a].size[1] - PROP_INFO[b].size[1]);
  let row = [], w = 0;
  for (const n of order) { if (w + width(n) > 560 && row.length) { ROWS.push(row); row = []; w = 0; } row.push(n); w += width(n); }
  if (row.length) ROWS.push(row);
}
function layRow(row, z, withPerson) {
  const width = n => Math.max(PROP_INFO[n].size[0], 14) + 22, total = row.reduce((s, n) => s + width(n), 0) + (withPerson ? 50 : 0);
  let x = -total / 2;
  if (withPerson) { const p = person.clone(); p.position.set(x + 22, 0, z); stage.add(p); x += 50; }
  for (const n of row) { mounted(n, instance(n), x + width(n) / 2, z); x += width(n); }
  return total;
}

window.showAll = () => {
  reset(); let z = 0; const zs = ROWS.map(r => { const d = Math.max(...r.map(n => PROP_INFO[n].size[2])), h = Math.max(...r.map(n => PROP_INFO[n].size[1])); z -= d / 2; const at = z; z -= d / 2 + 46 + h * 0.35; return at; });
  ROWS.forEach((r, i) => layRow(r, zs[i], true));
  const c = new THREE.Vector3(0, 30, z / 2); aimSun(c, Math.max(300, -z * 0.75));
  const cam = new THREE.PerspectiveCamera(30, W / H, 1, 8000); cam.position.set(0, 560, 560); cam.lookAt(0, 30, z / 2 + 30);
  renderer.render(scene, cam); return ROWS;
};
window.showRow = (i, { yaw = 0, height = 74, fov = 30 } = {}) => {
  reset(); const total = layRow(ROWS[i], 0, true), h = Math.max(80, ...ROWS[i].map(n => PROP_INFO[n].mount === 'floor' ? PROP_INFO[n].size[1] : 120));
  aimSun(new THREE.Vector3(0, 40, 0), total * 0.62);
  const cam = new THREE.PerspectiveCamera(fov, W / H, 1, 8000), d = Math.max(total / 2 / Math.tan(fov * Math.PI / 360) / (W / H), h / 2 / Math.tan(fov * Math.PI / 360)) + 60, a = yaw * Math.PI / 180;
  cam.position.set(Math.sin(a) * d, height, Math.cos(a) * d); cam.lookAt(0, h * 0.45, 0);
  renderer.render(scene, cam); return ROWS[i];
};
window.showGrid = (names, { cols = 4, yaws = [25, 205], pitch = 14, mode = 'lit', zoom = 1 } = {}) => {
  const cells = names.flatMap(n => yaws.map(y => [n, y])), rows = Math.ceil(cells.length / cols), cw = Math.floor(W / cols), ch = Math.floor(H / rows);
  reset(); renderer.setScissorTest(true);
  cells.forEach(([n, yaw], i) => {
    scene.remove(stage); stage = new THREE.Group(); scene.add(stage);
    const g = instance(n, mode), s = PROP_INFO[n].size, mount = PROP_INFO[n].mount; mounted(n, g, 0, 0);
    const box = new THREE.Box3().setFromObject(g), c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    aimSun(c, r * 1.6);
    const cam = new THREE.PerspectiveCamera(24, cw / ch, 0.5, 8000), y = (mount === 'wall' ? Math.max(-70, Math.min(70, yaw > 180 ? yaw - 360 : yaw)) : yaw) * Math.PI / 180, p = pitch * Math.PI / 180;
    const d = r / Math.sin(12 * Math.PI / 180) / Math.min(1, cw / ch) * 0.92 / zoom;
    cam.position.set(c.x + Math.sin(y) * Math.cos(p) * d, Math.max(c.y + Math.sin(p) * d, 2), c.z + Math.cos(y) * Math.cos(p) * d); cam.lookAt(c);
    const x0 = (i % cols) * cw, y0 = H - (Math.floor(i / cols) + 1) * ch;
    renderer.setViewport(x0, y0, cw, ch); renderer.setScissor(x0, y0, cw, ch); renderer.render(scene, cam);
  });
  renderer.setScissorTest(false); return cells.length;
};
// A dressed corner seen from a player's eyes, with props at the scale they would have as cover.
window.showScene = ({ x = -40, z = 190, yaw = 8, pitch = -6, fov = 62 } = {}) => {
  reset();
  const put = (name, px, pz, { s = 1, yaw: r = 0, y = 0 } = {}) => { const g = instance(name); g.scale.setScalar(s); g.position.set(px, y, pz); g.rotation.y = r * Math.PI / 180; stage.add(g); };
  const wall = (w, h, d, px, py, pz) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat); m.position.set(px, py, pz); m.castShadow = m.receiveShadow = true; stage.add(m); };
  wall(620, 190, 20, 0, 95, -90); wall(20, 190, 300, -240, 95, 60); wall(200, 10, 60, 150, 128, -60);
  put('wooden_crate_02', -110, -40, { s: 2.1, yaw: 4 }); put('wooden_crate_01', -96, -44, { s: 2, yaw: -12, y: 38.4 }); put('wooden_military_crate', -20, -52, { s: 1.5, yaw: 82 }); put('old_military_crate', -30, 10, { s: 1.3, yaw: 20 });
  put('Barrel_01', 30, -55, { s: 1.15 }); put('Barrel_02', 60, -58, { s: 1.15, yaw: 40 }); put('wine_barrel_01', 46, -24, { s: 1.15, yaw: 70 });
  put('WoodenTable_01', 140, -50, { s: 1.35 }); put('market_crate_lemons', 118, -50, { y: 29.2 }); put('market_tub_pomegranates', 150, -48, { y: 29.2 }); put('antique_ceramic_vase_01', 176, -52, { y: 29.2 }); put('plastic_monobloc_chair_01', 205, -20, { yaw: -40 }); put('wicker_basket_02', 110, -14, { s: 1.6, yaw: 30 });
  put('olive_tree', -185, 30, { s: 1.15, yaw: 120 }); put('shrub_round', -150, 62, { s: 0.9 }); put('shrub_low', -205, 80, { s: 1.5 }); put('shrub_tall', -212, -30, { s: 1.2 }); put('potted_plant_01', 84, -66, { s: 1.1 }); put('potted_plant_02', 228, -62, { s: 1.1 }); put('quiver_tree_02', 262, -50, { s: 2.9 });
  put('covered_car', 225, 110, { yaw: -18 }); put('concrete_road_barrier_02', 40, 60, { yaw: 12 }); put('cement_bag', -64, 30, { yaw: 30 }); put('old_tyre', 84, 44, { yaw: 40 }); put('metal_jerrycan', -4, -2, { yaw: 25, s: 1.1 });
  put('exterior_aircon_unit', 20, -80, { y: 120 }); put('large_castle_door', -185, -80, { y: 58.4, s: 1 }); put('industrial_wall_lamp', -124, -80, { y: 100 }); put('street_lamp_02', -46, -80, { y: 120 }); put('security_camera_01', 262, -80, { y: 150 }); put('hanging_industrial_lamp', 140, -50, { y: 123 });
  aimSun(new THREE.Vector3(0, 50, 0), 330);
  const cam = new THREE.PerspectiveCamera(fov, W / H, 1, 8000); cam.position.set(x, 64, z); cam.rotation.set(pitch * Math.PI / 180, yaw * Math.PI / 180, 0, 'YXZ');
  renderer.render(scene, cam); return { ...renderer.info.render };
};
window.propInfo = () => Object.fromEntries(PROP_NAMES.map(n => [n, { ...PROP_INFO[n], mesh: undefined, leaves: undefined }]));
window.drawStats = () => ({ ...renderer.info.render });
loadProps({ anisotropy: 8 }).then(p => { props = p; window.showAll(); window.__ready = true; });
