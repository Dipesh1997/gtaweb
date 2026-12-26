// 60-Second (1-Minute) Automated City Exploration Simulator
// Features real Manhattan road turns (5th Ave -> E 39th St -> Madison Ave -> E 40th St -> 5th Ave),
// close-up dynamic left->right cameras, the 3 new Poly Pizza vehicles (Apex V12, Street Sedan, Super Moto),
// Iron Man suits & Tactical Chopper over wide-open Central Park, and the 10s Elevated Bullet Train ride!
// Ends cleanly in an open ground-level area around 5th Ave & E 38th St.
import * as THREE from 'three/webgpu';
import { GARAGE_VEHICLES } from './garage-system.js';

export const SIM_DURATION = 60.0;

const CHAPTERS = [
  { start: 0, end: 9, label: '🚶 Walking · 5th Ave' },
  { start: 9, end: 16, label: '🏎️ Apex V12 · Right Turn on E 39th' },
  { start: 16, end: 23, label: '🚌 NYC Blue & Gold Bus · Top-Side Turn' },
  { start: 23, end: 31, label: '🏍️ Super Moto · Left Turn on E 40th' },
  { start: 31, end: 35.5, label: '🤖 Iron Man Mk 85 · Sky Flight' },
  { start: 35.5, end: 40, label: '🦾 Iron Man Stealth · Boost Run' },
  { start: 40, end: 50, label: '🚁 Tactical Chopper · Beach → Far Island' },
  { start: 50, end: 57, label: '🚆 Bullet Train · Flatiron → Grand 38th' },
  { start: 57, end: 60, label: '🛗 Elevator Down · Grand 38th St' }
];

// Build smooth arc-length path with rounded intersection corner fillets (real turning curves!)
function buildRoundedPath(points, radius = 8) {
  const samples = [];
  for (let i = 0; i < points.length; i++) {
    if (i === 0 || i === points.length - 1) {
      samples.push({ x: points[i].x, z: points[i].z });
      continue;
    }
    const prev = points[i - 1], curr = points[i], next = points[i + 1];
    const d1x = curr.x - prev.x, d1z = curr.z - prev.z;
    const l1 = Math.hypot(d1x, d1z) || 1;
    const d2x = next.x - curr.x, d2z = next.z - curr.z;
    const l2 = Math.hypot(d2x, d2z) || 1;
    const r = Math.min(radius, l1 * 0.4, l2 * 0.4);
    const p0 = { x: curr.x - (d1x / l1) * r, z: curr.z - (d1z / l1) * r };
    const p2 = { x: curr.x + (d2x / l2) * r, z: curr.z + (d2z / l2) * r };
    for (let k = 0; k <= 12; k++) {
      const t = k / 12, mt = 1 - t;
      samples.push({
        x: mt * mt * p0.x + 2 * mt * t * curr.x + t * t * p2.x,
        z: mt * mt * p0.z + 2 * mt * t * curr.z + t * t * p2.z
      });
    }
  }
  const cum = [0];
  let total = 0;
  for (let i = 1; i < samples.length; i++) {
    total += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
    cum.push(total);
  }
  const samplePos = (u) => {
    const s = Math.max(0, Math.min(1, u)) * total;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const i0 = Math.min(lo, samples.length - 2);
    const i1 = i0 + 1;
    const segLen = (cum[i1] - cum[i0]) || 1;
    const t = Math.max(0, Math.min(1, (s - cum[i0]) / segLen));
    return {
      x: samples[i0].x + (samples[i1].x - samples[i0].x) * t,
      z: samples[i0].z + (samples[i1].z - samples[i0].z) * t
    };
  };
  return (u) => {
    const p = samplePos(u);
    // Wide central-difference tangent eliminates discrete segment heading snaps (buttery-smooth corners!)
    const du = 0.02;
    const p0 = samplePos(Math.max(0, u - du));
    const p1 = samplePos(Math.min(1, u + du));
    const heading = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    return { x: p.x, z: p.z, heading };
  };
}

// Verified Manhattan road centerlines (0 building overlaps!):
//   5th Ave (x=0.1), Madison Ave (x=154.8), E 39th St (z=241.7), E 40th St (z=163.0)
const ROUTE_CAR1 = buildRoundedPath([
  { x: 0.4, z: 300 }, { x: 0.4, z: 241.7 }, { x: 96, z: 241.7 }
], 8);
const ROUTE_CAR2 = buildRoundedPath([
  { x: 100, z: 241.7 }, { x: 154.8, z: 241.7 }, { x: 154.8, z: 185 }
], 8);
// Smooth slow 10-second helicopter tour sweeping gracefully across:
// Beach Island (pier, lounge chairs, umbrellas, palms) -> turquoise channel & guide buoys -> Far Island!
const HELI_BEACH_PATH = new THREE.CatmullRomCurve3([
  new THREE.Vector3(1902, 20, 1428), // west of Beach Island pier
  new THREE.Vector3(1945, 18, 1378), // sweep right over Beach chairs, umbrellas & palms
  new THREE.Vector3(2015, 19, 1372), // east shore looking across the turquoise channel
  new THREE.Vector3(2095, 22, 1384), // slowly over floating guide buoys & boats
  new THREE.Vector3(2175, 20, 1418), // approach Far Island sandy shore
  new THREE.Vector3(2225, 21, 1382), // gently curve around Far Island palms & lush hill
  new THREE.Vector3(2192, 23, 1368)  // scenic overview looking back across both islands!
]);
const ROUTE_MOTO = buildRoundedPath([
  { x: 154.8, z: 222 }, { x: 154.8, z: 163.0 }, { x: 40, z: 163.0 }
], 8);

export class CitySimulator {
  constructor({ controllerManager, cameraSystem, onSelectMode, onToast }) {
    this.cm = controllerManager;
    this.cam = cameraSystem;
    this.onSelectMode = onSelectMode;
    this.onToast = onToast;
    this.railway = null;
    this.traffic = null;

    this.active = false;
    this.elapsed = 0;
    this.lastChapter = -1;
    this.trainStarted = false;
    this.elevStarted = false;
    this._camPos = new THREE.Vector3();
    this._camLook = new THREE.Vector3();
    this._targetCamPos = new THREE.Vector3();
    this._targetCamLook = new THREE.Vector3();
    this._camSnapNext = true;
    this._hasCam = false;
  }

  setRailwaySystem(rs) {
    this.railway = rs;
  }

  setTrafficSystem(ts) {
    this.traffic = ts;
  }

  // Keep SIM cars/bike completely crash-free & clip-free by gently yielding/clearing nearby lane traffic!
  _clearSimCorridor(x, z, heading, dt) {
    if (!this.traffic) return;
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = fz, rz = -fx;
    for (const list of [this.traffic.cars, this.traffic.buses]) {
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const tv = list[i];
        if (!tv.edge || tv.x === undefined || tv.x > 90000) continue;
        const dx = tv.x - x, dz = tv.z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 30 * 30) continue;
        const fwd = dx * fx + dz * fz;
        const lat = dx * rx + dz * rz;
        if (fwd > -7 && fwd < 22 && Math.abs(lat) < 4.4) {
          // Smoothly slow & nudge the AI vehicle cleanly aside so zero crashes or overlaps occur in SIM!
          tv.speed = Math.max(0, (tv.speed || 0) - 24 * dt);
          const sideSign = lat >= 0 ? 1 : -1;
          const push = (4.6 - Math.abs(lat)) * Math.min(1, dt * 6.5);
          tv.x += rx * sideSign * push;
          tv.z += rz * sideSign * push;
          // If still very close inside the bumper box, push it gently clear back/ahead out of the path
          if (Math.abs(fwd) < 5.2 && Math.abs(lat) < 2.8) {
            tv.x += rx * sideSign * 3.8;
            tv.z += rz * sideSign * 3.8;
          }
        }
      }
    }
  }

  _veh(id) {
    return GARAGE_VEHICLES.find((v) => v.id === id) || GARAGE_VEHICLES[0];
  }

  _setTopSideCam(x, y, z, heading, sideDist, height, lookYOffset = 1.0, swayPhase = 0, swayAmp = 0.25, leadDist = 1.4, streetSafe = false, dt = 0.016) {
    const effYaw = heading + Math.sin(swayPhase) * swayAmp;
    const fx = Math.sin(effYaw), fz = Math.cos(effYaw);
    const lfx = Math.sin(heading), lfz = Math.cos(heading);
    const breathe = 1 + Math.sin(swayPhase * 1.15) * 0.05;
    const sd = sideDist * breathe;
    const h = height * (1 + Math.cos(swayPhase * 0.85) * 0.05);
    this._targetCamLook.set(x + lfx * leadDist, y + lookYOffset, z + lfz * leadDist);
    let cx = x - fz * sd;
    let cz = z + fx * sd;
    if (streetSafe) {
      const dx = cx - x, dz = cz - z;
      const d = Math.hypot(dx, dz) || 1;
      const cap = 5.4;
      if (d > cap && Math.abs(fz) > 0.7 && Math.abs(x) < 12) {
        cx = x + (dx / d) * cap;
        cz = z + (dz / d) * cap;
      }
    }
    this._targetCamPos.set(cx, y + h, cz);
    if (this._camSnapNext || !this._hasCam) {
      this._camPos.copy(this._targetCamPos);
      this._camLook.copy(this._targetCamLook);
      this._camSnapNext = false;
    } else {
      const k = 1 - Math.exp(-dt * 5.2);
      this._camPos.lerp(this._targetCamPos, k);
      this._camLook.lerp(this._targetCamLook, k);
    }
    this._hasCam = true;
  }

  _driveEntity(ent, x, y, z, heading, speed) {
    ent.position.set(x, y, z);
    ent.heading = heading;
    ent.speed = speed;
    if (ent.mesh) {
      ent.mesh.visible = true;
      ent.mesh.position.copy(ent.position);
      ent.mesh.rotation.y = heading;
    }
  }

  _placeAtOpenRoad() {
    // Open ground-level road right outside Grand 38th St station elevator exit (5th Ave & E 38th St)!
    const st0 = this.railway?.stations?.[0];
    const ox = st0 ? st0.elevOutX : 3.2;
    const oz = st0 ? st0.elevOutZ : 342.0;
    const oh = st0 ? st0.yaw : Math.PI;
    this.onSelectMode?.('person');
    const p = this.cm.entities.person;
    const gy = this.cm.getGroundHeight(ox, oz, 'person');
    p._onRoof = false;
    p.verticalVel = 0;
    p.jumping = false;
    this._driveEntity(p, ox, gy, oz, oh, 0);
    p.rig?.reset?.(ox, oz, oh, () => gy, this.cm);
  }

  start() {
    if (this.active) return;
    if (this.railway?.getRideState?.()) this.railway.skipRide();
    if (this.railway?.getElevatorState?.()) this.railway.skipElevator();
    this.active = true;
    this.elapsed = 0;
    this.lastChapter = -1;
    this.trainStarted = false;
    this.elevStarted = false;
    this._hasCam = false;
    this._enterChapter(0);
    this.onToast?.('SIMULATION STARTED · 60S TOUR', '#a78bfa', 2200);
  }

  stop(completed = false) {
    if (!this.active) return;
    this.active = false;
    this._hasCam = false;
    if (this.trainStarted && this.railway?.getRideState?.()) this.railway.skipRide();
    if (this.elevStarted && this.railway?.getElevatorState?.()) this.railway.skipElevator();
    this.trainStarted = false;
    this.elevStarted = false;
    this._placeAtOpenRoad();
    this.cam.resetForTeleport();
    this.onToast?.(completed ? 'EXITED TO OPEN ROAD · SIM COMPLETE!' : 'SIMULATION STOPPED', '#a78bfa', 2200);
  }

  _enterChapter(idx) {
    if (idx === this.lastChapter) return;
    this.lastChapter = idx;
    this._camSnapNext = true;
    const cm = this.cm;

    if (idx === 0) {
      this.onSelectMode?.('person');
      const p = cm.entities.person;
      p._onRoof = false; p.verticalVel = 0; p.jumping = false;
      const gy = cm.getGroundHeight(0.4, 310, 'person');
      this._driveEntity(p, 0.4, gy, 310, Math.PI, 4.5);
      p.rig?.reset?.(0.4, 310, Math.PI, () => gy, cm);
    } else if (idx === 1) {
      cm.applyGarageVehicle(this._veh('lambo'));
      this.onSelectMode?.('car');
    } else if (idx === 2) {
      cm.entities.car.setCustomModel?.('nyc-bus');
      cm.entities.car.label = 'NYC MTA Bus';
      this.onSelectMode?.('car');
    } else if (idx === 3) {
      cm.applyGarageVehicle(this._veh('moto'));
      this.onSelectMode?.('cyclist');
    } else if (idx === 4) {
      const im = cm.applyGarageVehicle(this._veh('ironman'), 'mk85');
      im.flying = true;
      this.onSelectMode?.('ironman');
    } else if (idx === 5) {
      const im = cm.applyGarageVehicle(this._veh('ironman'), 'stealth');
      im.flying = true;
      this.onSelectMode?.('ironman');
    } else if (idx === 6) {
      const heli = cm.applyGarageVehicle(this._veh('heli'));
      if (heli?.mesh) {
        heli.mesh.visible = true;
        heli.mesh.frustumCulled = false;
        heli.mesh.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
      }
      this.onSelectMode?.('helicopter');
    } else if (idx === 7) {
      this.onSelectMode?.('person');
      const p = cm.entities.person;
      if (p?.mesh) p.mesh.visible = false;
      this.trainStarted = true;
      this._hasCam = false;
      // 7-second Bullet Train ride (cut 3s from 10s to make room for Elevator Down!)
      this.railway?.startRideFromStation?.(3 /* Flatiron 23rd St -> Grand 38th St */, {
        duration: 7.0,
        onArrive: () => {}
      });
    } else if (idx === 8) {
      // Ensure train finishes cleanly before descending Grand 38th St station elevator to the open road!
      if (this.railway?.getRideState?.()) this.railway.skipRide();
      this.trainStarted = false;
      this.elevStarted = true;
      this._hasCam = false;
      this.onSelectMode?.('person');
      const p = cm.entities.person;
      if (p?.mesh) p.mesh.visible = false;
      this.railway?.rideElevator?.(0 /* Grand 38th St */, 'down', {
        duration: 3.0,
        onComplete: () => {}
      });
    }
  }

  update(dt) {
    if (!this.active) return;
    this.elapsed += dt;
    if (this.elapsed >= SIM_DURATION) {
      this.stop(true);
      return;
    }

    const t = this.elapsed;
    let cIdx = CHAPTERS.findIndex((c) => t >= c.start && t < c.end);
    if (cIdx < 0) cIdx = CHAPTERS.length - 1;
    this._enterChapter(cIdx);
    const cm = this.cm;

    if (cIdx === 0) {
      // 0–9s: Close-up walk weaving left <-> right down 5th Ave toward E 39th St
      const u = t / 9;
      const z = 310 - u * 48;
      const x = Math.sin(t * 0.95) * 2.2;
      const h = Math.atan2(Math.cos(t * 0.95) * 2.2 * 0.95, -5.3);
      const gy = cm.getGroundHeight(x, z, 'person');
      this._driveEntity(cm.entities.person, x, gy, z, h, 5.2);
      this._setTopSideCam(x, gy, z, h, 5.6, 3.2, 0.92, t * 0.45, 0.22, 1.0, true, dt);
    } else if (cIdx === 1) {
      // 9–16s: Apex V12 (sports-car.glb) smooth RIGHT turn 5th Ave -> E 39th St with spinning wheels & crash avoidance!
      const u = (t - 9) / 7;
      const pt = ROUTE_CAR1(u);
      const gy = cm.getGroundHeight(pt.x, pt.z, 'car');
      this._driveEntity(cm.entities.car, pt.x, gy, pt.z, pt.heading, 21);
      this._clearSimCorridor(pt.x, pt.z, pt.heading, dt);
      this._setTopSideCam(pt.x, gy, pt.z, pt.heading, 7.6, 3.8, 0.85, t * 0.55, 0.18, 1.8, false, dt);
    } else if (cIdx === 2) {
      // 16–23s: Real blue-and-yellow MTA NYC Bus top-side scene showing ENTIRE 12m bus clearly turning onto Madison Ave!
      const u = (t - 16) / 7;
      const pt = ROUTE_CAR2(u);
      const gy = cm.getGroundHeight(pt.x, pt.z, 'car');
      this._driveEntity(cm.entities.car, pt.x, gy, pt.z, pt.heading, 15);
      this._clearSimCorridor(pt.x, pt.z, pt.heading, dt);
      this._setTopSideCam(pt.x, gy, pt.z, pt.heading, 18.0, 10.5, 1.5, t * 0.4, 0.14, 0.4, false, dt);
    } else if (cIdx === 3) {
      // 23–31s: Super Moto (motorcycle.glb) smooth LEFT turn Madison Ave -> E 40th St with crash avoidance!
      const u = (t - 23) / 8;
      const pt = ROUTE_MOTO(u);
      const gy = cm.getGroundHeight(pt.x, pt.z, 'cyclist');
      const b = cm.entities.cyclist;
      this._driveEntity(b, pt.x, gy, pt.z, pt.heading, 19);
      this._clearSimCorridor(pt.x, pt.z, pt.heading, dt);
      this._setTopSideCam(pt.x, gy, pt.z, pt.heading, 5.6, 2.8, 0.85, t * 0.5, 0.2, 1.2, false, dt);
    } else if (cIdx === 4) {
      // 31–35.5s: AEGIS Iron Man Mk 85 soaring & weaving in wide-open Central Park sky
      const u = (t - 31) / 4.5;
      const z = -1960 + u * 165;
      const x = -185 + Math.sin(t * 0.9) * 16;
      const h = Math.atan2(Math.cos(t * 0.9) * 16 * 0.9, 36.6);
      const y = 78 + u * 15;
      const im = cm.entities.ironman;
      im.flying = true;
      this._driveEntity(im, x, y, z, h, 38);
      this._setTopSideCam(x, y, z, h, 9.6, 5.4, 0.9, t * 0.55, 0.2, 1.5, false, dt);
    } else if (cIdx === 5) {
      // 35.5–40s: AEGIS Iron Man Stealth boosting & weaving across open Central Park
      const u = (t - 35.5) / 4.5;
      const z = -1800 - u * 165;
      const x = -220 + Math.sin(t * 1.0) * 18;
      const h = Math.atan2(Math.cos(t * 1.0) * 18 * 1.0, -36.6);
      const y = 93 + Math.sin(u * Math.PI) * 9;
      const im = cm.entities.ironman;
      im.flying = true;
      this._driveEntity(im, x, y, z, h, 50);
      this._setTopSideCam(x, y, z, h, 10.2, 5.8, 0.9, t * 0.55, 0.2, 1.6, false, dt);
    } else if (cIdx === 6) {
      // 40–50s (FULL 10 SECONDS!): Slow silky-smooth helicopter sweep covering ALL of Beach Island -> Channel -> Far Island!
      // Camera locks directly onto the helicopter so it stays ALWAYS visible in frame across the entire 10s!
      const u = Math.max(0, Math.min(1, (t - 40) / 10.0));
      const pt = HELI_BEACH_PATH.getPoint(u);
      const tan = HELI_BEACH_PATH.getTangent(u);
      const h = Math.atan2(tan.x, tan.z);
      const heli = cm.entities.helicopter;
      if (heli?.mesh) heli.mesh.visible = true;
      this._driveEntity(heli, pt.x, pt.y, pt.z, h, 28);
      // Camera stays cleanly behind & to the sunlit side, aiming straight AT the helicopter with islands below!
      const camX = pt.x - Math.sin(h) * 18 - Math.cos(h) * 14;
      const camZ = pt.z - Math.cos(h) * 18 + Math.sin(h) * 14;
      const camY = pt.y + 8.5 + Math.sin(u * Math.PI * 2) * 1.2;
      this._targetCamPos.set(camX, camY, camZ);
      this._targetCamLook.set(pt.x + Math.sin(h) * 1.8, pt.y + 0.4, pt.z + Math.cos(h) * 1.8);
      if (this._camSnapNext || !this._hasCam) {
        this._camPos.copy(this._targetCamPos);
        this._camLook.copy(this._targetCamLook);
        this._camSnapNext = false;
      } else {
        const k = 1 - Math.exp(-dt * 8.0);
        this._camPos.lerp(this._targetCamPos, k);
        this._camLook.lerp(this._targetCamLook, k);
      }
      this._hasCam = true;
    } else if (cIdx === 7) {
      // 50–57s (7s): Elevated Bullet Train left->right ride
      this._hasCam = false;
    } else if (cIdx === 8) {
      // 57–60s (3s): Grand 38th St Elevator Down side-camera animation ending on open road!
      this._hasCam = false;
    }
  }

  getCamera() {
    if (!this.active) return null;
    if (this._hasCam) return { pos: this._camPos, look: this._camLook };
    return this.railway?.getElevatorCamera?.() || this.railway?.getRideCamera?.() || null;
  }

  getState() {
    if (!this.active) return null;
    const t = this.elapsed;
    const ch = CHAPTERS.find((c) => t >= c.start && t < c.end) || CHAPTERS[CHAPTERS.length - 1];
    return {
      active: true,
      label: ch.label,
      progress: Math.min(1, t / SIM_DURATION),
      remaining: Math.max(0, SIM_DURATION - t)
    };
  }
}
