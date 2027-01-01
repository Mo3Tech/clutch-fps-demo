// Downloads CC0 textures from Poly Haven and packs each material into two small WebP files:
//   <name>_c.webp  albedo with a little ambient occlusion multiplied in
//   <name>_n.webp  R,G = normal x,y   B = roughness   (normal z is rebuilt in the shader)
// Usage: node fetch-textures.mjs <download-folder>   (needs ffmpeg on PATH)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'textures');
const dl = process.argv[2];
if (!dl) { console.error('give a download folder'); process.exit(1); }
fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(dl, { recursive: true });

// our name -> [Poly Haven id, packed size, albedo quality, normal quality]
const SET = {
  plaster_beige: ['beige_wall_002', 1024, 82, 88],
  plaster_clay: ['clay_plaster', 1024, 82, 88],
  plaster_white: ['white_rough_plaster', 1024, 82, 86],
  plaster_worn: ['damaged_plaster', 1024, 84, 86],
  plaster_plain: ['plastered_wall', 1024, 84, 88],
  stone_blocks: ['sandstone_blocks_08', 1024, 84, 88],
  stone_rough: ['sandstone_blocks_05', 1024, 82, 84],
  stone_warm: ['sandstone_blocks_04', 1024, 82, 84],
  concrete: ['concrete_wall_008', 1024, 84, 88],
  floor_dirt: ['dirt_floor', 1024, 82, 84],
  floor_sand: ['sandy_gravel_02', 1024, 80, 84],
  floor_pave: ['pavement_02', 1024, 84, 86],
  floor_brick: ['patterned_brick_floor', 1024, 82, 84],
  floor_tile: ['large_floor_tiles_02', 1024, 82, 86],
  wood: ['weathered_brown_planks', 1024, 86, 88],
  wood_dark: ['wood_planks_dirt', 1024, 86, 88],
  wood_blue: ['blue_painted_planks', 1024, 86, 88],
  wood_green: ['green_rough_planks', 1024, 86, 88],
  metal_green: ['green_metal_rust', 1024, 84, 86],
  metal_corr: ['corrugated_iron', 1024, 84, 88],
  metal_rust: ['rusty_metal_02', 1024, 84, 86],
  shutter: ['painted_metal_shutter', 1024, 84, 88],
  roof: ['clay_roof_tiles_02', 1024, 84, 86],
  cloth: ['rough_linen', 1024, 82, 86]
};
const ua = { headers: { 'User-Agent': 'asset-fetch-script/1.0' } };
const ff = args => execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args]);

async function one([name, [id, size, qc, qn]]) {
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`, ua)).json();
  const pick = re => { const k = Object.keys(files).find(k => re.test(k)); return k && (files[k]['1k']?.jpg?.url || files[k]['1k']?.png?.url); };
  const urls = { diff: pick(/^(diffuse|diff|col)/i), nor: pick(/^nor_gl$/i), rough: pick(/^rough/i), ao: pick(/^ao$/i) };
  const p = {};
  for (const [k, u] of Object.entries(urls)) {
    if (!u) continue;
    p[k] = path.join(dl, `${id}_${k}${path.extname(new URL(u).pathname)}`);
    if (!fs.existsSync(p[k])) fs.writeFileSync(p[k], Buffer.from(await (await fetch(u, ua)).arrayBuffer()));
  }
  const c = path.join(out, name + '_c.webp'), n = path.join(out, name + '_n.webp');
  const scale = `scale=${size}:${size}:flags=lanczos,setsar=1`;
  if (p.ao) ff(['-i', p.diff, '-i', p.ao, '-filter_complex', `[0]${scale},format=gbrp[a];[1]${scale},format=gbrp[b];[a][b]blend=all_mode=multiply:all_opacity=0.55,format=bgra`, '-c:v', 'libwebp', '-quality', String(qc), c]);
  else ff(['-i', p.diff, '-vf', `${scale},format=bgra`, '-c:v', 'libwebp', '-quality', String(qc), c]);
  ff(['-i', p.nor, '-i', p.rough, '-filter_complex', `[0]${scale},format=gbrp,extractplanes=r+g[r][g];[1]${scale},format=gray[b];[g][b][r]mergeplanes=0x001020:gbrp,format=bgra`, '-c:v', 'libwebp', '-quality', String(qn), n]);
  // average linear albedo, used by the light baker for bounced colour
  const px = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', c, '-vf', 'scale=32:32:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const avg = [0, 0, 0]; for (let i = 0; i < px.length; i++) avg[i % 3] += Math.pow(px[i] / 255, 2.2) / (px.length / 3);
  return [name, { id, avg: avg.map(v => +v.toFixed(3)), kb: Math.round((fs.statSync(c).size + fs.statSync(n).size) / 1024), missing: ['diff', 'nor', 'rough'].filter(k => !p[k]) }];
}

const res = {}, todo = Object.entries(SET);
await Promise.all(Array.from({ length: 4 }, async () => { while (todo.length) { const t = todo.shift(); try { const [k, v] = await one(t); res[k] = v; } catch (e) { res[t[0]] = { error: String(e.message).slice(0, 200) }; } } }));
fs.writeFileSync(path.join(out, 'albedo.json'), JSON.stringify(Object.fromEntries(Object.keys(SET).filter(k => res[k].avg).map(k => [k, res[k].avg])), null, 1));
fs.writeFileSync(path.join(out, 'SOURCE.txt'), 'All textures: Poly Haven (https://polyhaven.com), CC0 / public domain.\n' + Object.entries(SET).map(([k, v]) => `${k}: ${v[0]}`).join('\n') + '\n');
for (const k of Object.keys(SET)) console.log(k.padEnd(14), JSON.stringify(res[k]));
console.log('total KB', Object.values(res).reduce((a, r) => a + (r.kb || 0), 0));
