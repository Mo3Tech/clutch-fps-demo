// Several systems need to inject GLSL into the same MeshStandardMaterial (lightmaps, probes, triplanar cloth...).
// Assigning material.onBeforeCompile directly would overwrite someone else's patch, so always go through this.
// Note: material.clone() does not carry patches over. Re-apply them on the clone.
export function patchMaterial(material, key, fn) {
  const list = material.__patches || (material.__patches = []);
  list.push({ key, fn });
  material.onBeforeCompile = (shader, renderer) => { for (const p of material.__patches) p.fn(shader, renderer); };
  material.customProgramCacheKey = () => material.__patches.map(p => p.key).join('|');
  material.needsUpdate = true;
  return material;
}

// Replaces a chunk of shader source and complains loudly if three.js renamed it.
export function inject(src, find, replacement) {
  if (!src.includes(find)) { console.error('shader patch target missing: ' + find); return src; }
  return src.replace(find, () => replacement);
}
