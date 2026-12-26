// Aegis-inspired city destruction, fracture craters, tumbling rubble & weapon explosions.
// FREE ROAM ONLY — no portal/rift/invasion/carrier mechanics.
import * as THREE from 'three/webgpu';
import { GFX, triggerHaptic } from './device-profile.js';

// Bake one crisp procedural fracture/scorch crater texture (reused by all crater decals)
function createCraterTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2, cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Outer soot wash
  const soot = ctx.createRadialGradient(cx, cy, 10, cx, cy, 124);
  soot.addColorStop(0.0, 'rgba(12, 9, 8, 0.96)');
  soot.addColorStop(0.45, 'rgba(26, 20, 18, 0.85)');
  soot.addColorStop(0.75, 'rgba(42, 36, 32, 0.35)');
  soot.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = soot;
  ctx.fillRect(0, 0, size, size);

  // Jagged concrete fracture rim
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  const pts = 22;
  for (let i = 0; i <= pts; i++) {
    const a = (i / pts) * Math.PI * 2;
    const r = 46 + (Math.sin(i * 5.7) * 0.5 + 0.5) * 28 + Math.cos(i * 11.3) * 10;
    const px = Math.cos(a) * r, py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = '#181412';
  ctx.fill();
  ctx.strokeStyle = '#9a8e7e';
  ctx.lineWidth = 4;
  ctx.stroke();

  // Radiating fracture cracks
  ctx.strokeStyle = 'rgba(15, 11, 10, 0.92)';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + Math.sin(i * 3.1) * 0.25;
    ctx.lineWidth = i % 2 === 0 ? 3.2 : 1.8;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 40, Math.sin(a) * 40);
    let r = 40;
    let curA = a;
    for (let s = 0; s < 4; s++) {
      r += 16 + ((i * 7 + s * 13) % 14);
      curA += Math.sin(i * 4 + s * 2.7) * 0.22;
      ctx.lineTo(Math.cos(curA) * r, Math.sin(curA) * r);
    }
    ctx.stroke();
  }

  // Exposed twisted steel rebar inside hole
  ctx.strokeStyle = '#4a3d35';
  ctx.lineWidth = 2.6;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 58, Math.sin(a) * 58);
    ctx.lineTo(Math.cos(a + 0.25) * 18, Math.sin(a + 0.25) * 18);
    ctx.stroke();
  }

  // Hot ember inner glow (gives Aegis-style molten blast read)
  const ember = ctx.createRadialGradient(0, 0, 2, 0, 0, 46);
  ember.addColorStop(0.0, 'rgba(255, 115, 35, 0.55)');
  ember.addColorStop(0.55, 'rgba(180, 45, 12, 0.28)');
  ember.addColorStop(1.0, 'rgba(20, 12, 8, 0.0)');
  ctx.fillStyle = ember;
  ctx.beginPath();
  ctx.arc(0, 0, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftDiscTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.88)');
  g.addColorStop(0.52, 'rgba(255,255,255,0.28)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// Ray vs AABB slab test (returns distance >= 0 or -1)
function rayBox(ox, oy, oz, dx, dy, dz, minX, minY, minZ, maxX, maxY, maxZ, maxDist) {
  let tmin = 0, tmax = maxDist;
  let nx = 0, ny = 0, nz = 0;

  if (Math.abs(dx) < 1e-7) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv, t2 = (maxX - ox) * inv;
    let n = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n = 1; }
    if (t1 > tmin) { tmin = t1; nx = n; ny = 0; nz = 0; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (Math.abs(dy) < 1e-7) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - oy) * inv, t2 = (maxY - oy) * inv;
    let n = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n = 1; }
    if (t1 > tmin) { tmin = t1; nx = 0; ny = n; nz = 0; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (Math.abs(dz) < 1e-7) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv, t2 = (maxZ - oz) * inv;
    let n = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; n = 1; }
    if (t1 > tmin) { tmin = t1; nx = 0; ny = 0; nz = n; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  return { dist: tmin, nx, ny, nz };
}

export class DestructionSystem {
  constructor(scene, allColliders, buildingSlices, hooks = {}) {
    this.scene = scene;
    this.colliders = allColliders;
    this.slicesById = new Map();
    this.hooks = hooks; // { onDamage, onCollapse, onScore, onShake, onHeat, getTrafficTargets, getPoliceTargets }

    this.group = new THREE.Group();
    this.group.name = 'DestructionSystem';
    scene.add(this.group);

    // Map building records (from building-footprints.js) to colliders so blasts carve/collapse real meshes
    this.buildings = [];
    this.savedPositions = new Map(); // collider -> Float32Array backup (lazy, zero cost for untouched buildings)
    this.rubbleMounds = [];
    this.collapsedCount = 0;
    this.damageValue = 0;

    if (buildingSlices && buildingSlices.length) {
      for (const slice of buildingSlices) {
        const list = this.slicesById.get(slice.id);
        if (list) list.push(slice);
        else this.slicesById.set(slice.id, [slice]);
      }
    }

    // Build fast building list with HP proportional to height & footprint area
    for (const c of allColliders) {
      if (!c || (c.maxY ?? 0) < 4) continue;
      const w = Math.max(4, c.maxX - c.minX);
      const d = Math.max(4, c.maxZ - c.minZ);
      const h = c.maxY - (c.minY ?? 0);
      c._origMaxY = c.maxY;
      c._destroyed = false;
      c._maxHp = Math.min(950, Math.max(95, 70 + h * 4.2 + Math.sqrt(w * d) * 2.5));
      c._hp = c._maxHp;
      c._hits = 0;
      // Match slice by bbox center proximity if polygon-id present
      if (c.polygon && this.slicesById.size > 0) {
        c._slices = c._buildingId != null ? (this.slicesById.get(c._buildingId) || null) : null;
      }
      this.buildings.push(c);
    }

    // Link slices to colliders using bounding-box overlap for buildings without explicit IDs
    if (buildingSlices && buildingSlices.length) {
      const cells = new Map();
      const CELL = 96;
      for (const b of this.buildings) {
        const cx = (b.minX + b.maxX) * 0.5;
        const cz = (b.minZ + b.maxZ) * 0.5;
        const key = `${Math.floor(cx / CELL)},${Math.floor(cz / CELL)}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(b);
      }
      for (const s of buildingSlices) {
        const ix = Math.floor(s.cx / CELL);
        const iz = Math.floor(s.cz / CELL);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const list = cells.get(`${ix + dx},${iz + dz}`);
            if (!list) continue;
            for (const b of list) {
              if (b._slices && b._slices.includes(s)) continue;
              const overlap = b.minX < s.maxX && b.maxX > s.minX && b.minZ < s.maxZ && b.maxZ > s.minZ;
              if (overlap && Math.abs(b.maxY - s.top) < 2.0) {
                (b._slices ||= []).push(s);
              }
            }
          }
        }
      }
    }

    // Shared geometries & materials (pooled for Adreno 619 efficiency)
    this.craterTex = createCraterTexture();
    this.discTex = createSoftDiscTexture();
    this.craterGeo = new THREE.PlaneGeometry(1, 1);
    this.craterMat = new THREE.MeshBasicNodeMaterial({
      map: this.craterTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      side: THREE.DoubleSide
    });
    this.craters = [];
    this.craterCursor = 0;

    // Tumbling rubble slabs pool (Aegis collapse.js style)
    this.rubblePool = [];
    const slabGeo = new THREE.BoxGeometry(1, 1, 1);
    this.rubbleMats = [
      new THREE.MeshStandardNodeMaterial({ color: 0x8f887e, roughness: 0.88, metalness: 0.08 }), // concrete
      new THREE.MeshStandardNodeMaterial({ color: 0x3b3532, roughness: 0.85, metalness: 0.25 }), // charred facade
      new THREE.MeshStandardNodeMaterial({ color: 0x5c534c, roughness: 0.55, metalness: 0.65 }), // steel girder
      new THREE.MeshStandardNodeMaterial({ color: 0x7ea5b8, roughness: 0.25, metalness: 0.55 })  // shattered glass
    ];
    for (let i = 0; i < GFX.maxRubble; i++) {
      const m = new THREE.Mesh(slabGeo, this.rubbleMats[i % this.rubbleMats.length]);
      m.visible = false;
      m.castShadow = false;
      m.receiveShadow = false;
      this.group.add(m);
      this.rubblePool.push({
        mesh: m, active: false, rest: false, life: 0,
        vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, sy: 0.5
      });
    }
    this.rubbleCursor = 0;

    // Active explosion domes & shockwave rings
    this.fireGeo = new THREE.SphereGeometry(1, 12, 10);
    this.ringGeo = new THREE.RingGeometry(0.72, 1.0, 24);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.fireballs = [];
    this.shockwaves = [];
    this.smokePuffs = [];
    this.beams = [];
    this.projectiles = [];

    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshBasicNodeMaterial({
        color: 0xff6a1a,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const m = new THREE.Mesh(this.fireGeo, mat);
      m.visible = false;
      this.group.add(m);
      this.fireballs.push({ mesh: m, mat, active: false, age: 0, maxAge: 0.4, maxR: 5, isNuke: false });
    }
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicNodeMaterial({
        color: 0xffd27a,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending
      });
      const m = new THREE.Mesh(this.ringGeo, mat);
      m.visible = false;
      this.group.add(m);
      this.shockwaves.push({ mesh: m, mat, active: false, age: 0, maxAge: 0.5, maxR: 12 });
    }
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.MeshBasicNodeMaterial({
        map: this.discTex,
        color: 0x3b3532,
        transparent: true,
        opacity: 0.7,
        depthWrite: false
      });
      const m = new THREE.Mesh(smokeGeo, mat);
      m.visible = false;
      this.group.add(m);
      this.smokePuffs.push({ mesh: m, mat, active: false, age: 0, maxAge: 2.0, vx: 0, vy: 0, vz: 0, startSize: 2, endSize: 10 });
    }
    // Spark pool (single MeshBasic boxes — fast on mobile)
    const sparkGeo = new THREE.BoxGeometry(0.18, 0.18, 0.85);
    this.sparks = [];
    for (let i = 0; i < Math.min(GFX.maxSparks, 80); i++) {
      const mat = new THREE.MeshBasicNodeMaterial({ color: 0xffc864, transparent: true, opacity: 1 });
      const m = new THREE.Mesh(sparkGeo, mat);
      m.visible = false;
      this.group.add(m);
      this.sparks.push({ mesh: m, mat, active: false, age: 0, maxAge: 0.5, vx: 0, vy: 0, vz: 0 });
    }
    this.sparkCursor = 0;

    // Beam / tracer pool
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicNodeMaterial({
        color: 0x35e6ff,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const m = new THREE.Mesh(beamGeo, mat);
      m.visible = false;
      this.group.add(m);
      this.beams.push({ mesh: m, mat, active: false, age: 0, maxAge: 0.14 });
    }
    this.beamCursor = 0;

    // Shared projectile meshes (grenade/rocket/nuke)
    this.projGeo = new THREE.SphereGeometry(0.32, 8, 8);
    this._tmpV = new THREE.Vector3();
    this._tmpQ = new THREE.Quaternion();
    this._zAxis = new THREE.Vector3(0, 0, 1);
    this._nVec = new THREE.Vector3();
  }

  // Fast raycast against intact buildings, ground plane, traffic & police
  raycast(origin, dir, maxDist = 220) {
    let bestDist = maxDist;
    let bestHit = null;

    // 1. Ground plane (y = 0.22)
    if (dir.y < -1e-4) {
      const tg = (0.22 - origin.y) / dir.y;
      if (tg >= 0 && tg < bestDist) {
        bestDist = tg;
        bestHit = {
          point: new THREE.Vector3(origin.x + dir.x * tg, 0.22, origin.z + dir.z * tg),
          normal: new THREE.Vector3(0, 1, 0),
          dist: tg,
          type: 'ground'
        };
      }
    }

    // 2. Buildings (spatial coarse check + AABB slab)
    const minRx = Math.min(origin.x, origin.x + dir.x * maxDist) - 4;
    const maxRx = Math.max(origin.x, origin.x + dir.x * maxDist) + 4;
    const minRz = Math.min(origin.z, origin.z + dir.z * maxDist) - 4;
    const maxRz = Math.max(origin.z, origin.z + dir.z * maxDist) + 4;

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b._destroyed) continue;
      if (b.maxX < minRx || b.minX > maxRx || b.maxZ < minRz || b.minZ > maxRz) continue;
      const hit = rayBox(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, b.minX, b.minY ?? 0, b.minZ, b.maxX, b.maxY, b.maxZ, bestDist);
      if (hit && hit.dist < bestDist) {
        bestDist = hit.dist;
        bestHit = {
          point: new THREE.Vector3(origin.x + dir.x * hit.dist, origin.y + dir.y * hit.dist, origin.z + dir.z * hit.dist),
          normal: new THREE.Vector3(hit.nx, hit.ny, hit.nz),
          dist: hit.dist,
          type: 'building',
          building: b
        };
      }
    }

    // 3. Police targets
    const police = this.hooks.getPoliceTargets ? this.hooks.getPoliceTargets() : null;
    if (police) {
      for (const p of police) {
        if (!p.alive) continue;
        const r = p.radius || 2.4;
        const dx = p.x - origin.x, dy = (p.y + (p.air ? 1.5 : 1.1)) - origin.y, dz = p.z - origin.z;
        const proj = dx * dir.x + dy * dir.y + dz * dir.z;
        if (proj < 0 || proj > bestDist) continue;
        const dSq = (dx * dx + dy * dy + dz * dz) - proj * proj;
        if (dSq <= r * r) {
          const hitD = Math.max(0, proj - Math.sqrt(r * r - dSq));
          if (hitD < bestDist) {
            bestDist = hitD;
            bestHit = {
              point: new THREE.Vector3(origin.x + dir.x * hitD, origin.y + dir.y * hitD, origin.z + dir.z * hitD),
              normal: new THREE.Vector3(0, 1, 0),
              dist: hitD,
              type: 'police',
              unit: p
            };
          }
        }
      }
    }

    // 4. Traffic buses, vans, cars & street NPCs (so bullets/beams/rockets HIT them directly instead of passing through!)
    const traffic = this.hooks.getTrafficTargets ? this.hooks.getTrafficTargets() : null;
    if (traffic) {
      const testSphere = (sx, sy, sz, r, type, ref) => {
        const dx = sx - origin.x, dy = sy - origin.y, dz = sz - origin.z;
        const proj = dx * dir.x + dy * dir.y + dz * dir.z;
        if (proj < 0 || proj > bestDist) return;
        const dSq = (dx * dx + dy * dy + dz * dz) - proj * proj;
        if (dSq <= r * r) {
          const hitD = Math.max(0, proj - Math.sqrt(r * r - dSq));
          if (hitD < bestDist) {
            bestDist = hitD;
            bestHit = {
              point: new THREE.Vector3(origin.x + dir.x * hitD, origin.y + dir.y * hitD, origin.z + dir.z * hitD),
              normal: new THREE.Vector3(0, 1, 0),
              dist: hitD,
              type,
              ref
            };
          }
        }
      };
      const buses = traffic.buses;
      if (buses) {
        for (let i = 0; i < buses.length; i++) {
          const v = buses[i];
          if (!v || !v.edge || v.x > 90000) continue;
          const sy = Math.sin(v.yaw || 0) * 2.7, cz = Math.cos(v.yaw || 0) * 2.7;
          testSphere(v.x + sy, 1.8, v.z + cz, 2.7, 'traffic', v);
          testSphere(v.x - sy, 1.8, v.z - cz, 2.7, 'traffic', v);
        }
      }
      const cars = traffic.cars;
      if (cars) {
        for (let i = 0; i < cars.length; i++) {
          const v = cars[i];
          if (!v || !v.edge || v.x > 90000) continue;
          const big = v.bodyType === 'van' || v.bodyType === 'pickup' || v.bodyType === 'suv' || v.bodyType === 'minivan';
          testSphere(v.x, big ? 1.25 : 1.0, v.z, big ? 2.65 : 2.25, 'traffic', v);
        }
      }
      const peds = traffic.peds;
      if (peds) {
        for (let i = 0; i < peds.length; i++) {
          const ped = peds[i];
          if (!ped || !ped.placed || ped._killed) continue;
          testSphere(ped.x, 1.05, ped.z, 1.1, 'ped', ped);
        }
      }
    }

    return bestHit;
  }

  spawnBeam(from, to, colorHex, radius = 0.14, duration = 0.14) {
    const b = this.beams[this.beamCursor++ % this.beams.length];
    const dist = Math.max(0.2, from.distanceTo(to));
    b.mesh.position.copy(from).add(to).multiplyScalar(0.5);
    this._tmpV.subVectors(to, from).normalize();
    b.mesh.quaternion.setFromUnitVectors(this._zAxis, this._tmpV);
    b.mesh.scale.set(radius, radius, dist);
    b.mat.color.setHex(colorHex);
    b.mat.opacity = 0.95;
    b.mesh.visible = true;
    b.active = true;
    b.age = 0;
    b.maxAge = duration;
  }

  spawnProjectile(from, dir, weapon, lockUnit = null) {
    const mat = new THREE.MeshBasicNodeMaterial({ color: weapon.nuke ? 0xffe46b : weapon.color });
    const mesh = new THREE.Mesh(this.projGeo, mat);
    mesh.position.copy(from);
    if (weapon.nuke) mesh.scale.setScalar(2.4);
    else if (weapon.id === 'rpg') mesh.scale.set(1.0, 1.0, 2.2);
    this.group.add(mesh);
    this.projectiles.push({
      mesh, mat, weapon, lockUnit,
      x: from.x, y: from.y, z: from.z,
      vx: dir.x * weapon.speed,
      vy: dir.y * weapon.speed + (weapon.id === 'grenade' ? 6.5 : weapon.nuke ? 9.0 : 0),
      vz: dir.z * weapon.speed,
      age: 0,
      maxAge: weapon.fuse || 4.0,
      smokeTimer: 0
    });
  }

  stampCrater(point, normal, radius) {
    let mesh;
    if (this.craters.length < GFX.maxCraters) {
      mesh = new THREE.Mesh(this.craterGeo, this.craterMat);
      this.group.add(mesh);
      this.craters.push(mesh);
    } else {
      mesh = this.craters[this.craterCursor++ % this.craters.length];
    }
    mesh.visible = true;
    mesh.position.copy(point).addScaledVector(normal, 0.14);
    mesh.quaternion.setFromUnitVectors(this._zAxis, normal);
    const s = Math.min(18, Math.max(1.8, radius * 1.45));
    mesh.scale.set(s, s, 1);
  }

  spawnRubble(point, normal, count, speedScale = 1, sizeScale = 1) {
    for (let i = 0; i < count; i++) {
      const r = this.rubblePool[this.rubbleCursor++ % this.rubblePool.length];
      const w = (0.7 + Math.random() * 2.1) * sizeScale;
      const h = (0.35 + Math.random() * 1.3) * sizeScale;
      const d = (0.7 + Math.random() * 2.0) * sizeScale;
      r.mesh.scale.set(w, h, d);
      r.mesh.position.set(
        point.x + (Math.random() - 0.5) * 4.5 * sizeScale,
        Math.max(0.8, point.y + (Math.random() - 0.2) * 3.0),
        point.z + (Math.random() - 0.5) * 4.5 * sizeScale
      );
      r.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      r.mesh.visible = true;
      const out = (8 + Math.random() * 16) * speedScale;
      r.vx = normal.x * out * 0.7 + (Math.random() - 0.5) * out * 1.2;
      r.vy = (7 + Math.random() * 17) * speedScale;
      r.vz = normal.z * out * 0.7 + (Math.random() - 0.5) * out * 1.2;
      r.rx = (Math.random() - 0.5) * 6;
      r.ry = (Math.random() - 0.5) * 6;
      r.rz = (Math.random() - 0.5) * 6;
      r.sy = h * 0.5;
      r.active = true;
      r.rest = false;
      r.life = 14 + Math.random() * 8;
    }
  }

  spawnSmoke(x, y, z, startSize, endSize, colorHex = 0x3b3532, maxAge = 2.0, vy = 5) {
    const s = this.smokePuffs.find((p) => !p.active) || this.smokePuffs[0];
    s.active = true;
    s.age = 0;
    s.maxAge = maxAge;
    s.startSize = startSize;
    s.endSize = endSize;
    s.vx = (Math.random() - 0.5) * 3.5;
    s.vy = vy + Math.random() * 4.0;
    s.vz = (Math.random() - 0.5) * 3.5;
    s.mat.color.setHex(colorHex);
    s.mat.opacity = 0.72;
    s.mesh.position.set(x, y, z);
    s.mesh.scale.setScalar(startSize);
    s.mesh.visible = true;
  }

  spawnSparks(point, normal, count, colorHex, speed = 18) {
    for (let i = 0; i < count; i++) {
      const s = this.sparks[this.sparkCursor++ % this.sparks.length];
      s.active = true;
      s.age = 0;
      s.maxAge = 0.25 + Math.random() * 0.42;
      s.mat.color.setHex(i % 3 === 0 ? 0xffffff : colorHex);
      s.mat.opacity = 1;
      s.mesh.position.copy(point);
      s.vx = (normal.x * 0.6 + (Math.random() - 0.5) * 1.4) * speed * (0.4 + Math.random() * 0.9);
      s.vy = (Math.abs(normal.y) * 0.5 + Math.random() * 1.0) * speed * 0.75;
      s.vz = (normal.z * 0.6 + (Math.random() - 0.5) * 1.4) * speed * (0.4 + Math.random() * 0.9);
      s.mesh.visible = true;
    }
  }

  spawnFireball(point, maxR, colorHex, maxAge, isNuke = false) {
    const f = this.fireballs.find((x) => !x.active) || this.fireballs[0];
    f.active = true;
    f.age = 0;
    f.maxAge = maxAge;
    f.maxR = maxR;
    f.isNuke = isNuke;
    f.mat.color.setHex(colorHex);
    f.mat.opacity = 0.95;
    f.mesh.position.copy(point);
    f.mesh.scale.setScalar(0.5);
    f.mesh.visible = true;
  }

  spawnShockwave(point, maxR, colorHex, maxAge) {
    const r = this.shockwaves.find((x) => !x.active) || this.shockwaves[0];
    r.active = true;
    r.age = 0;
    r.maxAge = maxAge;
    r.maxR = maxR;
    r.mat.color.setHex(colorHex);
    r.mat.opacity = 0.9;
    r.mesh.position.set(point.x, Math.max(0.55, point.y), point.z);
    r.mesh.scale.setScalar(0.8);
    r.mesh.visible = true;
  }

  // Main weapon explosion entrypoint — unique behavior per weapon + Aegis-style damage & collapse
  detonate(point, normal, weapon, directBuilding = null) {
    const r = weapon.blastRadius || 8;
    const isNuke = !!weapon.nuke;
    const isBeam = !!weapon.beam;

    // 1. Visual blast signature tailored to each weapon
    if (isNuke) {
      this.spawnFireball(point, r * 0.95, 0xfff2a6, 1.85, true);
      this.spawnFireball(new THREE.Vector3(point.x, point.y + 34, point.z), r * 0.72, 0xff5a1a, 2.5, true);
      this.spawnShockwave(point, r * 2.1, 0xffe49c, 1.35);
      this.spawnShockwave(new THREE.Vector3(point.x, point.y + 2, point.z), r * 1.4, 0xffffff, 0.9);
      for (let i = 0; i < 12; i++) {
        this.spawnSmoke(
          point.x + (Math.random() - 0.5) * 26,
          point.y + 4 + i * 6.5,
          point.z + (Math.random() - 0.5) * 26,
          10, 44, i % 2 === 0 ? 0x45352e : 0x2a2422, 4.2, 12
        );
      }
      this.spawnRubble(point, normal, 18, 2.1, 1.9);
      this.spawnSparks(point, normal, 36, 0xffd27a, 42);
    } else if (weapon.id === 'rpg') {
      this.spawnFireball(point, r * 0.72, 0xff4a1c, 0.75);
      this.spawnFireball(point, r * 0.42, 0xffe08a, 0.40);
      this.spawnShockwave(point, r * 1.65, 0xffa64d, 0.62);
      this.spawnShockwave(point, r * 1.25, 0xffffff, 0.42);
      for (let i = 0; i < 6; i++) this.spawnSmoke(point.x + (Math.random() - 0.5) * 6, point.y + 2, point.z + (Math.random() - 0.5) * 6, 4, 18, 0x36302d, 2.6, 8);
      this.spawnRubble(point, normal, 10, 1.4, 1.25);
      this.spawnSparks(point, normal, 22, 0xff8c33, 28);
    } else if (weapon.id === 'grenade') {
      this.spawnFireball(point, r * 0.68, 0xff7722, 0.58);
      this.spawnShockwave(point, r * 1.45, 0xffb84d, 0.46);
      for (let i = 0; i < 4; i++) this.spawnSmoke(point.x + (Math.random() - 0.5) * 4, point.y + 1, point.z + (Math.random() - 0.5) * 4, 3, 12, 0x423b37, 2.1, 6);
      this.spawnRubble(point, normal, 7, 1.1, 1.0);
      this.spawnSparks(point, normal, 16, 0xffb347, 22);
    } else if (isBeam) {
      this.spawnFireball(point, r * 0.46, 0x3ef0ff, 0.28);
      this.spawnShockwave(point, r * 0.95, 0x9cf7ff, 0.26);
      this.spawnSmoke(point.x, point.y + 1, point.z, 2.5, 9, 0x5c6f78, 1.3, 5);
      this.spawnRubble(point, normal, 4, 0.9, 0.85);
      this.spawnSparks(point, normal, 16, 0x5be8ff, 26);
    } else if (weapon.id === 'shotgun') {
      this.spawnFireball(point, r * 0.55, 0xffb347, 0.20);
      this.spawnRubble(point, normal, 2, 0.65, 0.5);
      this.spawnSparks(point, normal, 8, 0xffcf70, 16);
    } else {
      this.spawnFireball(point, r * 0.48, weapon.color, 0.18);
      this.spawnSparks(point, normal, 6, weapon.color, 14);
    }

    // 2. Crater decal on facade or ground
    if (weapon.id !== 'repulsor' || Math.random() < 0.55) {
      this.stampCrater(point, normal, r * (isNuke ? 0.5 : 0.65));
    }

    // 3. Feedback
    this.hooks.onShake?.(weapon.shake || 0.35);
    this.hooks.onHeat?.(weapon.heat || 0.5);
    triggerHaptic(weapon.hapticMs || 35, weapon.hapticAmp || 180);

    // 4. Damage nearby buildings
    let totalDamageDealt = 0;
    let collapsedNow = 0;
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b._destroyed) continue;
      if (b !== directBuilding) {
        const cx = Math.max(b.minX, Math.min(point.x, b.maxX));
        const cy = Math.max(b.minY ?? 0, Math.min(point.y, b.maxY));
        const cz = Math.max(b.minZ, Math.min(point.z, b.maxZ));
        const dist = Math.hypot(point.x - cx, point.y - cy, point.z - cz);
        if (dist > r) continue;
      }
      const dist = b === directBuilding ? 0 : Math.hypot(
        point.x - Math.max(b.minX, Math.min(point.x, b.maxX)),
        point.y - Math.max(b.minY ?? 0, Math.min(point.y, b.maxY)),
        point.z - Math.max(b.minZ, Math.min(point.z, b.maxZ))
      );
      const falloff = Math.max(0.25, 1 - dist / (r + 1));
      const dmg = weapon.damage * falloff;
      b._hp -= dmg;
      b._hits++;
      totalDamageDealt += Math.round(dmg);

      // Half-health structural slab peel (Aegis collapse.js style)
      if (b._hp > 0 && b._hp < b._maxHp * 0.5 && !b._halfSpawned) {
        b._halfSpawned = true;
        this.spawnRubble(new THREE.Vector3((b.minX + b.maxX) * 0.5, b.maxY * 0.45, (b.minZ + b.maxZ) * 0.5), normal, 6, 0.85, 1.8);
      }

      if (b._hp <= 0) {
        this.collapseBuilding(b, normal);
        collapsedNow++;
      }
    }

    if (totalDamageDealt > 0) {
      this.damageValue += totalDamageDealt * 10;
      this.hooks.onDamage?.(totalDamageDealt, collapsedNow);
    }

    // 5. Damage police units inside generous approximate blast radius (air choppers get wider splash!)
    const police = this.hooks.getPoliceTargets ? this.hooks.getPoliceTargets() : null;
    if (police) {
      for (const p of police) {
        if (!p.alive) continue;
        const py = p.y + (p.air ? 1.5 : 1.0);
        const d = Math.hypot(p.x - point.x, py - point.y, p.z - point.z);
        const splashPad = p.air ? 14.0 : 8.5;
        if (d <= r + splashPad) {
          this.hooks.onHitPolice?.(p, weapon.damage * Math.max(0.48, 1 - d / (r + splashPad + 2)), point);
        }
      }
    }

    // 6. Push/wreck nearby traffic cars visually via hook & destroy lamps/trees/buses/vans/cars/NPCs in blast radius!
    this.hooks.onBlastCars?.(point, r, weapon.damage);
    this.hooks.onBlastArea?.(point, r, weapon.damage || 100);
  }

  // Collapse building geometry in-place inside its merged chunk + open its collision!
  collapseBuilding(b, normal) {
    if (b._destroyed) return;
    b._destroyed = true;
    b._hp = 0;
    this.collapsedCount++;
    this.damageValue += 2500;

    // Lower collision ceiling so cars, player, and Iron Man can literally fly/drive right over the ruin!
    b.maxY = 2.0;

    // Collapse actual vertices in the building's chunk(s) down to a ragged rubble height
    const cx = (b.minX + b.maxX) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const h = b._origMaxY || 25;

    if (b._slices && b._slices.length) {
      for (const s of b._slices) {
        const attr = s.mesh.geometry.attributes.position;
        if (!attr) continue;
        const arr = attr.array;
        const startF = s.vStart * 3;
        const endF = (s.vStart + s.vCount) * 3;
        if (!this.savedPositions.has(s)) {
          this.savedPositions.set(s, arr.slice(startF, endF));
        }
        for (let k = startF; k < endF; k += 3) {
          const vx = arr[k], vy = arr[k + 1], vz = arr[k + 2];
          if (vy > 0.3) {
            const jagged = 1.2 + Math.abs(Math.sin(vx * 0.43 + vz * 0.31)) * 2.8;
            arr[k + 1] = Math.min(vy, jagged);
          }
        }
        attr.addUpdateRange(startF, endF - startF);
        attr.needsUpdate = true;
      }
    } else {
      // Fallback visual ruin slab for landmarks without slice tags
      const moundGeo = new THREE.BoxGeometry(Math.max(4, b.maxX - b.minX) * 0.85, 3.2, Math.max(4, b.maxZ - b.minZ) * 0.85);
      const mound = new THREE.Mesh(moundGeo, this.rubbleMats[1]);
      mound.position.set(cx, 1.4, cz);
      this.group.add(mound);
      this.rubbleMounds.push(mound);
    }

    // Massive falling slabs + billowing dust plume
    const topPos = new THREE.Vector3(cx, Math.min(48, h * 0.55), cz);
    this.spawnRubble(topPos, normal || new THREE.Vector3(0, 1, 0), 10, 1.15, 2.2);
    for (let i = 0; i < 6; i++) {
      this.spawnSmoke(
        cx + (Math.random() - 0.5) * (b.maxX - b.minX) * 0.6,
        3 + Math.random() * 14,
        cz + (Math.random() - 0.5) * (b.maxZ - b.minZ) * 0.6,
        6, 26, 0x6f6860, 3.2, 6
      );
    }

    this.hooks.onCollapse?.(b);
    this.hooks.onShake?.(0.85);
    this.hooks.onHeat?.(1.1);
    triggerHaptic(140, 240);
  }

  // Restore every collapsed building back to intact NYC
  resetCity() {
    for (const [s, orig] of this.savedPositions.entries()) {
      const attr = s.mesh.geometry.attributes.position;
      const startF = s.vStart * 3;
      attr.array.set(orig, startF);
      attr.addUpdateRange(startF, orig.length);
      attr.needsUpdate = true;
    }
    this.savedPositions.clear();
    for (const b of this.buildings) {
      b.maxY = b._origMaxY;
      b._destroyed = false;
      b._halfSpawned = false;
      b._hp = b._maxHp;
      b._hits = 0;
    }
    for (const m of this.craters) m.visible = false;
    for (const r of this.rubblePool) { r.active = false; r.mesh.visible = false; }
    for (const m of this.rubbleMounds) m.removeFromParent();
    this.rubbleMounds.length = 0;
    this.collapsedCount = 0;
    this.damageValue = 0;
  }

  update(dt, cameraPos) {
    // 1. Projectiles (with gentle target homing + proximity airburst near revolving police!)
    const activePolice = this.hooks.getPoliceTargets ? this.hooks.getPoliceTargets() : null;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.age += dt;
      // Gently home toward locked revolving police unit so rockets/grenades track smoothly in 3D
      if (p.lockUnit && p.lockUnit.alive) {
        const tx = p.lockUnit.x - p.x;
        const ty = (p.lockUnit.y + (p.lockUnit.air ? 1.5 : 1.0)) - p.y;
        const tz = p.lockUnit.z - p.z;
        const td = Math.hypot(tx, ty, tz) || 1;
        const spd = Math.hypot(p.vx, p.vy, p.vz) || p.weapon.speed;
        const steer = Math.min(1, dt * (p.weapon.id === 'rpg' ? 6.5 : 4.2));
        p.vx += ((tx / td) * spd - p.vx) * steer;
        p.vy += ((ty / td) * spd - p.vy) * steer;
        p.vz += ((tz / td) * spd - p.vz) * steer;
      } else {
        p.vy -= (p.weapon.gravity || 0) * dt;
      }
      const stepX = p.vx * dt, stepY = p.vy * dt, stepZ = p.vz * dt;
      const stepLen = Math.hypot(stepX, stepY, stepZ);
      const origin = this._tmpV.set(p.x, p.y, p.z);
      const dir = new THREE.Vector3(stepX / (stepLen || 1), stepY / (stepLen || 1), stepZ / (stepLen || 1));

      // Proximity airburst near any police unit (especially orbiting helicopters in open sky!)
      let proxUnit = null;
      if (activePolice) {
        for (let k = 0; k < activePolice.length; k++) {
          const u = activePolice[k];
          if (!u.alive) continue;
          const uy = u.y + (u.air ? 1.5 : 1.0);
          const proxR = (u.air ? 11.5 : 7.0) + (p.weapon.nuke ? 12 : 0);
          if (Math.hypot(p.x - u.x, p.y - uy, p.z - u.z) <= proxR) {
            proxUnit = u;
            break;
          }
        }
      }

      const hit = proxUnit ? null : this.raycast(origin, dir, stepLen + 0.5);
      if (proxUnit || hit || p.age >= p.maxAge || p.y <= 0.25) {
        const pt = proxUnit
          ? new THREE.Vector3(proxUnit.x, proxUnit.y + (proxUnit.air ? 1.5 : 1.0), proxUnit.z)
          : (hit ? hit.point : new THREE.Vector3(p.x, Math.max(0.25, p.y), p.z));
        const n = hit ? hit.normal : this._nVec.set(0, 1, 0);
        this.detonate(pt, n, p.weapon, hit?.building || null);
        p.mesh.removeFromParent();
        p.mat.dispose();
        this.projectiles.splice(i, 1);
        continue;
      }

      p.x += stepX;
      p.y += stepY;
      p.z += stepZ;
      p.mesh.position.set(p.x, p.y, p.z);

      // Smoke trail for rockets & nukes
      p.smokeTimer -= dt;
      if ((p.weapon.id === 'rpg' || p.weapon.nuke) && p.smokeTimer <= 0) {
        p.smokeTimer = 0.04;
        this.spawnSmoke(p.x, p.y, p.z, 0.9, p.weapon.nuke ? 5.5 : 3.2, 0xc8c0b8, 0.9, 1.5);
      }
    }

    // 2. Fireballs
    for (const f of this.fireballs) {
      if (!f.active) continue;
      f.age += dt;
      const t = f.age / f.maxAge;
      if (t >= 1) { f.active = false; f.mesh.visible = false; continue; }
      const ease = 1 - Math.pow(1 - t, 3);
      f.mesh.scale.setScalar(0.5 + f.maxR * ease);
      f.mat.opacity = Math.max(0, (1 - t) * (1 - t));
      if (f.isNuke) f.mesh.position.y += dt * 10;
    }

    // 3. Shockwaves
    for (const r of this.shockwaves) {
      if (!r.active) continue;
      r.age += dt;
      const t = r.age / r.maxAge;
      if (t >= 1) { r.active = false; r.mesh.visible = false; continue; }
      const ease = 1 - Math.pow(1 - t, 2);
      r.mesh.scale.setScalar(1 + r.maxR * ease);
      r.mat.opacity = (1 - t) * 0.85;
    }

    // 4. Smoke puffs (billboard toward camera)
    for (const s of this.smokePuffs) {
      if (!s.active) continue;
      s.age += dt;
      const t = s.age / s.maxAge;
      if (t >= 1) { s.active = false; s.mesh.visible = false; continue; }
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      s.mesh.scale.setScalar(s.startSize + (s.endSize - s.startSize) * t);
      s.mat.opacity = (1 - t) * 0.65;
      if (cameraPos) s.mesh.lookAt(cameraPos);
    }

    // 5. Sparks
    for (const s of this.sparks) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.maxAge) { s.active = false; s.mesh.visible = false; continue; }
      s.vy -= 26 * dt;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      s.mat.opacity = 1 - s.age / s.maxAge;
    }

    // 6. Beams
    for (const b of this.beams) {
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.maxAge) { b.active = false; b.mesh.visible = false; continue; }
      b.mat.opacity = 1 - b.age / b.maxAge;
    }

    // 7. Tumbling rubble chunks (gravity, bounce, settle — Aegis collapse.js style)
    for (const r of this.rubblePool) {
      if (!r.active) continue;
      r.life -= dt;
      if (r.life <= 0) { r.active = false; r.mesh.visible = false; continue; }
      if (r.rest) continue;
      r.vy -= 28 * dt;
      const p = r.mesh.position;
      p.x += r.vx * dt;
      p.y += r.vy * dt;
      p.z += r.vz * dt;
      r.mesh.rotation.x += r.rx * dt;
      r.mesh.rotation.y += r.ry * dt;
      r.mesh.rotation.z += r.rz * dt;
      if (p.y <= r.sy + 0.22) {
        p.y = r.sy + 0.22;
        if (Math.abs(r.vy) > 3.5) {
          r.vy = -r.vy * 0.26;
          r.vx *= 0.62;
          r.vz *= 0.62;
          r.rx *= 0.6;
          r.rz *= 0.6;
        } else {
          r.vy = 0;
          r.vx = r.vz = 0;
          r.rest = true;
        }
      }
    }
  }
}
