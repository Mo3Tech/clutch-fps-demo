// Node reader for assets/props/geometry.bin (no three.js), e.g. for a lightmap baker.
//   import { readPropGeometry } from './props-geometry.mjs';
//   const { positions, normals, indices, uvs } = readPropGeometry('Barrel_01');
//   const leaves = readPropGeometry('potted_plant_01', { part: 'leaves' });      // null when the prop has no leaves
//   const both = readPropGeometry('potted_plant_01', { part: 'all' });           // opaque mesh followed by the leaves
// Vertex order and triangle order are identical to the BufferGeometry from src/art/props.js.
// Units are inches, in the prop's own space (origin as described by PROP_INFO[name].mount).
//
// File layout: one deflate-raw stream. Inflated, each mesh record m of src/art/props-info.js starts at byte m.at and holds
//   position x, y, z    per component: all low bytes, then all high bytes; zigzag deltas of uint16; value / 65535 * m.ext + m.min
//   normal x, y, z      per component: zigzag deltas of int8; normalise after reading
//   uv u, v             like position, value / 65535 (atlas space, v runs down as in glTF)
//   indices             low bytes, then high bytes of (highest vertex used so far - index)
import fs from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { decodeMesh } from '../src/art/props-decode.js';
import { PROP_INFO, PROP_NAMES } from '../src/art/props-info.js';

export { PROP_INFO, PROP_NAMES };
let bin;

export function readPropGeometry(name, { part = 'mesh' } = {}) {
  const info = PROP_INFO[name];
  if (!info) throw new Error(`unknown prop "${name}"`);
  bin ||= inflateRawSync(fs.readFileSync(new URL('../assets/props/geometry.bin', import.meta.url)));
  if (part !== 'all') return info[part] ? decodeMesh(bin, info[part]) : null;
  const list = [info.mesh, info.leaves].filter(Boolean).map(m => decodeMesh(bin, m));
  if (list.length === 1) return list[0];
  const nv = list.reduce((s, g) => s + g.positions.length / 3, 0), ni = list.reduce((s, g) => s + g.indices.length, 0);
  const o = { positions: new Float32Array(nv * 3), normals: new Float32Array(nv * 3), uvs: new Float32Array(nv * 2), indices: new Uint32Array(ni) };
  let v = 0, k = 0;
  for (const g of list) {
    o.positions.set(g.positions, v * 3); o.normals.set(g.normals, v * 3); o.uvs.set(g.uvs, v * 2);
    for (const i of g.indices) o.indices[k++] = i + v;
    v += g.positions.length / 3;
  }
  return o;
}
