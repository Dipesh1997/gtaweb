// GTA-style Police Wanted System (1–5 Stars) with flashing NYPD cruisers, chase steering,
// air interceptors at 3+ stars, destructible police units, and distance/altitude escape mechanic!
import * as THREE from 'three/webgpu';
import { GFX, triggerHaptic } from './device-profile.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WATER_Y, getBeachGroundHeight } from './beach-and-water.js';
import { ISLAND_BOUNDS, getIslandBoundsAtZ } from './city-config.js';
import {
  buildHelicopterBodyGeometry,
  buildHelicopterMainRotorGeometry,
  buildHelicopterTailRotorGeometry,
  createLoftedHelicopterMaterial,
  createRotorDisc,
  MAIN_ROTOR,
  TAIL_ROTOR
} from './helicopter.js';

export const ESCAPE_DIST_H = 180; // metres horizontally to lose police line of sight
export const ESCAPE_DIST_V = 85;  // metres vertically (Iron Man / Helicopter!) to evade police
export const ESCAPE_TIME_BASE = 4.8; // seconds safe before Wanted clears
export const POLICE_DISPATCH_DELAY = 10.0; // seconds after crime before police arrive to arrest!
export const TACKLE_DIST_H = 18;  // metres horizontally where police begin tackling / pinning
export const TACKLE_DIST_V = 10;  // metres vertically
export const TACKLE_STRUGGLE_DURATION = 30.0; // full 30 seconds of struggle even with no movement before BUSTED / WASTED!

// Cached Quaternius Police Car GLB template (scaled to 4.5m length to match 1.75m character!)
let policeCarTemplate = null;
let policeCarRoofY = 1.50;
let policeCarLoading = false;
function loadPoliceCarGLB(onReady) {
  if (policeCarTemplate) { onReady?.(); return; }
  if (policeCarLoading) return;
  policeCarLoading = true;
  new GLTFLoader().load('./models/police-car.glb', (gltf) => {
    const root = gltf.scene;
    const rawBox = new THREE.Box3().setFromObject(root);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const scale = 4.5 / Math.max(rawSize.x, rawSize.z, 0.1);
    root.scale.setScalar(scale);
    root.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(root);
    root.position.y = -scaledBox.min.y;
    policeCarRoofY = scaledBox.max.y - scaledBox.min.y;
    const holder = new THREE.Group();
    holder.add(root);
    policeCarTemplate = holder;
    console.info(`[police] Loaded police-car.glb (length=4.5m, roofY=${policeCarRoofY.toFixed(2)}m)`);
    onReady?.();
  }, undefined, (err) => console.warn('[police] GLB load failed, using fallback:', err));
}

function createPoliceCarMesh() {
  const g = new THREE.Group();
  const redMat = new THREE.MeshBasicNodeMaterial({ color: 0xff2233 });
  const blueMat = new THREE.MeshBasicNodeMaterial({ color: 0x2288ff });
  const redLight = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.24), redMat);
  const blueLight = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.24), blueMat);

  if (policeCarTemplate) {
    g.add(policeCarTemplate.clone(true));
    redLight.position.set(-0.26, policeCarRoofY + 0.05, 0.05);
    blueLight.position.set(0.26, policeCarRoofY + 0.05, 0.05);
    g.add(redLight, blueLight);
    return { group: g, redLight, blueLight, redMat, blueMat };
  }

  // Fallback while GLB initializes (~20ms)
  const bodyMat = new THREE.MeshStandardNodeMaterial({ color: 0x0e1a2b, roughness: 0.35, metalness: 0.5 });
  const whiteMat = new THREE.MeshStandardNodeMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.25 });
  const glassMat = new THREE.MeshStandardNodeMaterial({ color: 0x162230, roughness: 0.15, metalness: 0.8 });
  const wheelMat = new THREE.MeshStandardNodeMaterial({ color: 0x18181b, roughness: 0.85 });

  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.62, 4.4), bodyMat);
  lower.position.y = 0.65;
  g.add(lower);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.36, 1.9), whiteMat);
  stripe.position.y = 0.72;
  g.add(stripe);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.54, 2.15), whiteMat);
  cabin.position.set(0, 1.22, -0.15);
  g.add(cabin);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.42, 2.22), glassMat);
  windshield.position.set(0, 1.20, -0.15);
  g.add(windshield);
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [[-0.95, 1.38], [0.95, 1.38], [-0.95, -1.38], [0.95, -1.38]]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, 0.36, wz);
    g.add(w);
  }
  redLight.position.set(-0.36, 1.56, -0.05);
  blueLight.position.set(0.36, 1.56, -0.05);
  g.add(redLight, blueLight);
  return { group: g, redLight, blueLight, redMat, blueMat };
}

function isWaterPoint(x, z) {
  if (getBeachGroundHeight(x, z) > WATER_Y + 0.15) return false;
  if (z < ISLAND_BOUNDS.minZ + 10 || z > ISLAND_BOUNDS.maxZ - 10) return true;
  const shore = getIslandBoundsAtZ(z);
  return x < shore.westX - 1 || x > shore.eastX + 1;
}

// Cached NYPD Police Patrol Boat GLB (reuses ./models/boat.glb painted navy/white + siren bar + wake!)
let policeBoatTemplate = null;
let policeBoatLoading = false;
function loadPoliceBoatGLB() {
  if (policeBoatTemplate || policeBoatLoading) return;
  policeBoatLoading = true;
  new GLTFLoader().load('./models/boat.glb', (gltf) => {
    const root = gltf.scene;
    root.rotation.y = Math.PI; // boat.glb bow faces -Z -> flip so bow leads +Z!
    root.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(root);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const scale = 8.4 / Math.max(rawSize.x, rawSize.z, 0.1);
    root.scale.setScalar(scale);
    root.updateMatrixWorld(true);
    const sbox = new THREE.Box3().setFromObject(root);
    const c = sbox.getCenter(new THREE.Vector3());
    root.position.set(-c.x, -sbox.min.y, -c.z);
    // Repaint boat hull in crisp NYPD Police Patrol navy/white/blue livery
    root.traverse((o) => {
      if (o.isMesh && o.material) {
        const m = o.material.clone();
        if (m.color) {
          const lum = m.color.r * 0.3 + m.color.g * 0.59 + m.color.b * 0.11;
          m.color.setHex(lum > 0.6 ? 0xe8f0f8 : lum > 0.25 ? 0x0f2d5e : 0x0a162a);
        }
        o.material = m;
      }
    });
    const holder = new THREE.Group();
    holder.add(root);
    policeBoatTemplate = holder;
    console.info('[police] Loaded & painted NYPD police patrol boat (boat.glb)');
  }, undefined, (err) => console.warn('[police] boat GLB load failed:', err));
}

function createPoliceBoatMesh() {
  const g = new THREE.Group();
  const navyMat = new THREE.MeshStandardNodeMaterial({ color: 0x0b1f3f, roughness: 0.35, metalness: 0.45 });
  const whiteMat = new THREE.MeshStandardNodeMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.2 });
  const stripeMat = new THREE.MeshBasicNodeMaterial({ color: 0x2563eb });
  const redMat = new THREE.MeshBasicNodeMaterial({ color: 0xff2233 });
  const blueMat = new THREE.MeshBasicNodeMaterial({ color: 0x2288ff });

  if (policeBoatTemplate) {
    g.add(policeBoatTemplate.clone(true));
  } else {
    // Crisp instant fallback patrol boat hull while GLB loads
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.0, 7.8), navyMat);
    hull.position.y = 0.45;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.66, 0.22, 6.8), stripeMat);
    stripe.position.y = 0.72;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.15, 2.8), whiteMat);
    cabin.position.set(0, 1.45, -0.35);
    g.add(hull, stripe, cabin);
  }
  // Police roof bar + alternating red/blue siren beacons + radar mast!
  const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.14, 0.34), navyMat);
  barBase.position.set(0, 2.15, -0.1);
  const redLight = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.22, 0.36), redMat);
  redLight.position.set(-0.42, 2.24, -0.1);
  const blueLight = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.22, 0.36), blueMat);
  blueLight.position.set(0.42, 2.24, -0.1);
  // Bright white foam wake trailing behind stern!
  const wakeGeo = new THREE.RingGeometry(1.3, 3.0, 14).rotateX(-Math.PI * 0.5);
  const wakeMat = new THREE.MeshBasicNodeMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.55, depthWrite: false });
  const wake = new THREE.Mesh(wakeGeo, wakeMat);
  wake.position.set(0, 0.16, -4.4);
  g.add(barBase, redLight, blueLight, wake);
  return { group: g, redLight, blueLight, redMat, blueMat, wake };
}

// Cached real twin-turbine NYPD Police Air Helicopter built from ./helicopter.js (replaces boxy black drone!)
let _policeHeliGeos = null;
function getPoliceHeliAssets() {
  if (_policeHeliGeos) return _policeHeliGeos;
  _policeHeliGeos = {
    body: buildHelicopterBodyGeometry(),
    mainRotor: buildHelicopterMainRotorGeometry(),
    tailRotor: buildHelicopterTailRotorGeometry(),
    mat: createLoftedHelicopterMaterial()
  };
  return _policeHeliGeos;
}

function createPoliceDroneMesh() {
  const g = new THREE.Group();
  const assets = getPoliceHeliAssets();

  // Real sculpted fuselage + tailboom + skids + fin!
  const body = new THREE.Mesh(assets.body, assets.mat);
  g.add(body);

  // Subtle NYPD Aviation blue stripe wrap along lower fuselage sides
  const stripeMat = new THREE.MeshBasicNodeMaterial({ color: 0x1d4ed8 });
  const stripeL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 3.0), stripeMat);
  stripeL.position.set(-1.12, 1.15, 0.2);
  const stripeR = stripeL.clone();
  stripeR.position.x = 1.12;
  g.add(stripeL, stripeR);

  // Spinning 4-blade Main Rotor + blurred motion disc
  const rotor = new THREE.Group();
  rotor.position.set(0, 2.66, -0.35);
  rotor.add(new THREE.Mesh(assets.mainRotor, assets.mat));
  const mainDisc = createRotorDisc(MAIN_ROTOR);
  mainDisc.sweep.value = 0.35;
  rotor.add(mainDisc.mesh);
  g.add(rotor);

  // Spinning 4-blade Tail Rotor + blurred motion disc
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.18, 2.02, -5.62);
  tailRotor.add(new THREE.Mesh(assets.tailRotor, assets.mat));
  const tailDisc = createRotorDisc(TAIL_ROTOR);
  tailDisc.mesh.rotation.z = -Math.PI / 2;
  tailDisc.sweep.value = 0.45;
  tailRotor.add(tailDisc.mesh);
  g.add(tailRotor);

  // Alternating Red/Blue police strobe lights beneath cabin & tail beacon!
  const redMat = new THREE.MeshBasicNodeMaterial({ color: 0xff2233 });
  const blueMat = new THREE.MeshBasicNodeMaterial({ color: 0x2288ff });
  const redLight = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), redMat);
  redLight.position.set(-0.78, 0.85, 1.0);
  const blueLight = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), blueMat);
  blueLight.position.set(0.78, 0.85, 1.0);
  const tailBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 6), redMat);
  tailBeacon.position.set(0, 2.86, -6.04);

  // Soft downward white police searchlight cone!
  const beamGeo = new THREE.ConeGeometry(4.5, 22, 12, 1, true);
  const beamMat = new THREE.MeshBasicNodeMaterial({
    color: 0xe0f2fe, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide
  });
  const searchlight = new THREE.Mesh(beamGeo, beamMat);
  searchlight.position.set(0, -10.5, 2.6);
  searchlight.rotation.x = 0.16;

  g.add(redLight, blueLight, tailBeacon, searchlight);
  return { group: g, redLight, blueLight, redMat, blueMat, rotor, tailRotor };
}

export class PoliceSystem {
  constructor(scene, controllerManager, destructionSystem, hooks = {}) {
    this.scene = scene;
    this.controller = controllerManager;
    this.destruction = destructionSystem;
    this.hooks = hooks; // { onEvaded, onUnitDestroyed, onPlayerHit }

    this.group = new THREE.Group();
    this.group.name = 'PoliceSystem';
    scene.add(this.group);

    this.heat = 0; // continuous 0..5.5
    this.stars = 0;
    this.evadeTimer = 0;
    this.isEscaping = false;
    this.nearestDistH = Infinity;
    this.nearestDistV = Infinity;
    this.spawnCooldown = 1.5;
    this.dispatchTimer = 0;
    this.policeDispatched = false;
    this.playerHp = 100;
    this.maxPlayerHp = 100;
    this.isTackling = false;
    this.struggleTimer = 0;
    this.struggleRemaining = TACKLE_STRUGGLE_DURATION;
    this._tackleHapticCooldown = 0;
    this.bustedActive = false;

    this.units = [];
    this.destroyedCount = 0;
    this.escapeCount = 0; // 0–9: max 3 total units per chase; +3 every 10 escapes!
    this.chaseSpawnedCount = 0;
    this.postEscapeCooldown = 0; // 5s grace period after escaping before next chase can begin!
    this.squadCleared = false;
    loadPoliceCarGLB();
    loadPoliceBoatGLB();
  }

  addHeat(amount) {
    // Wait 5 full seconds after an escape before allowing the next police chase to start!
    if (this.postEscapeCooldown > 0) return;
    const wasClean = this.stars === 0;
    this.heat = Math.min(5.2, this.heat + amount);
    const nextStars = Math.min(5, Math.floor(this.heat + 0.35));
    if (nextStars > this.stars) {
      this.stars = nextStars;
      this.evadeTimer = 0;
      this.isEscaping = false;
      this.squadCleared = false;
      if (wasClean && this.units.length === 0) {
        this.chaseSpawnedCount = 0;
        this.policeDispatched = false;
        this.dispatchTimer = POLICE_DISPATCH_DELAY;
      }
    } else if (this.stars > 0 && amount >= 0.4) {
      this.squadCleared = false;
      this.evadeTimer = Math.max(0, this.evadeTimer - 1.5);
    }
  }

  clearWanted(awardBonus = false) {
    const oldStars = this.stars;
    this.heat = 0;
    this.stars = 0;
    this.evadeTimer = 0;
    this.dispatchTimer = 0;
    this.policeDispatched = false;
    this.isEscaping = false;
    this.isTackling = false;
    this.squadCleared = false;
    this.chaseSpawnedCount = 0;
    this.struggleTimer = 0;
    this.struggleRemaining = TACKLE_STRUGGLE_DURATION;
    this._tackleHapticCooldown = 0;
    for (const u of this.units) u.mesh.removeFromParent();
    this.units.length = 0;
    if (awardBonus && oldStars > 0) {
      this.escapeCount++;
      this.postEscapeCooldown = 5.0; // Mandatory 5s breathing room before next chase starts!
      this.hooks.onEvaded?.(oldStars);
    }
  }

  getMaxPoliceCount() {
    // Initial 10 fights (0–9 escapes): 3 police; every +10 escapes adds +3 (6, 9, 12, ...), safety-capped for smooth FPS
    const tierMax = 3 + Math.floor(this.escapeCount / 10) * 3;
    const hardCap = GFX.id === 'perf' ? 12 : 18;
    return Math.min(tierMax, hardCap);
  }

  getTargets() {
    return this.units;
  }

  damageUnit(unit, amount, blastOrigin) {
    if (!unit.alive) return;
    unit.hp -= amount;
    if (unit.hp <= 0) {
      unit.alive = false;
      this.destroyedCount++;
      const pos = new THREE.Vector3(unit.x, unit.y + 1.0, unit.z);
      this.destruction.spawnFireball(pos, unit.air ? 11 : 8, 0xff5a1f, 0.55);
      this.destruction.spawnShockwave(pos, unit.air ? 16 : 12, 0xffaa44, 0.45);
      this.destruction.spawnRubble(pos, new THREE.Vector3(0, 1, 0), 5, 1.2, 0.8);
      this.destruction.spawnSmoke(unit.x, unit.y + 1.5, unit.z, 3.5, 12, 0x2b2624, 2.2, 6);
      unit.mesh.removeFromParent();
      const remaining = this.units.filter((x) => x.alive).length;
      if (remaining === 0 && this.escapeCount < 30) {
        // Wiped out the pursuing police squad — let player escape cleanly without endless instant respawn!
        this.squadCleared = true;
        this.isEscaping = true;
        this.evadeTimer = Math.max(this.evadeTimer, ESCAPE_TIME_BASE * 0.55);
      } else if (this.escapeCount >= 30) {
        this.addHeat(0.45);
      }
      this.hooks.onUnitDestroyed?.(unit);
    } else if (blastOrigin) {
      const dx = unit.x - blastOrigin.x, dz = unit.z - blastOrigin.z;
      const d = Math.hypot(dx, dz) || 1;
      unit.vx += (dx / d) * 14;
      unit.vz += (dz / d) * 14;
    }
  }

  isPlayerFlying() {
    return this.controller.activeMode === 'helicopter'
      || (this.controller.activeMode === 'ironman' && !!this.controller.entities.ironman?.flying);
  }

  isPlayerInWater(playerPos) {
    if (this.controller.activeMode === 'boat') return true;
    if (this.controller.activeMode === 'person' && !!this.controller.entities.person?.swimming) return true;
    // Never count flying over the river as "in water"!
    return !this.isPlayerFlying() && isWaterPoint(playerPos.x, playerPos.z) && playerPos.y < 4.5;
  }

  spawnUnit(playerPos, isAir = false, forceBoat = false, isSwap = false) {
    const cap = this.getMaxPoliceCount();
    if (this.units.length >= cap) return;
    if (!isSwap && this.chaseSpawnedCount >= cap) return;
    const allowAir = isAir && this.isPlayerFlying();
    const playerInWater = this.isPlayerInWater(playerPos);
    const isBoat = !allowAir && playerInWater && (forceBoat || playerInWater);
    isAir = allowAir;

    // Pick a spawn point matching the unit domain (open water for boats, Manhattan land for cruisers!)
    let sx = playerPos.x, sz = playerPos.z;
    const baseDist = isAir ? 95 + Math.random() * 45 : isBoat ? 68 + Math.random() * 35 : 70 + Math.random() * 45;
    let found = false;
    for (let attempt = 0; attempt < 14; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const cx = playerPos.x + Math.sin(ang) * baseDist;
      const cz = playerPos.z + Math.cos(ang) * baseDist;
      if (isAir) { sx = cx; sz = cz; found = true; break; }
      if (isBoat && isWaterPoint(cx, cz) && cx <= 2430) { sx = cx; sz = cz; found = true; break; }
      if (!isBoat && !isWaterPoint(cx, cz) && getBeachGroundHeight(cx, cz) < -1000) { sx = cx; sz = cz; found = true; break; }
    }
    if (!found) {
      const ang = Math.random() * Math.PI * 2;
      sx = playerPos.x + Math.sin(ang) * (isBoat ? 42 : baseDist);
      sz = playerPos.z + Math.cos(ang) * (isBoat ? 42 : baseDist);
    }
    const sy = isAir ? Math.max(38, playerPos.y + 14) : isBoat ? WATER_Y : 0.2;

    const visual = isAir ? createPoliceDroneMesh() : isBoat ? createPoliceBoatMesh() : createPoliceCarMesh();
    visual.group.position.set(sx, sy, sz);
    this.group.add(visual.group);

    const idx = this.units.length;
    if (!isSwap) this.chaseSpawnedCount++;
    this.units.push({
      alive: true,
      air: isAir,
      boat: isBoat,
      mesh: visual.group,
      redLight: visual.redLight,
      blueLight: visual.blueLight,
      redMat: visual.redMat,
      blueMat: visual.blueMat,
      rotor: visual.rotor || null,
      tailRotor: visual.tailRotor || null,
      wake: visual.wake || null,
      phase: Math.random() * Math.PI * 2,
      x: sx, y: sy, z: sz,
      vx: 0, vz: 0,
      heading: Math.atan2(playerPos.x - sx, playerPos.z - sz),
      hp: isAir ? 130 : isBoat ? 120 : 95,
      maxHp: isAir ? 130 : isBoat ? 120 : 95,
      radius: isAir ? 3.2 : isBoat ? 4.2 : 2.6,
      orbitDir: idx % 2 === 0 ? 1 : -1,
      orbitRadius: isAir ? 26 + (idx % 2) * 8 : isBoat ? 22 + (idx % 3) * 6 : 10.5 + (idx % 3) * 3.0,
      smokeTimer: 0,
      fireCooldown: 1.5 + Math.random() * 1.5,
      ramCooldown: 0,
      ramPassTimer: 2.0 + Math.random() * 2.0
    });
  }

  update(dt, elapsed) {
    const entity = this.controller.getActiveEntity();
    const playerPos = entity.position;

    if (this.bustedActive) return;

    // Tick mandatory 5-second post-escape cooldown before next chase can trigger!
    if (this.postEscapeCooldown > 0) {
      this.postEscapeCooldown = Math.max(0, this.postEscapeCooldown - dt);
    }

    // Gentle HP regen when out of danger
    if (this.stars === 0 && this.playerHp < this.maxPlayerHp) {
      this.playerHp = Math.min(this.maxPlayerHp, this.playerHp + dt * 12);
    }

    if (this.stars === 0) {
      this.nearestDistH = Infinity;
      this.nearestDistV = Infinity;
      this.isEscaping = false;
      this.isTackling = false;
      this.struggleTimer = 0;
      this.struggleRemaining = TACKLE_STRUGGLE_DURATION;
      this.evadeTimer = 0;
      return;
    }

    // Wait 10 seconds after the crime before dispatching police units to arrest!
    if (!this.policeDispatched) {
      this.dispatchTimer = Math.max(0, this.dispatchTimer - dt);
      this.isEscaping = false;
      this.evadeTimer = 0;
      this.nearestDistH = Infinity;
      this.nearestDistV = Infinity;
      if (this.dispatchTimer <= 0) {
        this.policeDispatched = true;
        this.spawnCooldown = 0;
      } else {
        return;
      }
    }

    // Spawn units matching player domain up to tiered escape cap:
    // - Helicopters ONLY spawn when player is flying!
    // - Patrol boats ONLY spawn when player is in water!
    // - Cruisers spawn when player is on land!
    const playerFlying = this.isPlayerFlying();
    const playerInWater = this.isPlayerInWater(playerPos);
    this.spawnCooldown -= dt;
    const targetCount = this.getMaxPoliceCount();
    if (this.spawnCooldown <= 0 && this.units.length < targetCount && this.chaseSpawnedCount < targetCount && !this.isEscaping && !this.squadCleared) {
      this.spawnUnit(playerPos, playerFlying, playerInWater);
      this.spawnCooldown = Math.max(2.2, (this.escapeCount < 30 ? 5.6 : 4.2) - this.stars * 0.4);
    }

    // Update each active unit
    let minDH = Infinity;
    let minDV = Infinity;
    const flash = Math.floor(elapsed * 8) % 2 === 0;

    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      if (!u.alive) {
        this.units.splice(i, 1);
        continue;
      }

      const dx = playerPos.x - u.x;
      const dy = playerPos.y - u.y;
      const dz = playerPos.z - u.z;
      const dH = Math.hypot(dx, dz);
      const dV = Math.abs(dy);
      if (dH < minDH) minDH = dH;
      if (dV < minDV) minDV = dV;

      // Siren lights flash alternating red/blue
      u.redMat.color.setHex(flash ? 0xff1e38 : 0x33080e);
      u.blueMat.color.setHex(flash ? 0x081a38 : 0x2299ff);
      if (u.rotor) u.rotor.rotation.y += dt * MAIN_ROTOR.rate;
      if (u.tailRotor) u.tailRotor.rotation.x += dt * TAIL_ROTOR.rate;

      // Despawn very far stragglers
      if (dH > 420) {
        u.mesh.removeFromParent();
        this.units.splice(i, 1);
        continue;
      }

      const inVehicle = this.controller.activeMode === 'car' || this.controller.activeMode === 'cyclist' || this.controller.activeMode === 'boat';
      const safeD = Math.max(0.01, dH);
      const rx = dx / safeD, rz = dz / safeD; // unit vector toward player
      // Tangent vector so police cruisers smoothly REVOLVE around the player instead of spinning in place!
      const dirSign = u.orbitDir || 1;
      const tx = -rz * dirSign, tz = rx * dirSign;

      let steerX = rx, steerZ = rz;
      let speedMul = 1.0;
      u.ramPassTimer = Math.max(0, (u.ramPassTimer || 0) - dt);
      const wantRamPass = !u.air && inVehicle && u.ramCooldown <= 0 && dH < 32 && u.ramPassTimer <= 0;

      if (u.air) {
        // Choppers orbit overhead at orbitRadius
        const err = Math.max(-0.9, Math.min(0.9, (dH - u.orbitRadius) / 14));
        steerX = tx * 0.85 + rx * err;
        steerZ = tz * 0.85 + rz * err;
      } else if (u.boat) {
        // NYPD Police Patrol Boats smoothly REVOLVE across open river/sea water around the player!
        const err = Math.max(-0.85, Math.min(0.85, (dH - u.orbitRadius) / 12));
        steerX = tx * 0.92 + rx * err;
        steerZ = tz * 0.92 + rz * err;
        speedMul = 0.86;
        // Turn cleanly away from Manhattan land or Beach/Far Island shoreline so boats stay in water!
        const aheadX = u.x + Math.sin(Math.atan2(steerX, steerZ)) * 12;
        const aheadZ = u.z + Math.cos(Math.atan2(steerX, steerZ)) * 12;
        if (!isWaterPoint(aheadX, aheadZ) || aheadX > 2430) {
          u.orbitDir = -dirSign;
          steerX = -tx;
          steerZ = -tz;
        }
      } else if (wantRamPass) {
        // Aggressive ramming intercept pass toward player vehicle!
        steerX = rx;
        steerZ = rz;
        speedMul = 1.15;
      } else if (dH < u.orbitRadius + 10) {
        // Smooth circular revolving patrol around the player — always moving forward along the tangent!
        const err = Math.max(-0.85, Math.min(0.85, (dH - u.orbitRadius) / 7.5));
        steerX = tx + rx * err;
        steerZ = tz + rz * err;
        speedMul = 0.72;
      }

      // Helper: test whether a point (x, z) is too close to any intact building wall (keeps full car nose clear!)
      const isBlockedByWall = (px, pz, pad = 3.2) => {
        const near = this.controller.nearColliders(px, pz, pad + 3.0);
        for (let k = 0; k < near.length; k++) {
          const c = near[k];
          if (c._destroyed || (c.maxY ?? 0) < 2.2) continue;
          if (px > c.minX - pad && px < c.maxX + pad && pz > c.minZ - pad && pz < c.maxZ + pad) return true;
        }
        return false;
      };

      // Keep police slower during the player's first 30 escapes so you can fight, destroy them, and escape!
      const noviceScale = this.escapeCount < 30 ? 0.56 : 1.0;
      const desiredSpeed = (u.air
        ? Math.min(44, 24 + this.stars * 4)
        : Math.min(34, 15 + this.stars * 3.8)) * speedMul * noviceScale;

      let targetHeading = Math.atan2(steerX, steerZ);

      // SMART OBSTACLE & WALL AVOIDANCE for ground police cruisers!
      // 1. Cast predictive look-ahead whiskers so police turn AWAY before ever touching buildings/walls
      // 2. Flip orbit direction cleanly if the current circle leads toward a wall or tight sidewalk gap!
      if (!u.air && !u.boat) {
        const feelDist = 8.5;
        const fx = Math.sin(targetHeading), fz = Math.cos(targetHeading);
        if (isBlockedByWall(u.x + fx * feelDist, u.z + fz * feelDist, 3.3) || isBlockedByWall(u.x + fx * 4.5, u.z + fz * 4.5, 3.1)) {
          // Score 8 steering angles around the cruiser to find the cleanest open asphalt lane
          const offsets = [0.55, -0.55, 1.05, -1.05, 1.57, -1.57, 2.25, -2.25];
          let bestH = targetHeading;
          let bestScore = -999;
          for (const off of offsets) {
            const ah = targetHeading + off;
            const ax = Math.sin(ah), az = Math.cos(ah);
            const clearFar = !isBlockedByWall(u.x + ax * 9.0, u.z + az * 9.0, 3.3);
            const clearMid = !isBlockedByWall(u.x + ax * 4.8, u.z + az * 4.8, 3.1);
            if (!clearMid) continue;
            const score = (clearFar ? 4 : 1) + (ax * rx + az * rz) * 0.6 - Math.abs(off) * 0.45;
            if (score > bestScore) { bestScore = score; bestH = ah; }
          }
          if (bestScore > -999) {
            targetHeading = bestH;
            // If steering reversed noticeably against the circle, flip persistent orbit direction!
            if (Math.sin(bestH) * tx + Math.cos(bestH) * tz < -0.2) {
              u.orbitDir = -dirSign;
            }
          } else {
            // Tightly boxed in: reverse smoothly back along open street centerline
            targetHeading = Math.atan2(-fx, -fz);
            u.orbitDir = -dirSign;
          }
        }
      }

      let diff = targetHeading - u.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const turnRate = wantRamPass ? 4.2 : 4.0;
      u.heading += Math.max(-dt * turnRate, Math.min(dt * turnRate, diff));

      const nx = Math.sin(u.heading), nz = Math.cos(u.heading);
      u.vx += (nx * desiredSpeed - u.vx) * Math.min(1, dt * 4.2);
      u.vz += (nz * desiredSpeed - u.vz) * Math.min(1, dt * 4.2);

      // Smoke plume when police car has taken hits/ram damage!
      if (!u.air && u.hp < (u.maxHp || 95) * 0.85) {
        u.smokeTimer = (u.smokeTimer || 0) - dt;
        if (u.smokeTimer <= 0) {
          u.smokeTimer = u.hp < (u.maxHp || 95) * 0.45 ? 0.08 : 0.14;
          const dark = u.hp < (u.maxHp || 95) * 0.45;
          this.destruction.spawnSmoke(
            u.x + Math.sin(u.heading) * 1.4, u.y + 1.0, u.z + Math.cos(u.heading) * 1.4,
            dark ? 1.15 : 0.75, dark ? 4.2 : 2.8, dark ? 0x1e1c1a : 0xcbd5e1, dark ? 1.2 : 0.85, 3.2
          );
        }
      }

      u.x += u.vx * dt;
      u.z += u.vz * dt;

      if (u.air) {
        if (!playerFlying) {
          // Player landed: helicopter climbs away cleanly instead of haunting ground/water!
          u.y += dt * 18;
          u.x += Math.sin(u.heading) * 14 * dt;
          u.z += Math.cos(u.heading) * 14 * dt;
          u.mesh.position.set(u.x, u.y, u.z);
          u.mesh.rotation.set(-0.08, u.heading, 0);
          if (u.y > Math.max(135, playerPos.y + 115)) {
            u.mesh.removeFromParent();
            u.alive = false;
            this.units.splice(i, 1);
          }
          continue;
        }
        const targetY = Math.max(24, playerPos.y + 8);
        u.y += (targetY - u.y) * Math.min(1, dt * 2.0);
        u.mesh.position.set(u.x, u.y, u.z);
        u.mesh.rotation.set(0, u.heading, 0);
      } else if (u.boat) {
        // Keep patrol boat strictly in river/sea water (never riding over land or Beach/Far Island sand!)
        if (!isWaterPoint(u.x, u.z) || u.x > 2430) {
          u.x -= u.vx * dt;
          u.z -= u.vz * dt;
          u.vx = -u.vx * 0.4;
          u.vz = -u.vz * 0.4;
          u.orbitDir = -dirSign;
        }
        u.y = WATER_Y - 0.04 + Math.sin(elapsed * 2.6 + (u.phase || 0)) * 0.14;
        if (u.wake) {
          const pulse = 0.88 + Math.sin(elapsed * 7 + (u.phase || 0)) * 0.18;
          u.wake.scale.set(pulse, 1, pulse * 1.15);
        }
        u.mesh.position.set(u.x, u.y, u.z);
        u.mesh.rotation.set(Math.sin(elapsed * 1.9 + (u.phase || 0)) * 0.03, u.heading, dirSign * -0.06);
      } else {
        // Never allow ground police cars to drive out onto river water:
        // only replace with a Police Boat when the player is ACTUALLY in water!
        if (isWaterPoint(u.x, u.z)) {
          if (playerInWater) {
            u.mesh.removeFromParent();
            u.alive = false;
            this.units.splice(i, 1);
            this.spawnUnit(playerPos, false, true, true);
            continue;
          }
          u.x -= u.vx * dt * 1.5;
          u.z -= u.vz * dt * 1.5;
          u.vx = -u.vx * 0.5;
          u.vz = -u.vz * 0.5;
          u.orbitDir = -dirSign;
        }
        // Hard 3.2m building clearance push-out + velocity wall-sliding (ZERO wall clipping!)
        const pad = 3.2;
        const near = this.controller.nearColliders(u.x, u.z, pad + 3.0);
        for (let k = 0; k < near.length; k++) {
          const c = near[k];
          if (c._destroyed || (c.maxY ?? 0) < 2.2) continue;
          if (u.x > c.minX - pad && u.x < c.maxX + pad && u.z > c.minZ - pad && u.z < c.maxZ + pad) {
            const left = Math.abs(u.x - (c.minX - pad)), right = Math.abs((c.maxX + pad) - u.x);
            const top = Math.abs(u.z - (c.minZ - pad)), bot = Math.abs((c.maxZ + pad) - u.z);
            const m = Math.min(left, right, top, bot);
            if (m === left) { u.x = c.minX - pad; if (u.vx > 0) u.vx = 0; }
            else if (m === right) { u.x = c.maxX + pad; if (u.vx < 0) u.vx = 0; }
            else if (m === top) { u.z = c.minZ - pad; if (u.vz > 0) u.vz = 0; }
            else { u.z = c.maxZ + pad; if (u.vz < 0) u.vz = 0; }
            // Align heading gently along the open street tangent instead of pointing nose into the wall!
            const vMag = Math.hypot(u.vx, u.vz);
            if (vMag > 1.5) u.heading = Math.atan2(u.vx, u.vz);
            u.orbitDir = -dirSign;
          }
        }
        // Keep police cruisers cleanly separated from each other so they don't pile into walls!
        for (let j = 0; j < this.units.length; j++) {
          if (j === i) continue;
          const o = this.units[j];
          if (!o.alive || o.air) continue;
          const ox = u.x - o.x, oz = u.z - o.z;
          const od = Math.hypot(ox, oz);
          if (od < 5.5 && od > 0.01) {
            const push = (5.5 - od) * 0.5;
            u.x += (ox / od) * push;
            u.z += (oz / od) * push;
          }
        }
        u.y = 0.05;
        u.mesh.position.set(u.x, u.y, u.z);
        u.mesh.rotation.y = u.heading;
      }

      // REAL Police Car <-> Player Vehicle Crash / Ramming Physics!
      u.ramCooldown = Math.max(0, (u.ramCooldown || 0) - dt);
      if (!u.air && u.ramCooldown <= 0 && inVehicle && dV < 3.5) {
        const minHitDist = this.controller.activeMode === 'cyclist' ? 3.4 : 4.35;
        if (dH < minHitDist && dH > 0.01) {
          u.ramCooldown = 1.6;
          u.ramPassTimer = 3.2; // swing back out into a wide revolving pass after impact!
          const pushX = dx / dH;
          const pushZ = dz / dH;
          const relSpeed = Math.max(8, Math.hypot(u.vx, u.vz) + Math.abs(entity.speed || 0) * 0.45);
          const overlap = minHitDist - dH + 0.45;
          // Push player car physically & bounce police car back on impact!
          playerPos.x += pushX * overlap * 0.72;
          playerPos.z += pushZ * overlap * 0.72;
          u.x -= pushX * (overlap * 0.65 + 0.8);
          u.z -= pushZ * (overlap * 0.65 + 0.8);
          u.vx = -pushX * 9.5;
          u.vz = -pushZ * 9.5;
          u.mesh.position.set(u.x, u.y, u.z);

          // Deflect / spin player vehicle slightly from the ram!
          if (typeof entity.heading === 'number') {
            entity.heading += (Math.random() < 0.5 ? -1 : 1) * 0.14;
          }
          if (typeof entity.speed === 'number') {
            entity.speed *= 0.62;
          }
          if (entity.vx !== undefined) entity.vx += pushX * Math.min(18, relSpeed * 0.55);
          if (entity.vz !== undefined) entity.vz += pushZ * Math.min(18, relSpeed * 0.55);

          // Crash spark shower at contact point
          const hitPt = new THREE.Vector3((u.x + playerPos.x) * 0.5, playerPos.y + 0.9, (u.z + playerPos.z) * 0.5);
          this.destruction.spawnSparks(hitPt, new THREE.Vector3(0, 1, 0), 12, 0xffd166, 17);
          triggerHaptic(90, 230);

          // Damage player's vehicle AND damage police car if player slammed them hard!
          const vehDmg = Math.min(0.22, 0.09 + (relSpeed - 8) * 0.004);
          this.hooks.onVehicleCrash?.({ damage: vehDmg, speed: relSpeed, unit: u, point: hitPt });
          if (Math.abs(entity.speed || 0) > 10) {
            this.damageUnit(u, 28, hitPt);
          }
        }
      }

      // Police firing / pursuit pressure
      u.fireCooldown -= dt;
      const fireRange = u.air ? 105 : 68;
      if (u.fireCooldown <= 0 && dH < fireRange && dV < 42) {
        u.fireCooldown = Math.max(1.1, 2.8 - this.stars * 0.3);
        const from = new THREE.Vector3(u.x, u.y + 1.6, u.z);
        const to = new THREE.Vector3(
          playerPos.x + (Math.random() - 0.5) * 3.5,
          playerPos.y + 1.1,
          playerPos.z + (Math.random() - 0.5) * 3.5
        );
        this.destruction.spawnBeam(from, to, 0xffaa33, 0.08, 0.09);
        if (Math.hypot(to.x - playerPos.x, to.z - playerPos.z) < 2.2) {
          // Keep player alive through the full 30s struggle rather than instant-dropping at 0 HP!
          const hitDmg = this.isTackling ? 1.0 : (u.air ? 3.0 : 2.0);
          const minHp = 5;
          this.playerHp = Math.max(minHp, this.playerHp - hitDmg);
          this.hooks.onPlayerHit?.(this.playerHp);
          triggerHaptic(18, 90);
        }
      }
    }

    this.nearestDistH = minDH;
    this.nearestDistV = minDV;

    // Distance/Altitude Escape Logic:
    // Reach >= 180m horizontally OR >= 85m vertically (e.g. flying high in Iron Man suit!) to safely escape
    const safeByHoriz = this.units.length === 0 || minDH >= ESCAPE_DIST_H;
    const safeByAlt = playerPos.y >= ESCAPE_DIST_V && minDV >= 55;
    this.isEscaping = safeByHoriz || safeByAlt;

    // 30-second Police Tackle / Struggle mechanic (even if player doesn't move!)
    const inTackleRange = this.units.length > 0 && minDH <= TACKLE_DIST_H && minDV <= TACKLE_DIST_V && !this.isEscaping;
    if (inTackleRange) {
      this.isTackling = true;
      this.struggleTimer = Math.min(TACKLE_STRUGGLE_DURATION, this.struggleTimer + dt);
      this.struggleRemaining = Math.max(0, TACKLE_STRUGGLE_DURATION - this.struggleTimer);
      // Smoothly drain HP down toward 5 over the 30s struggle, then trigger BUSTED/WASTED popup at 0s!
      const targetHp = Math.max(5, 100 - (this.struggleTimer / TACKLE_STRUGGLE_DURATION) * 95);
      if (this.playerHp > targetHp) this.playerHp = Math.max(5, this.playerHp - dt * 3.5);
      this._tackleHapticCooldown -= dt;
      if (this._tackleHapticCooldown <= 0) {
        this._tackleHapticCooldown = 2.4;
        triggerHaptic(55, 130);
        this.hooks.onTacklePulse?.(this.struggleRemaining);
      }
      if (this.struggleTimer >= TACKLE_STRUGGLE_DURATION) {
        const oldStars = this.stars;
        this.playerHp = 0;
        this.bustedActive = true;
        this.isTackling = false;
        this.struggleTimer = 0;
        this.struggleRemaining = 0;
        this.clearWanted(false);
        this.hooks.onBusted?.({ reason: 'BUSTED', stars: oldStars, fine: 250 * Math.max(1, oldStars) });
        return;
      }
    } else {
      // Cool down struggle cleanly once player breaks free beyond tackle range!
      this.isTackling = minDH <= TACKLE_DIST_H + 10 && minDV <= TACKLE_DIST_V + 6 && this.struggleTimer > 0 && !this.isEscaping;
      this.struggleTimer = Math.max(0, this.struggleTimer - dt * (this.isEscaping ? 4.0 : 1.5));
      this.struggleRemaining = Math.max(0, TACKLE_STRUGGLE_DURATION - this.struggleTimer);
    }

    if (this.isEscaping) {
      const needTime = ESCAPE_TIME_BASE + (this.stars - 1) * 0.65;
      this.evadeTimer += dt;
      if (this.evadeTimer >= needTime) {
        this.clearWanted(true);
      }
    } else {
      this.evadeTimer = Math.max(0, this.evadeTimer - dt * 0.5);
    }
  }
}
