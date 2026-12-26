// Breakable street lamps & trees, car bonnet fire on building crashes, and killable NPC crime detection!
import * as THREE from 'three/webgpu';
import { triggerHaptic } from './device-profile.js';

const CELL = 32;
const ZERO_MAT = new THREE.Matrix4().makeScale(0, 0, 0);

function cellKey(x, z) {
  return `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
}

// Hides an original instance inside either the mesh itself or its spatial chunks from scene-culling.js
function hideInstancedProp(mesh, origIdx) {
  if (!mesh || origIdx == null) return false;
  const map = mesh.userData?._chunkIndexMap;
  if (map) {
    const entry = map.get(origIdx);
    if (!entry) return false;
    entry.chunk.setMatrixAt(entry.localIdx, ZERO_MAT);
    entry.chunk.instanceMatrix.needsUpdate = true;
    return true;
  }
  if (origIdx >= 0 && origIdx < mesh.count) {
    mesh.setMatrixAt(origIdx, ZERO_MAT);
    mesh.instanceMatrix.needsUpdate = true;
    return true;
  }
  return false;
}

export class PropsAndDamageSystem {
  constructor(scene, { controllerManager, streetDetails, trafficSystem, destructionSystem, policeSystem, onToast, onShake, onCrime, onVehicleExploded, onVehicleWrecked }) {
    this.scene = scene;
    this.controller = controllerManager;
    this.streetDetails = streetDetails;
    this.traffic = trafficSystem;
    this.destruction = destructionSystem;
    this.police = policeSystem;
    this.onToast = onToast;
    this.onShake = onShake;
    this.onCrime = onCrime;
    this.onVehicleExploded = onVehicleExploded;
    this.onVehicleWrecked = onVehicleWrecked;

    this.group = new THREE.Group();
    this.group.name = 'PropsAndDamage';
    scene.add(this.group);

    this.propsDestroyed = 0;
    this.npcKilled = 0;
    this.hoodDamage = 0;
    this.criticalTimer = 0;
    this.smokeTimer = 0;
    this.carExplodedRecently = 0;
    this.damagedTrafficCars = new Set(); // AI cars hit by player -> emit continuous hood smoke/fire until blown up!

    // 1. Spatial index of breakable lamps & trees
    this.propGrid = new Map();
    const addProp = (p) => {
      const k = cellKey(p.x, p.z);
      let list = this.propGrid.get(k);
      if (!list) this.propGrid.set(k, (list = []));
      list.push(p);
    };
    for (const l of streetDetails?.breakableLamps || []) addProp(l);
    for (const t of streetDetails?.breakableTrees || []) addProp(t);

    // 2. Pooled flying tumbling lamp poles & trees
    this.fallingProps = [];
    this.poleMat = new THREE.MeshStandardNodeMaterial({ color: 0x2f353c, roughness: 0.45, metalness: 0.72 });
    this.bulbMat = new THREE.MeshBasicNodeMaterial({ color: 0xfff1c2 });
    this.trunkMat = new THREE.MeshStandardNodeMaterial({ color: 0x5c4028, roughness: 0.9 });
    this.leafMat = new THREE.MeshStandardNodeMaterial({ color: 0x3b6e35, roughness: 0.85 });
    this.stumpMat = new THREE.MeshStandardNodeMaterial({ color: 0x453528, roughness: 0.92 });
    this.redBurstMat = new THREE.MeshBasicNodeMaterial({ color: 0xff2233, transparent: true, opacity: 0.9 });

    this.stumps = [];
    this.stumpCursor = 0;
    this.stumpGeo = new THREE.CylinderGeometry(0.22, 0.28, 0.45, 6);

    // 3. Car Bonnet (Hood) Fire Visual attached to player car chassisPivot
    this.car = controllerManager.entities.car;
    this.hoodFireGroup = new THREE.Group();
    this.hoodFireGroup.position.set(0, 0.94, 1.52); // Right on front bonnet/hood
    this.hoodFireGroup.visible = false;

    this.flameOuter = new THREE.Mesh(
      new THREE.ConeGeometry(0.56, 1.15, 7),
      new THREE.MeshBasicNodeMaterial({ color: 0xff5a12, transparent: true, opacity: 0.92, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    this.flameOuter.position.y = 0.45;
    this.flameInner = new THREE.Mesh(
      new THREE.ConeGeometry(0.32, 0.78, 6),
      new THREE.MeshBasicNodeMaterial({ color: 0xffe46b, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    this.flameInner.position.y = 0.32;
    this.hoodFireGroup.add(this.flameOuter, this.flameInner);
    if (this.car?.chassisPivot) this.car.chassisPivot.add(this.hoodFireGroup);

    // 4. Listen for real building collisions on the player car -> bonnet damage & fire!
    const prevListener = controllerManager._collisionListener;
    controllerManager.setCollisionListener((ev) => {
      if (prevListener) prevListener(ev);
      if (ev.a === this.car && ev.kind === 'building' && ev.speed > 2.0 && this.carExplodedRecently <= 0) {
        const armorMult = controllerManager.activeVehicleId === 'muscle' ? 0.55 : 1.0;
        const dmg = Math.min(0.50, Math.max(0.18, (ev.speed - 1.2) * 0.042)) * armorMult;
        this.damageCarHood(dmg, 'building');
      }
    });
  }

  repairCar() {
    this.hoodDamage = 0;
    this.criticalTimer = 0;
    this.carExplodedRecently = 0;
    this.hoodFireGroup.visible = false;
  }

  damageCarHood(amount, reason = 'crash') {
    if (this.carExplodedRecently > 0) return;
    const prev = this.hoodDamage;
    this.hoodDamage = Math.min(1.0, this.hoodDamage + amount);
    if (reason === 'building') {
      this.onShake?.(Math.min(0.65, 0.18 + amount * 1.1));
      triggerHaptic(55, 210);
      this.destruction.spawnSparks(
        new THREE.Vector3(this.car.position.x + Math.sin(this.car.heading) * 1.9, this.car.position.y + 0.85, this.car.position.z + Math.cos(this.car.heading) * 1.9),
        new THREE.Vector3(0, 1, 0),
        10,
        0xffb347,
        16
      );
    }
    if (prev < 0.30 && this.hoodDamage >= 0.30) {
      this.onToast?.('ENGINE SMOKING!', '#fde047', 1600);
    } else if (prev < 0.58 && this.hoodDamage >= 0.58) {
      this.onToast?.('BONNET ON FIRE! REPAIR IN GARAGE', '#ff5a1a', 2400);
    } else if (prev < 0.80 && this.hoodDamage >= 0.80) {
      this.onToast?.('⚠️ VEHICLE BELOW 20%! LEAVE NOW!', '#ff2233', 2800);
      triggerHaptic(140, 240);
    } else if (prev < 1.0 && this.hoodDamage >= 1.0) {
      this.criticalTimer = 2.6;
      this.onToast?.('🚨 VEHICLE CRITICAL! EXIT BEFORE BLAST!', '#ff2233', 2400);
      triggerHaptic(180, 255);
    }
  }

  get vehicleHealth() {
    return Math.max(0, Math.min(100, Math.round((1 - this.hoodDamage) * 100)));
  }

  get isVehicleCritical() {
    return this.hoodDamage >= 0.80;
  }

  explodeCar() {
    const activeMode = this.controller.activeMode;
    const activeEnt = this.controller.getActiveEntity();
    const p = activeEnt.position.clone();
    p.y += 1.0;
    this.destruction.spawnFireball(p, 11.5, 0xff5a12, 0.85);
    this.destruction.spawnFireball(p, 6.5, 0xffe46b, 0.45);
    this.destruction.spawnShockwave(p, 18, 0xffaa44, 0.65);
    for (let i = 0; i < 6; i++) {
      this.destruction.spawnSmoke(p.x + (Math.random() - 0.5) * 4, p.y + 1, p.z + (Math.random() - 0.5) * 4, 3.5, 16, 0x262220, 2.8, 7);
    }
    this.destruction.spawnRubble(p, new THREE.Vector3(0, 1, 0), 8, 1.35, 0.8);
    this.onShake?.(1.1);
    triggerHaptic(220, 255);
    this.police.addHeat(0.8);
    if (typeof activeEnt.speed === 'number') activeEnt.speed = 0;
    this.hoodDamage = 0;
    this.criticalTimer = 0;
    this.hoodFireGroup.visible = false;
    this.carExplodedRecently = 1.5;
    if (activeMode === 'car' || activeMode === 'cyclist' || activeMode === 'helicopter' || activeMode === 'boat') {
      this.onVehicleExploded?.(activeMode, p);
    } else {
      this.onToast?.('VEHICLE EXPLODED!', '#ff6a1a', 2200);
    }
  }

  spawnBrokenProp(prop, vx, vz) {
    const isTree = prop.kind === 'tree';
    const g = new THREE.Group();
    if (isTree) {
      const s = prop.scale || 1;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * s, 0.28 * s, 3.6 * s, 6), this.trunkMat);
      trunk.position.y = 1.8 * s;
      const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.75 * s, 0), this.leafMat);
      crown.position.y = 4.3 * s;
      g.add(trunk, crown);
      // Leaf/wood burst
      this.destruction.spawnSparks(new THREE.Vector3(prop.x, 1.8, prop.z), new THREE.Vector3(0, 1, 0), 10, 0x5aa64b, 14);
      this.destruction.spawnSmoke(prop.x, 1.5, prop.z, 2.0, 7.5, 0x6b5c4a, 1.4, 4);
    } else {
      const h = prop.kind === 'cobraLamp' ? 6.8 : 3.8;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, h, 6), this.poleMat);
      pole.position.y = h * 0.5;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 6, 6), this.bulbMat);
      head.position.y = h;
      g.add(pole, head);
      // Glass/metal spark shower!
      this.destruction.spawnSparks(new THREE.Vector3(prop.x, 2.2, prop.z), new THREE.Vector3(0, 1, 0), 12, 0xffe46b, 18);
    }

    // Small broken stump at base
    let stump;
    if (this.stumps.length < 30) {
      stump = new THREE.Mesh(this.stumpGeo, isTree ? this.stumpMat : this.poleMat);
      this.group.add(stump);
      this.stumps.push(stump);
    } else {
      stump = this.stumps[this.stumpCursor++ % this.stumps.length];
    }
    stump.position.set(prop.x, 0.25, prop.z);
    stump.scale.set(isTree ? 1.15 : 0.65, 1, isTree ? 1.15 : 0.65);

    g.position.set(prop.x, prop.y || 0.2, prop.z);
    this.group.add(g);
    if (this.fallingProps.length >= 16) {
      const old = this.fallingProps.shift();
      old.mesh.removeFromParent();
    }
    const speed = Math.hypot(vx, vz) || 10;
    this.fallingProps.push({
      mesh: g,
      vx: vx * 0.85 + (Math.random() - 0.5) * 4,
      vy: 4.5 + Math.min(8, speed * 0.22),
      vz: vz * 0.85 + (Math.random() - 0.5) * 4,
      rx: (Math.random() > 0.5 ? 1 : -1) * (3.2 + Math.random() * 2.5),
      rz: (Math.random() - 0.5) * 3.0,
      life: 10.0,
      rest: false
    });
  }

  destroyProp(prop, vx, vz) {
    if (!prop.alive) return;
    prop.alive = false;
    this.propsDestroyed++;
    if (prop.kind === 'pedLamp') {
      hideInstancedProp(this.streetDetails?.pedPosts, prop.idx);
      hideInstancedProp(this.streetDetails?.pedGlobes, prop.idx);
    }
    this.spawnBrokenProp(prop, vx, vz);
    this.police.addHeat(0.22);
    this.onCrime?.('prop', prop);
  }

  damageTrafficVehicle(tv, dmgRatio, sourcePt = null, silent = false) {
    if (!tv || !tv.edge || tv.x > 90000) return false;
    tv._hitDamage = (tv._hitDamage || 0) + dmgRatio;
    tv._smokeTimer = 0;
    this.damagedTrafficCars.add(tv);

    const hitX = tv.x, hitZ = tv.z;
    if (!tv._wreckedSmokeOnce) {
      tv._wreckedSmokeOnce = true;
      this.destruction.spawnSmoke(hitX, tv.bus ? 2.2 : 1.15, hitZ, tv.bus ? 2.0 : 1.25, tv.bus ? 5.2 : 3.6, 0x9ca3af, 1.0, 3.0);
    }
    this.destruction.spawnSparks(new THREE.Vector3(hitX, tv.bus ? 1.8 : 1.0, hitZ), new THREE.Vector3(0, 1, 0), tv.bus ? 12 : 8, 0xffd166, 15);
    tv.speed = Math.max(0, (tv.speed || 0) * 0.35);

    if (tv._hitDamage >= 1.0) {
      const isBus = !!tv.bus;
      const isVan = !isBus && (tv.bodyType === 'van' || tv.bodyType === 'pickup' || tv.bodyType === 'minivan');
      this.destruction.spawnFireball(new THREE.Vector3(hitX, isBus ? 2.2 : 1.2, hitZ), isBus ? 12.5 : isVan ? 9.5 : 8.5, 0xff5a12, isBus ? 0.85 : 0.65);
      this.destruction.spawnShockwave(new THREE.Vector3(hitX, 0.9, hitZ), isBus ? 18 : 13, 0xffaa44, 0.52);
      this.destruction.spawnRubble(new THREE.Vector3(hitX, isBus ? 1.8 : 1.0, hitZ), new THREE.Vector3(0, 1, 0), isBus ? 9 : 6, 1.25, isBus ? 1.05 : 0.78);
      this.destruction.spawnSmoke(hitX, isBus ? 2.6 : 1.4, hitZ, isBus ? 4.0 : 2.6, isBus ? 14 : 9, 0x262220, 2.4, 6.5);
      this.damagedTrafficCars.delete(tv);
      tv.edge = null;
      tv.speed = 0;
      tv.x = 99999;
      tv.z = 99999;
      tv._hitDamage = 0;
      tv._wreckedSmokeOnce = false;
      this.police.addHeat(isBus ? 0.95 : 0.65);
      const reward = isBus ? 600 : isVan ? 350 : 250;
      this.onVehicleWrecked?.({ isBus, isVan, bodyType: tv.bodyType, reward, x: hitX, z: hitZ });
      if (!silent) {
        const label = isBus ? `🚌 BUS DESTROYED! +$${reward}` : isVan ? `🚐 VAN DESTROYED! +$${reward}` : `💥 VEHICLE WRECKED! +$${reward}`;
        this.onToast?.(label, '#ff5a1a', 1750);
      }
      return true;
    }
    void sourcePt;
    if (!silent) {
      if (tv._hitDamage >= 0.55) {
        this.onToast?.(tv.bus ? '🔥 BUS ON FIRE!' : tv.bodyType === 'van' ? '🔥 VAN ON FIRE!' : '🔥 CAR ON FIRE!', '#ff7828', 1200);
      } else {
        this.onToast?.(tv.bus ? '💨 BUS DAMAGED!' : tv.bodyType === 'van' ? '💨 VAN DAMAGED!' : '💨 CAR DAMAGED & SMOKING!', '#fde047', 1100);
      }
    }
    return false;
  }

  // Called by destruction-system on explosions — destroys props, NPCs, BUSES, VANS & CARS!
  blastArea(point, radius, damage = 100) {
    const ix0 = Math.floor((point.x - radius) / CELL), ix1 = Math.floor((point.x + radius) / CELL);
    const iz0 = Math.floor((point.z - radius) / CELL), iz1 = Math.floor((point.z + radius) / CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const list = this.propGrid.get(`${ix},${iz}`);
        if (!list) continue;
        for (const p of list) {
          if (!p.alive) continue;
          const dx = p.x - point.x, dz = p.z - point.z;
          const d = Math.hypot(dx, dz);
          if (d <= radius) {
            const nx = dx / (d || 1), nz = dz / (d || 1);
            this.destroyProp(p, nx * 16, nz * 16);
          }
        }
      }
    }

    // Damage/blow up nearby BUSES, VANS, SUVs, PICKUPS, MINIVANS, TAXIS & SEDANS!
    const trafficLists = [this.traffic?.buses, this.traffic?.cars];
    let wreckedHere = 0;
    let lastWreckMsg = null;
    for (const list of trafficLists) {
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const tv = list[i];
        if (!tv || !tv.edge || tv.x > 90000) continue;
        const maxBlastH = radius + (tv.bus ? 10 : 7);
        if (Math.abs(point.y - (tv.bus ? 1.8 : 1.0)) > maxBlastH) continue;
        const pad = tv.bus ? 6.5 : (tv.bodyType === 'van' || tv.bodyType === 'pickup' || tv.bodyType === 'suv' || tv.bodyType === 'minivan') ? 4.4 : 3.8;
        const d = Math.hypot(tv.x - point.x, tv.z - point.z);
        if (d <= radius + pad) {
          const falloff = Math.max(0.45, 1 - d / (radius + pad + 2));
          const hp = tv.bus ? 145 : (tv.bodyType === 'van' || tv.bodyType === 'pickup') ? 85 : 70;
          const ratio = Math.min(1.5, (damage * falloff) / hp);
          const wrecked = this.damageTrafficVehicle(tv, ratio, point, true);
          if (wrecked) {
            wreckedHere++;
            lastWreckMsg = tv.bus ? 'BUS' : (tv.bodyType === 'van' ? 'VAN' : 'VEHICLE');
          }
        }
      }
    }
    if (wreckedHere > 0) {
      this.onToast?.(
        wreckedHere === 1 ? `💥 ${lastWreckMsg} DESTROYED! +★` : `💥 ${wreckedHere} VEHICLES BLOWN UP! +★`,
        '#ff5a1a',
        1800
      );
    }

    // Check NPCs inside weapon blast radius!
    const peds = this.traffic?.peds;
    if (peds && this.traffic?.killPed && Math.abs(point.y - 1.0) <= radius + 6.5) {
      let killedHere = 0;
      const npcReach = Math.max(3.2, radius + 1.5);
      for (let i = 0; i < peds.length; i++) {
        const ped = peds[i];
        if (!ped.placed || ped._killed) continue;
        const dx = ped.x - point.x, dz = ped.z - point.z;
        const d = Math.hypot(dx, dz);
        if (d <= npcReach) {
          const nx = dx / (d || 1), nz = dz / (d || 1);
          if (this.traffic.killPed(ped, nx * 24, nz * 24)) {
            this.recordNpcKill(ped.x, ped.z);
            killedHere++;
          }
        }
      }
      if (killedHere > 0) {
        this.onToast?.(`CRIME! ${killedHere} NPC DOWN · +★`, '#ff3b30', 1700);
      }
    }
  }

  recordNpcKill(x, z) {
    this.npcKilled++;
    this.destruction.spawnSparks(new THREE.Vector3(x, 1.0, z), new THREE.Vector3(0, 1, 0), 8, 0xff2233, 12);
    this.police.addHeat(0.95);
    this.onShake?.(0.22);
    triggerHaptic(45, 200);
    this.onCrime?.('npc');
  }

  update(dt, elapsed) {
    if (this.carExplodedRecently > 0) this.carExplodedRecently -= dt;

    // 1. Update player car smashing lamps, trees, and NPCs!
    const mode = this.controller.activeMode;
    if (mode === 'car' || mode === 'cyclist') {
      const ent = this.controller.getActiveEntity();
      const spd = Math.abs(ent.speed || 0);
      if (spd >= 2.2) {
        const px = ent.position.x, pz = ent.position.z;
        const vx = Math.sin(ent.heading) * ent.speed;
        const vz = Math.cos(ent.heading) * ent.speed;
        const reach = mode === 'car' ? 2.35 : 1.15;

        // Break lamps & trees
        const ix0 = Math.floor((px - reach) / CELL), ix1 = Math.floor((px + reach) / CELL);
        const iz0 = Math.floor((pz - reach) / CELL), iz1 = Math.floor((pz + reach) / CELL);
        for (let ix = ix0; ix <= ix1; ix++) {
          for (let iz = iz0; iz <= iz1; iz++) {
            const list = this.propGrid.get(`${ix},${iz}`);
            if (!list) continue;
            for (const p of list) {
              if (!p.alive) continue;
              if (Math.hypot(p.x - px, p.z - pz) <= reach) {
                this.destroyProp(p, vx, vz);
                // Slight slowdown (Titan Armored barely feels it!)
                const drag = this.controller.activeVehicleId === 'muscle' ? 0.94 : 0.78;
                ent.speed *= drag;
                if (mode === 'car') this.damageCarHood(0.06, 'prop');
                this.onShake?.(0.26);
                triggerHaptic(40, 190);
              }
            }
          }
        }

        // Run over NPCs -> killable + crime Wanted Stars!
        if (spd >= 3.8 && this.traffic?.peds && this.traffic?.killPed) {
          const hitR = mode === 'car' ? 2.25 : 1.1;
          for (let i = 0; i < this.traffic.peds.length; i++) {
            const ped = this.traffic.peds[i];
            if (!ped.placed || ped._killed) continue;
            if (Math.hypot(ped.x - px, ped.z - pz) <= hitR) {
              if (this.traffic.killPed(ped, vx * 1.25, vz * 1.25)) {
                this.recordNpcKill(ped.x, ped.z);
                this.onToast?.('CRIME! NPC HIT · WANTED +★', '#ff3b30', 1700);
              }
            }
          }
        }

        // Hit AI Traffic Cars & Buses -> SOLID physical separation (never pass through!), knockback, sparks, damage & hood SMOKE!
      }
      // Solid vehicle-to-vehicle collision works at ALL speeds (even when an AI car hits your parked car/bike!)
      if (mode === 'car' || mode === 'cyclist') {
        const px = ent.position.x, pz = ent.position.z;
        const trafficLists = [this.traffic?.cars, this.traffic?.buses];
        for (const list of trafficLists) {
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const tv = list[i];
            if (!tv.edge || tv.x === undefined || tv.x > 90000) continue;
            tv._hitCd = Math.max(0, (tv._hitCd || 0) - dt);
            const tdx = tv.x - px, tdz = tv.z - pz;
            const dist = Math.hypot(tdx, tdz);
            const hitDist = tv.bus ? (mode === 'cyclist' ? 3.8 : 4.7) : (mode === 'cyclist' ? 2.9 : 3.9);
            if (dist < hitDist && dist > 0.001) {
              const nx = tdx / dist, nz = tdz / dist;
              const overlap = hitDist - dist + 0.08;
              // Physically push BOTH vehicles apart so Apex V12, Street Sedan & Super Moto NEVER ghost through traffic!
              ent.position.x -= nx * overlap * 0.58;
              ent.position.z -= nz * overlap * 0.58;
              tv.x += nx * overlap * 0.48;
              tv.z += nz * overlap * 0.48;
              if (ent.mesh) { ent.mesh.position.x = ent.position.x; ent.mesh.position.z = ent.position.z; }

              const relSpd = Math.max(spd, Math.abs(tv.speed || 0));
              if (tv._hitCd <= 0 && relSpd >= 1.6) {
                tv._hitCd = 0.42;
                const dmg = Math.min(0.45, Math.max(0.28, relSpd * 0.022));
                tv._hitDamage = (tv._hitDamage || 0) + dmg;
                tv._smokeTimer = 0;
                this.damagedTrafficCars.add(tv);

                const hitPt = new THREE.Vector3((px + tv.x) * 0.5, ent.position.y + 0.9, (pz + tv.z) * 0.5);
                this.destruction.spawnSparks(hitPt, new THREE.Vector3(0, 1, 0), 12, 0xffd166, 16);
                this.destruction.spawnSmoke(tv.x, 1.1, tv.z, 1.25, 3.6, 0x9ca3af, 0.95, 2.8);
                tv.speed = Math.max(0, (tv.speed || 0) * 0.25);
                ent.speed *= 0.65;
                this.damageCarHood(Math.min(0.10, dmg * 0.25), 'crash');
                this.onShake?.(0.32);
                triggerHaptic(65, 210);
                this.police.addHeat(0.22);

                if (tv._hitDamage >= 1.0) {
                  this.destruction.spawnFireball(new THREE.Vector3(tv.x, 1.1, tv.z), tv.bus ? 11 : 8.5, 0xff5a12, 0.65);
                  this.destruction.spawnShockwave(new THREE.Vector3(tv.x, 0.9, tv.z), tv.bus ? 16 : 12, 0xffaa44, 0.5);
                  this.destruction.spawnRubble(new THREE.Vector3(tv.x, 1.0, tv.z), new THREE.Vector3(0, 1, 0), 6, 1.2, 0.75);
                  this.damagedTrafficCars.delete(tv);
                  tv.edge = null;
                  tv.speed = 0;
                  tv.x = 99999;
                  tv.z = 99999;
                  tv._hitDamage = 0;
                  this.police.addHeat(0.65);
                  this.onToast?.('💥 VEHICLE WRECKED! +★', '#ff5a1a', 1700);
                } else if (tv._hitDamage >= 0.55) {
                  this.onToast?.('🔥 CAR ON FIRE!', '#ff7828', 1200);
                } else {
                  this.onToast?.('💨 CAR DAMAGED & SMOKING!', '#fde047', 1100);
                }
              } else {
                // Low-speed bump still halts ghosting cleanly
                ent.speed *= 0.85;
              }
            }
          }
        }
      }
    }

    // 1b. Continuous smoke & fire plumes rising from every damaged AI traffic car!
    for (const tv of this.damagedTrafficCars) {
      if (!tv.edge || tv.x > 90000) {
        this.damagedTrafficCars.delete(tv);
        continue;
      }
      tv._smokeTimer = (tv._smokeTimer || 0) - dt;
      if (tv._smokeTimer <= 0) {
        const heavy = (tv._hitDamage || 0) >= 0.55;
        tv._smokeTimer = heavy ? 0.09 : 0.16;
        const hx = tv.x + Math.sin(tv.yaw || 0) * 1.45;
        const hz = tv.z + Math.cos(tv.yaw || 0) * 1.45;
        this.destruction.spawnSmoke(
          hx, 1.05, hz,
          heavy ? 1.2 : 0.85, heavy ? 4.4 : 3.0, heavy ? 0x1f1c1a : 0xd0d5db, heavy ? 1.2 : 0.9, 3.2
        );
        if (heavy && Math.random() < 0.45) {
          this.destruction.spawnSparks(new THREE.Vector3(hx, 1.15, hz), new THREE.Vector3(0, 1, 0), 3, 0xff6a1a, 6);
        }
      }
    }

    // 2. Car Bonnet Steam / Fire / Critical Countdown
    if (this.hoodDamage >= 0.30 && this.car) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = this.hoodDamage >= 0.58 ? 0.08 : 0.16;
        const hx = this.car.position.x + Math.sin(this.car.heading) * 1.55;
        const hz = this.car.position.z + Math.cos(this.car.heading) * 1.55;
        const hy = this.car.position.y + 1.05;
        const dark = this.hoodDamage >= 0.58;
        this.destruction.spawnSmoke(hx, hy, hz, dark ? 1.1 : 0.7, dark ? 4.4 : 2.6, dark ? 0x1f1c1a : 0xd0d5db, dark ? 1.1 : 0.8, 3.6);
      }
      if (this.hoodDamage >= 0.58) {
        this.hoodFireGroup.visible = true;
        const f = 0.82 + Math.sin(elapsed * 32) * 0.22 + Math.cos(elapsed * 19) * 0.14;
        const intensity = Math.min(1.5, 0.7 + (this.hoodDamage - 0.58) * 1.8);
        this.flameOuter.scale.set(intensity, f * intensity, intensity);
        this.flameInner.scale.set(intensity, (f + 0.15) * intensity, intensity);
      } else {
        this.hoodFireGroup.visible = false;
      }
    } else {
      this.hoodFireGroup.visible = false;
    }

    if (this.criticalTimer > 0) {
      this.criticalTimer -= dt;
      if (this.criticalTimer <= 0) {
        this.explodeCar();
      }
    }

    // 3. Animate tumbling fallen lamps & trees
    for (let i = this.fallingProps.length - 1; i >= 0; i--) {
      const fp = this.fallingProps[i];
      fp.life -= dt;
      if (fp.life <= 0) {
        fp.mesh.removeFromParent();
        this.fallingProps.splice(i, 1);
        continue;
      }
      if (fp.rest) continue;
      fp.vy -= 24 * dt;
      fp.mesh.position.x += fp.vx * dt;
      fp.mesh.position.y += fp.vy * dt;
      fp.mesh.position.z += fp.vz * dt;
      fp.mesh.rotation.x += fp.rx * dt;
      fp.mesh.rotation.z += fp.rz * dt;
      if (fp.mesh.position.y <= 0.35) {
        fp.mesh.position.y = 0.35;
        if (Math.abs(fp.vy) > 2.5) {
          fp.vy = -fp.vy * 0.25;
          fp.vx *= 0.58;
          fp.vz *= 0.58;
          fp.rx *= 0.5;
          fp.rz *= 0.5;
        } else {
          fp.vy = fp.vx = fp.vz = 0;
          fp.rest = true;
        }
      }
    }
  }
}
