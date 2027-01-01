// Skeleton of the soldiers in its bind pose. Shared by the offline baker (tools/bake-soldier.mjs) and the game.
// 1 unit = 1 inch, facing -Z, feet on y = 0. Every bone has an identity rotation in the bind pose, so a bone's world
// rotation is directly "the rotation away from the bind pose". Arms are bent forward and away from the body so the
// torso, arms and hands never touch while baking, and so the real poses stay close to the baked one.
// IMPORTANT: if anything in here changes, run tools/bake-soldier.mjs again.

const centre = [
  ['pelvis', '', 0, 38, 0.8],
  ['spine1', 'pelvis', 0, 42, 1.2],
  ['spine2', 'spine1', 0, 46.8, 1.2],
  ['chest', 'spine2', 0, 52.2, 1.0],
  ['neck', 'chest', 0, 60.8, 0.8],
  ['head', 'neck', 0, 64.8, 0.2]
];
const sided = [ // right side (+X); the left side is mirrored
  ['clav', 'chest', 1.2, 59.3, 0.2],
  ['arm', 'clav', 7.5, 58.3, 0.6],
  ['fore', 'arm', 13.35, 49.87, -5.02],
  ['twist', 'fore', 13.35, 49.87, -5.02],
  ['hand', 'twist', 13.76, 48.43, -15.21],
  ['fing', 'hand', 13.7, 47.95, -18.9],
  ['thigh', 'pelvis', 3.8, 37, 0.5],
  ['shin', 'thigh', 4.5, 19.65, -0.3],
  ['foot', 'shin', 4.8, 3.5, 1.1],
  ['toe', 'foot', 5.1, 1.3, -4.4]
];

const rows = [...centre];
for (const s of ['L', 'R']) {
  for (const [n, p, x, y, z] of sided) {
    rows.push([n + s, sided.some(r => r[0] === p) ? p + s : p, s === 'L' ? -x : x, y, z]);
  }
}

export const NAMES = rows.map(r => r[0]);
export const NB = rows.length;                                            // 26
export const B = Object.fromEntries(NAMES.map((n, i) => [n, i]));         // name -> index
export const PARENT = rows.map(r => (r[1] ? NAMES.indexOf(r[1]) : -1));
export const BIND = new Float64Array(NB * 3);
rows.forEach((r, i) => { BIND[i * 3] = r[2]; BIND[i * 3 + 1] = r[3]; BIND[i * 3 + 2] = r[4]; });
export const bind = name => { const i = B[name] * 3; return [BIND[i], BIND[i + 1], BIND[i + 2]]; };

export const HEAD_C = [0, 68.0, -0.9];          // centre of the head (bind), used for the hitbox and for the ragdoll
// Centre of whatever the hand is wrapped around, in the bind pose. The grip axis points towards the thumb side.
export const GRIP_R = [12.55, 48.05, -18.15], GRIP_R_AXIS = [0, 0.9397, -0.342];
export const GRIP_L = [-12.2, 48.0, -18.2], GRIP_L_AXIS = [0, 0.8, -0.6];
