// Source-style player movement: ground friction, acceleration, air strafing, step-up, crouch and crouch-jump.
import { Trace, PLAYER } from './level.js';

export const MOVE = { accel: 5.5, friction: 5.2, stop: 80, airAccel: 12, airCap: 30, gravity: 800, jump: 302, step: 18, walk: 0.52, duck: 0.34, stand: 72, crouch: 54 };
const t = new Trace(), planes = new Float64Array(15);
export const hullHeight = p => MOVE.stand - (MOVE.stand - MOVE.crouch) * p.duck;
export const eyeHeight = p => 64 - 18 * p.duck;

function sweep(L, p, h, dx, dy, dz) { return L.trace(t, p.x, p.y + h / 2, p.z, p.x + dx, p.y + h / 2 + dy, p.z + dz, 15.97, h / 2 - 0.02, 15.97, PLAYER); }

function slide(L, p, h, dt) {
  let left = dt, n = 0; const ox = p.vx, oy = p.vy, oz = p.vz;
  for (let bump = 0; bump < 4; bump++) {
    if (p.vx === 0 && p.vy === 0 && p.vz === 0) return;
    sweep(L, p, h, p.vx * left, p.vy * left, p.vz * left);
    if (t.allSolid) { p.vx = p.vy = p.vz = 0; return; }
    if (t.fraction > 0) { p.x = t.x; p.y = t.y - h / 2; p.z = t.z; }
    if (t.fraction >= 1) return;
    left *= 1 - t.fraction;
    planes[n * 3] = t.nx; planes[n * 3 + 1] = t.ny; planes[n * 3 + 2] = t.nz; n++;
    let i = 0;
    for (; i < n; i++) {
      clip(p, planes[i * 3], planes[i * 3 + 1], planes[i * 3 + 2]); let j = 0;
      for (; j < n; j++) if (j !== i && p.vx * planes[j * 3] + p.vy * planes[j * 3 + 1] + p.vz * planes[j * 3 + 2] < 0) break;
      if (j === n) break;
    }
    if (i === n) { // wedged between two planes: follow the crease
      if (n !== 2) { p.vx = p.vy = p.vz = 0; return; }
      const cx = planes[1] * planes[5] - planes[2] * planes[4], cy = planes[2] * planes[3] - planes[0] * planes[5], cz = planes[0] * planes[4] - planes[1] * planes[3], l = cx * cx + cy * cy + cz * cz || 1, d = (cx * ox + cy * oy + cz * oz) / l;
      p.vx = cx * d; p.vy = cy * d; p.vz = cz * d;
    }
    if (p.vx * ox + p.vy * oy + p.vz * oz <= 0) { p.vx = p.vy = p.vz = 0; return; }
  }
}
function clip(p, nx, ny, nz) { const b = (p.vx * nx + p.vy * ny + p.vz * nz) * 1.001; p.vx -= nx * b; p.vy -= ny * b; p.vz -= nz * b; }

// cmd: { f, s, jump, duck, walk }. Returns landing speed when the player just landed, otherwise 0.
export function movePlayer(L, p, cmd, dt, maxSpeed, frozen = false) {
  // ---------- crouch ----------
  const want = cmd.duck ? 1 : 0;
  if (want !== p.duck) {
    const old = p.duck; let d = want ? Math.min(1, old + dt * 6.5) : Math.max(0, old - dt * 6.5);
    if (d < old) { const h = MOVE.stand - 18 * d; L.trace(t, p.x, p.y + h / 2 + 0.1, p.z, p.x, p.y + h / 2 + 0.1, p.z, 15.9, h / 2 - 0.1, 15.9, PLAYER); if (t.startSolid) d = old; }
    if (!p.onGround) { const dy = (d - old) * 9; sweep(L, p, MOVE.stand - 18 * Math.max(d, old), 0, dy, 0); if (!t.startSolid) p.y = t.y - (MOVE.stand - 18 * Math.max(d, old)) / 2; }
    p.duck = d;
  }
  const h = hullHeight(p);
  p.walking = !!cmd.walk && !cmd.duck;
  let f = frozen ? 0 : cmd.f, s = frozen ? 0 : cmd.s; const l = Math.hypot(f, s); if (l > 1) { f /= l; s /= l; }
  const wish = maxSpeed * (p.duck > 0.5 ? MOVE.duck : p.walking ? MOVE.walk : 1) * Math.min(1, l) * (p.tag > 0 ? 1 - 0.55 * p.tag : 1);
  const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw), wl = Math.hypot(f, s) || 1, wx = (-sy * f + cy * s) / wl, wz = (-cy * f - sy * s) / wl;
  p.tag = Math.max(0, p.tag - dt * 2.2);

  if (cmd.jump && p.onGround && !p.jumpHeld && !frozen && p.duck < 0.9) { p.vy = MOVE.jump * (1 - 0.12 * p.tired); p.onGround = false; p.jumped = true; p.tired = 1; }
  p.jumpHeld = !!cmd.jump; if (p.onGround) p.tired = Math.max(0, p.tired - dt * 2.5);

  if (p.onGround) {
    const sp = Math.hypot(p.vx, p.vz);
    if (sp > 0.01) { const k = Math.max(0, sp - Math.max(sp, MOVE.stop) * MOVE.friction * dt) / sp; p.vx *= k; p.vz *= k; } else p.vx = p.vz = 0;
    if (l > 0) { const add = wish - (p.vx * wx + p.vz * wz); if (add > 0) { const a = Math.min(add, MOVE.accel * dt * Math.max(250, wish)); p.vx += wx * a; p.vz += wz * a; } }
    p.vy = 0;
  } else {
    if (l > 0) { const add = Math.min(MOVE.airCap, wish) - (p.vx * wx + p.vz * wz); if (add > 0) { const a = Math.min(add, MOVE.airAccel * dt * wish); p.vx += wx * a; p.vz += wz * a; } }
    p.vy -= MOVE.gravity * dt * 0.5;
  }

  // ---------- move, with step-up when on the ground ----------
  const fall = p.vy, x0 = p.x, y0 = p.y, z0 = p.z, vx0 = p.vx, vy0 = p.vy, vz0 = p.vz;
  slide(L, p, h, dt);
  if (p.onGround || fall <= 0) {
    const x1 = p.x, y1 = p.y, z1 = p.z, vx1 = p.vx, vy1 = p.vy, vz1 = p.vz, d1 = (x1 - x0) ** 2 + (z1 - z0) ** 2, full = (vx0 * vx0 + vz0 * vz0) * dt * dt;
    if (p.onGround && d1 < full * 0.995) { // blocked: try again one step higher
      p.x = x0; p.y = y0; p.z = z0; p.vx = vx0; p.vy = vy0; p.vz = vz0;
      sweep(L, p, h, 0, MOVE.step, 0); const up = t.startSolid ? 0 : t.y - h / 2 - y0; p.y += up; slide(L, p, h, dt); sweep(L, p, h, 0, -up - 0.1, 0);
      if (!t.startSolid && t.fraction < 1) p.y = t.y - h / 2;
      if (t.startSolid || t.fraction >= 1 || t.ny < 0.7 || (p.x - x0) ** 2 + (p.z - z0) ** 2 <= d1 + 1e-4) { p.x = x1; p.y = y1; p.z = z1; p.vx = vx1; p.vy = vy1; p.vz = vz1; } else p.stepUp = (p.stepUp || 0) + p.y - y0;
    }
  }
  // ---------- ground ----------
  const was = p.onGround; let landed = 0;
  if (p.vy > 140) p.onGround = false;
  else {
    sweep(L, p, h, 0, was ? -MOVE.step : -2, 0);
    if (!t.startSolid && t.fraction < 1 && t.ny >= 0.7) {
      const drop = p.y - (t.y - h / 2); if (was && drop > 0.5) p.stepUp = (p.stepUp || 0) - drop;
      p.y = t.y - h / 2; p.onGround = true; p.surf = t.brush ? t.brush.mat : 'concrete'; if (!was) { landed = Math.max(1, -fall); p.landT = 1; } p.vy = 0;
    } else p.onGround = false;
  }
  if (!p.onGround) p.vy -= MOVE.gravity * dt * 0.5;
  p.landT = Math.max(0, p.landT - dt * 4);
  return landed;
}

// Slides a player a little without changing velocity (used to keep bodies apart).
export function nudge(L, p, dx, dz) { const h = hullHeight(p); sweep(L, p, h, dx, 0, dz); if (!t.startSolid) { p.x = t.x; p.z = t.z; } }
