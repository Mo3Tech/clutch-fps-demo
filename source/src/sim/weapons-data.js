// Weapon, equipment and economy tables. Inaccuracy values are in milliradians, recoil in degrees.
// slot: 1 primary, 2 pistol, 3 knife, 4 grenade, 5 bomb
const D = Math.PI / 180;

// Builds a cumulative recoil path from control points [shot, right, up] (degrees), smoothed.
function pattern(n, pts) {
  const out = []; let k = 0;
  for (let i = 0; i < n; i++) {
    while (k < pts.length - 2 && i > pts[k + 1][0]) k++;
    const a = pts[k], b = pts[Math.min(pts.length - 1, k + 1)], t = b[0] === a[0] ? 0 : Math.min(1, (i - a[0]) / (b[0] - a[0])), s = t * t * (3 - 2 * t);
    out.push([(a[1] + (b[1] - a[1]) * s) * D, (a[2] + (b[2] - a[2]) * s) * D]);
  }
  return out;
}

export const WEAPONS = {
  knife: { name: 'Knife', slot: 3, hold: 'knife', speed: 250, price: 0, award: 1500, rpm: 120, draw: 0.55 },
  glock: { name: 'Glock-18', slot: 2, hold: 'pistol', team: 'T', price: 200, dmg: 30, ap: 0.47, rpm: 400, clip: 20, reserve: 120, reload: 2.27, speed: 240, range: 0.85, award: 300, pen: 18, auto: false, spread: 2, stand: 5.6, crouch: 4.2, move: 12, jump: 90, fire: 28, recover: 0.27, kick: 1.1, draw: 0.9, recoil: pattern(20, [[0, 0, 0], [3, 0.2, 1.3], [8, -0.3, 2.4], [19, 0.3, 3]]) },
  usp: { name: 'USP-S', slot: 2, hold: 'pistol', team: 'CT', price: 200, dmg: 35, ap: 0.505, rpm: 352, clip: 12, reserve: 24, reload: 2.2, speed: 240, range: 0.91, award: 300, pen: 18, auto: false, silenced: true, spread: 1.5, stand: 4.9, crouch: 3.6, move: 14, jump: 90, fire: 32, recover: 0.3, kick: 1.1, draw: 0.9, recoil: pattern(12, [[0, 0, 0], [3, -0.2, 1.5], [11, 0.3, 3]]) },
  p250: { name: 'P250', slot: 2, hold: 'pistol', price: 300, dmg: 38, ap: 0.64, rpm: 400, clip: 13, reserve: 26, reload: 2.2, speed: 240, range: 0.9, award: 300, pen: 20, auto: false, spread: 2, stand: 6.8, crouch: 5.1, move: 15, jump: 100, fire: 34, recover: 0.3, kick: 1.35, draw: 0.9, recoil: pattern(13, [[0, 0, 0], [3, 0.3, 1.8], [12, -0.4, 3.6]]) },
  deagle: { name: 'Desert Eagle', slot: 2, hold: 'pistol', price: 700, dmg: 53, ap: 0.932, rpm: 267, clip: 7, reserve: 35, reload: 2.2, speed: 230, range: 0.85, award: 300, pen: 34, auto: false, spread: 2, stand: 4.2, crouch: 3.1, move: 48, jump: 180, fire: 72, recover: 0.5, kick: 3.2, draw: 1, recoil: pattern(7, [[0, 0, 0], [1, 0.3, 2.6], [3, -0.5, 4.8], [6, 0.5, 6]]) },
  mac10: { name: 'MAC-10', slot: 1, hold: 'smg', team: 'T', price: 1050, dmg: 29, ap: 0.575, rpm: 800, clip: 30, reserve: 100, reload: 2.57, speed: 240, range: 0.8, award: 600, pen: 16, auto: true, spread: 1, stand: 11, crouch: 8.4, move: 26, jump: 80, fire: 4, recover: 0.33, kick: 0.6, draw: 0.9, recoil: pattern(30, [[0, 0, 0], [3, 0.1, 1], [9, -0.4, 4.2], [14, 1.4, 5.1], [21, -0.8, 5.6], [29, 1, 5.9]]) },
  mp9: { name: 'MP9', slot: 1, hold: 'smg', team: 'CT', price: 1250, dmg: 26, ap: 0.6, rpm: 857, clip: 30, reserve: 120, reload: 2.13, speed: 240, range: 0.87, award: 600, pen: 16, auto: true, spread: 1, stand: 9.8, crouch: 7.4, move: 25, jump: 75, fire: 3.6, recover: 0.32, kick: 0.55, draw: 0.9, recoil: pattern(30, [[0, 0, 0], [3, 0, 0.9], [9, 0.5, 3.8], [15, -1.1, 4.7], [22, 1, 5.1], [29, -0.6, 5.4]]) },
  nova: { name: 'Nova', slot: 1, hold: 'shotgun', price: 1050, dmg: 26, pellets: 9, ap: 0.5, rpm: 68, clip: 8, reserve: 32, reload: 0.55, shells: true, speed: 220, range: 0.7, rangeMax: 3000, award: 900, pen: 10, auto: false, spread: 36, stand: 9, crouch: 7, move: 30, jump: 80, fire: 10, recover: 0.5, kick: 3.4, draw: 1, recoil: pattern(8, [[0, 0, 0], [1, 0.2, 2.2], [7, 0, 4]]) },
  galil: { name: 'Galil AR', slot: 1, hold: 'rifle', team: 'T', price: 1800, dmg: 30, ap: 0.775, rpm: 666, clip: 35, reserve: 90, reload: 3.03, speed: 215, range: 0.98, award: 300, pen: 30, auto: true, spread: 0.6, stand: 7.6, crouch: 5.4, move: 110, jump: 300, fire: 6.6, recover: 0.38, kick: 0.9, draw: 1.1, recoil: pattern(35, [[0, 0, 0], [2, 0, 0.8], [9, -0.7, 5.2], [15, -2.1, 6.4], [22, 1.8, 6.9], [30, 0.4, 7.2], [34, -0.6, 7.3]]) },
  famas: { name: 'FAMAS', slot: 1, hold: 'rifle', team: 'CT', price: 1950, dmg: 30, ap: 0.7, rpm: 666, clip: 25, reserve: 90, reload: 3.3, speed: 220, range: 0.96, award: 300, pen: 30, auto: true, spread: 0.6, stand: 7.2, crouch: 5.2, move: 105, jump: 300, fire: 6.2, recover: 0.38, kick: 0.85, draw: 1.1, recoil: pattern(25, [[0, 0, 0], [2, 0.1, 0.8], [8, 0.6, 4.6], [14, -1.3, 5.9], [20, 1.4, 6.4], [24, 0.5, 6.6]]) },
  ak47: { name: 'AK-47', slot: 1, hold: 'rifle', team: 'T', price: 2700, dmg: 36, ap: 0.775, rpm: 600, clip: 30, reserve: 90, reload: 2.43, speed: 215, range: 0.98, award: 300, pen: 36, auto: true, spread: 0.6, stand: 6.4, crouch: 4.8, move: 175, jump: 420, fire: 7.8, recover: 0.37, kick: 1.15, draw: 1, recoil: pattern(30, [[0, 0, 0], [1, 0.1, 0.55], [4, 0.1, 3], [8, 0.5, 6.6], [12, -1.9, 7.6], [15, -2.7, 7.8], [19, 1.6, 8.3], [23, 3, 8.4], [27, -0.2, 8.9], [29, -1.2, 9]]) },
  m4a4: { name: 'M4A4', slot: 1, hold: 'rifle', team: 'CT', price: 2900, dmg: 33, ap: 0.7, rpm: 666, clip: 30, reserve: 90, reload: 3.07, speed: 225, range: 0.97, award: 300, pen: 34, auto: true, spread: 0.6, stand: 5.5, crouch: 4.1, move: 137, jump: 400, fire: 7, recover: 0.39, kick: 0.95, draw: 1.1, recoil: pattern(30, [[0, 0, 0], [1, 0, 0.5], [4, -0.1, 2.5], [8, -0.5, 5.4], [12, 1.5, 6.4], [16, 2, 6.7], [20, -1.4, 7.1], [25, -2.1, 7.3], [29, 0.4, 7.6]]) },
  ssg08: { name: 'SSG 08', slot: 1, hold: 'sniper', price: 1700, dmg: 88, ap: 0.85, rpm: 48, clip: 10, reserve: 90, reload: 3.7, speed: 230, speedZoom: 230, range: 0.98, award: 300, pen: 38, auto: false, zoom: [40, 15], bolt: true, spread: 0.3, stand: 26, crouch: 20, standZoom: 2.6, move: 90, jump: 70, fire: 24, recover: 0.3, kick: 2.6, draw: 1.2, recoil: pattern(10, [[0, 0, 0], [1, 0, 1.8], [9, 0, 3]]) },
  awp: { name: 'AWP', slot: 1, hold: 'sniper', price: 4750, dmg: 115, ap: 0.975, rpm: 41, clip: 5, reserve: 30, reload: 3.67, speed: 200, speedZoom: 100, range: 0.99, award: 100, pen: 44, auto: false, zoom: [40, 10], bolt: true, spread: 0.2, stand: 60, crouch: 48, standZoom: 1.9, move: 176, jump: 350, fire: 54, recover: 0.33, kick: 4.4, draw: 1.25, recoil: pattern(5, [[0, 0, 0], [1, 0, 2.6], [4, 0, 4]]) },
  he: { name: 'HE Grenade', slot: 4, hold: 'nade', nade: true, price: 300, speed: 245, max: 1, draw: 0.5, award: 300 },
  flash: { name: 'Flashbang', slot: 4, hold: 'nade', nade: true, price: 200, speed: 245, max: 2, draw: 0.5, award: 300 },
  smoke: { name: 'Smoke Grenade', slot: 4, hold: 'nade', nade: true, price: 300, speed: 245, max: 1, draw: 0.5, award: 300 },
  molotov: { name: 'Molotov', slot: 4, hold: 'nade', nade: true, team: 'T', price: 400, speed: 245, max: 1, draw: 0.5, award: 300 },
  incendiary: { name: 'Incendiary', slot: 4, hold: 'nade', nade: true, team: 'CT', price: 500, speed: 245, max: 1, draw: 0.5, award: 300 },
  c4: { name: 'C4 Explosive', slot: 5, hold: 'c4', team: 'T', price: 0, speed: 250, draw: 0.6, award: 0 }
};
for (const [id, w] of Object.entries(WEAPONS)) { w.id = id; w.cycle = w.rpm ? 60 / w.rpm : 0; }

export const GEAR = {
  kevlar: { name: 'Kevlar Vest', price: 650 }, helmet: { name: 'Kevlar + Helmet', price: 1000 }, kit: { name: 'Defuse Kit', price: 400, team: 'CT' }
};

export const BUY_MENU = [
  { title: 'Equipment', items: ['kevlar', 'helmet', 'kit'] },
  { title: 'Pistols', items: ['glock', 'usp', 'p250', 'deagle'] },
  { title: 'Mid-tier', items: ['mac10', 'mp9', 'nova'] },
  { title: 'Rifles', items: ['galil', 'famas', 'ak47', 'm4a4', 'ssg08', 'awp'] },
  { title: 'Grenades', items: ['flash', 'smoke', 'he', 'molotov', 'incendiary'] }
];

export const ECON = {
  start: 800, max: 16000, winElim: 3250, winBomb: 3500, winDefuse: 3500, winTime: 3250, loss: [1400, 1900, 2400, 2900, 3400], plantTeam: 800, planter: 300, defuser: 300
};
export const RULES = { freeze: 8, round: 115, bomb: 40, plant: 3.2, defuse: 10, defuseKit: 5, buy: 20, end: 6, maxNades: 4 };

// Current inaccuracy radius in radians (not counting recoil).
export function inaccuracy(p, w, zoomed) {
  if (!w.dmg) return 0;
  const sp = Math.hypot(p.vx, p.vz), max = zoomed && w.speedZoom ? w.speedZoom : w.speed;
  let v = zoomed && w.standZoom ? w.standZoom * (1 - 0.25 * p.duck) : w.stand + (w.crouch - w.stand) * p.duck;
  const m = Math.min(1, Math.max(0, (sp - max * 0.34) / (max * 0.61))); if (m > 0) v += w.move * (p.walking ? m : Math.pow(m, 0.25));
  if (!p.onGround) v += w.jump * (0.35 + Math.min(1, Math.abs(p.vy) / 300) * 0.65); else if (p.landT > 0) v += w.jump * 0.25 * p.landT;
  return (v + p.bloom + w.spread) / 1000;
}
