// One "smart" MeshStandardMaterial covers every weapon surface. Vertices carry albedo + AO (aTint), roughness / metalness /
// wear / kind (aSurf) and the distance in inches to the nearest hard edge (aEdge). The fragment patch turns that into chipped
// bluing, worn polymer, wood grain, stippling and brushed steel, so a whole gun is one draw call per moving part.
import * as THREE from 'three';
import { patchMaterial, inject } from '../render/patch.js';
import surfData from '../../assets/weapons/surf.webp';
import clothData from '../../assets/weapons/cloth.webp';

const N = 512;
const waits = [];
// three stacked grey tiles -> RGB, procedural fine grain -> A. Starts neutral and fills in once the image is decoded.
function tileTexture(bytes, neutral) {
  const data = new Uint8Array(N * N * 4), tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const a = new Float32Array(N * N); for (let i = 0; i < a.length; i++) a[i] = rnd();
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const X = (x + 1) % N, Y = (y + 1) % N, i = y * N + x, v = (a[i] + a[y * N + X] + a[Y * N + x] + a[Y * N + X]) / 4;
    data[i * 4] = neutral[0]; data[i * 4 + 1] = neutral[1]; data[i * 4 + 2] = neutral[2]; data[i * 4 + 3] = Math.max(0, Math.min(255, 127 + (v - 0.5) * 420));
  }
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
  waits.push((async () => {
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/webp' })), c = document.createElement('canvas'); c.width = N; c.height = N * 3;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0);
    for (let k = 0; k < 3; k++) { const d = x.getImageData(0, k * N, N, N).data; for (let i = 0; i < N * N; i++) data[i * 4 + k] = d[i * 4]; }
    bmp.close(); tex.needsUpdate = true;
  })().catch(e => console.warn('weapon detail map: ' + e)));
  return tex;
}
export const surfTexture = tileTexture(surfData, [40, 128, 128]);      // scratches, smudges, wood, grain
export const clothTexture = tileTexture(clothData, [128, 128, 40]);    // leather, weave, scratches, grain
export const weaponTexturesReady = Promise.all(waits);

const VARY = 'varying vec2 vWUv; varying vec4 vTint; varying vec4 vSurf; varying vec3 vEdge;\n';
const FRAG = /* glsl */`
uniform sampler2D tSurf;
float wKind, wRgh, wMet, wAO;
float wHeight(vec2 uv) {                                   // micro relief in inches
  if (wKind == 1.0) return texture2D(tSurf, vec2(uv.y * 0.15, uv.x * 0.05)).b * 0.005;
  if (wKind == 2.0) return texture2D(tSurf, uv * 0.3).a * 0.02;
  if (wKind == 3.0) return texture2D(tSurf, uv * 0.3).r * -0.0012;
  if (wKind == 5.0) return texture2D(tSurf, uv * 0.42).a * 0.0035;
  if (wKind == 7.0) return texture2D(tSurf, uv * vec2(0.5, 1.9)).a * 0.008;
  vec4 t = texture2D(tSurf, uv * 0.21); return t.a * 0.0012 - t.r * 0.002;
}
`;
const COLOR = /* glsl */`
{
  // MSAA extrapolates varyings at triangle edges: clamp them, pow() of a negative colour is NaN and sparkles
  wKind = floor(vSurf.w * 7.97 + 0.5); wRgh = vSurf.x; wMet = vSurf.y; wAO = saturate(vTint.a);
  vec3 base = pow(max(vTint.rgb, 0.0), vec3(2.2)); float W = vSurf.z;
  if (wKind != 4.0) {
    vec4 a = texture2D(tSurf, vWUv * 0.21), b = texture2D(tSurf, vWUv.yx * 0.057 + vec2(0.31, 0.77));
    float ed = min(vEdge.x, min(vEdge.y, vEdge.z)), brk = a.g * 0.55 + b.g * 0.75 - 0.15, aa = fwidth(ed) + 0.003;
    vec3 under = vec3(0.4, 0.39, 0.37); float uR = 0.34, uM = 1.0;
    if (wKind == 1.0) {
      float g = texture2D(tSurf, vec2(vWUv.y * 0.15, vWUv.x * 0.05)).b, big = texture2D(tSurf, vec2(vWUv.y * 0.043 + 0.4, vWUv.x * 0.013)).b;
      base *= mix(0.4, 1.45, smoothstep(0.1, 0.9, g * 0.7 + big * 0.3)) * mix(0.7, 1.25, big);
      wRgh += (0.5 - g) * 0.16; under = base * 1.5 + vec3(0.05, 0.03, 0.015); uR = 0.6; uM = 0.0;
    } else if (wKind == 3.0) { under = base * 1.1; uR = wRgh - 0.06; wRgh += (a.r - 0.2) * 0.3; base *= 0.9 + a.g * 0.2; }
    else if (wKind == 6.0) { under = vec3(0.3, 0.29, 0.27); uR = 0.42; base *= 0.86 + b.g * 0.28; }
    else if (wKind == 7.0) { under = base; uR = wRgh; uM = 0.0; }
    else if (wKind != 0.0) { under = base * 2.1 + 0.018; uR = max(0.3, wRgh - 0.2); uM = 0.0; base *= 0.85 + b.g * 0.3; }
    else base *= 0.82 + a.g * 0.36;
    float chip = texture2D(tSurf, vWUv * 0.63 + 0.21).g; float ew = W * smoothstep(0.42, 0.95, brk + (chip - 0.5) * 0.7) * 0.085;
    float wear = (1.0 - smoothstep(ew * 0.5 - aa * 0.5, ew + aa, ed)) * smoothstep(0.0, 0.012, ew);
    float scr = smoothstep(0.5, 0.95, a.r) * smoothstep(0.42, 0.75, b.g) * W;
    wear = clamp(max(wear * 0.62, scr * 0.4), 0.0, 1.0);
    wRgh = clamp(wRgh + (a.g - 0.5) * 0.2 + (b.g - 0.5) * 0.18, 0.14, 1.0);
    base = mix(base, under, wear); wRgh = mix(wRgh, uR, wear); wMet = mix(wMet, uM, wear);
    float dust = (1.0 - wAO) * 0.16 * smoothstep(0.35, 0.7, a.g); base = mix(base, vec3(0.3, 0.235, 0.16), dust); wMet *= 1.0 - dust; wRgh = mix(wRgh, 0.9, dust);
  }
  diffuseColor.rgb = base;
}
`;
const NORMAL = /* glsl */`
if (wKind != 4.0) {
  vec2 ux = dFdx(vWUv), uy = dFdy(vWUv); float h0 = wHeight(vWUv); vec2 dh = vec2(wHeight(vWUv + ux) - h0, wHeight(vWUv + uy) - h0);
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1) * faceDirection;
  normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
}
`;
// shared by gloves and weapons: baked occlusion on ambient light and, softer, on direct highlights
export const AO_FRAG = /* glsl */`
{ float o = wAO; reflectedLight.indirectDiffuse *= o; float nv = saturate(dot(normal, normalize(vViewPosition)));
  float so = saturate(pow(nv + o, exp2(-16.0 * roughnessFactor - 1.0)) - 1.0 + o); reflectedLight.indirectSpecular *= so * mix(0.55, 1.0, o);
  reflectedLight.directSpecular *= smoothstep(0.0, 0.7, o); reflectedLight.directDiffuse *= mix(0.55, 1.0, smoothstep(0.0, 0.8, o)); }
`;

function make(name) {
  const m = new THREE.MeshStandardMaterial({ name, color: 0xffffff, roughness: 0.5, metalness: 0.5 });
  return patchMaterial(m, 'weapon-surface', s => {
    s.uniforms.tSurf = { value: surfTexture };
    s.vertexShader = 'attribute vec4 aTint; attribute vec4 aSurf; attribute vec3 aEdge;\n' + VARY + inject(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvWUv = uv; vTint = aTint; vSurf = aSurf; vEdge = aEdge;');
    let f = s.fragmentShader;
    f = inject(f, '#include <common>', '#include <common>\n' + VARY + FRAG);
    f = inject(f, '#include <color_fragment>', '#include <color_fragment>\n' + COLOR);
    f = inject(f, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = wRgh;');
    f = inject(f, '#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = wMet;');
    f = inject(f, '#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + NORMAL);
    f = inject(f, '#include <aomap_fragment>', '#include <aomap_fragment>\n' + AO_FRAG);
    s.fragmentShader = f;
  });
}
// separate instances so the first-person pass and the world pass can receive different lighting patches
export const viewMaterial = make('weapon-view');
export const worldMaterial = make('weapon-world');
