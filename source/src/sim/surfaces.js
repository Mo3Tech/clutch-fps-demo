// One table for every surface: texture scale (units per repeat), colour gain, footstep/impact type.
// `avg` is the texture's mean linear albedo (from assets/textures/albedo.json), used for bounced light.
export const SURF = {
  plaster_beige: { size: 150, gain: [1.9, 1.95, 2.1], type: 'stone', avg: [0.202, 0.142, 0.079] },
  plaster_clay: { size: 170, gain: [2.1, 2.1, 2.3], type: 'stone', avg: [0.155, 0.093, 0.038] },
  plaster_white: { size: 150, gain: [1.35, 1.28, 1.16], type: 'stone', avg: [0.371, 0.369, 0.336] },
  plaster_worn: { size: 140, gain: [1.35, 1.3, 1.25], type: 'stone', avg: [0.279, 0.215, 0.158] },
  plaster_plain: { size: 120, gain: [1.15, 1.06, 0.96], type: 'stone', avg: [0.415, 0.367, 0.313] },
  stone_blocks: { size: 112, gain: [1.15, 1.12, 1.15], type: 'stone', avg: [0.358, 0.277, 0.164] },
  stone_rough: { size: 130, gain: [1.15, 1.1, 1.05], type: 'stone', avg: [0.367, 0.288, 0.198] },
  stone_warm: { size: 160, gain: [1.1, 1.12, 1.2], type: 'stone', avg: [0.4, 0.271, 0.151] },
  concrete: { size: 110, gain: [1.5, 1.42, 1.55], type: 'stone', avg: [0.251, 0.223, 0.145] },
  floor_dirt: { size: 190, gain: [0.95, 1.08, 1.3], type: 'sand', avg: [0.408, 0.224, 0.105] },
  floor_sand: { size: 170, gain: [1.35, 1.6, 1.9], type: 'sand', avg: [0.257, 0.135, 0.062] },
  floor_pave: { size: 150, gain: [1.6, 1.75, 1.85], type: 'stone', avg: [0.195, 0.139, 0.09] },
  floor_brick: { size: 130, gain: [1.75, 1.45, 1.1], type: 'stone', avg: [0.203, 0.193, 0.167] },
  floor_tile: { size: 190, gain: [2.3, 1.95, 1.6], type: 'tile', avg: [0.133, 0.138, 0.128] },
  wood: { size: 60, gain: [1.7, 1.7, 1.7], type: 'wood', avg: [0.103, 0.06, 0.032] },
  wood_dark: { size: 90, gain: [1.1, 1.1, 1.15], type: 'wood', avg: [0.164, 0.096, 0.05] },
  wood_blue: { size: 52, gain: [0.9, 1.7, 2.1], type: 'wood', avg: [0.067, 0.102, 0.102] },
  wood_green: { size: 52, gain: [1.1, 1.55, 1.1], type: 'wood', avg: [0.071, 0.107, 0.082] },
  metal_green: { size: 80, gain: [2, 2, 2], type: 'metal', avg: [0.035, 0.057, 0.023], metal: 0.3 },
  metal_corr: { size: 70, gain: [0.9, 0.9, 0.9], type: 'metal', avg: [0.366, 0.407, 0.388], metal: 0.6 },
  metal_rust: { size: 60, gain: [0.7, 0.6, 0.5], type: 'metal', avg: [0.299, 0.205, 0.08], metal: 0.5 },
  shutter: { size: 80, gain: [1, 1, 1], type: 'metal', avg: [0.177, 0.194, 0.203], metal: 0.4 },
  roof: { size: 90, gain: [1.2, 1.3, 1.3], type: 'stone', avg: [0.22, 0.058, 0.014] },
  cloth: { size: 60, gain: [3.4, 2.4, 1.7], type: 'cloth', avg: [0.21, 0.307, 0.449] },
  glass: { size: 100, gain: [1, 1, 1], type: 'glass', avg: [0.02, 0.025, 0.03], plain: [0.02, 0.026, 0.032], rough: 0.12 },
  cable: { size: 10, gain: [1, 1, 1], type: 'metal', avg: [0.015, 0.015, 0.016], plain: [0.015, 0.015, 0.016], rough: 0.6 },
  bark: { size: 1, gain: [1, 1, 1], type: 'wood', avg: [0.16, 0.11, 0.07], plain: [0.17, 0.115, 0.07], rough: 0.95 },
  palm: { size: 1, gain: [1, 1, 1], type: 'cloth', avg: [0.07, 0.12, 0.03], plain: [0.085, 0.15, 0.035], rough: 0.6 }
};
export const albedoOf = (mat, tint) => { const s = SURF[mat] || SURF.concrete; return tint ? tint.map((v, k) => Math.min(0.9, v * s.avg[k] * s.gain[k] * 1.1)) : s.avg.map((v, k) => Math.min(0.9, v * s.gain[k])); };
