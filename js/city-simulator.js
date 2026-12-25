// 60-Second (1-Minute) Automated City Exploration Simulator
// Features real Manhattan road turns (5th Ave -> E 39th St -> Madison Ave -> E 40th St -> 5th Ave),
// close-up dynamic left->right cameras, the 3 new Poly Pizza vehicles (Apex V12, Street Sedan, Super Moto),
// Iron Man suits & Tactical Chopper over wide-open Central Park, and the 10s Elevated Bullet Train ride!
// Ends cleanly in an open ground-level area around 5th Ave & E 38th St.
import * as THREE from 'three/webgpu';
import { GARAGE_VEHICLES } from './garage-system.js';

export const SIM_DURATION = 60.0;

const CHAPTERS = [
  { start: 0, end: 10, label: '🚶 Walking · 5th Ave' },
  { start: 10, end: 17, label: '🏎️ Apex V12 · Right Turn on E 39th' },
  { start: 17, end: 24, label: '🚗 Street Sedan · Left Turn on Madison' },
  { start: 24, end: 33, label: '🏍️ Super Moto · Left Turn on E 40th' },
  { start: 33, end: 37, label: '🤖 Iron Man Mk 85 · Sky Flight' },
  { start: 37, end: 41, label: '🦾 Iron Man Stealth · Boost Run' },
  { start: 41, end: 48, label: '🚁 Tactical Chopper · Beach Island' },
  { start: 48, end: 50, label: '🏝️ Tactical Chopper · Far Island' },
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
  return (u) => {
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
    const x = samples[i0].x + (samples[i1].x - samples[i0].x) * t;
    const z = samples[i0].z + (samples[i1].z - samples[i0].z) * t;
    const heading = Math.atan2(samples[i1].x - samples[i0].x, samples[i1].z - samples[i0].z);
    return { x, z, heading };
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

    this.active = false;
    this.elapsed = 0;
    this.lastChapter = -1;
    this.trainStarted = false;
    this.elevStarted = false;
    this._camPos = new THREE.Vector3();
    this._camLook = new THREE.Vector3();
    this._hasCam = false;
  }

  setRailwaySystem(rs) {
    this.railway = rs;
  }

  _veh(id) {
    return GARAGE_VEHICLES.find((v) => v.id === id) || GARAGE_VEHICLES[0];
  }

  _setTopSideCam(x, y, z, heading, sideDist, height, lookYOffset = 1.0, swayPhase = 0, swayAmp = 0.25, leadDist = 1.4, streetSafe = false) {
    const effYaw = heading + Math.sin(swayPhase) * swayAmp;
    const fx = Math.sin(effYaw), fz = Math.cos(effYaw);
    const lfx = Math.sin(heading), lfz = Math.cos(heading);
    const breathe = 1 + Math.sin(swayPhase * 1.25) * 0.08;
    const sd = sideDist * breathe;
    const h = height * (1 + Math.cos(swayPhase * 0.9) * 0.07);
    this._camLook.set(x + lfx * leadDist, y + lookYOffset, z + lfz * leadDist);
    let cx = x - fz * sd;
    let cz = z + fx * sd;
    // On open Midtown intersections/streets, keep close-up camera slightly closer when near tight side curbs
    if (streetSafe) {
      const dx = cx - x, dz = cz - z;
      const d = Math.hypot(dx, dz) || 1;
      const cap = 5.4;
      if (d > cap && Math.abs(fz) > 0.7 && Math.abs(x) < 12) {
        cx = x + (dx / d) * cap;
        cz = z + (dz / d) * cap;
      }
    }
    this._camPos.set(cx, y + h, cz);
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
      cm.applyGarageVehicle(this._veh('sedan'));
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
      cm.applyGarageVehicle(this._veh('heli'));
      this.onSelectMode?.('helicopter');
    } else if (idx === 7) {
      // Continue flying the chopper smoothly out toward Far Island!
      this.onSelectMode?.('helicopter');
    } else if (idx === 8) {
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
    } else if (idx === 9) {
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
      // 0–10s: Close-up walk weaving left <-> right down 5th Ave toward E 39th St
      const u = t / 10;
      const z = 310 - u * 52;
      const x = Math.sin(t * 1.15) * 2.4;
      const h = Math.atan2(Math.cos(t * 1.15) * 2.4 * 1.15, -5.2);
      const gy = cm.getGroundHeight(x, z, 'person');
      this._driveEntity(cm.entities.person, x, gy, z, h, 5.5);
      this._setTopSideCam(x, gy, z, h, 5.4, 3.3, 0.92, t * 0.65, 0.34, 1.0, true);
    } else if (cIdx === 1) {
      // 10–17s: Apex V12 (sports-car.glb) taking smooth RIGHT turn 5th Ave -> E 39th St!
      const u = (t - 10) / 7;
      const pt = ROUTE_CAR1(u);
      const gy = cm.getGroundHeight(pt.x, pt.z, 'car');
      this._driveEntity(cm.entities.car, pt.x, gy, pt.z, pt.heading, 22);
      this._setTopSideCam(pt.x, gy, pt.z, pt.heading, 7.6, 3.8, 0.85, t * 0.85, 0.32, 1.8, false);
    } else if (cIdx === 2) {
      // 17–24s: Street Sedan (sedan-car.glb) taking smooth LEFT turn E 39th St -> Madison Ave!
      const u = (t - 17) / 7;
      const pt = ROUTE_CAR2(u);
      const gy = cm.getGroundHeight(pt.x, pt.z, 'car');
      this._driveEntity(cm.entities.car, pt.x, gy, pt.z, pt.heading, 18);
      this._setTopSideCam(pt.x, gy, pt.z, pt.heading, 7.8, 4.0, 0.95, t * 0.8, 0.32, 1.8, false);
    } else if (cIdx === 3) {
      // 24–33s: Super Moto (motorcycle.glb) taking smooth LEFT turn Madison Ave -> E 40th St!
      const u = (t - 24) / 9;
      const pt = ROUTE_MOTO(u);
      const gy = cm.getGroundHeight(pt.x, pt.z, 'cyclist');
      const b = cm.entities.cyclist;
      this._driveEntity(b, pt.x, gy, pt.z, pt.heading, 19);
      this._setTopSideCam(pt.x, gy, pt.z, pt.heading, 5.4, 2.7, 0.85, t * 0.72, 0.34, 1.2, false);
    } else if (cIdx === 4) {
      // 33–37s: Iron Man Mk 85 soaring & weaving in wide-open Central Park sky
      const u = (t - 33) / 4;
      const z = -1960 + u * 160;
      const x = -185 + Math.sin(t * 1.15) * 18;
      const h = Math.atan2(Math.cos(t * 1.15) * 18 * 1.15, 40);
      const y = 78 + u * 16;
      const im = cm.entities.ironman;
      im.flying = true;
      this._driveEntity(im, x, y, z, h, 38);
      this._setTopSideCam(x, y, z, h, 10.2, 6.0, 0.9, t * 0.75, 0.3, 1.5, false);
    } else if (cIdx === 5) {
      // 37–41s: Iron Man Stealth boosting & weaving across open Central Park
      const u = (t - 37) / 4;
      const z = -1800 - u * 160;
      const x = -220 + Math.sin(t * 1.25) * 20;
      const h = Math.atan2(Math.cos(t * 1.25) * 20 * 1.25, -40);
      const y = 94 + Math.sin(u * Math.PI) * 10;
      const im = cm.entities.ironman;
      im.flying = true;
      this._driveEntity(im, x, y, z, h, 52);
      this._setTopSideCam(x, y, z, h, 11.0, 6.6, 0.9, t * 0.8, 0.3, 1.6, false);
    } else if (cIdx === 6) {
      // 41–48s: Tactical Chopper hovering & circling right above sunny East River Beach Island!
      // Negative sideDist puts the camera on the outer side looking IN across the chopper onto the sand, palms, chairs & NPCs.
      const u = (t - 41) / 7;
      const ang = u * Math.PI * 0.95 - 0.5;
      const r = 28;
      const x = 1960 + Math.cos(ang) * r;
      const z = 1400 + Math.sin(ang) * r;
      const y = 19 + Math.sin(u * Math.PI * 2) * 2.5;
      const h = Math.atan2(-Math.sin(ang), Math.cos(ang));
      this._driveEntity(cm.entities.helicopter, x, y, z, h, 18);
      this._setTopSideCam(x, y, z, h, -25, 13, -1.5, t * 0.55, 0.24, 2.0, false);
    } else if (cIdx === 7) {
      // 48–50s (2s): Tactical Chopper swooping over Far Island across the turquoise channel!
      const u = (t - 48) / 2;
      const ease = Math.min(1, u * 2.2);
      const ang = u * Math.PI * 0.6 - 0.9;
      const r = 26;
      const tx = 2210 + Math.cos(ang) * r;
      const tz = 1400 + Math.sin(ang) * r;
      const sx = 1960 + Math.cos(0.95 * Math.PI - 0.5) * 28;
      const sz = 1400 + Math.sin(0.95 * Math.PI - 0.5) * 28;
      const x = sx + (tx - sx) * ease;
      const z = sz + (tz - sz) * ease;
      const y = 21 + Math.sin(u * Math.PI) * 3.0;
      const h = Math.atan2(2210 - x, 1400 - z) * (1 - ease) + Math.atan2(-Math.sin(ang), Math.cos(ang)) * ease;
      this._driveEntity(cm.entities.helicopter, x, y, z, h, 28);
      this._setTopSideCam(x, y, z, h, -24, 12, -1.6, t * 0.65, 0.2, 2.5, false);
    } else if (cIdx === 8) {
      // 50–57s (7s): Elevated Bullet Train left->right ride
      this._hasCam = false;
    } else if (cIdx === 9) {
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
