// Realistic props for the town map, made from Poly Haven models (CC0, see assets/props/SOURCE.txt).
//
//   const props = await loadProps({ anisotropy: 4 });
//   props.Barrel_01 -> { geometry, material, foliage?: { geometry, material }, size: [x, y, z], solid: [x, y, z], tris, mount }
//
// Geometry is plain indexed Float32 position / normal / uv in inches, at natural size. Origin: bottom centre (floor),
// back centre on the wall plane facing +Z (wall), top centre (ceiling); trees stand on their trunk.
// solid = box worth colliding with: the pot of a plant, the trunk of a tree, the pole of a lamp, otherwise the whole size.
// All props share 4 materials (3 opaque atlases, 1 leaf atlas): merge placed copies by material, patch each material once.
// The leaf material is alpha tested and double sided; shrubs use it as their only material.
import * as THREE from 'three';
import geometryBin from '../../assets/props/geometry.bin';
import FILES from '../../assets/props/textures.js';
import { inject, patchMaterial } from '../render/patch.js';
import { decodeMesh } from './props-decode.js';
import { PROP_ATLASES, PROP_INFO, PROP_NAMES } from './props-info.js';

export { PROP_INFO, PROP_NAMES };

async function texture(bytes, srgb, anisotropy) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const t = new THREE.Texture(bitmap);
  t.flipY = false;                                   // glTF style uvs: v runs down
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

async function atlasMaterial({ id, foliage }, anisotropy) {
  const [map, normalMap, arm] = await Promise.all(FILES[id].map((b, i) => texture(b, i === 0, anisotropy)));
  const m = new THREE.MeshStandardMaterial({
    map, normalMap, aoMap: arm, roughnessMap: arm, metalnessMap: arm, roughness: 1, metalness: 1,
    ...(foliage ? { alphaTest: 0.4, side: THREE.DoubleSide } : {})
  });
  m.name = 'prop-atlas-' + id;
  // Leaves let light through: keep the stored normal on both sides instead of turning it round on back faces.
  if (foliage) patchMaterial(m, 'prop-leaves', s => { s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')); });
  return m;
}

function toGeometry(data, mesh) {
  const d = decodeMesh(data, mesh), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(d.uvs, 2));
  g.setIndex(new THREE.BufferAttribute(Uint16Array.from(d.indices), 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

let cache;
export function loadProps({ anisotropy = 4 } = {}) {
  return cache ||= (async () => {
    const data = new Uint8Array(await new Response(new Blob([geometryBin]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    const materials = Object.fromEntries(await Promise.all(PROP_ATLASES.map(async a => [a.id, await atlasMaterial(a, anisotropy)])));
    const out = {};
    for (const name of PROP_NAMES) {
      const { mesh, leaves, size, solid, mount, tris } = PROP_INFO[name];
      const p = out[name] = { geometry: toGeometry(data, mesh), material: materials[mesh.atlas], size: [...size], solid: [...(solid || size)], tris, mount };
      if (leaves) p.foliage = { geometry: toGeometry(data, leaves), material: materials[leaves.atlas] };
    }
    return out;
  })();
}
