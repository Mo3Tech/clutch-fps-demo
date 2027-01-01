// Converts Poly Haven models (CC0) into the compact prop pack used by src/art/props.js.
//
//   node tools/bake-props.mjs --src <folder with one sub-folder per model> --deps <folder with node_modules> [--only a,b]
//
// Needs @gltf-transform/core, @gltf-transform/extensions, meshoptimizer and sharp in <deps>/node_modules.
// Writes: assets/props/geometry.bin     quantised meshes, see tools/props-geometry.mjs for the layout
//         assets/props/<atlas>_*.webp   colour / normal / AO+roughness+metalness atlases
//         assets/props/SOURCE.txt
//         src/art/props-info.js         names, sizes, mounts, triangle counts and the geometry index
//
// Every opaque prop lives in one of a few texture atlases, so a whole map of props costs a few draw calls.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const WORK = path.join(os.tmpdir(), 'opencode/clutch-work/props').replaceAll('\\', '/');
const SRC = arg('src', WORK + '/dl'), DEPS = arg('deps', WORK + '/deps');
const ONLY = (arg('only', '') || '').split(',').filter(Boolean);
const FINAL = path.join(root, 'assets/props'), OUT = path.join(DEPS, '../out');      // baked to OUT, swapped in at the very end

const req = createRequire(path.join(DEPS, 'x.js'));
const imp = n => import(pathToFileURL(req.resolve(n)));
const { NodeIO } = await imp('@gltf-transform/core');
const { ALL_EXTENSIONS } = await imp('@gltf-transform/extensions');
const { MeshoptSimplifier, MeshoptEncoder } = await imp('meshoptimizer');
const sharp = req('sharp');
await MeshoptSimplifier.ready; await MeshoptEncoder.ready;

const INCH = 39.37007874;

// ---------------------------------------------------------------------------------------------------------------------
// The pack. Options (distances in metres, as in the source models):
//   src      model id (default: same as the name)        nodes    RegExp: keep only these nodes
//   tris     triangle target                             tile     atlas tile size in pixels
//   mount    floor | wall | ceiling                      yaw      turn the model first (degrees), so its front faces +Z
//   err      largest simplification error (fraction of the model size)
//   skip     RegExp: materials to leave out              origin   keep the model's own x/z origin (trees)
//   split    simplify every connected piece on its own, so thin parts survive. With drop: pieces smaller than this
//            go away, wire: straight wires thinner than this become flat strips, below: pieces reaching lower go away
//            bands: horizontal rings are rebuilt as clean bands with this many segments
//            top: keep only the biggest pieces (by surface, or by length with long)
//   parts    per material: { tris, tile, foliage, alphaFile, maskFile, colorFile, leaves }
//   loose    [RegExp node, tris]: rough simplification for soil and gravel
//   fill     heaps of another model on top: { src, tris, tile, shape, w, l, y, dome, d }
//   back     dark plates behind openings: [x0, x1, y0, y1, z]
//   solid    [x, y, z] inches of the part worth colliding with (default: the whole size, or the pot of a plant)
//   build    special builder: 'barrel', 'tree' or 'bush'         tint     multiply the colour texture (linear)
const PROPS = [
  // cover and storage
  { name: 'wooden_crate_01', tris: 900, tile: 1024, split: true, drop: 0.012 },
  { name: 'wooden_crate_02', tris: 1000, tile: 1024, yaw: 90, split: true, drop: 0.012 },
  { name: 'wooden_military_crate', tris: 1400, tile: 1024 },
  { name: 'old_military_crate', tris: 1000, tile: 512, nodes: /^(?!.*cloth).*_a$/, err: 0.06 },
  { name: 'cardboard_box_01', tris: 500, tile: 512 },
  { name: 'plastic_crate_02', tris: 1300, tile: 512 },
  { name: 'Barrel_01', tris: 900, tile: 512 },
  { name: 'Barrel_02', tris: 900, tile: 512 },
  { name: 'wine_barrel_01', tile: 512, build: 'barrel' },
  { name: 'metal_jerrycan', tris: 1500, tile: 256, split: true, drop: 0.01 },
  { name: 'propane_tank', tris: 1300, tile: 256 },
  { name: 'cement_bag', tris: 420, tile: 512 },
  { name: 'old_tyre', tris: 1150, tile: 256 },
  // street
  { name: 'concrete_road_barrier', tris: 900, tile: 1024 },
  { name: 'concrete_road_barrier_02', tris: 900, tile: 1024 },
  { name: 'covered_car', tris: 5200, tile: 1024, tint: [2.5, 2.3, 1.95] },
  { name: 'utility_box_01', tris: 800, tile: 512 },
  { name: 'street_lamp_01', tris: 2600, tile: 512, skip: /glass/, solid: [9, 152, 9] },
  { name: 'wooden_ladder', tris: 700, tile: 512 },
  { name: 'plastic_monobloc_chair_01', tris: 1100, tile: 256 },
  { name: 'WoodenTable_01', tris: 500, tile: 512 },
  { name: 'wooden_stool_01', tris: 800, tile: 256 },
  // on walls and ceilings
  { name: 'exterior_aircon_unit', tris: 2300, tile: 512, mount: 'wall', nodes: /unit$/, split: true, drop: 0.014, wire: 0.008, below: -0.1,
    parts: { exterior_aircon_unit_02: { tile: 256, tris: 58, colorFile: 'extra_02_diff.jpg', maskFile: 'extra_01_opacity.png', split: false } } },
  { name: 'security_camera_01', tris: 1300, tile: 256, mount: 'wall', split: true, drop: 0.012, parts: { security_camera_01_glass: { tris: 2 } } },
  { name: 'industrial_wall_lamp', tris: 1000, tile: 256, mount: 'wall', parts: { industrial_wall_lamp_glass: { tile: 128 } } },
  { name: 'street_lamp_02', tris: 2400, tile: 256, mount: 'wall', skip: /glass/ },
  { name: 'hanging_industrial_lamp', tris: 1900, tile: 256, mount: 'ceiling', split: true, drop: 0.018, min: 40, parts: { hanging_industrial_lamp_glass: { tile: 64, tris: 120, split: false } } },
  { name: 'large_castle_door', tris: 1900, tile: 512, mount: 'wall', split: true, drop: 0.03, back: [[-0.98, 0.89, 0, 2.25, -0.07], [-0.74, 0.65, 2.25, 2.62, -0.07], [-0.42, 0.33, 2.62, 2.84, -0.07]] },
  { name: 'rollershutter_door', tris: 552, tile: 512, mount: 'wall', nodes: /door$/ },
  // market and courtyard
  { name: 'wicker_basket_02', tris: 1400, tile: 512 },
  { name: 'market_crate_lemons', src: 'plastic_crate_02', tris: 1000, tile: 512, fill: { src: 'lemon', tris: 56, tile: 128, shape: 'box', w: 0.43, l: 0.33, y: 0.155, dome: 0.045, d: 0.072 } },
  { name: 'market_tub_pomegranates', src: 'wooden_bucket_02', tris: 900, tile: 512, split: true, drop: 0.012, bands: 28, fill: { src: 'food_pomegranate_01', tris: 64, tile: 128, shape: 'disc', w: 0.5, l: 0.5, y: 0.235, dome: 0.06, d: 0.108 } },
  { name: 'planter_pot_clay', tris: 800, tile: 256 },
  { name: 'antique_ceramic_vase_01', tris: 900, tile: 256 },
  { name: 'ceramic_pot', tris: 900, tile: 256 },
  { name: 'brass_pot_01', tris: 800, tile: 256 },
  { name: 'throw_pillows_01', tris: 700, tile: 256 },
  // plants
  { name: 'potted_plant_01', tris: 800, tile: 256, solid: [18, 21, 18], loose: [/pebbles/, 160], parts: { potted_plant_01_leaves: { foliage: true, tris: 2400, tile: 512, alphaFile: 'extra_leaves_alpha.png' } } },
  { name: 'potted_plant_02', tris: 700, tile: 256, loose: [/dirt/, 220], parts: { potted_plant_02_leaves: { foliage: true, tris: 1500, tile: 512, alphaFile: 'extra_leaves_alpha.png' } } },
  { name: 'potted_plant_04', tris: 1300, tile: 256 },
  { name: 'quiver_tree_02', tris: 3000, tile: 512, origin: true, tint: [1.35, 1.35, 1.25], solid: [11, 57, 11] },
  { name: 'shrub_tall', src: 'othonna_cerarioides', nodes: /_c$/, parts: {
    othonna_cerarioides: { foliage: true, tile: 512, tris: 420, split: true, top: 60, alphaFile: 'extra_Alpha.png' },
    othonna_cerarioides_leaves: { foliage: true, tile: 512, alphaFile: 'extra_Alpha.png', leaves: { keep: 0.62, grow: 1.35 } } } },
  { name: 'shrub_low', src: 'othonna_cerarioides', nodes: /_g$/, parts: {
    othonna_cerarioides: { foliage: true, tile: 512, tris: 220, split: true, top: 36, alphaFile: 'extra_Alpha.png' },
    othonna_cerarioides_leaves: { foliage: true, tile: 512, alphaFile: 'extra_Alpha.png', leaves: { keep: 1, grow: 1.5, copies: 2 } } } },
  { name: 'olive_tree', src: 'island_tree_02', build: 'tree', origin: true, solid: [22, 130, 22], parts: {
    island_tree_02: { tris: 1100, tile: 512, tint: [1.75, 1.65, 1.5] }, island_tree_02_branches: { tris: 1000, tile: 128, split: true, top: 34, long: true, min: 20, tint: [1.2, 1.15, 1.05] }, island_tree_02_leaves: { foliage: true, tile: 1024 } } },
  { name: 'shrub_round', src: 'island_tree_02', build: 'bush' }        // uses the leaf pictures of olive_tree, so it has to come after it
];

// ---------------------------------------------------------------------------------------------------------------------
// geometry helpers. A "soup" is { pos, nrm, uv: Float32Array, idx: Uint32Array }

let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const at3 = (A, i) => [A[i * 3], A[i * 3 + 1], A[i * 3 + 2]], at2 = (A, i) => [A[i * 2], A[i * 2 + 1]];
const triCount = g => g.idx.length / 3;

// normals use the cofactor matrix, which is right for non-uniform and mirrored scales too
function readPrimitive(prim, m) {
  const P = prim.getAttribute('POSITION').getArray(), N = prim.getAttribute('NORMAL').getArray(), uvA = prim.getAttribute('TEXCOORD_0');
  const [a, b, c, , d, e, f, , g, h, i] = m, C = [e * i - f * h, f * g - d * i, d * h - e * g, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d];
  const n = P.length / 3, pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), uv = new Float32Array(n * 2), t = [], det = a * C[0] + b * C[1] + c * C[2];
  for (let k = 0; k < n; k++) {
    const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2], u = N[k * 3], v = N[k * 3 + 1], w = N[k * 3 + 2];
    for (let j = 0; j < 3; j++) pos[k * 3 + j] = m[j] * x + m[4 + j] * y + m[8 + j] * z + m[12 + j];
    nrm.set(unit([C[0] * u + C[3] * v + C[6] * w, C[1] * u + C[4] * v + C[7] * w, C[2] * u + C[5] * v + C[8] * w]).map(q => q * Math.sign(det || 1)), k * 3);
    uvA.getElement(k, t); uv[k * 2] = t[0]; uv[k * 2 + 1] = t[1];
  }
  const src = prim.getIndices()?.getArray(), idx = src ? Uint32Array.from(src) : Uint32Array.from({ length: n }, (_, q) => q);
  if (det < 0) for (let k = 0; k < idx.length; k += 3) { const q = idx[k]; idx[k] = idx[k + 1]; idx[k + 1] = q; }
  return { pos, nrm, uv, idx };
}

function concat(list) {
  const nv = list.reduce((s, g) => s + g.pos.length / 3, 0), ni = list.reduce((s, g) => s + g.idx.length, 0);
  const o = { pos: new Float32Array(nv * 3), nrm: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), idx: new Uint32Array(ni) };
  let v = 0, k = 0;
  for (const g of list) { o.pos.set(g.pos, v * 3); o.nrm.set(g.nrm, v * 3); o.uv.set(g.uv, v * 2); for (const i of g.idx) o.idx[k++] = i + v; v += g.pos.length / 3; }
  return o;
}

// drops unused vertices
function compact(g) {
  const map = new Int32Array(g.pos.length / 3).fill(-1); let n = 0;
  for (const i of g.idx) if (map[i] < 0) map[i] = n++;
  const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  map.forEach((j, i) => { if (j < 0) return; for (let k = 0; k < 3; k++) { pos[j * 3 + k] = g.pos[i * 3 + k]; nrm[j * 3 + k] = g.nrm[i * 3 + k]; } uv[j * 2] = g.uv[i * 2]; uv[j * 2 + 1] = g.uv[i * 2 + 1]; });
  return { pos, nrm, uv, idx: g.idx.map(i => map[i]) };
}

// joins vertices that are equal after rounding and drops degenerate triangles
function weld(g, { qp = 1e-5, qn = 64, qu = 8192 } = {}) {
  const map = new Map(), remap = new Uint32Array(g.pos.length / 3), r = Math.round;
  for (let i = 0; i < remap.length; i++) {
    const k = `${r(g.pos[i * 3] / qp)},${r(g.pos[i * 3 + 1] / qp)},${r(g.pos[i * 3 + 2] / qp)},${r(g.nrm[i * 3] * qn)},${r(g.nrm[i * 3 + 1] * qn)},${r(g.nrm[i * 3 + 2] * qn)},${r(g.uv[i * 2] * qu)},${r(g.uv[i * 2 + 1] * qu)}`;
    const j = map.get(k); if (j === undefined) { map.set(k, i); remap[i] = i; } else remap[i] = j;
  }
  const idx = [];
  for (let i = 0; i < g.idx.length; i += 3) { const a = remap[g.idx[i]], b = remap[g.idx[i + 1]], c = remap[g.idx[i + 2]]; if (a !== b && b !== c && a !== c) idx.push(a, b, c); }
  return compact({ ...g, idx: Uint32Array.from(idx) });
}

// splits into pieces that share no vertex position
function components(g) {
  const nv = g.pos.length / 3, key = new Map(), w = new Int32Array(nv), par = [], groups = new Map(), r = v => Math.round(v * 1e4);
  for (let i = 0; i < nv; i++) { const k = `${r(g.pos[i * 3])},${r(g.pos[i * 3 + 1])},${r(g.pos[i * 3 + 2])}`; let q = key.get(k); if (q === undefined) { key.set(k, q = par.length); par.push(q); } w[i] = q; }
  const find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  for (let i = 0; i < g.idx.length; i += 3) { const a = find(w[g.idx[i]]); par[find(w[g.idx[i + 1]])] = a; par[find(w[g.idx[i + 2]])] = find(a); }
  for (let i = 0; i < g.idx.length; i += 3) { const q = find(w[g.idx[i]]); let l = groups.get(q); if (!l) groups.set(q, l = []); l.push(g.idx[i], g.idx[i + 1], g.idx[i + 2]); }
  // compact() walks the whole vertex list, which is too slow for 100k pieces: build each piece directly
  return [...groups.values()].map(l => {
    const map = new Map(), v = []; const idx = Uint32Array.from(l, i => { let j = map.get(i); if (j === undefined) { map.set(i, j = v.length); v.push(i); } return j; });
    const o = { pos: new Float32Array(v.length * 3), nrm: new Float32Array(v.length * 3), uv: new Float32Array(v.length * 2), idx };
    v.forEach((i, j) => { for (let k = 0; k < 3; k++) { o.pos[j * 3 + k] = g.pos[i * 3 + k]; o.nrm[j * 3 + k] = g.nrm[i * 3 + k]; } o.uv[j * 2] = g.uv[i * 2]; o.uv[j * 2 + 1] = g.uv[i * 2 + 1]; });
    return o;
  });
}

function bounds(list) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const g of list) for (let i = 0; i < g.pos.length; i++) { const k = i % 3; if (g.pos[i] < min[k]) min[k] = g.pos[i]; if (g.pos[i] > max[k]) max[k] = g.pos[i]; }
  return { min, max, size: max.map((v, k) => v - min[k]) };
}
function surface(g) { let s = 0; for (let i = 0; i < g.idx.length; i += 3) { const a = at3(g.pos, g.idx[i]); s += Math.hypot(...cross(sub(at3(g.pos, g.idx[i + 1]), a), sub(at3(g.pos, g.idx[i + 2]), a))) / 2; } return s; }

function simplify(g, target, maxErr = 0.02, { wn = 0.6, wu = 0.6, prune = true } = {}) {
  g = weld(g);
  if (triCount(g) <= target) return { g, err: 0 };
  const n = g.pos.length / 3, attr = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) { attr.set(g.nrm.subarray(i * 3, i * 3 + 3), i * 5); attr[i * 5 + 3] = g.uv[i * 2]; attr[i * 5 + 4] = g.uv[i * 2 + 1]; }
  const [idx, err] = MeshoptSimplifier.simplifyWithAttributes(g.idx, g.pos, 3, attr, 5, [wn, wn, wn, wu, wu], null, target * 3, maxErr, prune ? ['Prune'] : []);
  return { g: compact({ ...g, idx }), err };
}

// a long thin piece becomes one flat strip facing +Z
function wireStrip(g, width = 0.0036) {
  const b = bounds([g]), k = b.size[0] > b.size[1] ? 0 : 1, j = 1 - k, ends = [b.min[k], b.max[k]], z = b.max[2], mid = (b.min[j] + b.max[j]) / 2, pos = [], uv = [], nrm = [];
  for (const e of ends) {
    let best = 0, bd = Infinity; for (let i = 0; i < g.pos.length / 3; i++) { const d = Math.abs(g.pos[i * 3 + k] - e) + Math.abs(g.pos[i * 3 + 2] - z); if (d < bd) { bd = d; best = i; } }
    for (const s of [-1, 1]) { const p = [0, 0, z]; p[k] = e; p[j] = mid + s * width / 2; pos.push(...p); uv.push(g.uv[best * 2], g.uv[best * 2 + 1]); nrm.push(0, 0, 1); }
  }
  return { pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), uv: Float32Array.from(uv), idx: Uint32Array.from(k === 0 ? [0, 2, 1, 1, 2, 3] : [0, 1, 2, 1, 3, 2]) };
}

function simplifySplit(g, target, maxErr, o) {
  let list = components(weld(g)).map(c => ({ c, b: bounds([c]), n: triCount(c), a: surface(c) })), wires = [];
  if (o.below !== undefined) list = list.filter(x => x.b.min[1] > o.below);
  if (o.drop) list = list.filter(x => Math.max(...x.b.size) >= o.drop);
  if (o.wire) { const thin = x => { const s = [...x.b.size].sort((p, q) => p - q); return s[1] < o.wire && s[2] > s[1] * 12; }; wires = list.filter(thin).map(x => wireStrip(x.c)); list = list.filter(x => !thin(x)); }
  if (o.bands) { const ring = x => x.b.size[0] > 0.35 && x.b.size[2] > 0.35 && x.b.size[1] < 0.05 && x.n > 300; wires.push(...list.filter(ring).map(x => { const B = new Builder(); ringBand(B, x.c, x.b, Array.from({ length: o.bands + 1 }, (_, i) => i / o.bands * Math.PI * 2)); return B.soup(); })); list = list.filter(x => !ring(x)); }
  if (o.top) list = list.sort(o.long ? (p, q) => Math.hypot(...q.b.size) - Math.hypot(...p.b.size) : (p, q) => q.a - p.a).slice(0, o.top);
  for (const x of list) x.w = Math.sqrt(x.a * x.n);
  let budget = target - wires.reduce((s, g) => s + triCount(g), 0), open = list.slice(); const min = o.min ?? 10;
  for (let pass = 0; pass < 6; pass++) {      // hand out triangles; pieces that need fewer give the rest back
    const W = open.reduce((s, x) => s + x.w, 0); let changed = false;
    for (const x of open.slice()) { x.t = Math.max(min, budget * x.w / W); if (x.t >= x.n) { x.t = x.n; budget -= x.n; open.splice(open.indexOf(x), 1); changed = true; } }
    if (!changed) break;
  }
  let err = 0;
  const done = list.map(x => { const r = simplify(x.c, Math.round(x.t), 0.25, { ...o, prune: false }); err = Math.max(err, r.err); return r.g; });
  return { g: concat([...done, ...wires]), err };
}

// nearest front-facing hit of a ray: { p, uv, t }
function cast(g, o, d) {
  let best = null;
  for (let i = 0; i < g.idx.length; i += 3) {
    const a = at3(g.pos, g.idx[i]), e1 = sub(at3(g.pos, g.idx[i + 1]), a), e2 = sub(at3(g.pos, g.idx[i + 2]), a), h = cross(d, e2), q = dot(e1, h); if (q < 1e-12) continue;
    const s = sub(o, a), u = dot(s, h) / q; if (u < -1e-4 || u > 1.0001) continue;
    const c = cross(s, e1), v = dot(d, c) / q; if (v < -1e-4 || u + v > 1.0001) continue;
    const t = dot(e2, c) / q; if (t < 0 || (best && t >= best.t)) continue;
    const A = at2(g.uv, g.idx[i]), B = at2(g.uv, g.idx[i + 1]), C = at2(g.uv, g.idx[i + 2]);
    best = { t, p: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], uv: [A[0] + (B[0] - A[0]) * u + (C[0] - A[0]) * v, A[1] + (B[1] - A[1]) * u + (C[1] - A[1]) * v] };
  }
  return best;
}

class Builder {
  pos = []; nrm = []; uv = []; idx = [];
  // corners in order around the quad; winding is fixed up to agree with the normals
  quad(p, n, t) {
    const v = this.pos.length / 3; p.forEach((q, i) => { this.pos.push(...q); this.nrm.push(...n[i]); this.uv.push(...t[i]); });
    const f = cross(sub(p[1], p[0]), sub(p[2], p[0])), m = n.reduce((s, q) => [s[0] + q[0], s[1] + q[1], s[2] + q[2]], [0, 0, 0]);
    this.idx.push(...(dot(f, m) >= 0 ? [v, v + 1, v + 2, v, v + 2, v + 3] : [v, v + 2, v + 1, v, v + 3, v + 2]));
  }
  soup() { return { pos: Float32Array.from(this.pos), nrm: Float32Array.from(this.nrm), uv: Float32Array.from(this.uv), idx: Uint32Array.from(this.idx) }; }
}

const dirAt = a => [Math.cos(a), 0, Math.sin(a)], pol = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r], nor = (a, slope) => unit([Math.cos(a), -slope, Math.sin(a)]);
// reads a round piece at both sides of the sector [a, b], a little inside it, and extends the values to the borders
function sector(c, [a, b], y, inward, k = 0.14) {
  const look = t => cast(c, inward ? pol(t, 1, y) : [0, y, 0], dirAt(t).map(v => inward ? -v : v)), l = look(a + (b - a) * k), r = look(b - (b - a) * k); if (!l || !r) return null;
  const e = k / (1 - 2 * k); return { uv: [mix(l.uv, r.uv, -e), mix(r.uv, l.uv, -e)], r: (Math.hypot(l.p[0], l.p[2]) + Math.hypot(r.p[0], r.p[2])) / 2, jump: Math.hypot(l.uv[0] - r.uv[0], l.uv[1] - r.uv[1]) };
}
function ringBand(B, c, b, angles) {
  const n = angles.length - 1, y0 = b.min[1] + 0.002, y1 = b.max[1] - 0.002, in1 = Math.min(0.004, (y1 - y0) * 0.2), span = i => [angles[i], angles[i + 1]], seg = Array.from({ length: n }, (_, i) => [sector(c, span(i), y0 + in1, true), sector(c, span(i), y1 - in1, true)]), good = seg.filter(s => s[0] && s[1]);
  const typical = good.map(s => s[0].jump).sort((p, q) => p - q)[good.length >> 1], mean = k => good.reduce((s, g) => s + g[k].r, 0) / good.length + 0.0015, r0 = mean(0), r1 = mean(1), sl = (r1 - r0) / (y1 - y0);
  for (let i = 0; i < n; i++) {
    let g = seg[i]; for (let k = 1; k < n && (!g[0] || !g[1] || g[0].jump > typical * 2); k++) g = seg[(i + k) % n];            // skip the texture seam of the strip
    const s = span(i); B.quad([pol(s[0], r0, y0), pol(s[1], r0, y0), pol(s[1], r1, y1), pol(s[0], r1, y1)], [nor(s[0], sl), nor(s[1], sl), nor(s[1], sl), nor(s[0], sl)], [g[0].uv[0], g[0].uv[1], g[1].uv[1], g[1].uv[0]]);
  }
}

// The wine barrel is 32 separate staves. Simplifying them opens gaps, so this lays a clean closed shell over the
// original and looks up its texture coordinates by casting rays at it.
function buildBarrel(soups, nodes) {
  const B = new Builder(), all = components(weld(concat(soups.filter((_, i) => nodes[i] === 'wine_barrel_01')))).map(c => ({ c, b: bounds([c]) }));
  const ang = x => Math.atan2((x.b.min[2] + x.b.max[2]) / 2, (x.b.min[0] + x.b.max[0]) / 2), dir = dirAt, pair = sector;
  const staves = all.filter(x => x.b.size[1] > 0.8).map(x => ({ ...x, a: ang(x) })).sort((p, q) => p.a - q.a), hoops = all.filter(x => x.b.size[1] < 0.07 && x.b.size[0] > 0.6), n = staves.length, TAU = Math.PI * 2;
  const edge = i => { const a = staves[(i + n) % n].a, b = staves[(i + 1 + n) % n].a; let d = b - a; while (d < 0) d += TAU; while (d > Math.PI) d -= TAU; return a + d / 2; };   // between stave i and i+1
  const span = i => { const a = edge(i - 1); let b = edge(i); while (b < a) b += TAU; return [a, b]; };
  const ys = [0.004, 0.15, 0.295, 0.436, 0.577, 0.722, 0.868], R = ys.map(y => staves.reduce((s, x, i) => s + (pair(x.c, span(i), y, true)?.r ?? 0), 0) / n);
  const slope = ys.map((_, j) => { const a = Math.max(0, j - 1), b = Math.min(ys.length - 1, j + 1); return (R[b] - R[a]) / (ys[b] - ys[a]); });
  for (let i = 0; i < n; i++) {
    const s = span(i), c = staves[i].c, rows = ys.map(y => pair(c, s, y, true));
    for (let j = 0; j + 1 < ys.length; j++) if (rows[j] && rows[j + 1]) B.quad([pol(s[0], R[j], ys[j]), pol(s[1], R[j], ys[j]), pol(s[1], R[j + 1], ys[j + 1]), pol(s[0], R[j + 1], ys[j + 1])], [nor(s[0], slope[j]), nor(s[1], slope[j]), nor(s[1], slope[j + 1]), nor(s[0], slope[j + 1])], [rows[j].uv[0], rows[j].uv[1], rows[j + 1].uv[1], rows[j + 1].uv[0]]);
    for (const [y, yi, yl, up] of [[0.868, 0.861, 0.836, 1], [0.004, 0.012, 0.037, -1]]) {      // top and bottom end: rim, then the inner wall down to the lid
      const ro = R[up > 0 ? ys.length - 1 : 0], w = [pair(c, s, yi, false), pair(c, s, (yi + yl) / 2, false)], ri = w[0]?.r ?? ro - 0.025, yy = y + up * 0.003;
      const top = [[s[0], ro - 0.005], [s[1], ro - 0.005], [s[1], ri + 0.005], [s[0], ri + 0.005]].map(([a, r], k) => cast(c, pol(k === 0 || k === 3 ? a + (s[1] - s[0]) * 0.14 : a - (s[1] - s[0]) * 0.14, r, up > 0 ? 1 : -0.2), [0, -up, 0])?.uv);
      if (top.every(Boolean)) B.quad([pol(s[0], ro, y), pol(s[1], ro, y), pol(s[1], ri, yy), pol(s[0], ri, yy)], Array(4).fill([0, up, 0]), top);
      if (w[0] && w[1]) B.quad([pol(s[0], ri, yy), pol(s[1], ri, yy), pol(s[1], ri, yl), pol(s[0], ri, yl)], [0, 1, 1, 0].map(k => dir(s[k]).map(v => -v)), [w[0].uv[0], w[0].uv[1], w[1].uv[1], w[1].uv[0]]);
    }
  }
  const angles = [edge(-1)]; for (let i = 0; i < n; i++) angles.push(span(i)[1] - span(i)[0] + angles[i]);
  for (const h of hoops) ringBand(B, h.c, h.b, angles);
  const caps = soups.filter((_, i) => /lid|base/i.test(nodes[i])).map(g => simplify(g, 60, 0.05).g);
  return concat([B.soup(), ...caps]);
}

// Turns little bent leaf strips into single quads, thins them out and turns them to face out of the bush.
function leafQuads(g, { keep = 1, grow = 1, copies = 1, out = 0.55 }, center) {
  const B = new Builder();
  for (const c of components(g)) for (let copy = 0; copy < copies; copy++) {
    if (rnd() > keep) continue;
    const n = c.pos.length / 3, use = new Uint8Array(n); for (const i of c.idx) use[i]++;
    const ends = [...Array(n).keys()].sort((a, b) => use[a] - use[b]).slice(0, 4); if (ends.length < 4) continue;
    const um = ends.reduce((s, i) => [s[0] + c.uv[i * 2] / 4, s[1] + c.uv[i * 2 + 1] / 4], [0, 0]);
    ends.sort((a, b) => Math.atan2(c.uv[a * 2 + 1] - um[1], c.uv[a * 2] - um[0]) - Math.atan2(c.uv[b * 2 + 1] - um[1], c.uv[b * 2] - um[0]));
    const m = ends.reduce((s, i) => [0, 1, 2].map(k => s[k] + c.pos[i * 3 + k] / 4), [0, 0, 0]), o = unit([m[0] - center[0], (m[1] - center[1]) * 0.8 + 0.1, m[2] - center[2]]);
    const turn = copy ? (rnd() * 2 - 1) * 1.6 + 1.5 : 0, lift = copy ? (rnd() - 0.4) * 0.06 : 0, ct = Math.cos(turn), st = Math.sin(turn);
    const P = ends.map(i => { let x = (c.pos[i * 3] - m[0]) * grow, y = (c.pos[i * 3 + 1] - m[1]) * grow, z = (c.pos[i * 3 + 2] - m[2]) * grow; [x, z] = [ct * x + st * z, ct * z - st * x]; return [m[0] + x, Math.max(0.01, m[1] + y + lift), m[2] + z]; });
    let f = unit(cross(sub(P[1], P[0]), sub(P[2], P[0]))); if (dot(f, o) < 0) f = f.map(v => -v);
    const nn = unit(mix(f, o, out));
    B.quad(P, [nn, nn, nn, nn], ends.map(i => at2(c.uv, i)));
  }
  return B.soup();
}

// A heap of fruit: the lower layer fills the container, the upper one sits in the middle.
function heap(fruit, { shape, w, l, y, dome, d }) {
  const list = [], put = (x, yy, z) => {
    const q = unit4([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]), c = { pos: new Float32Array(fruit.pos.length), nrm: new Float32Array(fruit.nrm.length), uv: fruit.uv, idx: fruit.idx }, s = 0.94 + rnd() * 0.12;
    for (let i = 0; i < fruit.pos.length; i += 3) { const p = rotate(q, [fruit.pos[i] * s, fruit.pos[i + 1] * s, fruit.pos[i + 2] * s]), n = rotate(q, [fruit.nrm[i], fruit.nrm[i + 1], fruit.nrm[i + 2]]); c.pos.set([p[0] + x, p[1] + yy, p[2] + z], i); c.nrm.set(n, i); }
    list.push(c);
  };
  for (let layer = 0; layer < 2; layer++) {
    const nz = Math.floor((l - d) / (d * 0.87)) + 1, nx = Math.floor((w - d) / d) + 1, oz = (nz - 1) * d * 0.87 / 2;
    for (let k = layer; k < nz - layer; k++) for (let i = 0; i < nx; i++) {
      const x = (i - (nx - 1) / 2 + ((k + layer) % 2 ? 0.25 : -0.25)) * d, z = k * d * 0.87 - oz + (layer ? d * 0.3 : 0), e = shape === 'disc' ? Math.hypot(x, z) / ((w - d) / 2) : Math.max(Math.abs(x) / ((w - d) / 2 + d * 0.3), Math.abs(z) / ((l - d) / 2 + d * 0.1));
      if (e > (layer ? 0.72 : 1.03)) continue;
      put(x + (rnd() - 0.5) * d * 0.14, y + dome * (1 - e * e) + layer * d * 0.74 + (rnd() - 0.5) * d * 0.16, z + (rnd() - 0.5) * d * 0.14);
    }
  }
  return concat(list);
}
const unit4 = q => { const l = Math.hypot(...q) || 1; return q.map(v => v / l); };
function rotate([x, y, z, w], v) { const t = cross([x, y, z], v).map(k => k * 2), c = cross([x, y, z], t); return [v[0] + w * t[0] + c[0], v[1] + w * t[1] + c[1], v[2] + w * t[2] + c[2]]; }

// ---------------------------------------------------------------------------------------------------------------------
// textures: every material becomes one square tile of an atlas

const raw = async (buf, size, ch) => {
  let s = sharp(buf).toColourspace('srgb').removeAlpha();
  if (ch === 1) s = s.extractChannel(0);
  if (size) s = s.resize(size, size, { kernel: 'lanczos3', fit: 'fill' });
  return s.raw().toBuffer();
};
const texFile = t => t && Buffer.from(t.getImage());
const s2l = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4, l2s = v => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055, byte = v => Math.round(255 * Math.min(1, Math.max(0, v)));

// returns { color: RGBA, normal: RGB, arm: RGB } raw buffers of size x size
async function bakeTile(mat, size, opt, dir) {
  const px = size * size, color = Buffer.alloc(px * 4, 255), normal = Buffer.alloc(px * 3), arm = Buffer.alloc(px * 3), f = mat.getBaseColorFactor(), tint = opt.tint || [1, 1, 1];
  const c = opt.colorFile ? await raw(path.join(dir, opt.colorFile), size, 3) : mat.getBaseColorTexture() ? await raw(texFile(mat.getBaseColorTexture()), size, 3) : Buffer.alloc(px * 3, 255);
  for (let k = 0; k < 3; k++) {
    const lut = new Uint8Array(256); for (let v = 0; v < 256; v++) lut[v] = byte(l2s(s2l(v / 255) * f[k] * tint[k]));
    for (let i = 0; i < px; i++) color[i * 4 + k] = lut[c[i * 3 + k]];
  }
  if (opt.alphaFile) { const a = await raw(path.join(dir, opt.alphaFile), size, 1); for (let i = 0; i < px; i++) color[i * 4 + 3] = a[i]; }
  if (opt.maskFile) {   // opaque grille: bars keep their colour, the gaps turn dark
    const a = await raw(path.join(dir, opt.maskFile), size, 1);
    for (let i = 0; i < px; i++) { const t = a[i] / 255; for (let k = 0; k < 3; k++) color[i * 4 + k] = Math.round(color[i * 4 + k] * t + 14 * (1 - t)); }
  }
  if (mat.getNormalTexture()) {
    const n = await raw(texFile(mat.getNormalTexture()), size, 3);
    for (let i = 0; i < px; i++) { const v = unit([n[i * 3] / 127.5 - 1, n[i * 3 + 1] / 127.5 - 1, n[i * 3 + 2] / 127.5 - 1]); for (let k = 0; k < 3; k++) normal[i * 3 + k] = Math.round((v[k] + 1) * 127.5); }
  } else for (let i = 0; i < px; i++) normal.set([128, 128, 255], i * 3);
  const mr = mat.getMetallicRoughnessTexture(), isArm = mr && /arm/i.test(mr.getURI() || mr.getName()), r = mr ? await raw(texFile(mr), size, 3) : Buffer.alloc(px * 3, 255), R = mat.getRoughnessFactor(), M = mat.getMetallicFactor();
  for (let i = 0; i < px; i++) { arm[i * 3] = isArm ? r[i * 3] : 255; arm[i * 3 + 1] = Math.max(opt.foliage ? 205 : opt.minRough || 0, Math.round(r[i * 3 + 1] * R)); arm[i * 3 + 2] = isArm && M > 0 ? r[i * 3 + 2] : 0; }
  return { color, normal, arm };
}

// ---------------------------------------------------------------------------------------------------------------------
// A leaf picture folded along its middle, with normals of a round crown, so the light runs smoothly over the whole plant
// (the leaf material does not flip normals on back faces). across = stands along o instead of facing it.
function leafCard(B, c, o, across, h, normalAt) {
  let side = unit(cross(Math.abs(o[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], o)); const w = cross(o, side), spin = rnd() * Math.PI, cs = Math.cos(spin), sn = Math.sin(spin); side = [0, 1, 2].map(k => side[k] * cs + w[k] * sn);
  const tilt = across ? unit([0, 1, 2].map(k => side[k] + o[k] * 0.25)) : unit([o[0] + (rnd() - 0.5) * 0.9, o[1] + (rnd() - 0.5) * 0.9 + 0.1, o[2] + (rnd() - 0.5) * 0.9]), a = rnd() * Math.PI * 2, ref = Math.abs(tilt[1]) > 0.93 ? [1, 0, 0] : [0, 1, 0];
  let r = unit(cross(ref, tilt)), u = cross(tilt, r); [r, u] = [[0, 1, 2].map(k => r[k] * Math.cos(a) + u[k] * Math.sin(a)), [0, 1, 2].map(k => u[k] * Math.cos(a) - r[k] * Math.sin(a))];
  const q = Math.floor(rnd() * 4), flip = rnd() < 0.5, fold = h * 0.34, e = 0.006, at = (i, j) => [0, 1, 2].map(k => c[k] + r[k] * i * h + u[k] * j * h + tilt[k] * (i === 0 ? fold * 0.5 : -fold * 0.5));
  const uvAt = (i, j) => { let U = i * 0.5 + 0.5; if (flip) U = 1 - U; return [(q % 2 + e + U * (1 - 2 * e)) / 2, ((q >> 1) + e + (0.5 - j * 0.5) * (1 - 2 * e)) / 2]; };
  for (const [i0, i1] of [[-1, 0], [0, 1]]) { const P = [at(i0, -1), at(i1, -1), at(i1, 1), at(i0, 1)]; B.quad(P, P.map(normalAt), [uvAt(i0, -1), uvAt(i1, -1), uvAt(i1, 1), uvAt(i0, 1)]); }
}
function buildBush(R = [0.47, 0.42, 0.47], n = 40) {
  const B = new Builder(), mid = [0, R[1] * 0.92, 0], nr = p => unit([(p[0] - mid[0]) / R[0], (p[1] - mid[1]) / R[1] + 0.25, (p[2] - mid[2]) / R[2]]);
  for (let i = 0; i < n; i++) for (let card = 0; card < 2; card++) {
    const y = 1 - (i + 0.5) / n * 1.55, a = i * 2.39996 + rnd() * 0.5, s = Math.sqrt(Math.max(0, 1 - y * y)), d = [Math.cos(a) * s, y, Math.sin(a) * s], k = card ? 0.5 + rnd() * 0.15 : 0.66 + rnd() * 0.14;
    leafCard(B, [0, 1, 2].map(j => mid[j] + d[j] * R[j] * k), unit(d), card || y > 0.5, 0.235 * (0.9 + rnd() * 0.25), nr);
  }
  const g = B.soup(); for (let i = 1; i < g.pos.length; i += 3) g.pos[i] = Math.max(0.005, g.pos[i]); return g;
}

// Tree crown: groups the leaves into clusters, draws a few real clusters into a texture (small software rasteriser)
// and covers the crown with bent cards that use those pictures.
async function buildCrown(leafSoup, leafMat, twigSoup, twigMat, dir, size) {
  const T = 1024, leafTex = { c: await raw(texFile(leafMat.getBaseColorTexture()), T, 3), a: await raw(path.join(dir, 'extra_leaves_alpha.png'), T, 1), tint: [1.0, 1.12, 1.25] }, twigTex = { c: await raw(texFile(twigMat.getBaseColorTexture()), T, 3), tint: [1, 1, 1] };
  // leaf centres, one per triangle pair is plenty
  const pts = []; for (let i = 0; i < leafSoup.idx.length; i += 3 * 8) { const a = at3(leafSoup.pos, leafSoup.idx[i]), b = at3(leafSoup.pos, leafSoup.idx[i + 1]), c = at3(leafSoup.pos, leafSoup.idx[i + 2]); pts.push([0, 1, 2].map(k => (a[k] + b[k] + c[k]) / 3)); }
  const mid = [0, 1, 2].map(k => pts.reduce((s, p) => s + p[k], 0) / pts.length), rad = [0, 1, 2].map(k => Math.sqrt(pts.reduce((s, p) => s + (p[k] - mid[k]) ** 2, 0) / pts.length) * 2);
  const K = 240; let C = Array.from({ length: K }, () => pts[Math.floor(rnd() * pts.length)].slice()), info;
  for (let it = 0; it < 12; it++) {
    info = C.map(() => ({ n: 0, s: [0, 0, 0], q: 0 }));
    for (const p of pts) { let b = 0, bd = Infinity; for (let k = 0; k < K; k++) { const c = C[k], d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; b = k; } } const o = info[b]; o.n++; o.q += bd; for (let k = 0; k < 3; k++) o.s[k] += p[k]; }
    C = C.map((c, k) => info[k].n ? info[k].s.map(v => v / info[k].n) : pts[Math.floor(rnd() * pts.length)].slice());
  }
  const outDir = p => unit([0, 1, 2].map(k => (p[k] - mid[k]) / rad[k] ** 2)), all = C.map((c, k) => ({ c, n: info[k].n, r: Math.sqrt(info[k].q / Math.max(1, info[k].n)) })), med = all.map(x => x.n).sort((p, q) => p - q)[K >> 1];
  const crowd = x => all.filter(y => Math.hypot(...sub(x.c, y.c)) < 0.55).length, clusters = all.filter(x => x.n > med * 0.3 && crowd(x) > 4);      // no tufts floating on their own

  // --- pictures: 2 x 2 clusters seen from outside. Leaves thin out towards a lobed border, so cards have no visible outline.
  const s = size / 2 | 0, SS = 3, res = s * SS, color = Buffer.alloc(size * size * 4), normal = Buffer.alloc(size * size * 3, 128), arm = Buffer.alloc(size * size * 3), half = 0.41;
  for (let i = 0; i < size * size; i++) { normal[i * 3 + 2] = 255; arm.set([255, 215, 0], i * 3); }
  const near = (g, c) => { const keep = []; for (let t = 0; t < g.idx.length; t += 3) { const i = g.idx[t] * 3; if (Math.abs(g.pos[i] - c[0]) < 0.75 && Math.abs(g.pos[i + 1] - c[1]) < 0.75 && Math.abs(g.pos[i + 2] - c[2]) < 0.75) keep.push(g.idx[t], g.idx[t + 1], g.idx[t + 2]); } return components(compact({ ...g, idx: Uint32Array.from(keep) })); };
  const dense = [...clusters].sort((p, q) => q.n / q.r - p.n / p.r), picks = [dense[3], dense[14], dense[27], dense[41]];
  picks.forEach((pick, q) => {
    const f = outDir(pick.c), right = unit(cross([0, 1, 0], f)), up = cross(f, right), zb = new Float32Array(res * res).fill(-9), rgb = new Float32Array(res * res * 3), nb = new Float32Array(res * res * 3), hit = new Uint8Array(res * res), ph = [rnd() * 6, rnd() * 6, rnd() * 6];
    const draw = (g, tex) => {
      for (let t = 0; t < g.idx.length; t += 3) {
        const v = [0, 1, 2].map(k => g.idx[t + k]), P = v.map(i => { const d = sub(at3(g.pos, i), pick.c); return [(dot(d, right) / half * 0.5 + 0.5) * res, (0.5 - dot(d, up) / half * 0.5) * res, dot(d, f)]; });
        const A = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]); if (Math.abs(A) < 1e-6) continue;
        const N = v.map(i => at3(g.nrm, i)), U = v.map(i => at2(g.uv, i)), x0 = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))), x1 = Math.min(res - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0]))), y0 = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))), y1 = Math.min(res - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const b = ((x + 0.5 - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (y + 0.5 - P[0][1])) / A, c = ((P[1][0] - P[0][0]) * (y + 0.5 - P[0][1]) - (x + 0.5 - P[0][0]) * (P[1][1] - P[0][1])) / A, a = 1 - b - c; if (a < 0 || b < 0 || c < 0) continue;
          const z = a * P[0][2] + b * P[1][2] + c * P[2][2], i = y * res + x; if (z <= zb[i]) continue;
          const tx = Math.min(T - 1, Math.max(0, Math.floor((a * U[0][0] + b * U[1][0] + c * U[2][0]) * T))), ty = Math.min(T - 1, Math.max(0, Math.floor((a * U[0][1] + b * U[1][1] + c * U[2][1]) * T))), j = ty * T + tx; if (tex.a && tex.a[j] < 128) continue;
          zb[i] = z; hit[i] = 1; for (let k = 0; k < 3; k++) rgb[i * 3 + k] = s2l(tex.c[j * 3 + k] / 255) * tex.tint[k];
          let n = [0, 1, 2].map(k => a * N[0][k] + b * N[1][k] + c * N[2][k]); n = unit([dot(n, right), dot(n, up), dot(n, f)]); if (n[2] < 0) n = n.map(w => -w); nb.set(n, i * 3);
        }
      }
    };
    for (const [src, tex, reach] of [[twigSoup, twigTex, 0.78], [leafSoup, leafTex, 1]]) for (const c of near(src, pick.c)) {
      const b = bounds([c]), d = sub(b.min.map((v, k) => (v + b.max[k]) / 2), pick.c), x = dot(d, right) / half, y = dot(d, up) / half, z = dot(d, f), th = Math.atan2(y, x);
      const r = Math.hypot(x, y) / (reach * (0.80 + 0.13 * Math.sin(3 * th + ph[0]) + 0.09 * Math.sin(5 * th + ph[1]))), lim = Math.max(...b.size) / 2 / half;
      if (z < -0.3 || z > 0.42 || Math.hypot(x, y) + lim > 0.985 || rnd() < (r - 0.5) / 0.5 * 1.1) continue;      // sparse at the border, never cut off
      draw(c, tex);
    }
    const ox = (q % 2) * s, oy = (q >> 1) * s;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      let cnt = 0, r = [0, 0, 0], n = [0, 0, 0], depth = 0;
      for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) { const i = (y * SS + dy) * res + x * SS + dx; if (!hit[i]) continue; cnt++; depth += zb[i]; for (let k = 0; k < 3; k++) { r[k] += rgb[i * 3 + k]; n[k] += nb[i * 3 + k]; } }
      const o = (oy + y) * size + ox + x; if (!cnt) continue;
      const ao = Math.min(1, Math.max(0, (depth / cnt + 0.3) / 0.5)), v = unit([n[0] / cnt, n[1] / cnt, n[2] / cnt + 0.5]), shade = 0.45 + 0.55 * ao;    // leaves deep in the cluster are darker
      for (let k = 0; k < 3; k++) { color[o * 4 + k] = byte(l2s(r[k] / cnt * shade)); normal[o * 3 + k] = Math.round((v[k] + 1) * 127.5); }
      color[o * 4 + 3] = byte(cnt / (SS * SS) * 1.3); arm[o * 3] = byte(0.45 + 0.55 * ao);
    }
  });

  // --- cards: per cluster one faces outwards and one stands across it
  const B = new Builder();
  for (const x of clusters) for (let card = 0; card < 2; card++) {
    const o = outDir(x.c), h = Math.min(0.43, Math.max(0.26, x.r * 1.62)) * (0.92 + rnd() * 0.25) * (x.n < med * 0.6 ? 0.8 : 1);
    leafCard(B, [0, 1, 2].map(k => x.c[k] + (rnd() - 0.5) * x.r * 0.7), o, card || o[1] > 0.55, h, p => unit(mix(outDir(p), o, 0.3)));
  }
  return { g: B.soup(), baked: { color, normal, arm } };
}

// ---------------------------------------------------------------------------------------------------------------------
// bake

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), out = [], tiles = [], credits = new Set(), GUTTER = s => s >= 512 ? 8 : s >= 256 ? 6 : 4;
async function load(id, def) {
  const dir = path.join(SRC, id), doc = await io.read(path.join(dir, fs.readdirSync(dir).find(f => f.endsWith('.gltf')))), byMat = new Map(), a = (def.yaw || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  for (const scene of doc.getRoot().listScenes()) scene.traverse(node => {
    const mesh = node.getMesh(); if (!mesh || (def.nodes && !def.nodes.test(node.getName()))) return;
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial(); if (def.skip?.test(mat.getName())) continue;
      const g = readPrimitive(prim, node.getWorldMatrix());
      if (a) for (const A of [g.pos, g.nrm]) for (let i = 0; i < A.length; i += 3) { const x = A[i], z = A[i + 2]; A[i] = ca * x + sa * z; A[i + 2] = -sa * x + ca * z; }
      const loose = def.loose?.[0].test(node.getName()), key = mat.getName() + '|' + (mat.getBaseColorTexture()?.getURI() || '') + (loose ? '|loose' : '');
      if (!byMat.has(key)) byMat.set(key, { mat, soups: [], nodes: [], loose });
      byMat.get(key).soups.push(g); byMat.get(key).nodes.push(node.getName());
    }
  });
  credits.add(id);
  return { dir, parts: [...byMat.values()].map(p => ({ ...p, opt: { ...def, ...(def.parts?.[p.mat.getName()] || {}) } })) };
}
function tileFor(id, dir, mat, size, foliage, opt, name, src) {
  const key = `${id}|${opt.colorFile || mat.getBaseColorTexture()?.getURI() || mat.getName()}|${foliage}`;
  let t = tiles.find(t => t.key === key); if (!t) tiles.push(t = { key, mat, size, foliage, opt, dir, name });
  t.size = Math.max(t.size, size); if (src) (t.cover ||= []).push(src); return t;
}

let crownTile;
for (const def of PROPS) {
  if (ONLY.length && !ONLY.includes(def.name)) continue;
  seed = [...def.name].reduce((s, c) => s * 31 + c.charCodeAt(0) >>> 0, 7);
  if (def.build === 'bush' && !crownTile) continue;
  const id = def.src || def.name, { dir, parts } = def.build === 'bush' ? { parts: [] } : await load(id, def), report = [], opaque = [], leaves = [];
  if (def.build === 'bush') leaves.push({ ...buildBush(), tile: crownTile });
  const total = parts.filter(p => p.opt.tris === def.tris && !p.loose).reduce((s, p) => s + p.soups.reduce((q, g) => q + triCount(g), 0), 0);
  for (const p of parts) {
    const o = p.opt, foliage = !!o.foliage, tile = tileFor(id, dir, p.mat, o.tile, foliage, o, def.name), src = concat(p.soups), n = triCount(src); (tile.cover ||= []).push(src);
    let g, err = 0;
    if (def.build === 'barrel') g = buildBarrel(p.soups, p.nodes);
    else if (def.build === 'tree' && foliage) { const tw = parts.find(q => /branches/.test(q.mat.getName())); const r = await buildCrown(src, p.mat, concat(tw.soups), tw.mat, dir, o.tile - 2 * GUTTER(o.tile)); g = r.g; tile.baked = r.baked; crownTile = tile; }
    else if (p.loose) { const w = weld(src), [idx, e] = MeshoptSimplifier.simplifySloppy(w.idx, w.pos, 3, null, def.loose[1] * 3, 1); g = compact({ ...w, idx }); err = e; for (let i = 0; i < g.nrm.length; i += 3) g.nrm.set(unit([g.nrm[i] * 0.4, Math.abs(g.nrm[i + 1]) * 0.4 + 0.6, g.nrm[i + 2] * 0.4]), i); }
    else if (o.leaves) { const b = bounds([src]); g = leafQuads(src, o.leaves, [(b.min[0] + b.max[0]) / 2, b.min[1] + b.size[1] * 0.3, (b.min[2] + b.max[2]) / 2]); }
    else { const target = o.tris !== def.tris ? o.tris : Math.max(12, Math.round(def.tris * n / total)); ({ g, err } = o.split ? simplifySplit(src, target, 0, o) : simplify(src, target, o.err ?? 0.04, o)); }
    report.push(`${n}>${triCount(g)} (${err.toFixed(3)})`); g = { ...g, tile }; (foliage ? leaves : opaque).push(g);
  }
  if (def.back) {
    const p = parts[0], T = 48, px = await raw(texFile(p.mat.getBaseColorTexture()), T, 3), B = new Builder(); let k = 0; for (let i = 0; i < T * T; i++) if (px[i * 3] + px[i * 3 + 1] + px[i * 3 + 2] < px[k * 3] + px[k * 3 + 1] + px[k * 3 + 2]) k = i;
    const uv = [(k % T + 0.5) / T, (Math.floor(k / T) + 0.5) / T]; for (const [x0, x1, y0, y1, z] of def.back) B.quad([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], Array(4).fill([0, 0, 1]), Array(4).fill(uv));
    opaque.push({ ...B.soup(), tile: opaque[0].tile });
  }
  if (def.fill) {
    const f = await load(def.fill.src, {}), m = f.parts[0], b = bounds(m.soups), c = b.min.map((v, k) => (v + b.max[k]) / 2), one = simplify(concat(m.soups), def.fill.tris, 0.3).g;
    for (let i = 0; i < one.pos.length; i++) one.pos[i] -= c[i % 3];
    opaque.push({ ...heap(one, def.fill), tile: tileFor(def.fill.src, f.dir, m.mat, def.fill.tile, false, { minRough: 165 }, def.name, concat(m.soups)) }); report.push(`fill ${triCount(opaque.at(-1))}`);
  }
  // inches, origin at the bottom centre (floor), back centre (wall) or top centre (ceiling)
  const all = [...opaque, ...leaves]; for (const g of all) for (let i = 0; i < g.pos.length; i++) g.pos[i] *= INCH;
  const body = bounds(opaque.length ? opaque : leaves), b = bounds(all), mount = def.mount || 'floor', cx = (body.min[0] + body.max[0]) / 2, cz = (body.min[2] + body.max[2]) / 2;
  const off = [def.origin ? 0 : cx, mount === 'ceiling' ? b.max[1] : mount === 'wall' ? (b.min[1] + b.max[1]) / 2 : def.origin ? 0 : b.min[1], mount === 'wall' ? b.min[2] : def.origin ? 0 : cz];
  for (const g of all) for (let i = 0; i < g.pos.length; i++) g.pos[i] -= off[i % 3];
  const solid = def.solid || (opaque.length && leaves.length && mount === 'floor' ? [body.size[0], body.max[1] - b.min[1], body.size[2]].map(v => +v.toFixed(1)) : null);
  const merged = { name: def.name, mount, solid, size: b.size.map(v => +v.toFixed(1)), opaque, leaves, tris: all.reduce((s, g) => s + triCount(g), 0) };
  out.push(merged); console.log(`${def.name.padEnd(26)} ${String(merged.tris).padStart(5)} tris  ${merged.size.join(' x ').padEnd(22)} ${mount.padEnd(8)} ${report.join('  ')}`);
}

// --- atlas packing: power-of-two tiles in a quadtree, biggest first. Parts of one prop must share an atlas.
function packTiles(list, W, H, prefix) {
  const atlases = [], place = (A, size) => {
    A.free.sort((a, b) => a.s - b.s); const i = A.free.findIndex(f => f.s >= size); if (i < 0) return null;
    let f = A.free.splice(i, 1)[0]; while (f.s > size) { const h = f.s / 2; A.free.push({ x: f.x + h, y: f.y, s: h }, { x: f.x, y: f.y + h, s: h }, { x: f.x + h, y: f.y + h, s: h }); f = { x: f.x, y: f.y, s: h }; } return f;
  };
  const groups = []; for (const t of list) { const users = out.filter(p => [...p.opaque, ...p.leaves].some(g => g.tile === t)); let g = groups.find(g => g.users.some(u => users.includes(u))); if (!g) groups.push(g = { users: [], tiles: [] }); g.tiles.push(t); g.users.push(...users); }
  for (const g of groups) g.area = g.tiles.reduce((s, t) => s + t.size ** 2, 0);
  for (const g of groups.sort((a, b) => b.area - a.area)) {
    g.tiles.sort((a, b) => b.size - a.size); let ok = false;
    for (let k = 0; !ok; k++) {
      if (!atlases[k]) atlases.push({ id: prefix + (k || ''), W, H, free: Array.from({ length: W / H }, (_, i) => ({ x: i * H, y: 0, s: H })), tiles: [] });
      const A = atlases[k], save = A.free.map(f => ({ ...f })), spots = g.tiles.map(t => place(A, t.size));
      if (spots.some(s => !s)) { A.free = save; if (k > 20) throw new Error('tile group does not fit'); continue; }
      g.tiles.forEach((t, i) => { t.atlas = A; t.x = spots[i].x; t.y = spots[i].y; A.tiles.push(t); }); ok = true;
    }
  }
  return atlases;
}
const atlases = [...packTiles(tiles.filter(t => !t.foliage), 2048, 2048, 'props'), ...packTiles(tiles.filter(t => t.foliage), 2048, 1024, 'leaves')];
for (const A of atlases) console.log(`atlas ${A.id} ${A.W} x ${A.H}: ${A.tiles.length} tiles, free ${(A.free.reduce((s, f) => s + f.s * f.s, 0) / A.W / A.H * 100).toFixed(0)}%`);

// --- geometry: remap uvs into the atlas, merge, order for the vertex cache, quantise
// Streams are split by component and byte, delta coded and deflated (layout: tools/props-geometry.mjs).
const bytes = []; let at = 0;
const push = b => { bytes.push(b); at += b.length; };
function planes(A, comps, two) {
  const n = A.length / comps, o = Buffer.alloc(A.length * (two ? 2 : 1));
  for (let c = 0; c < comps; c++) for (let i = 0, prev = 0; i < n; i++) { const v = A[i * comps + c]; let d = two ? (v - prev) << 16 >> 16 : (v - prev) << 24 >> 24; prev = v; d = (d << 1) ^ (d >> 31); if (two) { o[(c * 2) * n + i] = d & 255; o[(c * 2 + 1) * n + i] = d >> 8 & 255; } else o[c * n + i] = d & 255; }
  return o;
}
function indexPlanes(idx) {       // distance to the highest vertex used so far
  const n = idx.length, o = Buffer.alloc(n * 2); let hi = 0; idx.forEach((v, i) => { const c = hi - v; if (c < 0) throw new Error('vertex order'); if (!c) hi++; o[i] = c & 255; o[n + i] = c >> 8; }); return o;
}
function writeMesh(list) {
  const A = list[0].tile.atlas, clamp = v => Math.min(1, Math.max(0, v));
  const g = weld(concat(list.map(g => {
    const t = g.tile, gt = GUTTER(t.size), s = t.size - 2 * gt, uv = new Float32Array(g.uv.length);
    for (let i = 0; i < uv.length; i += 2) { uv[i] = (t.x + gt + clamp(g.uv[i]) * s) / A.W; uv[i + 1] = (t.y + gt + clamp(g.uv[i + 1]) * s) / A.H; }
    return { ...g, uv };
  })), { qp: 1e-4, qn: 100, qu: 16384 });
  const [remap, n] = MeshoptEncoder.reorderMesh(g.idx, true, true), b = bounds([g]), P = new Uint16Array(n * 3), N = new Int8Array(n * 3), U = new Uint16Array(n * 2), ext = b.size.map(v => Math.max(1e-6, v));
  for (let i = 0; i < g.pos.length / 3; i++) {
    const j = remap[i]; if (j === 0xffffffff) continue; const v = unit(at3(g.nrm, i));
    for (let k = 0; k < 3; k++) { P[j * 3 + k] = Math.round((g.pos[i * 3 + k] - b.min[k]) / ext[k] * 65535); N[j * 3 + k] = Math.round(v[k] * 127); }
    U[j * 2] = Math.round(g.uv[i * 2] * 65535); U[j * 2 + 1] = Math.round(g.uv[i * 2 + 1] * 65535);
  }
  const start = at; push(planes(P, 3, true)); push(planes(N, 3, false)); push(planes(U, 2, true)); push(indexPlanes(g.idx));
  return { atlas: A.id, verts: n, indices: g.idx.length, min: b.min.map(v => +v.toFixed(4)), ext: ext.map(v => +v.toFixed(4)), at: start };
}
const info = {};
for (const p of out) {
  const mesh = p.opaque.length ? writeMesh(p.opaque) : writeMesh(p.leaves), leaves = p.opaque.length && p.leaves.length ? writeMesh(p.leaves) : null;
  info[p.name] = { size: p.size, mount: p.mount, ...(p.solid ? { solid: p.solid } : {}), tris: (mesh.indices + (leaves?.indices || 0)) / 3, mesh, ...(leaves ? { leaves } : {}) };
}
const geo = deflateRawSync(Buffer.concat(bytes), { level: 9 });

// --- texture atlases
async function writeAtlas(A) {
  const px = A.W * A.H, color = Buffer.alloc(px * 4), normal = Buffer.alloc(px * 3), arm = Buffer.alloc(px * 3), foliage = A.tiles[0].foliage;
  for (let i = 0; i < px; i++) { color.set([110, 100, 88, foliage ? 0 : 255], i * 4); normal.set([128, 128, 255], i * 3); arm.set([255, 200, 0], i * 3); }
  for (const t of A.tiles) {
    const gt = GUTTER(t.size), s = t.size - 2 * gt, b = t.baked || await bakeTile(t.mat, s, t.opt, t.dir);
    if (foliage) { const solid = new Uint8Array(s * s); for (let i = 0; i < s * s; i++) solid[i] = b.color[i * 4 + 3] > 100 ? 1 : 0; spread(b, solid, s, 40); } else spread(b, coverage(t.cover, s), s, 24);
    for (let y = 0; y < t.size; y++) for (let x = 0; x < t.size; x++) {     // the gutter repeats the edge pixels
      const sx = Math.min(s - 1, Math.max(0, x - gt)), sy = Math.min(s - 1, Math.max(0, y - gt)), si = sy * s + sx, di = (t.y + y) * A.W + t.x + x;
      for (let k = 0; k < 4; k++) color[di * 4 + k] = b.color[si * 4 + k];
      for (let k = 0; k < 3; k++) { normal[di * 3 + k] = b.normal[si * 3 + k]; arm[di * 3 + k] = b.arm[si * 3 + k]; }
    }
  }
  const r3 = { raw: { width: A.W, height: A.H, channels: 3 } }, r4 = { raw: { width: A.W, height: A.H, channels: 4 } };
  const save = (suffix, s, o) => s.webp({ effort: 6, smartSubsample: true, ...o }).toFile(path.join(OUT, `${A.id}_${suffix}.webp`));
  await save('color', foliage ? sharp(color, r4) : sharp(color, r4).removeAlpha(), { quality: 80, alphaQuality: 90 });
  await save('normal', sharp(normal, r3), { quality: 78 });
  await save('arm', sharp(arm, r3).resize(A.W / 2, A.H / 2, { kernel: 'cubic' }), { quality: 78 });
}
// fills unused texels from their used neighbours, so mipmaps and slightly moved seams never show the background
function spread(tile, solid, s, passes) {
  const bufs = [[tile.color, 4, 3], [tile.normal, 3, 3], [tile.arm, 3, 3]], stamp = new Uint8Array(s * s), around = (i, f) => { const x = i % s, y = (i - x) / s; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < s && Y < s) f(Y * s + X); } };
  let front = []; for (let i = 0; i < s * s; i++) if (!solid[i]) { let n = 0; around(i, j => { n += solid[j]; }); if (n) { front.push(i); stamp[i] = 1; } }
  for (let pass = 0; pass < passes && front.length; pass++) {
    for (const i of front) for (const [b, st, ch] of bufs) { const v = [0, 0, 0]; let n = 0; around(i, j => { if (solid[j]) { n++; for (let k = 0; k < ch; k++) v[k] += b[j * st + k]; } }); for (let k = 0; k < ch; k++) b[i * st + k] = v[k] / n; }
    for (const i of front) solid[i] = 1;
    const next = []; for (const i of front) around(i, j => { if (!solid[j] && !stamp[j]) { stamp[j] = 1; next.push(j); } }); front = next;
  }
}
function coverage(soups, s) {
  const m = new Uint8Array(s * s);
  for (const g of soups) for (let t = 0; t < g.idx.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map(k => at2(g.uv, g.idx[t + k]).map(v => v * s)), A = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (Math.abs(A) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(s - 1, Math.ceil(Math.max(a[0], b[0], c[0]))), y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(s - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const px = x + 0.5, py = y + 0.5, u = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / A, v = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / A; if (u >= -0.001 && v >= -0.001 && u + v <= 1.001) m[y * s + x] = 1; }
  }
  return m;
}

if (!ONLY.length) {
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'geometry.bin'), geo);
  for (const A of atlases) await writeAtlas(A);
  fs.writeFileSync(path.join(OUT, 'textures.js'), `// GENERATED by tools/bake-props.mjs. Atlas id -> [colour, normal, AO + roughness + metalness].\n${atlases.flatMap(A => ['color', 'normal', 'arm'].map(k => `import ${A.id}_${k} from './${A.id}_${k}.webp';`)).join('\n')}\nexport default {\n${atlases.map(A => `  ${A.id}: [${A.id}_color, ${A.id}_normal, ${A.id}_arm]`).join(',\n')}\n};\n`);
  const infoJs = (`// GENERATED by tools/bake-props.mjs. Plain data, safe to import from Node.
// size = [x, y, z] in inches, mount = where the origin sits: floor (bottom centre), wall (back centre, faces +Z), ceiling (top centre).
// solid = collision box worth using when it is smaller than the prop (pot, trunk, pole), centred on the origin, standing on the floor.
// mesh / leaves = where the quantised geometry lives in assets/props/geometry.bin (see tools/props-geometry.mjs).
export const PROP_INFO = {\n${Object.entries(info).map(([k, v]) => `  ${k}: ${JSON.stringify(v)}`).join(',\n')}\n};
export const PROP_ATLASES = ${JSON.stringify(atlases.map(A => ({ id: A.id, size: [A.W, A.H], foliage: !!A.tiles[0].foliage })))};
export const PROP_NAMES = Object.keys(PROP_INFO);
`);
  const models = JSON.parse(fs.readFileSync(path.join(SRC, '../meta/models.json'), 'utf8'));
  fs.writeFileSync(path.join(OUT, 'SOURCE.txt'), `All props come from Poly Haven (https://polyhaven.com) and are CC0 / public domain.
Converted by tools/bake-props.mjs: simplified, scaled to inches, textures packed into shared atlases.

${[...credits].map(id => `${id.padEnd(28)} https://polyhaven.com/a/${id.padEnd(28)} by ${Object.keys(models[id]?.authors || {}).join(', ')}`).join('\n')}
`);
  // swap: other builds may be reading the folder, so keep the gap to a few milliseconds
  fs.mkdirSync(FINAL, { recursive: true });
  for (const n of fs.readdirSync(OUT)) fs.copyFileSync(path.join(OUT, n), path.join(FINAL, n));
  fs.writeFileSync(path.join(root, 'src/art/props-info.js'), infoJs);
  for (const n of fs.readdirSync(FINAL)) if (!fs.existsSync(path.join(OUT, n))) fs.rmSync(path.join(FINAL, n));
}
const sizes = fs.readdirSync(FINAL).map(f => [f, fs.statSync(path.join(FINAL, f)).size]);
for (const [f, s] of sizes) console.log(`${f.padEnd(24)} ${(s / 1024).toFixed(0)} KB`);
console.log(`total ${(sizes.reduce((s, [, v]) => s + v, 0) / 1048576).toFixed(2)} MB, ${out.length} props, ${Object.values(info).reduce((s, p) => s + p.tris, 0)} tris, geometry ${(geo.length / 1024).toFixed(0)} KB`);
process.exit(0);
