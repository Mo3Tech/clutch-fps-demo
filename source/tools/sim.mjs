// Plays whole bot matches without graphics and prints statistics: node sim.mjs [matches] [difficulty] [seed]
import { buildMap } from '../src/sim/map.js';
import { rng } from '../src/sim/mapgrid.js';
import { Nav } from '../src/sim/nav.js';
import { Game } from '../src/sim/game.js';
import { Bots } from '../src/sim/bots.js';

const N = +(process.argv[2] || 1), diff = process.argv[3] || 'normal', seed = +(process.argv[4] || 1), map = buildMap(), nav = new Nav(map.level, map);
const S = { rounds: 0, T: 0, CT: 0, why: {}, plants: 0, kills: {}, hs: 0, hit: {}, shots: 0, hits: 0, nades: {}, buys: {}, plans: {}, len: 0, steps: 0, ms: 0, worst: 0, stuck: 0, dist: 0, smokeKill: 0, wall: 0, blind: 0, defuseStart: 0, kd: 0 }; let bad = 0;
for (let m = 0; m < N; m++) {
  const g = new Game(map, { rand: rng(seed + m * 101), winRounds: 7 }), b = new Bots(g, nav, diff), dt = 1 / 60; let guard = 60 * 60 * 60, lastRound = 0;
  while (g.phase !== 'over' && guard-- > 0) {
    const t0 = performance.now(); b.update(dt); g.step(dt); const ms = performance.now() - t0; S.ms += ms; S.worst = Math.max(S.worst, ms); S.steps++; if (g.phase === 'live') S.len += dt;
    for (const p of g.players) if (p.alive && (!Number.isFinite(p.x + p.y + p.z + p.yaw + p.pitch) || p.y < -200)) { if (bad++ < 5) console.log('BAD STATE', p.name, p.x, p.y, p.z, p.yaw, p.pitch, 'round', g.round); p.hp = 0; p.alive = false; }
    for (const e of g.events) {
      if (e.type === 'round_end') { S.rounds++; S[e.winner]++; S.why[e.reason] = (S.why[e.reason] || 0) + 1; const k = b.plan.name; S.plans[k] ??= [0, 0]; S.plans[k][e.winner === 'T' ? 0 : 1]++; if (N === 1) console.log(`R${String(g.round).padStart(2)} ${b.plan.name.padEnd(10)} ${e.winner.padEnd(2)} by ${e.reason.padEnd(6)} t=${g.liveT.toFixed(0).padStart(3)}s  alive T${g.alive('T')} CT${g.alive('CT')}  score ${g.score.T}-${g.score.CT}  mvp ${e.mvp?.name}`); }
      else if (e.type === 'kill') { S.kills[e.id] = (S.kills[e.id] || 0) + 1; if (e.hs) S.hs++; if (e.wall) S.wall++; if (e.smoke) S.smokeKill++; if (e.blind) S.blind++; if (e.by) S.dist += Math.hypot(e.v.x - e.by.x, e.v.z - e.by.z); } else if (e.type === 'fire') S.shots++; else if (e.type === 'blood') { S.hits++; S.hit[e.group] = (S.hit[e.group] || 0) + 1; }
      else if (e.type === 'nade_out') S.nades[e.id] = (S.nades[e.id] || 0) + 1; else if (e.type === 'buy') S.buys[e.id] = (S.buys[e.id] || 0) + 1; else if (e.type === 'bomb_planted') S.plants++; else if (e.type === 'defuse_start') S.defuseStart++;
    }
    g.events.length = 0;
  }
  if (guard <= 0) console.log('match', m, 'did not finish: round', g.round, 'phase', g.phase, g.score); S.stuck += b.stuckCount || 0;
}
const kills = Object.values(S.kills).reduce((a, v) => a + v, 0);
console.log(`\n${N} match(es), ${S.rounds} rounds: T ${S.T} / CT ${S.CT}   reasons`, S.why, `\nplants ${S.plants}  defuse attempts ${S.defuseStart}  avg live time ${(S.len / S.rounds).toFixed(0)}s  kills/round ${(kills / S.rounds).toFixed(1)}  hs ${(S.hs / kills * 100).toFixed(0)}%  accuracy ${(S.hits / S.shots * 100).toFixed(0)}%  avg kill distance ${(S.dist / kills).toFixed(0)}  wallbang ${S.wall} smoke ${S.smokeKill} blind ${S.blind}  unstick moves ${S.stuck}`);
console.log('kills', S.kills, '\nhit groups', S.hit, '\nnades', S.nades, '\nbuys', S.buys, '\nplans [T wins, CT wins]', S.plans, `\ncpu ${(S.ms / S.steps).toFixed(3)} ms per step avg, ${S.worst.toFixed(1)} ms worst`); process.exit(0);
