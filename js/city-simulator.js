// 60-Second (1-Minute) Automated City Exploration Simulator
// Features smooth centripetal spline routes (zero corner snaps / zero camera glitches):
// Walk -> Turbo Jetboat (East River turquoise channel!) -> NYC Blue & Gold Bus -> Super Moto ->
// AEGIS Iron Man Mk 85 & Stealth -> Tactical Chopper (Beach -> Far Island) -> Bullet Train -> Elevator Down!
// Ends cleanly on the open road outside Grand 38th St Station.
import * as THREE from 'three/webgpu';
import { GARAGE_VEHICLES } from './garage-system.js';
import { WATER_Y } from './beach-and-water.js';

export const SIM_DURATION = 60.0;

const CHAPTERS = [
  { start: 0, end: 9, label: '🚶 Walking · 5th Ave' },
  { start: 9, end: 16, label: '🛥️ Turbo Jetboat · East River Cruise' },
  { start: 16, end: 23, label: '🚌 NYC Blue & Gold Bus · Top-Side Turn' },
  { start: 23, end: 31, label: '🏍️ Super Moto · Left Turn on E 40th' },
  { start: 31, end: 35.5, label: '🤖 Iron Man Mk 85 · Sky Flight' },
  { start: 35.5, end: 40, label: '🦾 Iron Man Stealth · Boost Run' },
  { start: 40, end: 50, label: '🚁 Tactical Chopper · Beach → Far Island' },
  { start: 50, end: 57, label: '🚆 Bullet Train · Flatiron → Grand 38th' },
  { start: 57, end: 60, label: '🛗 Elevator Down · Grand 38th St' }
];

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function dampAngle(curr, target, k) {
  return curr + wrapAngle(target - curr) * k;
}

// Smooth East River boat cruise spline (wide open water between Beach Island r=58 & Far Island r=40!)
const BOAT_SIM_PATH = new THREE.CatmullRomCurve3([
  new THREE.Vector3(2038, WATER_Y, 1492),
  new THREE.Vector3(2066, WATER_Y, 1442),
  new THREE.Vector3(2092, WATER_Y, 1392),
  new THREE.Vector3(2118, WATER_Y, 1344),
  new THREE.Vector3(2152, WATER_Y, 1316)
], false, 'centripetal');

// Smooth Manhattan street spline for the Blue & Gold MTA Bus: E 39th St -> Madison Ave
const BUS_SIM_PATH = new THREE.CatmullRomCurve3([
  new THREE.Vector3(96, 0, 241.7),
  new THREE.Vector3(128, 0, 241.7),
  new THREE.Vector3(148, 0, 237.0),
  new THREE.Vector3(154.8, 0, 218.0),
  new THREE.Vector3(154.8, 0, 188.0)
], false, 'centripetal');

// Smooth Manhattan street spline for the Super Moto: Madison Ave -> E 40th St
const MOTO_SIM_PATH = new THREE.CatmullRomCurve3([
  new THREE.Vector3(154.8, 0, 218.0),
  new THREE.Vector3(154.8, 0, 186.0),
  new THREE.Vector3(149.0, 0, 168.5),
  new THREE.Vector3(125.0, 0, 163.0),
  new THREE.Vector3(48.0, 0, 163.0)
], false, 'centripetal');

// Smooth 10-second helicopter tour: Beach Island -> turquoise channel & buoys -> Far Island!
const HELI_BEACH_PATH = new THREE.CatmullRomCurve3([
  new THREE.Vector3(1902, 20, 1428),
  new THREE.Vector3(1945, 18, 1378),
  new THREE.Vector3(2015, 19, 1372),
  new THREE.Vector3(2095, 22, 1384),
  new THREE.Vector3(2175, 20, 1418),
  new THREE.Vector3(2225, 21, 1382),
  new THREE.Vector3(2192, 23, 1368)
], false, 'centripetal');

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
    this._smoothedHeading = 0;
    this._headingReady = false;
  }

  setRailwaySystem(rs) {
    this.railway = rs;
  }

  setTrafficSystem(ts) {
    this.traffic = ts;
  }

  // Smoothly yield nearby AI vehicles so SIM bus & bike never crash or pop!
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
        if (d2 > 34 * 34) continue;
        const fwd = dx * fx + dz * fz;
        const lat = dx * rx + dz * rz;
        if (fwd > -9 && fwd < 28 && Math.abs(lat) < 4.8) {
          tv.speed = Math.max(0, (tv.speed || 0) - 22 * dt);
          const sideSign = lat >= 0 ? 1 : -1;
          const push = Math.min(1.6, (5.2 - Math.abs(lat)) * Math.min(1, dt * 4.5));
          tv.x += rx * sideSign * push;
          tv.z += rz * sideSign * push;
        }
      }
    }
  }

  _veh(id) {
    return GARAGE_VEHICLES.find((v) => v.id === id) || GARAGE_VEHICLES[0];
  }

  _disableCull(mesh) {
    if (!mesh) return;
    mesh.frustumCulled = false;
    mesh.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  }

  _setTopSideCam(x, y, z, heading, sideDist, height, lookYOffset = 1.0, swayPhase = 0, swayAmp = 0.16, leadDist = 1.6, dt = 0.016, damp = 4.6) {
    const effYaw = heading + Math.sin(swayPhase) * swayAmp;
    const fx = Math.sin(effYaw), fz = Math.cos(effYaw);
    const lfx = Math.sin(heading), lfz = Math.cos(heading);
    const breathe = 1 + Math.sin(swayPhase * 0.9) * 0.04;
    const sd = sideDist * breathe;
    const h = height * (1 + Math.cos(swayPhase * 0.75) * 0.04);

    this._targetCamLook.set(x + lfx * leadDist, y + lookYOffset, z + lfz * leadDist);
    this._targetCamPos.set(x - fz * sd, y + h, z + fx * sd);

    if (this._camSnapNext || !this._hasCam) {
      this._camPos.copy(this._targetCamPos);
      this._camLook.copy(this._targetCamLook);
      this._camSnapNext = false;
    } else {
      const k = 1 - Math.exp(-dt * damp);
      this._camPos.lerp(this._targetCamPos, k);
      this._camLook.lerp(this._targetCamLook, k);
    }
    this._hasCam = true;
  }

  _driveEntity(ent, x, y, z, targetHeading, speed, dt = 0.016) {
    if (!this._headingReady) {
      this._smoothedHeading = targetHeading;
      this._headingReady = true;
    } else {
      this._smoothedHeading = dampAngle(this._smoothedHeading, targetHeading, 1 - Math.exp(-dt * 6.5));
    }
    ent.position.set(x, y, z);
    ent.heading = this._smoothedHeading;
    ent.speed = speed;
    if (ent.mesh) {
      ent.mesh.visible = true;
      ent.mesh.position.copy(ent.position);
      ent.mesh.rotation.y = this._smoothedHeading;
    }
  }

  _placeAtOpenRoad() {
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
    this._headingReady = false;
    this._driveEntity(p, ox, gy, oz, oh, 0, 0.016);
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
    this._headingReady = false;
    this._enterChapter(0);
    this.onToast?.('SIMULATION STARTED · 60S TOUR', '#a78bfa', 2200);
  }

  stop(completed = false) {
    if (!this.active) return;
    this.active = false;
    this._hasCam = false;
    if (this.cm.entities.boat?.mesh) this.cm.entities.boat.mesh.visible = false;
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
    this._headingReady = false;
    const cm = this.cm;

    // Ensure boat isn't left visible outside its chapter
    if (idx !== 1 && cm.entities.boat?.mesh) cm.entities.boat.mesh.visible = false;

    if (idx === 0) {
      this.onSelectMode?.('person');
      const p = cm.entities.person;
      p._onRoof = false; p.verticalVel = 0; p.jumping = false;
      const gy = cm.getGroundHeight(0.4, 310, 'person');
      this._driveEntity(p, 0.4, gy, 310, Math.PI, 4.8, 0.016);
      this._disableCull(p.mesh);
      p.rig?.reset?.(0.4, 310, Math.PI, () => gy, cm);
    } else if (idx === 1) {
      // NEW BOAT SCENE: Luxury Turbo Jetboat gliding through turquoise East River channel!
      const boat = cm.entities.boat;
      if (boat) {
        boat.setCustomModel?.('yacht');
        boat.label = 'Turbo Jetboat';
        const pt0 = BOAT_SIM_PATH.getPoint(0);
        const tan0 = BOAT_SIM_PATH.getTangent(0);
        boat.position.set(pt0.x, WATER_Y, pt0.z);
        boat.heading = Math.atan2(tan0.x, tan0.z);
        boat.speed = 24;
        this._disableCull(boat.mesh);
        boat.mesh.visible = true;
      }
      this.onSelectMode?.('boat');
    } else if (idx === 2) {
      // Real blue-and-yellow MTA NYC Bus!
      const car = cm.entities.car;
      car.setCustomModel?.('nyc-bus');
      car.label = 'NYC MTA Bus';
      this._disableCull(car.mesh);
      this.onSelectMode?.('car');
    } else if (idx === 3) {
      const moto = cm.applyGarageVehicle(this._veh('moto'));
      this._disableCull(moto?.mesh);
      this.onSelectMode?.('cyclist');
    } else if (idx === 4) {
      const im = cm.applyGarageVehicle(this._veh('ironman'), 'mk85');
      im.flying = true;
      this._disableCull(im?.mesh);
      this.onSelectMode?.('ironman');
    } else if (idx === 5) {
      const im = cm.applyGarageVehicle(this._veh('ironman'), 'stealth');
      im.flying = true;
      this._disableCull(im?.mesh);
      this.onSelectMode?.('ironman');
    } else if (idx === 6) {
      const heli = cm.applyGarageVehicle(this._veh('heli'));
      if (heli?.mesh) {
        heli.mesh.visible = true;
        this._disableCull(heli.mesh);
      }
      this.onSelectMode?.('helicopter');
    } else if (idx === 7) {
      this.onSelectMode?.('person');
      const p = cm.entities.person;
      if (p?.mesh) p.mesh.visible = false;
      this.trainStarted = true;
      this._hasCam = false;
      this.railway?.startRideFromStation?.(3 /* Flatiron 23rd St -> Grand 38th St */, {
        duration: 7.0,
        onArrive: () => {}
      });
    } else if (idx === 8) {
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
    // Clamp dt so chapter transitions/GC pauses never cause jittery jumps!
    const sDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    this.elapsed += sDt;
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
      // 0–9s: Smooth close-up walk down 5th Ave (gentle sway, no camera clip clamp jump!)
      const u = t / 9;
      const z = 310 - u * 46;
      const x = Math.sin(t * 0.72) * 1.85;
      const h = Math.atan2(Math.cos(t * 0.72) * 1.85 * 0.72, -5.1);
      const gy = cm.getGroundHeight(x, z, 'person');
      this._driveEntity(cm.entities.person, x, gy, z, h, 4.9, sDt);
      this._setTopSideCam(x, gy, z, this._smoothedHeading, 5.1, 3.0, 0.95, t * 0.38, 0.14, 1.0, sDt, 4.2);
    } else if (cIdx === 1) {
      // 9–16s: Turbo Jetboat / Luxury Yacht cruising smoothly across the East River between both islands!
      const u = Math.max(0, Math.min(1, (t - 9) / 7));
      const pt = BOAT_SIM_PATH.getPointAt(u);
      const tan = BOAT_SIM_PATH.getTangentAt(u);
      const h = Math.atan2(tan.x, tan.z);
      const bobY = WATER_Y + Math.sin(t * 2.4) * 0.14;
      const boat = cm.entities.boat;
      if (boat) {
        this._driveEntity(boat, pt.x, bobY, pt.z, h, 24, sDt);
        if (boat.mesh) {
          boat.mesh.visible = true;
          boat.mesh.rotation.x = -0.03 + Math.sin(t * 2.1) * 0.025;
          boat.mesh.rotation.z = Math.sin(t * 1.3) * 0.045;
        }
      }
      // Silky three-quarter scenic side-rear chase framing the yacht, turquoise wake & both islands!
      const camX = pt.x - Math.sin(this._smoothedHeading) * 15 - Math.cos(this._smoothedHeading) * 14;
      const camZ = pt.z - Math.cos(this._smoothedHeading) * 15 + Math.sin(this._smoothedHeading) * 14;
      const camY = bobY + 7.2 + Math.sin(u * Math.PI) * 1.6;
      this._targetCamPos.set(camX, camY, camZ);
      this._targetCamLook.set(pt.x + Math.sin(this._smoothedHeading) * 3.0, bobY + 1.4, pt.z + Math.cos(this._smoothedHeading) * 3.0);
      if (this._camSnapNext || !this._hasCam) {
        this._camPos.copy(this._targetCamPos);
        this._camLook.copy(this._targetCamLook);
        this._camSnapNext = false;
      } else {
        const k = 1 - Math.exp(-sDt * 5.2);
        this._camPos.lerp(this._targetCamPos, k);
        this._camLook.lerp(this._targetCamLook, k);
      }
      this._hasCam = true;
    } else if (cIdx === 2) {
      // 16–23s: Full blue-and-yellow MTA Bus smooth centripetal turn onto Madison Ave!
      const u = Math.max(0, Math.min(1, (t - 16) / 7));
      const pt = BUS_SIM_PATH.getPointAt(u);
      const tan = BUS_SIM_PATH.getTangentAt(u);
      const h = Math.atan2(tan.x, tan.z);
      const gy = cm.getGroundHeight(pt.x, pt.z, 'car');
      this._driveEntity(cm.entities.car, pt.x, gy, pt.z, h, 15, sDt);
      this._clearSimCorridor(pt.x, pt.z, this._smoothedHeading, sDt);
      this._setTopSideCam(pt.x, gy, pt.z, this._smoothedHeading, 18.2, 10.6, 1.5, t * 0.32, 0.12, 0.5, sDt, 4.2);
    } else if (cIdx === 3) {
      // 23–31s: Super Moto smooth centripetal LEFT turn onto E 40th St!
      const u = Math.max(0, Math.min(1, (t - 23) / 8));
      const pt = MOTO_SIM_PATH.getPointAt(u);
      const tan = MOTO_SIM_PATH.getTangentAt(u);
      const h = Math.atan2(tan.x, tan.z);
      const gy = cm.getGroundHeight(pt.x, pt.z, 'cyclist');
      this._driveEntity(cm.entities.cyclist, pt.x, gy, pt.z, h, 19, sDt);
      this._clearSimCorridor(pt.x, pt.z, this._smoothedHeading, sDt);
      this._setTopSideCam(pt.x, gy, pt.z, this._smoothedHeading, 6.2, 3.1, 0.9, t * 0.36, 0.14, 1.3, sDt, 4.8);
    } else if (cIdx === 4) {
      // 31–35.5s: AEGIS Iron Man Mk 85 soaring smoothly over Central Park
      const u = (t - 31) / 4.5;
      const z = -1960 + u * 165;
      const x = -185 + Math.sin(t * 0.78) * 14;
      const h = Math.atan2(Math.cos(t * 0.78) * 14 * 0.78, 36.6);
      const y = 78 + u * 15;
      const im = cm.entities.ironman;
      im.flying = true;
      this._driveEntity(im, x, y, z, h, 38, sDt);
      this._setTopSideCam(x, y, z, this._smoothedHeading, 9.6, 5.4, 0.9, t * 0.4, 0.14, 1.5, sDt, 4.8);
    } else if (cIdx === 5) {
      // 35.5–40s: AEGIS Iron Man Stealth boosting & weaving smoothly
      const u = (t - 35.5) / 4.5;
      const z = -1800 - u * 165;
      const x = -220 + Math.sin(t * 0.85) * 15;
      const h = Math.atan2(Math.cos(t * 0.85) * 15 * 0.85, -36.6);
      const y = 93 + Math.sin(u * Math.PI) * 8;
      const im = cm.entities.ironman;
      im.flying = true;
      this._driveEntity(im, x, y, z, h, 50, sDt);
      this._setTopSideCam(x, y, z, this._smoothedHeading, 10.2, 5.8, 0.9, t * 0.4, 0.14, 1.6, sDt, 4.8);
    } else if (cIdx === 6) {
      // 40–50s: Smooth 10-second helicopter tour covering ALL of Beach Island -> Channel -> Far Island!
      const u = Math.max(0, Math.min(1, (t - 40) / 10.0));
      const pt = HELI_BEACH_PATH.getPointAt(u);
      const tan = HELI_BEACH_PATH.getTangentAt(u);
      const h = Math.atan2(tan.x, tan.z);
      const heli = cm.entities.helicopter;
      if (heli?.mesh) heli.mesh.visible = true;
      this._driveEntity(heli, pt.x, pt.y, pt.z, h, 28, sDt);
      const camX = pt.x - Math.sin(this._smoothedHeading) * 18 - Math.cos(this._smoothedHeading) * 14;
      const camZ = pt.z - Math.cos(this._smoothedHeading) * 18 + Math.sin(this._smoothedHeading) * 14;
      const camY = pt.y + 8.5 + Math.sin(u * Math.PI * 2) * 1.1;
      this._targetCamPos.set(camX, camY, camZ);
      this._targetCamLook.set(pt.x + Math.sin(this._smoothedHeading) * 1.8, pt.y + 0.4, pt.z + Math.cos(this._smoothedHeading) * 1.8);
      if (this._camSnapNext || !this._hasCam) {
        this._camPos.copy(this._targetCamPos);
        this._camLook.copy(this._targetCamLook);
        this._camSnapNext = false;
      } else {
        const k = 1 - Math.exp(-sDt * 5.8);
        this._camPos.lerp(this._targetCamPos, k);
        this._camLook.lerp(this._targetCamLook, k);
      }
      this._hasCam = true;
    } else if (cIdx === 7 || cIdx === 8) {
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
