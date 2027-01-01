import { buildMap } from '../sim/map.js';
import { buildWorld } from '../render/world.js';
import { Renderer } from '../render/renderer.js';
(async () => {
  const c = document.createElement('canvas'); c.style.cssText = 'width:100vw;height:100vh'; document.body.append(c);
  const t0 = performance.now(), map = buildMap(), R = new Renderer(c, new URLSearchParams(location.search).get('q') || 'high'); R.setSun(map.sun);
  const w = await buildWorld(map, { anisotropy: R.q.aniso }); R.scene.add(w.group); R.makeEnvironment();
  window.R = R; window.view = (x, y, z, yaw, pitch, fov) => { const k = R.camera; k.position.set(x, y, z); k.rotation.set(pitch || 0, yaw, 0); k.fov = fov || 73.74; k.updateProjectionMatrix(); k.updateMatrixWorld(); R.render(0.016); return R.r.info.render.calls + ' calls ' + R.r.info.render.triangles + ' tris'; };
  window.bench = async n => { const gl = R.r.getContext(), px = new Uint8Array(4); const t = performance.now(); for (let i = 0; i < n; i++) { R.render(0.016); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return (performance.now() - t) / n; };
  view(40, 64, 1400, 0, 0); window.loadMs = Math.round(performance.now() - t0); window.__ready = true;
})().catch(e => { console.error(e.stack); window.__ready = true; });
