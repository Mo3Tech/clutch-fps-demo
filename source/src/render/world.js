// Builds the static map meshes: world faces by material (lightmapped), then scenery and props (vertex-lit).
import * as THREE from 'three';
import { SURF } from '../sim/surfaces.js';
import { packFaces, chartUV, PROBE_N } from '../sim/atlas.js';
import { placeProp } from '../sim/place.js';
import { staticLight, makeProbeTexture, shared } from './lighting.js';
import { loadProps } from '../art/props.js';
import TEX from './texture-files.js';
import lightmapFile from '../../assets/level/lightmap.webp';
import bakedFile from '../../assets/level/baked.bin';

const bitmap = bytes => createImageBitmap(new Blob([bytes], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
export async function inflate(bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); }
async function texture(bytes, srgb, aniso) {
  const t = new THREE.Texture(await bitmap(bytes)); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.needsUpdate = true; return t;
}

export async function buildWorld(map, { anisotropy = 8 } = {}, progress = () => {}) {
  const L = map.level, group = new THREE.Group(), tex = {}, used = new Set([...L.faces.map(f => f.mat), ...map.meshes.map(m => m.mat), 'stone_rough', 'plaster_worn']);
  await Promise.all([...used].filter(m => TEX[m]).map(async m => { const [c, n] = TEX[m]; tex[m] = { map: await texture(c, true, anisotropy), nr: await texture(n, false, anisotropy) }; progress(); }));
  const lm = new THREE.Texture(await bitmap(lightmapFile)); lm.flipY = false; lm.minFilter = lm.magFilter = THREE.LinearFilter; lm.generateMipmaps = false; lm.channel = 1; lm.needsUpdate = true;
  const raw = await inflate(bakedFile), head = new Uint32Array(raw.buffer.slice(0, 28)), [, W, H, nV, nP, nF, nProps] = head, cols = new Float32Array(raw.buffer.slice(28, 28 + PROBE_N * PROBE_N * 4)), o1 = 28 + PROBE_N * PROBE_N * 4;
  if (nF !== L.faces.length || nProps !== map.props.length) console.warn('The map changed after the last light bake. Run tools/bake-level.mjs again.');
  shared.probeTex.value = makeProbeTexture(cols, raw.subarray(o1, o1 + nP)); const vlight = raw.subarray(o1 + nP);

  // ---------- lightmapped faces ----------
  const atlas = packFaces(L.faces), byMat = new Map(), uvL = [0, 0];
  L.faces.forEach((f, i) => { (byMat.get(f.mat) || byMat.set(f.mat, []).get(f.mat)).push(i); });
  const soft = new Set(['floor_dirt', 'floor_sand', 'plaster_beige', 'plaster_clay', 'plaster_plain', 'plaster_white']), layered = new Set(['plaster_beige', 'plaster_clay', 'plaster_plain']);
  for (const [name, list] of byMat) {
    const s = SURF[name], pos = [], nor = [], uv = [], uv1 = [], base = [], idx = [];
    for (const i of list) {
      if (L.faces[i].brush?.ghost) continue;
      const f = L.faces[i], c = atlas.charts[i], v0 = pos.length / 3, local = f.own && c.du < 100 && c.dv < 120, turn = local && name.startsWith('wood') && c.dv > c.du * 1.4, ox = local ? (i * 0.377) % 1 : 0, oy = local ? (i * 0.713) % 1 : 0;
      for (const p of f.v) {
        pos.push(p[0], p[1], p[2]); nor.push(...f.n); base.push(f.base);
        const u = p[0] * c.U[0] + p[1] * c.U[1] + p[2] * c.U[2], v = p[0] * c.V[0] + p[1] * c.V[1] + p[2] * c.V[2];
        if (local) { const a = (u - c.u0) / s.size + ox, b = (v - c.v0) / s.size + oy; uv.push(turn ? b : a, turn ? a : b); } else uv.push(u / s.size, v / s.size);
        chartUV(c, p, uvL); uv1.push(uvL[0] / W, uvL[1] / H);
      }
      for (let k = 1; k + 1 < f.v.length; k++) idx.push(v0, v0 + k, v0 + k + 1);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2)); g.setAttribute('aBase', new THREE.Float32BufferAttribute(base, 1)); g.setIndex(idx);
    const t = tex[name], m = new THREE.MeshStandardMaterial({ color: s.plain ? new THREE.Color(...s.plain) : 0xffffff, map: t ? t.map : null, normalMap: t ? t.nr : null, lightMap: lm, roughness: s.rough || 1, metalness: s.metal || 0 });
    const l2 = layered.has(name) ? (name === 'plaster_clay' ? 'stone_warm' : 'stone_rough') : null;
    staticLight(m, 'lightmap', { gain: t ? s.gain : [1, 1, 1], nr: !!t, soft: soft.has(name), grime: !name.startsWith('floor') && name !== 'glass', layer2: l2 && t ? { ...tex[l2], gain: SURF[l2].gain, scale: s.size / SURF[l2].size } : null });
    if (!t) m.onBeforeCompile = fixNoMap(m.onBeforeCompile);
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = mesh.receiveShadow = true; mesh.name = name; mesh.matrixAutoUpdate = false; group.add(mesh);
  }

  // ---------- generated scenery ----------
  let at = 0; const gen = new Map();
  for (const m of map.meshes) { const n = m.p.length / 3, k = m.mat + (m.sway ? '~' : ''); (gen.get(k) || gen.set(k, []).get(k)).push({ m, light: vlight.subarray(at * 3, (at + n) * 3) }); at += n; }
  for (const [k, list] of gen) {
    const name = k.replace('~', ''), s = SURF[name], t = tex[name], g = merge(list.map(({ m, light }) => ({ p: m.p, n: m.n, uv: m.uv, i: m.i, light, tint: m.tint || [1, 1, 1] })));
    const mat = new THREE.MeshStandardMaterial({ color: s.plain ? new THREE.Color(...s.plain) : 0xffffff, map: t ? t.map : null, normalMap: t ? t.nr : null, roughness: s.rough || 1, side: list[0].m.double ? THREE.DoubleSide : THREE.FrontSide });
    staticLight(mat, 'vertex', { gain: t ? s.gain : [1, 1, 1], nr: !!t, tint: true, cloth: name === 'cloth' || name === 'palm', sway: k.endsWith('~') });
    if (!t) mat.onBeforeCompile = fixNoMap(mat.onBeforeCompile);
    const mesh = new THREE.Mesh(g, mat); mesh.castShadow = mesh.receiveShadow = true; mesh.name = k; group.add(mesh);
  }

  // ---------- props, merged per material and 1024-unit block so off-screen ones are skipped ----------
  const pack = await loadProps({ anisotropy }), blocks = new Map(), lampGlow = [];
  for (const q of map.props) {
    const d = pack[q.name]; if (!d) continue;
    const parts = [d, d.foliage].filter(Boolean), sizes = parts.map(x => x.geometry.attributes.position.count), all = new Float32Array(sizes.reduce((a, b) => a + b, 0) * 3), alln = new Float32Array(all.length); let v = 0;
    for (const x of parts) { all.set(x.geometry.attributes.position.array, v); alln.set(x.geometry.attributes.normal.array, v); v += x.geometry.attributes.position.array.length; }
    const r = placeProp(q, all, alln); v = 0;
    parts.forEach((x, i) => { const n = sizes[i], key = x.material.name + '|' + (q.x >> 10) + '|' + (q.z >> 10); if (!q.ghost) (blocks.get(key) || blocks.set(key, { mat: x.material, list: [] }).get(key)).list.push({ p: r.p.subarray(v * 3, (v + n) * 3), n: r.n.subarray(v * 3, (v + n) * 3), uv: x.geometry.attributes.uv.array, i: x.geometry.index.array, tint: PROP_TINT[q.name] || [1, 1, 1], light: vlight.subarray((at + v) * 3, (at + v + n) * 3) }); v += n; });
    at += v;
  }
  if (at !== nV) console.warn(`vertex light mismatch: baked ${nV}, built ${at}`);
  const mats = new Map();
  for (const { mat, list } of blocks.values()) {
    if (!mats.has(mat)) { const m = mat.clone(); m.aoMap = null; staticLight(m, 'vertex', { cloth: mat.side === THREE.DoubleSide, tint: true }); mats.set(mat, m); }
    const mesh = new THREE.Mesh(merge(list), mats.get(mat)); mesh.castShadow = mesh.receiveShadow = true; group.add(mesh);
  }
  // glowing bulbs for the lamps
  for (const l of map.lights) { const b = new THREE.Mesh(bulb, bulbMat); b.position.set(l.x, l.y - 2, l.z); b.scale.setScalar(3.6); group.add(b); lampGlow.push(b); }
  group.updateMatrixWorld(true);
  return { group, tex, pack };
}
const PROP_TINT = { covered_car: [4.6, 3.7, 2.7], exterior_aircon_unit: [1.5, 1.45, 1.35] };
const bulb = new THREE.SphereGeometry(1, 10, 8), bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 8.6, 4.2) });

// The map_fragment patch samples `map`; plain materials have none.
function fixNoMap(prev) { return (s, r) => { prev(s, r); s.fragmentShader = s.fragmentShader.replace(/diffuseColor\.rgb = mix\( diffuseColor\.rgb, texture2D\( map[^;]*;/, ''); }; }

function merge(list) {
  const nv = list.reduce((a, l) => a + l.p.length / 3, 0), ni = list.reduce((a, l) => a + l.i.length, 0), p = new Float32Array(nv * 3), n = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), lt = new Uint8Array(nv * 3), idx = new Uint32Array(ni), tint = list[0].tint ? new Float32Array(nv * 3) : null; let v = 0, k = 0;
  for (const l of list) { const c = l.p.length / 3; p.set(l.p, v * 3); n.set(l.n, v * 3); uv.set(l.uv, v * 2); lt.set(l.light, v * 3); if (tint) for (let i = 0; i < c; i++) tint.set(l.tint, (v + i) * 3); for (let i = 0; i < l.i.length; i++) idx[k++] = l.i[i] + v; v += c; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aLight', new THREE.BufferAttribute(lt, 3, true)); if (tint) g.setAttribute('aTint', new THREE.BufferAttribute(tint, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere(); return g;
}
