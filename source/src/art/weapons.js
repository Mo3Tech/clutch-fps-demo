// Every weapon model of the game. Geometry is generated once per (id, lod) and shared between instances.
import * as THREE from 'three';
import { Kit } from './weapon-kit.js';
import { viewMaterial, worldMaterial, weaponTexturesReady } from './weapon-material.js';
import { ak47, m4a4, awp, ssg08, galil, famas, nova } from './weapon-rifles.js';
import { glock, usp, p250, deagle, mac10, mp9 } from './weapon-sidearms.js';
import { knife, he, flash, smoke, molotov, incendiary, c4 } from './weapon-gear.js';

export { weaponTexturesReady };
export const WEAPON_IDS = ['knife', 'glock', 'usp', 'p250', 'deagle', 'mac10', 'mp9', 'nova', 'galil', 'famas', 'ak47', 'm4a4', 'ssg08', 'awp', 'he', 'flash', 'smoke', 'molotov', 'incendiary', 'c4'];
export const SHELL_KIND = {
  knife: null, glock: 'pistol', usp: 'pistol', p250: 'pistol', deagle: 'pistol', mac10: 'pistol', mp9: 'pistol', nova: 'shotgun', galil: 'rifle', famas: 'rifle', ak47: 'rifle', m4a4: 'rifle',
  ssg08: 'sniper', awp: 'sniper', he: null, flash: null, smoke: null, molotov: null, incendiary: null, c4: null
};
const BUILD = { knife, glock, usp, p250, deagle, mac10, mp9, nova, galil, famas, ak47, m4a4, ssg08, awp, he, flash, smoke, molotov, incendiary, c4 };
const cache = new Map();

export function weaponMaterials() { return [viewMaterial, worldMaterial]; }

// -> { meshes: { part: { geometry, pivot } }, info, tris }. info is what the builder returned (anchors in (f, u, x) inches)
export function weaponData(id, lod = 'view') {
  const key = id + lod; let d = cache.get(key); if (d) return d;
  const k = new Kit(lod === 'view'), info = BUILD[id](k), off = {};
  for (const p of k.parts.values()) if (p.offset) off[p.name] = p.offset;
  if (lod !== 'view') {                                                       // far model: everything except the magazine is one mesh
    const body = k.parts.get('body');
    for (const [name, p] of k.parts) if (name !== 'body' && name !== 'mag') { const o = p.offset; for (const q of p.prims) { if (o) for (let i = 0; i < q.pos.length; i += 3) { q.pos[i] += o[0]; q.pos[i + 1] += o[1]; q.pos[i + 2] += o[2]; } body.prims.push(q); } p.prims = []; }
  } else for (const [name, o] of Object.entries(off)) for (const q of k.parts.get(name).prims) for (let i = 0; i < q.pos.length; i += 3) { q.pos[i] += o[0]; q.pos[i + 1] += o[1]; q.pos[i + 2] += o[2]; }
  for (const [name, o] of Object.entries(off)) k.parts.get(name).pivot = [-o[2], o[1], o[0]];
  const b = k.build(lod === 'view' ? { step: info.length > 40 ? 1.7 : info.length > 24 ? 1.35 : 0.9 } : { step: 2.4 });
  d = { id, lod, info, stats: k.stats, meshes: b.meshes, tris: b.tris, grid: lod === 'view' ? b.grid : null }; cache.set(key, d); return d;
}

const V = a => new THREE.Vector3(a[2] || 0, a[1], -a[0]);
const ALIAS = { slide: 'slide', bolt: 'bolt', pump: 'pump', charging: 'charging', trigger: 'trigger', mag: 'mag' };
export function createWeaponModel(id, { lod = 'view' } = {}) {
  const d = weaponData(id, lod), g = new THREE.Group(), parts = { mag: undefined, slide: undefined, bolt: undefined, pump: undefined, charging: undefined, trigger: undefined }, mat = lod === 'view' ? viewMaterial : worldMaterial;
  for (const [name, m] of Object.entries(d.meshes)) {
    const mesh = new THREE.Mesh(m.geometry, mat); mesh.name = name; mesh.position.set(m.pivot[2], m.pivot[1], -m.pivot[0]); mesh.userData.home = mesh.position.clone(); mesh.castShadow = lod !== 'view'; mesh.receiveShadow = true; g.add(mesh);
    if (name !== 'body') parts[ALIAS[name] || name] = mesh;
  }
  const i = d.info, L = i.left, mg = i.mag;
  g.name = id;
  g.userData = {
    id, parts, boltTravel: i.travel, length: i.length, info: i, tris: d.tris,
    anchors: {
      muzzle: V(i.muzzle), eject: V(i.eject), sight: V(i.sight), bolt: i.bolt ? V(i.bolt) : V(i.eject), flame: i.flame ? V(i.flame) : undefined,
      leftHand: { pos: L ? V(L.at) : new THREE.Vector3(), quat: new THREE.Quaternion(), pose: L ? L.kind : 'open' },
      magHand: { pos: mg ? V(mg.at) : new THREE.Vector3(), quat: new THREE.Quaternion(), pose: 'mag' }
    }
  };
  return g;
}

// casing around +Z (mouth towards -Z), origin in the middle
const shells = {};
export function createShellGeometry(kind) {
  if (shells[kind]) return shells[kind];
  const s = { pistol: { r: 0.196, l: 0.76, neck: 0 }, rifle: { r: 0.19, l: 1.6, neck: 0.13 }, sniper: { r: 0.29, l: 2.72, neck: 0.18 }, shotgun: { r: 0.4, l: 2.6, neck: 0, hull: 1 } }[kind] || { r: 0.19, l: 1, neck: 0 };
  const h = s.l / 2, r = s.r, seg = 8, brass = [0.72, 0.47, 0.17], red = [0.42, 0.03, 0.02], dark = [0.05, 0.035, 0.02];
  const P = s.hull ? [[-h, 0, brass], [-h, r * 1.06, brass], [-h + 0.07, r * 1.06, brass], [-h + 0.09, r, brass], [-h + 0.62, r, brass], [-h + 0.63, r * 0.97, red], [h, r * 0.95, red], [h - 0.3, r * 0.8, dark], [h - 0.3, 0, dark]]
    : [[-h, 0, brass], [-h, r, brass], [-h + 0.06, r, brass], [-h + 0.09, r * 0.82, brass], [-h + 0.14, r, brass], ...(s.neck ? [[h * 0.5, r * 0.95, brass], [h * 0.68, s.neck, brass]] : []), [h, s.neck || r * 0.97, brass], [h - 0.15, (s.neck || r) * 0.8, dark], [h - 0.15, 0, dark]];
  const pos = [], col = [];
  for (let i = 0; i + 1 < P.length; i++) for (let k = 0; k < seg; k++) {
    const p = (q, a) => [Math.cos(a) * q[1], Math.sin(a) * q[1], -q[0]], a0 = k / seg * 6.2832, a1 = (k + 1) / seg * 6.2832, A = p(P[i], a0), B = p(P[i], a1), C = p(P[i + 1], a1), D = p(P[i + 1], a0);
    const push = (v, c) => { pos.push(...v); col.push(...c); };
    if (P[i][1] > 0) { push(A, P[i][2]); push(B, P[i][2]); push(C, P[i + 1][2]); } if (P[i + 1][1] > 0) { push(A, P[i][2]); push(C, P[i + 1][2]); push(D, P[i + 1][2]); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); g.computeBoundingSphere();
  return shells[kind] = g;
}
