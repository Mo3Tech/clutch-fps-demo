// "Medina": an original three-lane bomb-defusal map. North is -Z (CT side), south is +Z (T side), A is north-east, B north-west.
import { MapBuilder, rng } from './mapgrid.js';
import { PLAYER, SHOT, SIGHT, NADE, SOLID } from './level.js';
import { clothSail, cable, palm, dome } from './meshgen.js';

const HALF = Math.PI / 2;

export function buildMap() {
  const m = new MapBuilder(), L = m.level, R = rng(7);

  // ---------- building styles ----------
  const S = (id, h, wall, o = {}) => ({ id, h, wall, plinth: 'stone_blocks', cap: 'concrete', roof: 'concrete', windows: 'blue', ...o });
  const def = S('def', 288, 'stone_warm', { windows: null });
  m.build(-2048, 1056, 2048, 2048, S('tsouth', 256, 'plaster_clay', { windows: 'wood' }));
  m.build(640, 1696, 2048, 2048, S('tse', 224, 'stone_warm', { windows: 'wood' }));
  m.build(-352, 1056, 640, 1472, S('tmid', 272, 'plaster_worn', { windows: 'green' }));
  m.build(384, 64, 896, 1408, S('me1', 288, 'plaster_plain', { windows: 'blue', band: 150 }));
  m.build(896, -64, 1536, 704, S('me2', 320, 'stone_blocks', { windows: 'wood', plinth: 'stone_rough', band: 170 }));
  m.build(896, 704, 1536, 1408, S('me3', 272, 'plaster_clay', { windows: 'green' }));
  m.build(1056, 1280, 1408, 1728, S('ldoor', 240, 'plaster_worn', { windows: null }));
  m.build(-480, -448, -128, 704, S('mw1', 256, 'plaster_beige', { windows: 'blue', band: 140 }));
  m.build(-1056, -704, -480, 704, S('mw2', 288, 'stone_warm', { windows: 'wood' }));
  m.build(-2048, -448, -1056, 1568, S('tun', 272, 'plaster_clay', { windows: 'green', plinth: 'stone_rough' }));
  m.build(-1056, 864, -352, 1568, S('tun2', 256, 'plaster_white', { windows: 'blue' }));
  m.build(192, -1120, 1056, -128, S('mn1', 304, 'stone_warm', { windows: 'blue', band: 160 }));
  m.build(-480, -544, 320, -416, S('mdoor', 192, 'stone_rough', { windows: null }));
  m.build(-1024, -1568, -32, -704, S('cn', 288, 'plaster_white', { windows: 'wood', plinth: 'stone_rough' }));
  m.build(-2048, -1376, -1888, -448, S('bw', 304, 'plaster_worn', { windows: 'green' }));
  m.build(-2048, -2048, -1216, -1376, S('bn', 336, 'stone_rough', { windows: 'blue', band: 170 }));
  m.build(-1216, -2048, 640, -1984, S('ctn', 320, 'stone_blocks', { windows: 'blue', plinth: 'stone_rough', band: 170 }));
  m.build(-1216, -2048, -256, -1760, S('ctnw', 304, 'plaster_beige', { windows: 'wood' }));
  m.build(640, -2048, 1056, -1856, S('ctne', 304, 'plaster_beige', { windows: 'blue' }));
  m.build(224, -1600, 800, -1088, S('ctm', 272, 'plaster_plain', { windows: 'green' }));
  m.build(1056, -2048, 2048, -1120, S('an', 384, 'stone_blocks', { windows: 'blue', plinth: 'stone_rough', band: 180 }));
  m.build(1888, -1120, 2048, 384, S('ae', 352, 'plaster_beige', { windows: 'wood', band: 190 }));
  m.build(1888, 384, 2048, 1728, S('le', 288, 'stone_warm', { windows: 'blue' }));

  // ---------- walkable space ----------
  const IN = { ceil: 'wood_dark', wall: 'plaster_worn' };
  m.room(-448, 1472, 640, 1984, { floor: 'floor_dirt' });                                            // T spawn
  m.room(-96, 1056, 192, 1472, { floor: 'floor_dirt' });                                             // street to mid
  m.room(-96, 1376, 192, 1440, { top: 184, floor: 'floor_dirt', ceil: 'stone_blocks', wall: 'stone_blocks' });
  m.room(-352, 640, 512, 1056, { floor: 'floor_pave' });                                             // top mid
  m.room(-128, -448, 192, 320, { y: -96, floor: 'floor_brick' });                                    // mid
  m.slope(-128, 320, 192, 640, 'z', -96, 0, { floor: 'floor_pave' });
  m.room(192, -128, 384, 640, { floor: 'floor_tile' });                                              // catwalk
  m.room(384, -128, 544, 64, { floor: 'floor_tile' });                                               // short
  m.slope(544, -128, 704, 64, 'x', 0, 64, { floor: 'floor_tile', steps: 8 });
  m.room(704, -128, 1056, 64, { y: 64, floor: 'floor_tile' });
  m.room(1024, -128, 1056, 64, { y: 64, top: 216, floor: 'floor_tile', ceil: 'stone_blocks', wall: 'stone_blocks' });
  m.room(1056, -1120, 1888, 64, { y: 64, floor: 'floor_pave' });                                     // A site
  m.fill(1216, -64, 1536, 64);
  m.room(1184, -992, 1632, -544, { y: 80, floor: 'floor_tile' });
  m.room(1216, -960, 1600, -576, { y: 96, floor: 'floor_brick' });
  m.room(1536, 64, 1888, 128, { y: 64, floor: 'floor_pave' });                                       // long
  m.slope(1536, 128, 1888, 384, 'z', 64, 0, { floor: 'floor_pave' });
  m.room(1536, 384, 1888, 1280, { floor: 'floor_sand' });
  m.room(1408, 1280, 1888, 1696, { floor: 'floor_sand' });
  m.room(1056, 1408, 1408, 1600, { top: 160, floor: 'floor_tile', ...IN });                          // long doors
  m.room(640, 1408, 1056, 1728, { floor: 'floor_dirt' });
  m.room(-256, -1984, 640, -1536, { floor: 'floor_pave' });                                          // CT spawn
  m.room(640, -1856, 1056, -1600, { floor: 'floor_pave' });
  m.slope(800, -1600, 1056, -1344, 'z', 0, 64, { floor: 'floor_pave' });
  m.room(800, -1344, 1056, -928, { y: 64, floor: 'floor_pave' });
  m.slope(-32, -1536, 224, -1216, 'z', 0, -96, { floor: 'floor_pave' });                              // CT mid
  m.room(-224, -1088, 256, -544, { y: -96, floor: 'floor_brick' });
  m.room(-32, -1216, 224, -1088, { y: -96, floor: 'floor_brick' });
  m.room(-32, -544, 96, -448, { y: -96, top: 40, floor: 'floor_brick', ceil: 'stone_blocks', wall: 'stone_rough' });  // mid doors
  m.room(-416, -864, -224, -704, { y: -96, top: 56, floor: 'floor_tile', ...IN });                   // connector
  m.slope(-608, -864, -416, -704, 'x', 0, -96, { top: 152, floor: 'floor_tile', steps: 10, ...IN });
  m.room(-1024, -864, -608, -704, { top: 152, floor: 'floor_tile', ...IN });
  m.room(-1888, -1376, -1024, -448, { floor: 'floor_pave' });                                        // B site
  m.room(-1216, -1760, -256, -1568, { floor: 'floor_pave' });                                        // CT street to B
  m.room(-320, -1760, -256, -1568, { top: 176, floor: 'floor_pave', ceil: 'stone_blocks', wall: 'stone_blocks' });
  m.room(-1216, -1568, -1024, -1376, { floor: 'floor_pave' });
  m.room(-1216, -1440, -1024, -1376, { top: 168, floor: 'floor_pave', ceil: 'stone_rough', wall: 'stone_rough' });
  m.room(-1056, 1568, -448, 1792, { floor: 'floor_dirt' });                                          // tunnels approach
  m.room(-1440, 1472, -1056, 1792, { floor: 'floor_dirt' });
  m.room(-1408, 832, -1184, 1472, { top: 160, floor: 'floor_sand', ...IN });                         // tunnels
  m.room(-1536, 384, -1056, 832, { top: 192, floor: 'floor_sand', ...IN });
  m.room(-1376, 544, -1248, 640, { floor: 'floor_sand' });                                           // broken roof lets a sunbeam in
  m.room(-1536, -448, -1312, 384, { top: 160, floor: 'floor_sand', ...IN });
  m.room(-1056, 704, -352, 864, { top: 152, floor: 'floor_sand', ...IN });
  m.finish(def);

  // ---------- arches ----------
  m.arch(-96, 1376, 192, 1440, 'z', 184, 64, 'stone_blocks');
  m.arch(1024, -128, 1056, 64, 'x', 216, 62, 'stone_blocks');
  m.arch(-32, -544, 96, -448, 'z', 40, 34, 'stone_rough');
  m.arch(-320, -1760, -256, -1568, 'x', 176, 56, 'stone_blocks');
  m.arch(-1216, -1440, -1024, -1376, 'z', 168, 60, 'stone_rough');
  m.arch(-1408, 1440, -1184, 1472, 'z', 160, 60, 'stone_rough'); m.arch(-1536, -448, -1312, -416, 'z', 160, 60, 'stone_rough');
  m.arch(1056, 1408, 1088, 1600, 'x', 160, 50, 'stone_blocks'); m.arch(1376, 1408, 1408, 1600, 'x', 160, 50, 'stone_blocks');
  m.arch(-384, 704, -352, 864, 'x', 152, 44, 'stone_rough'); m.arch(-1056, -864, -1024, -704, 'x', 152, 46, 'stone_rough');
  for (const z of [1200, 1000]) m.arch(-1408, z, -1184, z + 24, 'z', 160, 54, 'plaster_worn');
  for (const z of [180, -60, -260]) m.arch(-1536, z, -1312, z + 24, 'z', 160, 54, 'plaster_worn');

  // ---------- helpers ----------
  const prop = (name, x, y, z, w, h, d, yaw = 0, o = {}) => { // prop mesh stretched to w x h x d with a matching collision box
    m.props.push({ name, x, y, z, w, h, d, yaw, tint: o.tint || null });
    if (o.solid === false) return;
    const mat = o.mat || 'wood', pen = o.pen ?? (mat === 'wood' ? 0.45 : mat === 'metal_green' ? 0.8 : 1), mask = o.mask ?? SOLID;
    if (o.round) L.cylinder(x, y, z, w / 2, h, 8, { mat, pen, visible: false, mask, prop: true }); else L.rbox(x, y, z, w, h, d, yaw, { mat, pen, visible: false, mask, prop: true });
  };
  // Framed plank crate: a solid core for collision plus raised boards on every side.
  const crate = (x, y, z, s, yaw = 0, o = {}) => {
    const mat = o.alt ? 'wood_dark' : 'wood', h = s, c = Math.cos(yaw), q = Math.sin(yaw), b = Math.max(4, s * 0.1), k = 1.6, at = (lx, ly, lz, w, hh, d) => L.rbox(x + lx * c + lz * q, y + ly, z - lx * q + lz * c, w, hh, d, yaw, { mat, mask: 0, texel: 12, base: y });
    L.rbox(x, y, z, s, h, s, yaw, { mat, pen: 0.45, visible: false, prop: true });
    L.rbox(x, y, z, s - k * 2, h - k, s - k * 2, yaw, { mat, mask: 0, texel: 10, base: y });
    for (const g of [-1, 1]) {
      const e = g * (s - k) / 2, r = s / 2 - b / 2;
      for (const f of [0, h - b]) { at(0, f, e, s, b, k); at(e, f, 0, k, b, s - k * 2); }
      for (const f of [-1, 1]) { at(f * r, b, e, b, h - b * 2, k); at(e, b, f * (r - k), k, h - b * 2, b); }
      at(0, h - k, g * r, s, k, b); at(g * r, h - k, 0, b, k, s - b * 2);
    }
  };
  const mil = (x, y, z, yaw = 0, n = 1) => { for (let i = 0; i < n; i++) prop('wooden_military_crate', x + (i % 2) * 2.5, y + i * 20, z - (i % 2) * 2, 54, 20, 25, yaw + (i % 2 ? 0.05 : 0), { mat: 'wood' }); };
  const barrel = (x, y, z, n = 'Barrel_01', yaw = 0) => prop(n, x, y, z, 25, 37, 25, yaw, { mat: 'metal_green', round: true });
  const barrier = (x, y, z, yaw) => prop('concrete_road_barrier', x, y, z, 98, 36, 25, yaw, { mat: 'concrete' });
  const slab = (x0, y0, z0, x1, y1, z1, mat, o = {}) => L.box(x0, y0, z0, x1, y1, z1, { mat, ...o });
  const lowWall = (x0, z0, x1, z1, y, h, mat = 'stone_rough') => { slab(x0, y - 4, z0, x1, y + h, z1, mat); m.deco(x0 - 2, y + h, z0 - 2, x1 + 2, y + h + 4, z1 + 2, { mat: 'concrete', base: y }); };
  const post = (x, z, y, h, s = 20, mat = 'stone_blocks') => { slab(x - s / 2, y - 2, z - s / 2, x + s / 2, y + h, z + s / 2, mat); m.deco(x - s / 2 - 3, y, z - s / 2 - 3, x + s / 2 + 3, y + 10, z + s / 2 + 3, { mat: 'concrete', base: y }); m.deco(x - s / 2 - 3, y + h - 10, z - s / 2 - 3, x + s / 2 + 3, y + h, z + s / 2 + 3, { mat: 'concrete', base: y }); };
  const doorLeaf = (x, z, w, y, h, yaw, mat = 'wood') => { L.rbox(x, y + 1, z, w, h, 4, yaw, { mat, pen: 0.35, texel: 10 }); for (const k of [0.16, 0.84]) L.rbox(x, y + h * k, z, w - 2, 7, 6, yaw, { mat: 'metal_rust', mask: 0 }); };
  const lamp = (x, y, z, r = 26, o = {}) => { m.lights.push({ x, y, z, color: [1, 0.74, 0.46], power: o.power || 9000, radius: 5 }); m.props.push({ name: o.wall !== undefined ? 'industrial_wall_lamp' : 'hanging_industrial_lamp', x, y: y + (o.dy || 0), z, w: 0, h: r, d: 0, yaw: o.wall || 0, glow: true, mount: o.wall !== undefined ? 'wall' : 'ceiling' }); };

  // ---------- cover and dressing ----------
  // T spawn
  prop('covered_car', 440, 0, 1856, 78, 58, 178, 0.35, { mat: 'metal_green' });
  crate(-380, 0, 1900, 48, 0.2); crate(-392, 0, 1844, 40, -0.1, { alt: 1 }); mil(-300, 0, 1936, 0.1, 2); barrel(590, 0, 1520); barrel(560, 0, 1500, 'Barrel_02'); barrel(-420, 0, 1500, 'Barrel_02');
  // T street / top mid
  crate(-60, 0, 1120, 48, 0.05); crate(-310, 0, 1010, 56, 0); crate(-310, 56, 1014, 40, 0.3, { alt: 1 }); mil(-236, 0, 1026, 0);
  lowWall(-352, 656, -176, 672, 0, 40); crate(452, 0, 1000, 56, 0.08); crate(392, 0, 1016, 40, -0.2, { alt: 1 }); crate(-20, 0, 762, 48, 0.12); crate(150, 0, 900, 44, -0.1, { alt: 1 });
  // market stall
  const stall = (x, z, y, w, d, col) => { for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) L.box(x + a * w / 2 - 2, y, z + b * d / 2 - 2, x + a * w / 2 + 2, y + 92, z + b * d / 2 + 2, { mat: 'wood', texel: 12, pen: 0.3 }); slab(x - w / 2, y + 28, z - d / 2, x + w / 2, y + 33, z + d / 2, 'wood', { pen: 0.3 }); slab(x - w / 2 + 3, y, z - d / 2 + 3, x + w / 2 - 3, y + 28, z + d / 2 - 3, 'wood_dark', { pen: 0.4 }); m.meshes.push(clothSail([[x - w / 2 - 8, y + 96, z - d / 2 - 8], [x + w / 2 + 8, y + 96, z - d / 2 - 8], [x + w / 2 + 8, y + 84, z + d / 2 + 8], [x - w / 2 - 8, y + 84, z + d / 2 + 8]], 6, col, 8)); };
  stall(470, 790, 0, 72, 110, [0.72, 0.16, 0.1]);
  // mid
  crate(-96, -96, 60, 56, 0); crate(-94, -40, 62, 40, 0.25, { alt: 1 }); crate(164, -96, 30, 48, 0); mil(150, -96, -396, 0.1, 2); crate(-92, -96, -400, 52, 0.1); barrel(-104, -96, 250);
  slab(192, -4, 120, 200, 34, 480, 'stone_blocks'); m.deco(189, 34, 117, 203, 39, 483, { mat: 'concrete', base: 0 });       // catwalk parapet
  doorLeaf(0, -470, 63, -96, 112, 0, 'wood_green'); doorLeaf(92, -504, 62, -96, 112, HALF - 0.12, 'wood_green');          // mid doors: one shut, one open
  // catwalk / short
  crate(346, 0, 30, 44, 0.1); crate(960, 64, -98, 48, 0); crate(960, 112, -98, 36, 0.3, { alt: 1 }); barrel(728, 64, 40, 'Barrel_02');
  // A site
  crate(1290, 96, -900, 64); crate(1356, 96, -904, 48, 0.1, { alt: 1 }); crate(1294, 160, -902, 44, 0.2, { alt: 1 }); crate(1548, 96, -640, 56, 0.06); crate(1552, 152, -642, 36, -0.3, { alt: 1 }); mil(1256, 96, -612, HALF, 2);
  prop('covered_car', 1796, 64, -420, 78, 58, 178, 0.06, { mat: 'metal_green' }); crate(1846, 64, -1066, 64); crate(1780, 64, -1076, 48, 0.1, { alt: 1 }); barrel(1740, 64, -1090); barrel(1096, 64, -520); barrel(1092, 64, -552, 'Barrel_02');
  lowWall(1690, -800, 1888, -784, 64, 42); lowWall(1056, -424, 1180, -408, 64, 42); crate(1092, 64, -880, 52, 0.1); barrier(1420, 64, -360, 0); post(1216, -200, 64, 150, 26); post(1216, -360, 64, 150, 26);
  m.deco(1206, 210, -380, 1226, 226, -180, { mat: 'wood', base: 64 });
  // long
  crate(1570, 0, 760, 56, 0.05); crate(1570, 56, 764, 44, 0.3, { alt: 1 }); crate(1628, 0, 772, 40, -0.1, { alt: 1 }); barrier(1810, 0, 1000, 0.12); barrier(1640, 0, 470, -0.1); prop('covered_car', 1830, 0, 540, 78, 58, 178, 0.04, { mat: 'metal_green' });
  barrel(1860, 0, 1660); barrel(1830, 0, 1672, 'Barrel_02'); crate(1856, 0, 1310, 52, 0.1); mil(1450, 0, 1660, 0.05, 2); crate(1446, 0, 1312, 44, 0, { alt: 1 });
  doorLeaf(1064, 1440, 62, 0, 118, HALF, 'wood_blue'); doorLeaf(1098, 1596, 62, 0, 118, 0.1, 'wood_blue'); doorLeaf(1400, 1568, 62, 0, 118, HALF, 'wood_blue'); doorLeaf(1366, 1412, 62, 0, 118, -0.1, 'wood_blue'); crate(1230, 0, 1436, 44, 0.2);
  // CT spawn, CT mid, ramps
  prop('covered_car', 520, 0, -1900, 178, 58, 78, 0.05, { mat: 'metal_green' }); crate(-210, 0, -1940, 56); crate(-152, 0, -1948, 40, 0.2, { alt: 1 }); mil(330, 0, -1950, 0); barrier(300, 0, -1580, 0.2); barrel(1030, 0, -1830); crate(840, 64, -1080, 52, 0.05);
  crate(-190, -96, -1050, 56, 0); crate(-190, -40, -1048, 40, 0.2, { alt: 1 }); crate(220, -96, -600, 52, 0.08); mil(214, -96, -900, HALF, 2); barrel(-196, -96, -600, 'Barrel_02'); crate(70, -96, -930, 44, 0.3, { alt: 1 });
  // B site: dry fountain in the middle of the bomb zone
  L.cylinder(-1552, 0, -1016, 104, 12, 16, { mat: 'stone_blocks', texel: 10 }); for (let i = 0; i < 16; i++) { const a = (i + 0.5) / 16 * Math.PI * 2; L.rbox(-1552 + Math.cos(a) * 84, 12, -1016 + Math.sin(a) * 84, 35, 20, 13, -a + HALF, { mat: 'concrete', texel: 8 }); }
  L.cylinder(-1552, 12, -1016, 18, 62, 10, { mat: 'stone_blocks', texel: 8 }); L.cylinder(-1552, 74, -1016, 40, 9, 12, { mat: 'concrete', texel: 8 }); L.cylinder(-1552, 83, -1016, 10, 30, 8, { mat: 'stone_blocks', texel: 8 }); L.cylinder(-1552, 113, -1016, 20, 6, 10, { mat: 'concrete', texel: 8 });
  crate(-1264, 0, -1100, 60, 0.04); crate(-1266, 60, -1098, 44, 0.25, { alt: 1 }); crate(-1204, 0, -1112, 44, -0.15, { alt: 1 }); crate(-1840, 0, -760, 60); crate(-1776, 0, -766, 44, 0.12, { alt: 1 }); crate(-1842, 60, -758, 40, 0.3, { alt: 1 });
  prop('covered_car', -1108, 0, -560, 78, 58, 178, -0.1, { mat: 'metal_green' }); barrier(-1420, 0, -640, 0.06); mil(-1850, 0, -1100, HALF, 3); barrel(-1066, 0, -1000); barrel(-1062, 0, -966, 'Barrel_02'); crate(-1700, 0, -1330, 56, 0); stall(-1846, -940, 0, 70, 120, [0.1, 0.34, 0.42]); lowWall(-1888, -500, -1690, -484, 0, 42);
  // arcade along the north wall of B
  for (const x of [-1800, -1640, -1480, -1320]) post(x, -1300, 0, 132, 24); m.deco(-1830, 132, -1316, -1290, 150, -1284, { mat: 'wood', base: 0 }); m.meshes.push(clothSail([[-1830, 150, -1376], [-1290, 150, -1376], [-1290, 148, -1286], [-1830, 148, -1286]], 7, [0.78, 0.66, 0.46], 12));
  // tunnels
  crate(-1230, 0, 1180, 48, 0.1); crate(-1500, 0, 800, 56); crate(-1442, 0, 804, 40, 0.2, { alt: 1 }); mil(-1100, 0, 420, 0); barrel(-1082, 0, 560); barrel(-1512, 0, 420, 'Barrel_02'); crate(-1344, 0, 60, 44, 0.15); mil(-1500, 0, -180, HALF); crate(-720, 0, 728, 40, 0.1, { alt: 1 }); crate(-1090, 0, 1750, 52, 0.1); barrel(-1410, 0, 1500);
  // connector
  mil(-900, 0, -728, 0); barrel(-250, -96, -726);

  // ---------- small props without collision ----------
  const small = (name, x, y, z, h, yaw = 0) => m.props.push({ name, x, y, z, w: 0, h, d: 0, yaw });
  small('wicker_basket_02', 470, 33, 760, 14); small('antique_ceramic_vase_01', 462, 33, 800, 16, 1); small('wicker_basket_02', 478, 33, 826, 12, 2); small('planter_pot_clay', 436, 0, 872, 20); small('wicker_basket_02', -1846, 33, -975, 14); small('antique_ceramic_vase_01', -1852, 33, -930, 17); small('planter_pot_clay', -1800, 0, -1010, 20);
  for (const [x, z, y] of [[-330, 1470, 0], [600, 1960, 0], [620, -1560, 0], [-240, -1560, 0], [1080, -1100, 64], [1870, 40, 64], [-1870, -470, 0], [-1044, -470, 0], [480, 660, 0]]) small('potted_plant_01', x + 4, y, z - 4, 58, x);
  small('old_tyre', -350, 0, 1960, 10); small('old_tyre', 1470, 0, 1690, 10); small('cement_bag', 1066, 0, 1700, 9, 1); small('cement_bag', 1080, 0, 1716, 9, 2); small('metal_jerrycan', 600, 0, 1480, 19, 0.4); small('metal_jerrycan', -1520, 0, 400, 19, 1); small('wooden_ladder', 1500, 0, 1288, 130, 0); small('cement_bag', 250, -96, -660, 9, 1.5);

  // ---------- lamps ----------
  for (const z of [1380, 1100, 900]) lamp(-1296, 136, z); lamp(-1180, 168, 470); lamp(-1440, 168, 730); for (const z of [300, 60, -160, -380]) lamp(-1424, 136, z); for (const x of [-940, -720, -500]) lamp(x, 128, 784); lamp(-900, 128, -784); lamp(-700, 128, -784); lamp(-330, 32, -784); lamp(1160, 136, 1504); lamp(1310, 136, 1504);

  decorateWalls(m, R);

  // ---------- shade sails, cables, palms, skyline ----------
  const sail = (pts, sag, col) => m.meshes.push(clothSail(pts, sag, col, 14));
  sail([[-352, 236, 900], [-60, 250, 1040], [40, 236, 820], [-352, 226, 700]], 26, [0.8, 0.52, 0.2]); sail([[512, 240, 960], [120, 250, 1050], [200, 238, 860], [512, 232, 800]], 24, [0.7, 0.18, 0.12]);
  sail([[192, 190, 500], [384, 210, 520], [384, 205, 330], [192, 180, 300]], 14, [0.78, 0.7, 0.54]); sail([[-1888, 250, -1180], [-1560, 262, -1376], [-1500, 240, -1180], [-1888, 236, -880]], 30, [0.15, 0.36, 0.46]);
  sail([[1056, 250, -700], [1216, 240, -560], [1216, 236, -820], [1056, 246, -900]], 18, [0.78, 0.62, 0.36]); sail([[1536, 220, 1000], [1888, 236, 960], [1888, 230, 780], [1536, 214, 820]], 24, [0.74, 0.2, 0.12]);
  for (const [a, b, s] of [[[-128, 210, 200], [192, 150, 260], 22], [[-96, 220, 1300], [192, 215, 1240], 20], [[1536, 230, 620], [1888, 240, 660], 26], [[1536, 236, 300], [1888, 250, 240], 24], [[-1888, 250, -700], [-1024, 240, -820], 60], [[-256, 260, -1700], [640, 250, -1640], 64], [[1056, 290, -1000], [1888, 280, -1060], 60], [[-448, 220, 1700], [640, 210, 1780], 70], [[-224, 190, -900], [256, 200, -860], 32], [[800, 260, -1500], [1056, 250, -1460], 18]]) { m.meshes.push(cable(a, b, s)); m.meshes.push(cable([a[0], a[1] - 9, a[2] + 5], [b[0], b[1] - 7, b[2] - 6], s * 1.25)); }
  for (const [x, y, z, h, s] of [[560, 0, 1560, 250, 1], [-400, 0, 1740, 230, 2], [330, 0, -1700, 250, 3], [1830, 64, -250, 240, 4], [-1830, 0, -600, 255, 5], [-1090, 0, -1310, 235, 6], [1460, 0, 1380, 235, 7]]) { m.meshes.push(...palm(x, y, z, h, s)); L.cylinder(x, y, z, 9, h * 0.8, 8, { mat: 'wood', visible: false, mask: PLAYER | SHOT | NADE }); m.deco(x - 26, y - 2, z - 26, x + 26, y + 7, z + 26, { mat: 'stone_blocks', base: y }); }
  const far = (x0, z0, x1, z1, h, mat) => { L.box(x0, -60, z0, x1, h, z1, { mat, mask: 0, texel: 96, base: 0 }); };
  const mats = ['plaster_beige', 'stone_warm', 'plaster_white', 'plaster_clay', 'plaster_plain'];
  for (let i = 0; i < 64; i++) { const a = i / 64 * Math.PI * 2, r = 2950 + R() * 900, x = Math.cos(a) * r, z = Math.sin(a) * r, w = 180 + R() * 260, d = 180 + R() * 260; far(x - w, z - d, x + w, z + d, 330 + R() * 330, mats[(R() * 5) | 0]); }
  const minaret = (x, z, h) => { const o = { mat: 'stone_blocks', mask: 0, texel: 64, base: 0 }; L.box(x - 62, 0, z - 62, x + 62, h * 0.72, z + 62, o); L.box(x - 78, h * 0.72, z - 78, x + 78, h * 0.745, z + 78, { ...o, mat: 'concrete' }); L.box(x - 38, h * 0.745, z - 38, x + 38, h * 0.93, z + 38, o); L.box(x - 48, h * 0.93, z - 48, x + 48, h * 0.945, z + 48, { ...o, mat: 'concrete' }); m.meshes.push(dome(x, h * 0.945, z, 38, [0.2, 0.46, 0.42])); };
  minaret(-2300, -1900, 1250); minaret(2500, -2500, 1400); m.meshes.push(dome(1500, 384, -1600, 210, [0.62, 0.55, 0.42])); m.meshes.push(dome(-620, 288, -1150, 130, [0.24, 0.45, 0.44])); m.meshes.push(dome(680, 304, -560, 110, [0.6, 0.53, 0.4])); m.meshes.push(dome(-700, 288, 200, 120, [0.62, 0.55, 0.42]));

  // ---------- gameplay data ----------
  const spots = (x0, z0, dx, dz, n, yaw) => Array.from({ length: n }, (_, i) => ({ x: x0 + dx * (i % 5), y: 2, z: z0 + dz * ((i / 5) | 0), yaw }));
  const out = {
    name: 'Medina', level: L, meshes: m.meshes, props: m.props, lights: m.lights, sun: normalize([-0.5, 0.8, 0.36]),
    spawns: { T: spots(-120, 1700, 88, 90, 10, 0), CT: spots(0, -1820, 88, 90, 10, Math.PI) },
    buy: { T: [-448, 1472, 640, 1984], CT: [-256, -1984, 640, -1536] },
    sites: { A: { zone: [1216, -960, 1600, -576], y: 96, center: [1408, 96, -768] }, B: { zone: [-1744, -1200, -1360, -832], y: 0, center: [-1552, 0, -1016] } },
    zones: [['T Spawn', -448, 1472, 640, 1984], ['T Street', -96, 1056, 192, 1472], ['Top Mid', -352, 640, 512, 1056], ['Mid', -128, -448, 192, 640], ['Catwalk', 192, -128, 384, 640], ['Short', 384, -128, 1056, 64], ['A Site', 1056, -1120, 1888, 64], ['Long', 1536, 64, 1888, 1280], ['Long Corner', 1408, 1280, 1888, 1696], ['Long Doors', 1056, 1408, 1408, 1600], ['Outside Long', 640, 1408, 1056, 1728], ['CT Spawn', -256, -1984, 640, -1536], ['A Ramp', 640, -1856, 1056, -928], ['CT Mid', -224, -1536, 256, -544], ['Mid Doors', -32, -544, 96, -448], ['Connector', -1024, -864, -224, -704], ['B Site', -1888, -1376, -1024, -448], ['B Street', -1216, -1760, -256, -1376], ['Outside Tunnels', -1440, 1472, -448, 1792], ['Tunnels', -1536, -448, -1056, 1472], ['Lower Tunnels', -1056, 704, -352, 864]]
  };
  L.build(); out.culled = L.cullHiddenFaces();
  return out;
}

// Windows, shutters, doors and wall lamps, placed by rule on every long outdoor wall.
function decorateWalls(m, R) {
  const wood = { blue: 'wood_blue', green: 'wood_green', wood: 'wood' };
  for (const r of m.runs) {
    const len = r.b - r.a, st = r.style; if (r.roofed || !r.top || !st.windows || len < 150 || r.y1 - r.base < 200) continue;
    const nx = r.n[0], nz = r.n[2], P = (u, o) => nx ? [r.plane + nx * o, u] : [u, r.plane + nz * o];
    let ghost = false; // true for a window that would float in an opening: it keeps its place in the baked light but is never drawn
    const bx = (u0, u1, y0, y1, o0, o1, mat, o = {}) => { const [ax, az] = P(u0, o0), [cx, cz] = P(u1, o1); m.deco(Math.min(ax, cx), y0, Math.min(az, cz), Math.max(ax, cx), y1, Math.max(az, cz), { mat, base: r.base, texel: 10, ...o }).ghost = ghost; };
    const yaw = nx > 0 ? HALF : nx < 0 ? -HALF : nz > 0 ? 0 : Math.PI, n = Math.floor((len - 60) / 150), step = len / Math.max(1, n);
    for (let i = 0; i < n; i++) {
      const u = r.a + step * (i + 0.5) + (R() - 0.5) * 24, roll = R(), w = 21 + (R() * 3 | 0) * 3, sill = r.base + 108 + (R() * 3 | 0) * 8, h = 58;
      if (sill + h + 30 > r.y1) continue;
      ghost = sill - 7 < r.y0; // this wall only starts above an arch
      if (roll < 0.66) {
        bx(u - w - 5, u + w + 5, sill - 7, sill, 0, 8, 'concrete'); bx(u - w - 5, u + w + 5, sill + h, sill + h + 7, 0, 5, 'concrete'); bx(u - w - 5, u - w, sill, sill + h, 0, 4, 'concrete'); bx(u + w, u + w + 5, sill, sill + h, 0, 4, 'concrete');
        bx(u - w, u + w, sill, sill + h, 0, 0.8, 'glass'); const shut = R() < 0.35, mat = wood[st.windows];
        if (shut) { bx(u - w, u - 0.6, sill + 1, sill + h - 1, 1, 3.2, mat); bx(u + 0.6, u + w, sill + 1, sill + h - 1, 1, 3.2, mat); }
        else { bx(u - 1, u + 1, sill, sill + h, 0.8, 2.2, mat); bx(u - w, u + w, sill + h * 0.5 - 1, sill + h * 0.5 + 1, 0.8, 2.2, mat); bx(u - w * 2 - 5, u - w - 5, sill, sill + h, 0, 2.6, mat); bx(u + w + 5, u + w * 2 + 5, sill, sill + h, 0, 2.6, mat); }
        if (roll < 0.14) { const [x, z] = P(u, 0); m.props.push({ name: 'exterior_aircon_unit', x, y: sill - 46, z, w: 0, h: 26, d: 0, yaw, mount: 'wall', ghost }); }
      } else if (roll < 0.84 && !r.ramp && r.touches) { // closed door
        bx(u - 27, u - 21, r.base, r.base + 98, 0, 6, 'concrete'); bx(u + 21, u + 27, r.base, r.base + 98, 0, 6, 'concrete'); bx(u - 29, u + 29, r.base + 98, r.base + 107, 0, 8, 'concrete'); bx(u - 21, u + 21, r.base, r.base + 98, 0, 4.2, R() < 0.3 ? 'shutter' : wood[st.windows]);
        const [x, z] = P(u + 38, 0); m.props.push({ name: 'industrial_wall_lamp', x, y: r.base + 104, z, w: 0, h: 15, d: 0, yaw, mount: 'wall' });
      } else if (roll > 0.94) { const [x, z] = P(u, 0); m.props.push({ name: 'utility_box_01', x, y: r.base + 40, z, w: 0, h: 34, d: 0, yaw, mount: 'wall', ghost }); }
    }
  }
}

function normalize(v) { const l = Math.hypot(...v); return v.map(x => x / l); }
