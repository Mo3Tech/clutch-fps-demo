// Gloved first-person hands: one skinned mesh per hand, pose library and a grasp solver that closes every finger on the
// real weapon geometry (using the occupancy grid left over from the ambient occlusion bake).
import * as THREE from 'three';
import { patchMaterial, inject } from '../render/patch.js';
import { clothTexture, AO_FRAG } from './weapon-material.js';
import { buildHandGeometry, boneQuat, forward, newChain, FINGERS, THUMB, REST, WRIST, BASE } from './weapon-handmesh.js';
import { weaponData } from './weapons.js';

const D = Math.PI / 180;
// ---------------------------------------------------------------- material
const FRAG = /* glsl */`
uniform sampler2D tCloth; varying vec3 vRest; varying vec3 vRestN; varying vec4 vTint; varying vec4 vSurf; float wAO, hKind;
float hTex(vec2 uv) { if (hKind == 1.0) return texture2D(tCloth, uv * 0.42).g * 0.02; if (hKind == 2.0) return texture2D(tCloth, uv * 0.6).a * 0.004; if (hKind == 3.0) return texture2D(tCloth, uv * 0.5).a * 0.004; return texture2D(tCloth, uv * 0.36).r * 0.014; }
float hHeight(vec3 p, vec3 w) { return hTex(p.zy) * w.x + hTex(p.zx + 0.37) * w.y + hTex(p.xy + 0.71) * w.z; }
`;
function gloveMaterial(name) {
  const m = new THREE.MeshStandardMaterial({ name, color: 0xffffff, roughness: 0.7, metalness: 0 });
  return patchMaterial(m, 'glove-surface', s => {
    s.uniforms.tCloth = { value: clothTexture };
    s.vertexShader = 'attribute vec4 aTint; attribute vec4 aSurf; varying vec3 vRest; varying vec3 vRestN; varying vec4 vTint; varying vec4 vSurf;\n' + inject(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vRestN = normal; vTint = aTint; vSurf = aSurf;');
    let f = s.fragmentShader;
    f = inject(f, '#include <common>', '#include <common>\n' + FRAG);
    f = inject(f, '#include <color_fragment>', /* glsl */`#include <color_fragment>
      // MSAA extrapolates varyings at triangle edges: clamp them, pow() of a negative colour is NaN and sparkles
      hKind = floor(vSurf.w * 8.0 + 0.5); wAO = saturate(vTint.a); vec3 hW = pow(abs(normalize(vRestN)), vec3(4.0)); hW /= hW.x + hW.y + hW.z;
      vec3 hCol = pow(max(vTint.rgb, 0.0), vec3(2.2)); float hS = texture2D(tCloth, vRest.zy * 0.11).b, hG = texture2D(tCloth, vRest.zy * 0.05 + 0.2).r; float hH0 = hHeight(vRest, hW);
      hCol *= hKind == 1.0 ? 0.55 + hH0 * 46.0 : hKind == 0.0 ? 0.72 + hH0 * 40.0 : 1.0; float hN = texture2D(tCloth, vRest.yz * 0.16 + vRest.x * 0.05).a; if (hKind == 2.0) hCol *= 0.93 + hN * 0.14; else hCol *= 0.85 + hG * 0.3; if (hKind == 0.0) hCol += hS * 0.012;
      diffuseColor.rgb = hCol;`);
    f = inject(f, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(vSurf.x + (hG - 0.5) * 0.16, 0.2, 1.0);');
    f = inject(f, '#include <normal_fragment_maps>', /* glsl */`#include <normal_fragment_maps>
      { vec3 px = dFdx(vRest), py = dFdy(vRest); vec2 dh = vec2(hHeight(vRest + px, hW) - hH0, hHeight(vRest + py, hW) - hH0);
        vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1) * faceDirection;
        normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2)); }`);
    f = inject(f, '#include <aomap_fragment>', '#include <aomap_fragment>\n' + AO_FRAG);
    s.fragmentShader = f;
  });
}
const mats = {};
export const handMaterial = team => mats[team] ||= gloveMaterial('glove-' + team);

// ---------------------------------------------------------------- hand object
const geos = {};
export class Hand {
  constructor(team, left) {
    this.left = left; this.s = left ? -1 : 1; this.pose = Float32Array.from(REST); this.group = new THREE.Group(); this.group.name = left ? 'hand-left' : 'hand-right';
    const bones = this.bones = Array.from({ length: 17 }, () => new THREE.Bone()), s = this.s; this.group.add(bones[0]); bones[0].add(bones[16]); bones[16].position.set(WRIST[0] * s, WRIST[1], WRIST[2]);
    for (let i = 0; i < 5; i++) { const f = i < 4 ? FINGERS[i] : THUMB, b = 1 + i * 3; bones[0].add(bones[b]); bones[b].add(bones[b + 1]); bones[b + 1].add(bones[b + 2]); bones[b].position.set(f.j[0] * s, f.j[1], f.j[2]); bones[b + 1].position.set(0, 0, -f.L[0]); bones[b + 2].position.set(0, 0, -f.L[1]); }
    this.apply(); this.group.updateMatrixWorld(true);
    const key = team + (left ? 'L' : 'R'); this.mesh = new THREE.SkinnedMesh(geos[key] ||= buildHandGeometry(team, left), handMaterial(team)); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.group.add(this.mesh); this.mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  }
  // pose (radians) -> bones
  apply() {
    for (let i = 0; i < 5; i++) for (let b = 0; b < 3; b++) { const q = this.bones[1 + i * 3 + b].quaternion; boneQuat(q, this.pose, i, b); if (this.left) q.set(q.x, -q.y, -q.z, q.w); }
  }
  setPose(p) { this.pose.set(p); this.apply(); }
  // aims the forearm at a point given in the space of this.group's parent
  aimArm(elbow) { aimQ(this, elbow); }
}
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), zAxis = new THREE.Vector3(0, 0, 1), q1 = new THREE.Quaternion();
function aimQ(h, elbow) {
  v1.copy(elbow).sub(h.group.position).applyQuaternion(q1.copy(h.group.quaternion).invert()).sub(h.bones[16].position).normalize();
  if (v1.z < 0.25) { v1.z = 0.25; v1.normalize(); }                            // wrists only bend so far
  h.bones[16].quaternion.setFromUnitVectors(zAxis, v1);
}

// ---------------------------------------------------------------- placements. All in "right hand" space; left hand targets are mirrored.
// A placement is { pos, quat, pose } relative to the weapon. Euler order YXZ: yaw, pitch, roll.
const Q = (yaw, pitch, roll) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * D, yaw * D, roll * D, 'YXZ'));
const FLAT = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0)));   // palm up, thumb side forward, fingers to -X
const seat = (quat, local, world) => new THREE.Vector3(...world).sub(new THREE.Vector3(...local).applyQuaternion(quat));

// solid test against the weapon (mirrored for the left hand) plus optional capsules of the other hand
function makeSolid(grid, mirror, capsules, skip) {
  const { o, d, occ, cell } = grid;
  return (x, y, z) => {
    if (capsules) for (const c of capsules) { const px = x - c[0], py = y - c[1], pz = z - c[2], t = Math.max(0, Math.min(1, (px * c[3] + py * c[4] + pz * c[5]) * c[7])), a = px - c[3] * t, b = py - c[4] * t, e = pz - c[5] * t; if (a * a + b * b + e * e < c[6] * c[6]) return true; }
    if (skip && skip(x, y, z)) return false;
    const X = Math.floor(((mirror ? -x : x) - o[0]) / cell), Y = Math.floor((y - o[1]) / cell), Z = Math.floor((z - o[2]) / cell); return X >= 0 && Y >= 0 && Z >= 0 && X < d[0] && Y < d[1] && Z < d[2] && occ[(Z * d[1] + Y) * d[0] + X] === 1;
  };
}
const tmp = new THREE.Vector3(), tq = new THREE.Quaternion();
// closes the listed fingers until they touch. lim = flex at s = 1 for [mcp, pip, dip]
function close(pl, solid, fingers, { from = 0, lim = [88, 100, 62], thumb = [34, 40, 46], inset = 0.1 } = {}) {
  const ch = newChain(), R = pl.quat, T = pl.pos, touch = (i, b) => {
    const f = i < 4 ? FINGERS[i] : THUMB, c = ch[i], ra = f.r[b], rb = f.r[b + 1];
    // palm-side direction of this bone in hand space
    tq.copy(BASE[i]); { const p = pl.pose, o = i * 4; let a = p[o]; for (let k = 1; k <= b; k++) a += p[o + k]; tq.multiply(q1.set(Math.sin(p[o + 3] / 2), 0, 0, Math.cos(p[o + 3] / 2))).multiply(q1.set(0, Math.sin(a / 2), 0, Math.cos(a / 2))); }
    for (let k = 0; k <= 5; k++) { const t = (k + 0.5) / 6, r = ra + (rb - ra) * t - inset + 0.045; for (const s of [-0.5, 0, 0.5]) { tmp.set(-Math.cos(s) * r, Math.sin(s) * r, 0).applyQuaternion(tq); tmp.x += c[b * 3] + (c[b * 3 + 3] - c[b * 3]) * t; tmp.y += c[b * 3 + 1] + (c[b * 3 + 4] - c[b * 3 + 1]) * t; tmp.z += c[b * 3 + 2] + (c[b * 3 + 5] - c[b * 3 + 2]) * t; tmp.applyQuaternion(R).add(T); if (solid(tmp.x, tmp.y, tmp.z)) return true; } }
    if (b === 2) { tmp.set(c[9], c[10], c[11]); const q = tmp.clone(), dir = new THREE.Vector3(0, 0, -(rb - inset + 0.04)).applyQuaternion(tq); q.add(dir).applyQuaternion(R).add(T); if (solid(q.x, q.y, q.z)) return true; }
    return false;
  };
  for (const i of fingers) {
    const o = i * 4, L = (i < 4 ? lim : thumb).map(v => v * D), stop = [false, false, false], start = i < 4 ? from : 0, N = 46;
    for (let b = 0; b < 3; b++) pl.pose[o + b] = L[b] * start * (i < 4 ? 1 : 1) + (i < 4 ? 0 : -0.25 * (b === 0));
    for (let n = 1; n <= N && !(stop[0] && stop[1] && stop[2]); n++) {
      const s = start + (1 - start) * n / N, old = [pl.pose[o], pl.pose[o + 1], pl.pose[o + 2]];
      for (let b = 0; b < 3; b++) if (!stop[b]) pl.pose[o + b] = i < 4 ? L[b] * s : (b === 0 ? -0.25 + (L[0] + 0.25) * s : L[b] * s);
      forward(pl.pose, ch, i);
      for (let b = 2; b >= 0; b--) if (!stop[b] && touch(i, b)) { for (let k = 0; k <= b; k++) { if (!stop[k]) pl.pose[o + k] = old[k]; stop[k] = true; } forward(pl.pose, ch, i); break; }
    }
  }
  return pl;
}
// index finger on the trigger: coordinate descent on joint angles
function reach(pl, i, goals, guess) {
  const ch = newChain(), o = i * 4; pl.pose.set(guess, o); const cost = () => { forward(pl.pose, ch, i); let e = 0; for (const [k, p, w] of goals) { tmp.set(ch[i][k * 3], ch[i][k * 3 + 1], ch[i][k * 3 + 2]).applyQuaternion(pl.quat).add(pl.pos); e += w * ((tmp.x - p[0]) ** 2 + (tmp.y - p[1]) ** 2 + (tmp.z - p[2]) ** 2); } for (let b = 0; b < 4; b++) e += 0.004 * (pl.pose[o + b] - guess[b]) ** 2; return e; };
  let best = cost(); const lo = i < 4 ? [-0.3, 0, 0, -0.35] : [-0.5, -0.1, -0.1, -0.7], hi = i < 4 ? [1.5, 1.8, 1.2, 0.35] : [1.3, 1.1, 1.3, 0.7];
  for (let step = 0.2; step > 0.004; step *= 0.6) for (let it = 0; it < 6; it++) for (let b = 0; b < 4; b++) for (const s of [step, -step]) { const old = pl.pose[o + b]; pl.pose[o + b] = Math.max(lo[b], Math.min(hi[b], old + s)); const c = cost(); if (c < best) best = c; else pl.pose[o + b] = old; }
  return pl;
}
const mk = (quat, pos, pose = REST) => ({ quat, pos, pose: Float32Array.from(pose) });
const capsulesOf = (pl, mirror) => { const ch = forward(pl.pose, newChain()), out = [], a = new THREE.Vector3(), b = new THREE.Vector3(); for (let i = 0; i < 5; i++) for (let k = 0; k < 3; k++) { const c = ch[i], f = i < 4 ? FINGERS[i] : THUMB; a.set(c[k * 3], c[k * 3 + 1], c[k * 3 + 2]).applyQuaternion(pl.quat).add(pl.pos); b.set(c[k * 3 + 3], c[k * 3 + 4], c[k * 3 + 5]).applyQuaternion(pl.quat).add(pl.pos); if (mirror) { a.x *= -1; b.x *= -1; } b.sub(a); out.push([a.x, a.y, a.z, b.x, b.y, b.z, f.r[k], 1 / b.lengthSq()]); } return out; };
const mirrored = pl => ({ pos: new THREE.Vector3(-pl.pos.x, pl.pos.y, pl.pos.z), quat: new THREE.Quaternion(pl.quat.x, -pl.quat.y, -pl.quat.z, pl.quat.w), pose: pl.pose });

// Every placement a weapon needs: { right, left, mag, open, ... }. right is in weapon space, left ones are real (already mirrored) weapon space.
const PISTOLS = new Set(['glock', 'usp', 'p250', 'deagle']);
const graspCache = {};
export function grasps(id) {
  if (graspCache[id]) return graspCache[id];
  const d = weaponData(id, 'view'), i = d.info, grid = d.grid, out = {}, solid = makeSolid(grid, false), solidM = makeSolid(grid, true);
  // ---- right hand
  if (i.hold === 'knife') { const q = Q(-8, -78, 0); out.right = close(mk(q, seat(q, [-0.95, 0.05, -2.95], [0, 0, 0])), solid, [0, 1, 2, 3, 4], { from: 0.2, thumb: [40, 42, 40] }); }
  else if (i.hold === 'nade') { const q = Q(-24, -6, 0), r = i.r; out.right = close(mk(q, seat(q, [-0.5 - r * 0.98, 0.05, -2.9], [0, -0.1, 0])), solid, [0, 1, 2, 3, 4], { from: 0.1, thumb: [30, 30, 30] }); }
  else if (i.hold === 'c4') { const q = Q(0, 0, 0).premultiply(new THREE.Quaternion()).copy(FLAT).premultiply(Q(40, 12, -38)); out.right = close(mk(q, seat(q, [-0.5, 0.2, -3.0], [4.35, -0.7, 0.9])), solid, [0, 1, 2, 3, 4], { from: 0.05 }); }
  else {
    const q = Q(-25, -17, 0), pl = mk(q, seat(q, [0.2, 0.44, -3.8], [1.08, -1.1, -0.46]));
    close(pl, makeSolid(grid, false, null, (x, y, z) => (y > -0.95 && z < -1.3) || z < -2.9), [1, 2, 3], { from: 0.3 });
    const th = PISTOLS.has(id) ? [[3, [-0.92, 0.12, -2.75], 1], [2, [-1.02, 0.1, -2.0], 0.8], [1, [-0.9, 0.1, -0.75], 0.25]] : [[3, [-0.82, -0.72, -2.2], 1], [2, [-1.04, -0.38, -1.55], 0.8], [1, [-0.95, -0.05, -0.35], 0.25]];
    reach(pl, 4, th, [0.5, 0.35, 0.35, 0]);
    const tz = d.meshes.trigger ? -(d.meshes.trigger.pivot[0] + 0.3) : -2.7, ty = d.meshes.trigger ? d.meshes.trigger.pivot[1] - 0.66 : 0;
    reach(pl, 0, [[3, [-0.1, ty, tz - 0.2], 1], [2, [0.5, ty + 0.03, tz - 0.16], 0.7]], [0.25, 0.7, 0.35, 0]); out.right = pl;
    const free = mk(q, pl.pos.clone(), pl.pose); reach(free, 0, [[3, [0.95, 0.75, -4.55], 1], [2, [0.98, 0.66, -3.9], 0.5]], [0.05, 0.1, 0.1, 0.1]); out.ready = free;        // finger off the trigger
  }
  // ---- left hand, solved in mirrored space
  const L = i.left;
  if (L) {
    const [f, u] = L.at;
    if (L.kind === 'pistol') {
      const q = Q(6, -24, -8), caps = capsulesOf(out.right, true), pl = mk(q, seat(q, [0.2, 0.44, -3.8], [1.5, -1.5, -1.9]));
      close(pl, makeSolid(grid, true, caps), [0, 1, 2, 3], { from: 0.2, inset: 0.06 }); reach(pl, 4, [[3, [0.86, 0.32, -3.5], 1], [2, [1.0, 0.26, -2.75], 0.7]], [0.2, 0.15, 0.2, 0]); out.left = mirrored(pl);
    } else if (L.kind === 'vertical') { const q = Q(-17, -8, 0), pl = mk(q, seat(q, [0.2, 0.44, -3.8], [1.0, -1.1, -f - 0.3])); close(pl, solidM, [0, 1, 2, 3, 4], { from: 0.2, thumb: [40, 34, 34] }); out.left = mirrored(pl); }
    else { const q = FLAT.clone().premultiply(Q(-32, 0, L.kind === 'pump' ? -20 : -24)), pl = mk(q, seat(q, [-0.52, 0.15, -2.85], [L.w * 0.12, u - 0.02, -f])); close(pl, solidM, [0, 1, 2, 3, 4], { from: 0.05, thumb: [30, 26, 24] }); out.left = mirrored(pl); }
  }
  if (i.mag) {
    const { at: [f, u], tilt, w, d: dep } = i.mag, q = Q(-20, -12 + tilt, 0), pl = mk(q, seat(q, [0.2, 0.44, -3.8], [w / 2 + 0.44, u, -f - dep * 0.2])), onlyMag = weaponData(id, 'view');
    close(pl, makeSolid(onlyMag.grid, true), [0, 1, 2, 3, 4], { from: 0.15, thumb: [36, 30, 30] }); out.mag = mirrored(pl);
  }
  { const q = Q(-10, 10, 0); out.open = mirrored(mk(q, new THREE.Vector3(1, -2, 0), [0.1, 0.2, 0.12, 0.05, 0.12, 0.22, 0.14, 0, 0.16, 0.26, 0.16, -0.03, 0.2, 0.3, 0.18, -0.08, -0.2, 0.05, 0.1, 0])); }
  if (i.hold === 'c4') { const q = FLAT.clone().premultiply(Q(40, 12, -38)); out.left = mirrored(close(mk(q, seat(q, [-0.5, 0.2, -3.0], [4.35, -0.7, 0.9])), solidM, [0, 1, 2, 3, 4], { from: 0.05 })); }
  if (i.hold === 'nade' && 0) { const q = Q(-30, 20, -20), pl = mk(q, new THREE.Vector3(2.6, 0.4, 2.4), [0.9, 1.1, 0.5, 0, 1.3, 1.5, 0.8, 0, 1.4, 1.5, 0.8, 0, 1.4, 1.5, 0.8, 0, 0.5, 0.5, 0.5, 0]); out.left = mirrored(pl); }
  return graspCache[id] = out;
}

// ---------------------------------------------------------------- public helper from the task description
const POSES = {
  open: [0.1, 0.2, 0.12, 0.05, 0.12, 0.22, 0.14, 0, 0.16, 0.26, 0.16, -0.03, 0.2, 0.3, 0.18, -0.08, -0.2, 0.05, 0.1, 0],
  fist: [1.35, 1.6, 0.9, 0, 1.4, 1.6, 0.9, 0, 1.4, 1.6, 0.9, 0, 1.4, 1.6, 0.9, 0, 0.55, 0.5, 0.6, 0]
};
export function createHands(team) {
  const right = new Hand(team, false), left = new Hand(team, true), R = new THREE.Group(), L = new THREE.Group(); R.add(right.group); L.add(left.group);
  const put = (h, pl) => { h.group.position.copy(pl.pos); h.group.quaternion.copy(pl.quat); h.setPose(pl.pose); };
  put(right, grasps('ak47').right); right.aimArm(new THREE.Vector3(3, -7, 12));
  const ref = { forend: ['ak47', 'left'], pistol: ['glock', 'left'], pump: ['nova', 'left'], mag: ['ak47', 'mag'], vertical: ['mp9', 'left'] };
  // the left group sits at anchors.leftHand, so placements are re-based on that anchor
  const setLeftPose = name => {
    const r = ref[name]; if (!r) { left.group.position.set(-1, -1, 2); left.group.quaternion.identity(); left.setPose(POSES.open); } else { const i = weaponData(r[0]).info, a = (name === 'mag' ? i.mag : i.left).at, pl = grasps(r[0])[r[1]]; put(left, { ...pl, pos: pl.pos.clone().sub(new THREE.Vector3(0, a[1], -a[0])) }); }
    left.aimArm(new THREE.Vector3(-5, -9, 12));
  };
  setLeftPose('forend');
  return { right: R, left: L, setLeftPose, materials: [handMaterial(team)], rightHand: right, leftHand: left };
}
