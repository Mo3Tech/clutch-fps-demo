// Third-person soldiers: skinned body, procedural animation, ragdoll deaths.
//   await loadSoldiers();  const s = createSoldier({ team: 'CT', variant: 2 });  scene.add(s.root);
//   each frame: s.update(dt, state)      on death: s.die(hit, trace), keep calling s.update(dt)      respawn: s.reset()
import * as THREE from 'three';
import { NB } from './soldier-rig.js';
import { Animator } from './soldier-anim.js';
import { Ragdoll } from './soldier-ragdoll.js';
import { loadLook, makeGeometry, makeMaterial } from './soldier-look.js';

let loading = null;
export function loadSoldiers() { return loading || (loading = loadLook()); }

// Only uploads bone matrices that the Animator has written. No Bone objects, no matrix multiplications by three.js.
class RigSkeleton extends THREE.Skeleton {
  constructor() {
    super([], []);
    const size = Math.max(4, Math.ceil(Math.sqrt(NB * 4) / 4) * 4);
    this.boneMatrices = new Float32Array(size * size * 4);
    this.boneTexture = new THREE.DataTexture(this.boneMatrices, size, size, THREE.RGBAFormat, THREE.FloatType);
    this.boneTexture.needsUpdate = true;
  }
  update() {}
  computeBoneTexture() { return this; }
}

const _v = new THREE.Vector3(), _m = new THREE.Matrix4();

export class Soldier {
  constructor({ team = 'CT', variant = 0 } = {}) {
    this.team = team === 'T' ? 'T' : 'CT'; this.variant = ((variant | 0) % 5 + 5) % 5;
    this.root = new THREE.Group(); this.root.name = 'soldier-' + this.team + this.variant;
    this.material = makeMaterial(this.team, this.variant); this.materials = [this.material];
    this.geometry = makeGeometry(this.team, this.variant); // [lod0, lod1], shared between soldiers
    this.skeleton = new RigSkeleton();
    const m = this.mesh = new THREE.SkinnedMesh(this.geometry[0], this.material);
    m.bindMode = THREE.DetachedBindMode; m.bind(this.skeleton, _m.identity());
    m.castShadow = m.receiveShadow = true; m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 36, 0), 52);
    this.root.add(m);
    this.holder = new THREE.Group(); this.holder.name = 'weapon'; this.holder.matrixAutoUpdate = false; this.root.add(this.holder);
    this.weapon = null; this.hold = 'rifle'; this.lod = 0;
    this.anim = new Animator(); this.doll = new Ragdoll(this.anim); this.dead = false; this.vel = new THREE.Vector3();
    this.anim.setHold('rifle', null, null, false);
  }

  // group: a model from createWeaponModel() (barrel along -Z, origin at the right-hand grip) or null
  setWeapon(group, hold = 'rifle') {
    if (this.weapon && this.weapon !== group) this.holder.remove(this.weapon);
    this.weapon = group || null; this.hold = hold;
    const a = group && group.userData && group.userData.anchors;
    if (group) this.holder.add(group);
    const at = k => (a && a[k] ? a[k].pos || a[k].position || a[k] : null);
    this.anim.setHold(hold, at('leftHand'), at('mag') || at('magazine'), !!group);
  }

  update(dt, s) {
    if (this.dead) {
      if (this.doll.update(dt)) { this.flush(); const h = this.anim.P; this.mesh.boundingSphere.center.set(h[0], h[1], h[2]); }
      return;
    }
    if (!s) return;
    this.anim.update(dt, s); this.vel.set(s.vx || 0, s.vy || 0, s.vz || 0);
    this.root.position.set(s.x, s.y, s.z);
    this.flush();
  }

  flush() {
    const a = this.anim; a.write(this.skeleton.boneMatrices); this.skeleton.boneTexture.needsUpdate = true;
    if (this.weapon) {
      const e = this.holder.matrix.elements, r = a.gunR, p = a.gunP;
      e[0] = r[0]; e[1] = r[1]; e[2] = r[2]; e[4] = r[3]; e[5] = r[4]; e[6] = r[5]; e[8] = r[6]; e[9] = r[7]; e[10] = r[8]; e[12] = p[0]; e[13] = p[1]; e[14] = p[2];
      this.holder.matrixWorldNeedsUpdate = true;
    }
  }

  // hit: { dx, dy, dz, force, group }. force 1 = a rifle bullet, 2-3 = sniper or explosion; above 12 it is read as units/s.
  die(hit, trace) {
    if (this.dead) return;
    this.dead = true; if (this.anim.fresh) this.anim.update(0, { x: this.root.position.x, y: this.root.position.y, z: this.root.position.z, yaw: 0, pitch: 0, crouch: 0 });
    this.doll.start(hit || {}, trace, this.vel.x, this.vel.y, this.vel.z); this.flush();
    this.mesh.boundingSphere.radius = 60;
  }

  reset() {
    this.dead = false; this.anim.reset(); this.doll.active = false; this.mesh.boundingSphere.center.set(0, 36, 0); this.mesh.boundingSphere.radius = 52;
  }

  get asleep() { return this.dead && this.doll.asleep; }

  getMuzzle(out) { // world space
    const a = this.anim, r = a.gunR, p = a.gunP, u = this.weapon && this.weapon.userData, m = u && u.anchors && u.anchors.muzzle, q = m ? m.pos || m.position || m : null;
    const x = q ? q.x : 0, y = q ? q.y : 1.8, z = q ? q.z : -((u && u.length) || 24) * 0.7;
    return out.set(a.x + p[0] + r[0] * x + r[3] * y + r[6] * z, a.y + p[1] + r[1] * x + r[4] * y + r[7] * z, a.z + p[2] + r[2] * x + r[5] * y + r[8] * z);
  }

  getHead(out) { const a = this.anim, h = a.headC; return out.set(a.x + h[0], a.y + h[1], a.z + h[2]); }

  setLod(l) { l = l ? 1 : 0; if (l !== this.lod) { this.lod = l; this.mesh.geometry = this.geometry[l]; } }

  dispose() { this.skeleton.dispose(); this.material.dispose(); }
}

export function createSoldier(opts) { return new Soldier(opts); }
