import * as THREE from 'three/webgpu';
import {
  ISLAND_BOUNDS,
  CENTRAL_PARK_BOUNDS,
  getIslandBoundsAtZ,
  isTypingInField,
  blockAt,
  streetZ
} from './city-config.js';
import { cityUniforms, createCarPaintMaterial, createContactShadowMaterial } from './tsl-materials.js';
import {
  BODY_SPECS,
  buildCarGeometry,
  buildCarSidePatch,
  buildSteerableWheelGeo,
  carTipZ,
  createCarWheelMaterial,
  createLoftedCarMaterial
} from './cars.js';
import {
  BUS_SPEC,
  buildLoftedBusBodyGeometry,
  buildBusWheelGeo,
  createBusWheelMaterial,
  createLoftedBusMaterial
} from './bus.js';
import {
  buildHelicopterBodyGeometry,
  buildHelicopterMainRotorGeometry,
  buildHelicopterTailRotorGeometry,
  createLoftedHelicopterMaterial,
  createRotorDisc,
  MAIN_ROTOR,
  TAIL_ROTOR
} from './helicopter.js';
import { PersonCrowd, PersonRig } from './pedestrians.js';
import { HEADLIGHTS, createVehicleHeadlight, placeVehicleHeadlight, headlightBeamScale } from './vehicle-lights.js';
import { bryantParkLawn } from './landmarks.js';
import { polygonContact } from './building-collision.js';
import { buildIronManSuit } from './iron-man-suit.js';
import { getRailwaySurfaceHeight } from './railway-system.js';
import { getBeachGroundHeight, WATER_Y, BEACH_CENTER, BEACH_RADIUS } from './beach-and-water.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Exact saddle, handlebar & footpeg pose points for downloaded motorcycle.glb (front flipped to +Z, scale 0.01765):
// Saddle dip topY=0.85m @ z=-0.35m; rider pelvis sits +0.055m above seat.y -> seat.y=0.78m puts hips flush on seat!
const MOTO_FRAME = {
  seat: new THREE.Vector3(0, 0.78, -0.32),
  bars: new THREE.Vector3(0, 0.84, 0.44),
  gripHalf: 0.34,
  bracket: new THREE.Vector3(0, 0.32, -0.05),
  crankLength: 0.0
};

function loadNormalizedGLB(loader, url, targetLength, rotY = 0) {
  return loader.loadAsync(url).then((gltf) => {
    const root = new THREE.Group();
    const model = gltf.scene;
    model.rotation.y = rotY;
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const maxLen = Math.max(size.x, size.z, 0.001);
    const s = targetLength / maxLen;
    model.scale.setScalar(s);
    model.updateMatrixWorld(true);
    const sbox = new THREE.Box3().setFromObject(model);
    const center = sbox.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -sbox.min.y, -center.z);
    root.add(model);
    return root;
  });
}

// Player models, animation and movement for walking, driving, cycling and flying.

// Spawn on 5th Ave at 37th St, facing south down the avenue toward the Empire State Building (34th St)
const SPAWN_Z = streetZ(37);
const groundCollider = { type: 'ground' };

const CAR_DRIVE = {
  speed: 36, reverseSpeed: 10.5, acceleration: 4.5,
  powerSpeed: 14.5, // Above 52 km/h, engine power limits acceleration.
  rolling: 0.18, drag: 0.0012, coast: 0.6, brake: 9,
  wheelbase: 2.76, grip: 9.5, cornering: 10.5 // Wheelbase (m), tire and steering acceleration limits (m/s²).
};
const BICYCLE_DRIVE = {
  speed: 19, reverseSpeed: 4.5, acceleration: 6.5,
  powerSpeed: 10.5, // Above 38 km/h, rider power limits acceleration.
  rolling: 0.1, drag: 0.004, coast: 0.45, brake: 10.5
};

function driveSpeed(speed, throttle, dt, drive) {
  // Turning can project tiny sideways motion back into speed after braking to zero.
  // Treat a crawl as stopped when changing direction, so this cannot hold the brakes forever.
  if (speed * throttle < 0 && Math.abs(speed) < 0.05) speed = 0;
  const braking = speed * throttle < 0;
  const magnitude = Math.abs(speed);
  // Extra resistance on release gives a stronger slowdown while coasting.
  const deceleration = drive.rolling + (!throttle ? drive.coast : braking ? Math.abs(throttle) * drive.brake : 0);
  // Constant rolling resistance and quadratic air drag, without crossing zero or large-dt instability.
  const coasting = Math.max(0, magnitude - deceleration * dt) / (1 + drive.drag * magnitude * dt);
  if (!throttle || braking) return Math.sign(speed) * coasting;

  const limit = throttle < 0 ? drive.reverseSpeed : drive.speed;
  let acceleration = drive.acceleration;
  if (drive.powerSpeed) acceleration *= drive.powerSpeed / Math.max(drive.powerSpeed, magnitude);
  // Collision momentum above the powered limit decays naturally instead of being clamped.
  return Math.sign(throttle) * Math.min(Math.max(limit, coasting), coasting + Math.abs(throttle) * acceleration * dt);
}

// Walking surface for the player's pedestrian (its rig samples it around its feet)
const personGround = (controllers, x, z) => controllers.getPersonSupportY(x, z);

function collisionBody(mode, radius, heading, margin = 0, canVault = false) {
  const car = mode === 'car';
  const sin = Math.sin(heading), cos = Math.cos(heading);
  const hx = 0.86 + margin, hz = 2.18 + margin;
  return {
    car, sin, cos, hx, hz, radius: radius + margin,
    roofWalk: mode === 'person',
    canVault,
    extX: car ? Math.abs(cos) * hx + Math.abs(sin) * hz : radius + margin,
    extZ: car ? Math.abs(sin) * hx + Math.abs(cos) * hz : radius + margin,
    bottom: mode === 'helicopter' ? -0.25 : 0,
    top: mode === 'helicopter' ? 3.2 : car ? 1.8 : 1.9
  };
}

// Movement and teleports share exact footprint checks after rejecting distant bounds.
// Walking/cycling/flying use circles; cars use oriented rectangles.
function buildingContact(c, x, y, z, body, contact) {
  if (c._destroyed) return false;
  // Let jumping players vault cleanly over waterfront railings, pier rails, fences & low barriers (<= 3.0m)!
  if (body.canVault && (c.maxY ?? 0) <= 3.0) return false;
  const topForgive = body.roofWalk ? 0.38 : 0;
  if (y + body.bottom >= c.maxY - topForgive || y + body.top <= (c.minY ?? 0)) return false;
  if (x + body.extX <= c.minX || x - body.extX >= c.maxX || z + body.extZ <= c.minZ || z - body.extZ >= c.maxZ) return false;
  if (c.polygon) return polygonContact(c.polygon, x, z, body, contact);
  const o = c.obb;
  const cs = o ? o.cs : 1, sn = o ? o.sn : 0;
  const hx = o ? o.hx : (c.maxX - c.minX) * 0.5;
  const hz = o ? o.hz : (c.maxZ - c.minZ) * 0.5;
  const dx = x - (o ? o.cx : (c.minX + c.maxX) * 0.5);
  const dz = z - (o ? o.cz : (c.minZ + c.maxZ) * 0.5);
  const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
  let nx = 0, nz = 0, depth = Infinity;
  if (body.car) {
    const ls = body.sin * cs - body.cos * sn, lc = body.sin * sn + body.cos * cs;
    for (let axis = 0; axis < 4; axis++) {
      const ax = axis === 0 ? 1 : axis === 1 ? 0 : axis === 2 ? lc : ls;
      const az = axis === 0 ? 0 : axis === 1 ? 1 : axis === 2 ? -ls : lc;
      const distance = lx * ax + lz * az;
      const overlap = hx * Math.abs(ax) + hz * Math.abs(az)
        + body.hx * Math.abs(ax * lc - az * ls) + body.hz * Math.abs(ax * ls + az * lc) - Math.abs(distance);
      if (overlap <= 0) return false;
      if (overlap < depth) {
        depth = overlap;
        const sign = distance <= 0 ? -1 : 1;
        nx = ax * sign; nz = az * sign;
      }
    }
  } else {
    const qx = lx - Math.max(-hx, Math.min(hx, lx));
    const qz = lz - Math.max(-hz, Math.min(hz, lz));
    const distance = Math.hypot(qx, qz);
    if (distance >= body.radius) return false;
    if (distance > 0) {
      nx = qx / distance; nz = qz / distance;
      depth = body.radius - distance;
    } else if (hx - Math.abs(lx) <= hz - Math.abs(lz)) {
      nx = lx <= 0 ? -1 : 1;
      depth = hx - Math.abs(lx) + body.radius;
    } else {
      nz = lz <= 0 ? -1 : 1;
      depth = hz - Math.abs(lz) + body.radius;
    }
  }
  if (contact) {
    contact.nx = nx * cs + nz * sn;
    contact.nz = -nx * sn + nz * cs;
    contact.depth = depth;
  }
  return true;
}

function createTaxiDoorDecalTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffbe14';
  ctx.fillRect(0, 0, 256, 128);
  // Black T&LC circle emblem
  ctx.fillStyle = '#111317';
  ctx.beginPath();
  ctx.arc(58, 64, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffbe14';
  ctx.font = '900 32px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('T', 58, 66);
  // NYC TAXI typography & Fare Rate
  ctx.fillStyle = '#111317';
  ctx.textAlign = 'left';
  ctx.font = '900 26px Inter, Arial, sans-serif';
  ctx.fillText('NYC TAXI', 112, 42);
  ctx.font = '700 15px JetBrains Mono, monospace';
  ctx.fillText('7Y48 · MEDALLION', 112, 68);
  ctx.font = '600 13px Inter, Arial, sans-serif';
  ctx.fillText('$3.00 INITIAL FARE', 112, 90);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  // The decals are mostly seen at grazing angles from the chase camera
  tex.anisotropy = 16;
  return tex;
}

function createNYLicensePlateTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffb81c';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#0d2244';
  ctx.fillRect(6, 6, 244, 24);
  ctx.fillStyle = '#ffb81c';
  ctx.font = '800 15px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NEW YORK', 128, 23);
  ctx.fillStyle = '#0d2244';
  ctx.font = '900 48px JetBrains Mono, monospace';
  ctx.fillText('7Y48', 128, 82); // the cab's medallion number: a digit, a letter & two digits
  ctx.font = '700 13px Inter, Arial, sans-serif';
  ctx.fillText('NYC T&LC', 128, 114);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  return tex;
}

class ThirdPersonControllerManager {
  constructor(scene, colliders = []) {
    this.scene = scene;
    this.colliders = colliders;
    this._colliderCells = null; // built on first use, see nearColliders()
    this.activeMode = 'car'; // 'person' | 'car' | 'cyclist' | 'helicopter'

    this.keys = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      up: false,
      down: false
    };

    this.entities = {
      person: this.createPersonEntity(),
      car: this.createCarEntity(),
      cyclist: this.createCyclistEntity(),
      helicopter: this.createHelicopterEntity(),
      ironman: this.createIronManEntity(),
      boat: this.createBoatEntity()
    };
    this.carDriveConfig = { ...CAR_DRIVE };
    this.boosting = false;
    this.activeVehicleId = 'taxi';

    Object.values(this.entities).forEach((ent) => {
      if (ent.mesh) {
        ent.mesh.traverse((child) => {
          if (
            child.isMesh &&
            !child.material?.isMeshBasicNodeMaterial &&
            child.material?.type !== 'MeshBasicNodeMaterial' &&
            !child.material?.transparent
          ) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
      }
    });

    this.bindKeyboard();
  }

  setCollisionListener(listener) {
    this._collisionListener = typeof listener === 'function' ? listener : null;
    this._collisionEvent ??= { a: null, b: null, kind: '', x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, speed: 0 };
  }

  // Reuse one synchronous event; consumers must copy retained fields. Normal points from b toward a.
  reportCollision(a, b, kind, x, y, z, nx, ny, nz, speed) {
    if (!this._collisionListener || speed <= 0.5) return;
    const event = this._collisionEvent;
    event.a = a; event.b = b; event.kind = kind;
    event.x = x; event.y = y; event.z = z;
    event.nx = nx; event.ny = ny; event.nz = nz; event.speed = speed;
    this._collisionListener(event);
  }

  bindKeyboard() {
    const bindings = {
      forward: ['KeyW', 'ArrowUp'],
      backward: ['KeyS', 'ArrowDown'],
      left: ['KeyA', 'ArrowLeft'],
      right: ['KeyD', 'ArrowRight'],
      up: ['Space', 'KeyE'],
      down: ['KeyQ', 'KeyC']
    };
    const actionsByCode = new Map(Object.entries(bindings).flatMap(([action, codes]) => codes.map((code) => [code, action])));
    this._pressedCodes = new Set();
    this._keyboardKeys = {};
    this._touchKeys = {};
    this._gamepadKeys = {};

    const onKey = (e, isDown) => {
      const action = actionsByCode.get(e.code);
      if (!action || (isDown && isTypingInField(e))) return;
      if (isDown) this._pressedCodes.add(e.code);
      else this._pressedCodes.delete(e.code);
      // Releasing one binding must not cancel another key held for the same action.
      this._keyboardKeys[action] = bindings[action].some((code) => this._pressedCodes.has(code));
      this._blendInput(action);
    };

    window.addEventListener('keydown', (e) => onKey(e, true));
    window.addEventListener('keyup', (e) => onKey(e, false));
    window.addEventListener('blur', () => this.resetInput());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.resetInput();
    });
  }

  _blendInput(action) {
    const keyboard = this._keyboardKeys[action] || false;
    const touch = this._touchKeys[action] || false;
    const gamepad = this._gamepadKeys[action] || false;
    const strength = Math.max(keyboard, touch, gamepad);
    // Preserve digital button values while allowing either analog source to be strongest.
    this.keys[action] = keyboard === true || touch === true || gamepad === true ? true : strength || false;
  }

  _setAnalogInput(source, action, value) {
    if (!Object.hasOwn(this.keys, action)) return;
    const strength = Number(value);
    source[action] = typeof value === 'boolean' ? value : Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0;
    this._blendInput(action);
  }

  setTouchInput(action, value) {
    this._setAnalogInput(this._touchKeys, action, value);
  }

  setGamepadInput(action, value) {
    this._setAnalogInput(this._gamepadKeys, action, value);
  }

  clearTouchInput() {
    this._touchKeys = {};
    for (const action of Object.keys(this.keys)) this._blendInput(action);
  }

  clearGamepadInput() {
    this._gamepadKeys = {};
    for (const action of Object.keys(this.keys)) this._blendInput(action);
  }

  resetInput() {
    this._pressedCodes.clear();
    this._keyboardKeys = {};
    this._touchKeys = {};
    this._gamepadKeys = {};
    for (const action of Object.keys(this.keys)) this.keys[action] = false;
  }

  setMode(mode) {
    if (!this.entities[mode]) return;
    this.activeMode = mode;
    const active = this.entities[mode];
    if (active.mesh) active.mesh.visible = true;
    if (active.helmet) active.helmet.visible = true;
    if (mode === 'person') active._charHidden = false;
    else if (mode === 'cyclist') {
      active._riderHidden = false;
      active._posedX = NaN;
    }
    const car = this.entities.car;
    if (mode !== 'car' && car?.carState) car.carState.value.x = car.carState.value.w = 0;
  }

  getActiveEntity() {
    return this.entities[this.activeMode];
  }

  teleportActiveTo(x, z, heading = Math.PI, savedAltitude = null) {
    const ent = this.getActiveEntity();
    this.resetInput();
    if (!Number.isFinite(heading)) heading = ent.heading;
    const heli = this.activeMode === 'helicopter';
    const altitude = heli ? Math.max(0.25, Math.min(380, savedAltitude ?? Math.max(92, ent.position.y))) : 0;
    const destination = this.findTeleportPosition(x, z, heading, altitude);
    if (destination) {
      ent.position.x = destination.x;
      ent.position.z = destination.z;
      ent.heading = heading;
      ent.position.y = heli ? altitude : this.getGroundHeight(destination.x, destination.z, this.activeMode);
    }
    ent.speed = 0;
    if (this.activeMode === 'person') {
      ent._onRoof = false;
      ent.swimming = false;
      ent.verticalVel = 0;
      ent.jumping = false;
      ent.jumpPrep = 0;
      ent.prevX = ent.position.x;
      ent.prevZ = ent.position.z;
      if (ent.shadow) {
        ent.shadow.position.y = 0.02;
        ent.shadow.scale.set(1, 1, 1);
      }
      ent._charHidden = false;
      if (ent.mesh) ent.mesh.visible = true;
      ent.rig.reset(ent.position.x, ent.position.z, ent.heading, personGround, this);
      ent.crowd.begin();
      ent.crowd.add(ent.rig, 0);
      ent.crowd.end();
    } else if (this.activeMode === 'car') {
      ent.prevX = ent.position.x;
      ent.prevZ = ent.position.z;
      ent.vx = ent.vz = ent.angularVel = ent.steerAngle = 0;
      ent.pitchVel = ent.rollVel = ent.heaveY = ent.heaveVel = 0;
      ent.chassisPivot.rotation.x = ent.chassisPivot.rotation.z = 0;
      ent.chassisPivot.position.y = 0;
      ent.lastCollisionSpark = null;
      for (const wheel of ent.wheels) if (wheel.isFront) wheel.steerPivot.rotation.y = 0;
      if (ent.carState) ent.carState.value.x = ent.carState.value.w = 0;
    } else if (this.activeMode === 'cyclist') {
      ent.leanAngle = ent.leanPivot.rotation.z = 0;
      ent._brakeHold = 0;
      ent._riderHidden = false;
      ent._posedX = NaN;
      if (ent.helmet) ent.helmet.visible = true;
    } else if (heli) {
      ent.verticalSpeed = ent.pitchAngle = ent.rollAngle = 0;
      ent.tiltPivot.rotation.x = ent.tiltPivot.rotation.z = 0;
      ent.tiltPivot.position.y = 0;
    }
    ent.mesh.position.copy(ent.position);
    ent.mesh.rotation.y = ent.heading;
    return { x: ent.position.x, z: ent.position.z };
  }

  // Find a fully clear arrival before moving the player. Sequential collision pushes can leave a player trapped
  // between overlapping buildings, so test whole candidate footprints instead; retain the old position if none fits.
  findTeleportPosition(x, z, heading, altitude) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    const heli = this.activeMode === 'helicopter';
    const radius = heli ? 4.5 : this.activeMode === 'person' ? 0.48 : 0.65;
    const sinH = Math.sin(heading), cosH = Math.cos(heading);
    const shape = collisionBody(this.activeMode, radius, heading, 0.1);
    const reach = Math.max(shape.extX, shape.extZ);
    const margin = heli ? 6000 : 0;
    const entity = this.getActiveEntity();
    // Conservative body cylinders, including the taxi's corners, bicycle wheels, helicopter tail/rotor, Iron Man & boat.
    const body = { person: [0.48, 1.9], car: [2.4, 1.9], cyclist: [1.0, 1.9], helicopter: [6.2, 3.2], ironman: [0.6, 2.0], boat: [3.4, 2.2] };
    const others = Object.values(this.entities).filter(e => e !== entity).map(e => ({
      x: e.position.x, z: e.position.z, radius: (body[e.type] || [1.2, 2.0])[0],
      bottom: e.position.y - (e.type === 'helicopter' ? 0.7 : 0), top: e.position.y + (body[e.type] || [1.2, 2.0])[1]
    }));
    const cameraBack = Math.cos(0.09) * entity.chaseDistance;
    const cameraUp = entity.chaseHeight + Math.sin(0.09) * entity.chaseDistance * 0.85;
    const clampPoint = (px, pz) => {
      pz = Math.max(ISLAND_BOUNDS.minZ + (heli ? -6000 : 30), Math.min(ISLAND_BOUNDS.maxZ + margin, pz));
      px = Math.max(ISLAND_BOUNDS.minX - margin, Math.min(ISLAND_BOUNDS.maxX + margin, px));
      if (!heli && getIslandBoundsAtZ) {
        const shore = getIslandBoundsAtZ(pz);
        const west = shore.westX + 8, east = shore.eastX - 8;
        if (west > east) return null;
        px = Math.max(west, Math.min(east, px));
      }
      return { x: px, z: pz };
    };
    const clear = (p) => {
      if (!p) return false;
      const baseY = heli ? altitude : this.getGroundHeight(p.x, p.z, this.activeMode);
      // Keep other player models out of both the arrival and its default chase view. A corridor also prevents a
      // parked car between camera and character from hiding the character even when the camera itself is outside it.
      const viewTop = baseY + Math.max(body[entity.type][1], cameraUp);
      for (const other of others) {
        if (other.bottom > viewTop + 0.3 || other.top < baseY - (heli ? 0.7 : 0) - 0.3) continue;
        const dx = other.x - p.x, dz = other.z - p.z;
        const back = Math.max(0, Math.min(cameraBack, -dx * sinH - dz * cosH));
        if (Math.hypot(dx + sinH * back, dz + cosH * back) < other.radius + Math.max(body[entity.type][0], 0.5) + 0.1) return false;
      }
      for (const c of this.nearColliders(p.x, p.z, reach)) {
        if (buildingContact(c, p.x, baseY, p.z, shape)) return false;
      }
      return true;
    };
    const origin = clampPoint(x, z);
    if (clear(origin)) return origin;
    // Four-metre rings cover nearby streets and courtyards, with bounded work even for a click inside a large block.
    const cx = origin ? origin.x : Math.max(ISLAND_BOUNDS.minX, Math.min(ISLAND_BOUNDS.maxX, x));
    const cz = origin ? origin.z : Math.max(ISLAND_BOUNDS.minZ + 30, Math.min(ISLAND_BOUNDS.maxZ, z));
    for (let distance = 4; distance <= 256; distance += 4) {
      for (let i = 0; i < 32; i++) {
        const angle = i * Math.PI / 16;
        const p = clampPoint(cx + Math.cos(angle) * distance, cz + Math.sin(angle) * distance);
        if (clear(p)) return p;
      }
    }
    return null;
  }

  // =========================================================================
  // 1. PERSON (SKINNED NYC PEDESTRIAN WITH PLANTED-FOOTSTEP IK GAIT, see pedestrians.js)
  // =========================================================================
  createPersonEntity() {
    const root = new THREE.Group();
    root.name = 'PlayerPerson';

    // One skinned person, posed in world space every frame by its rig (walk, run, turn, jump)
    const crowd = new PersonCrowd(1, { farDistance: Infinity });
    crowd.meshes.forEach((m) => this.scene.add(m));
    const rig = new PersonRig({ seed: 4.2, scale: 1.0, girth: 1.02, hair: 0.18, armSwing: 1.0 });

    // Soft Under-Foot Contact Shadow (AO)
    const shadowGeo = new THREE.PlaneGeometry(0.95, 0.95);
    shadowGeo.rotateX(-Math.PI * 0.5);
    const pedShadow = new THREE.Mesh(shadowGeo, createContactShadowMaterial());
    pedShadow.position.y = 0.02;
    pedShadow.renderOrder = 998;
    root.add(pedShadow);

    this.scene.add(root);

    return {
      type: 'person',
      label: 'Pedestrian',
      mesh: root,
      shadow: pedShadow,
      crowd,
      rig,
      position: new THREE.Vector3(-11.6, ISLAND_BOUNDS.sidewalkHeight, SPAWN_Z + 12),
      prevX: -11.6,
      prevZ: SPAWN_Z + 12,
      heading: 0,
      speed: 0,
      verticalVel: 0,
      jumping: false,
      jumpPrep: 0,
      cameraTargetOffset: new THREE.Vector3(0, 1.55, 0),
      chaseDistance: 4.3,
      chaseHeight: 1.95
    };
  }

  // =========================================================================
  // 2. CAR (3D LOFTED SCULPTED NYC MEDALLION YELLOW TAXI SEDAN)
  // =========================================================================
  createCarEntity() {
    const root = new THREE.Group();
    root.name = 'PlayerTaxiCar';

    const chassisPivot = new THREE.Group();
    root.add(chassisPivot);

    const spec = BODY_SPECS.taxi;
    const taxiLoftMat = createLoftedCarMaterial(spec, 0xffbe14);

    // 1. 3D Lofted Taxi Body + Curved Windscreens + Crowned Roof + Side Mirrors + Roof Sign
    const carBodyGeo = buildCarGeometry(spec, false);
    const carBodyMesh = new THREE.Mesh(carBodyGeo, taxiLoftMat);
    carBodyMesh.castShadow = true;
    carBodyMesh.receiveShadow = true;
    chassisPivot.add(carBodyMesh);

    // 2. Authentic NYC Taxi Side Door T&LC Medallion & Fare Tariff Emblem Decals, hugging the curved front doors
    const doorDecalTex = createTaxiDoorDecalTexture();
    const doorDecalMat = new THREE.MeshStandardNodeMaterial({
      map: doorDecalTex,
      roughness: 0.24,
      metalness: 0.34,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    const doorMid = (spec.doors[0] + spec.doors[1]) / 2;
    for (const side of [-1, 1]) {
      const decal = new THREE.Mesh(buildCarSidePatch(spec, side, doorMid - 0.36, doorMid + 0.36, 0.53, 0.81, 0.003), doorDecalMat);
      chassisPivot.add(decal);
    }

    // 3. High-Detail NY Empire Gold License Plates on the raked bumpers, tilted to follow the fascias
    const nyPlateTex = createNYLicensePlateTexture();
    const nyPlateMat = new THREE.MeshStandardNodeMaterial({ map: nyPlateTex, roughness: 0.28 });
    for (const front of [true, false]) {
      const y = spec.plates[front ? 0 : 1];
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.008), nyPlateMat);
      plate.position.set(0, y, carTipZ(spec, y, front) + (front ? 0.003 : -0.003));
      plate.rotation.x = Math.atan((carTipZ(spec, y + 0.07, front) - carTipZ(spec, y - 0.07, front)) / 0.14);
      chassisPivot.add(plate);
    }

    // 3b. Brake, reverse & turn lights are lit by the taxi material from its carState uniform (see updateCar)
    const carState = taxiLoftMat.userData.carState;

    // 4. Steerable & Spinning 3D LatheGeometry Tyres + Recessed 5-Spoke Alloy Wheels
    const leftWheelGeo = buildSteerableWheelGeo(spec, -1);
    const rightWheelGeo = buildSteerableWheelGeo(spec, 1);
    const taxiWheelMat = createCarWheelMaterial({ wheelRadius: spec.wheelRadius });

    const wheels = [];
    const wheelCoords = [
      { side: -1, z: spec.wheelZ, isFront: true },
      { side: 1, z: spec.wheelZ, isFront: true },
      { side: -1, z: -spec.wheelZ, isFront: false },
      { side: 1, z: -spec.wheelZ, isFront: false }
    ];
    for (const wc of wheelCoords) {
      const steerPivot = new THREE.Group();
      steerPivot.position.set(wc.side * spec.wheelX, spec.wheelRadius, wc.z);
      const tire = new THREE.Mesh(wc.side < 0 ? leftWheelGeo : rightWheelGeo, taxiWheelMat);
      tire.castShadow = true;
      tire.receiveShadow = true;
      steerPivot.add(tire);
      root.add(steerPivot);
      wheels.push({ steerPivot, tire, isFront: wc.isFront });
    }

    // 5. Ground contact shadow and paired headlight spotlights
    const carShadowGeo = new THREE.PlaneGeometry(2.22, 5.05);
    carShadowGeo.rotateX(-Math.PI * 0.5);
    const carShadow = new THREE.Mesh(carShadowGeo, createContactShadowMaterial());
    carShadow.position.set(0, 0.02, 0.0);
    carShadow.renderOrder = 998;
    root.add(carShadow);

    const headLights = [];
    for (const side of [-1, 1]) {
      const spot = createVehicleHeadlight();
      placeVehicleHeadlight(spot, spec, side);
      chassisPivot.add(spot, spot.target);
      headLights.push(spot);
    }

    const customCarSlots = new Map();
    const customCarWheels = new Map();
    const gltfLoader = new GLTFLoader();
    const baseCarChildren = [...chassisPivot.children];
    let pendingCarModel = null;
    let carEntityRef = null;

    const stolenTrafficSlots = new Map();
    const stolenTrafficMats = new Map();
    const stolenTrafficWheels = new Map();
    const ensureStolenTrafficSlot = (bodyType, paintHex = 0xd91a2a) => {
      const spec = BODY_SPECS[bodyType];
      if (!spec) return null;
      const key = `traffic-${bodyType}`;
      if (!stolenTrafficSlots.has(bodyType)) {
        const grp = new THREE.Group();
        grp.name = `CustomCar_${key}`;
        grp.visible = false;
        const mat = createLoftedCarMaterial(spec, paintHex);
        const bodyMesh = new THREE.Mesh(buildCarGeometry(spec, false), mat);
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        grp.add(bodyMesh);
        // 4 exact steerable & spinning wheels for this specific stolen vehicle bodyType!
        const lGeo = buildSteerableWheelGeo(spec, -1);
        const rGeo = buildSteerableWheelGeo(spec, 1);
        const wMat = createCarWheelMaterial({ wheelRadius: spec.wheelRadius });
        const wPivots = [];
        for (const wc of [
          { side: -1, z: spec.wheelZ, isFront: true },
          { side: 1, z: spec.wheelZ, isFront: true },
          { side: -1, z: -spec.wheelZ, isFront: false },
          { side: 1, z: -spec.wheelZ, isFront: false }
        ]) {
          const pv = new THREE.Group();
          pv.position.set(wc.side * spec.wheelX, spec.wheelRadius, wc.z);
          const tire = new THREE.Mesh(wc.side < 0 ? lGeo : rGeo, wMat);
          tire.castShadow = true;
          pv.add(tire);
          grp.add(pv);
          wPivots.push({ pivot: tire, radius: spec.wheelRadius, isFront: wc.isFront, steerPivot: pv });
        }
        chassisPivot.add(grp);
        customCarSlots.set(key, grp);
        customCarWheels.set(key, wPivots);
        stolenTrafficSlots.set(bodyType, grp);
        stolenTrafficMats.set(bodyType, mat);
        stolenTrafficWheels.set(bodyType, wPivots);
      } else {
        // Update body paint color cleanly to match the exact stolen car/van/SUV!
        const oldMat = stolenTrafficMats.get(bodyType);
        const newMat = createLoftedCarMaterial(spec, paintHex);
        const grp = stolenTrafficSlots.get(bodyType);
        if (grp && grp.children[0]) {
          grp.children[0].material = newMat;
          oldMat?.dispose?.();
          stolenTrafficMats.set(bodyType, newMat);
        }
      }
      return key;
    };

    const applyCustomCar = (key) => {
      pendingCarModel = key || null;
      const showBase = !key || !customCarSlots.has(key);
      for (const ch of baseCarChildren) ch.visible = showBase;
      for (const w of wheels) w.steerPivot.visible = showBase;
      for (const [k, grp] of customCarSlots.entries()) grp.visible = (k === key);
      if (carEntityRef) {
        if (key === 'nyc-bus') {
          carEntityRef.chaseDistance = 17.0;
          carEntityRef.chaseHeight = 7.4;
          carEntityRef.cameraTargetOffset.y = 1.6;
        } else if (key === 'traffic-van') {
          carEntityRef.chaseDistance = 7.6;
          carEntityRef.chaseHeight = 3.2;
          carEntityRef.cameraTargetOffset.y = 1.35;
        } else if (key === 'traffic-pickup' || key === 'traffic-minivan') {
          carEntityRef.chaseDistance = 6.9;
          carEntityRef.chaseHeight = 2.85;
          carEntityRef.cameraTargetOffset.y = 1.2;
        } else if (key === 'traffic-suv') {
          carEntityRef.chaseDistance = 6.3;
          carEntityRef.chaseHeight = 2.55;
          carEntityRef.cameraTargetOffset.y = 1.1;
        } else {
          carEntityRef.chaseDistance = 5.5;
          carEntityRef.chaseHeight = 2.12;
          carEntityRef.cameraTargetOffset.y = 0.96;
        }
      }
    };
    const attachWheelPivots = (grp) => {
      const pivots = [];
      const wheelMeshes = [];
      grp.updateMatrixWorld(true);
      grp.traverse((obj) => {
        if (obj.isMesh && /wheel/i.test(obj.name || '')) wheelMeshes.push(obj);
      });
      const box = new THREE.Box3();
      const centerW = new THREE.Vector3();
      for (const wm of wheelMeshes) {
        if (!wm.parent) continue;
        box.setFromObject(wm);
        if (box.isEmpty()) continue;
        box.getCenter(centerW);
        const radius = Math.max(0.24, Math.min(0.48, (box.max.y - box.min.y) * 0.5));
        const parent = wm.parent;
        const centerLocal = parent.worldToLocal(centerW.clone());
        const pivot = new THREE.Group();
        pivot.position.copy(centerLocal);
        parent.add(pivot);
        wm.position.sub(centerLocal);
        pivot.add(wm);
        const isFront = /front|_fl|_fr/i.test(wm.name || '');
        pivots.push({ pivot, radius, isFront });
      }
      return pivots;
    };
    const loadCarSlot = (key, url, len) => {
      loadNormalizedGLB(gltfLoader, url, len, 0).then((grp) => {
        grp.visible = (pendingCarModel === key);
        grp.name = `CustomCar_${key}`;
        chassisPivot.add(grp);
        const wPivots = attachWheelPivots(grp);
        customCarSlots.set(key, grp);
        customCarWheels.set(key, wPivots);
        console.info(`[car-glb] ${key} ready (${wPivots.length} rotating wheel pivots)`);
        if (pendingCarModel === key) applyCustomCar(key);
      }).catch((err) => console.warn(`[car-glb] ${key} load failed:`, err));
    };
    loadCarSlot('sports-car', './models/sports-car.glb', 4.6);
    loadCarSlot('sedan-car', './models/sedan-car.glb', 4.5);
    loadCarSlot('police-car', './models/police-car.glb', 4.5);
    // Real sculpted blue-and-yellow MTA NYC Bus slot (exact same asset as traffic buses!)
    const busHolder = new THREE.Group();
    busHolder.name = 'CustomCar_nyc-bus';
    busHolder.visible = false;
    const busGeo = buildLoftedBusBodyGeometry().clone();
    const vCount = busGeo.attributes.position.count;
    const bStateArr = new Float32Array(vCount * 4);
    for (let k = 0; k < vCount; k++) bStateArr[k * 4 + 3] = 1.0; // slot 0 = MTA Blue & Yellow/Gold livery!
    busGeo.setAttribute('busState', new THREE.BufferAttribute(bStateArr, 4));
    const busBodyMesh = new THREE.Mesh(busGeo, createLoftedBusMaterial());
    busBodyMesh.castShadow = true;
    busBodyMesh.receiveShadow = true;
    busHolder.add(busBodyMesh);
    const busWheelMat = createBusWheelMaterial();
    const busWheelGeoL = buildBusWheelGeo(-1);
    const busWheelGeoR = buildBusWheelGeo(1);
    const busWheelPivots = [];
    for (const [side, wz] of [[-1, BUS_SPEC.wheelZ], [1, BUS_SPEC.wheelZ], [-1, -BUS_SPEC.wheelZ], [1, -BUS_SPEC.wheelZ]]) {
      const pv = new THREE.Group();
      pv.position.set(side * BUS_SPEC.wheelX, BUS_SPEC.wheelRadius, wz);
      const tire = new THREE.Mesh(side < 0 ? busWheelGeoL : busWheelGeoR, busWheelMat);
      tire.castShadow = true;
      pv.add(tire);
      busHolder.add(pv);
      busWheelPivots.push({ pivot: tire, radius: BUS_SPEC.wheelRadius, isFront: wz > 0, steerPivot: pv });
    }
    chassisPivot.add(busHolder);
    customCarSlots.set('nyc-bus', busHolder);
    customCarWheels.set('nyc-bus', busWheelPivots);

    this.scene.add(root);

    carEntityRef = {
      type: 'car',
      label: 'NYC Yellow Taxi',
      mesh: root,
      chassisPivot,
      setCustomModel: applyCustomCar,
      setStolenTrafficModel: (bodyType, paintHex) => {
        const key = ensureStolenTrafficSlot(bodyType, paintHex);
        applyCustomCar(key || null);
      },
      getActiveModelKey: () => pendingCarModel,
      customCarWheels,
      carState,
      headLights,
      wheels,
      position: new THREE.Vector3(3.6, 0.0, SPAWN_Z + 12),
      prevX: 3.6,
      prevZ: SPAWN_Z + 12,
      heading: 0,
      speed: 0,
      vx: 0,
      vz: 0,
      angularVel: 0,
      pitchVel: 0,
      rollVel: 0,
      heaveY: 0,
      heaveVel: 0,
      lastCollisionSpark: null,
      steerAngle: 0,
      wheelSpin: 0,
      cameraTargetOffset: new THREE.Vector3(0, 0.96, 0),
      chaseDistance: 5.5,
      chaseHeight: 2.12
    };
    return carEntityRef;
  }

  // =========================================================================
  // 3. CYCLIST (3D LOFTED RIDER + ROAD/CITI BICYCLE)
  // =========================================================================
  createCyclistEntity() {
    const root = new THREE.Group();
    root.name = 'PlayerCyclist';

    const leanPivot = new THREE.Group();
    root.add(leanPivot);

    const frameMat = createCarPaintMaterial(0x0078e8);
    const tireMat = new THREE.MeshStandardNodeMaterial({
      color: 0x181a1e,
      roughness: 0.60
    });
    const chromeMat = new THREE.MeshStandardNodeMaterial({
      color: 0xe0e8f0,
      roughness: 0.16,
      metalness: 0.78
    });
    const shortsMat = new THREE.MeshStandardNodeMaterial({
      color: 0x1c2028,
      roughness: 0.55
    });
    const helmetMat = new THREE.MeshStandardNodeMaterial({
      color: 0xf4f7fb,
      emissive: 0x181c22,
      roughness: 0.22,
      metalness: 0.25
    });

    const wheelTorusGeo = new THREE.TorusGeometry(0.35, 0.038, 12, 24);
    wheelTorusGeo.rotateY(Math.PI * 0.5);
    const rimTorusGeo = new THREE.TorusGeometry(0.31, 0.018, 8, 24);
    rimTorusGeo.rotateY(Math.PI * 0.5);

    const frontWheel = new THREE.Mesh(wheelTorusGeo, tireMat);
    frontWheel.add(new THREE.Mesh(rimTorusGeo, chromeMat));
    frontWheel.position.set(0, 0.38, 0.58);
    leanPivot.add(frontWheel);

    const rearWheel = new THREE.Mesh(wheelTorusGeo, tireMat);
    rearWheel.add(new THREE.Mesh(rimTorusGeo, chromeMat));
    rearWheel.position.set(0, 0.38, -0.58);
    leanPivot.add(rearWheel);

    // Rear red LED safety strobe on seatpost
    const tailLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.032, 8, 8),
      new THREE.MeshBasicNodeMaterial({ color: 0xff1e26 })
    );
    tailLed.position.set(0, 0.86, -0.32);
    leanPivot.add(tailLed);

    const topTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.72, 10), frameMat);
    topTube.rotation.x = Math.PI * 0.46;
    topTube.position.set(0, 0.78, 0.04);
    leanPivot.add(topTube);

    const downTube = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.78, 10), frameMat);
    downTube.rotation.x = Math.PI * 0.28;
    downTube.position.set(0, 0.58, 0.16);
    leanPivot.add(downTube);

    const seatTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.64, 10), frameMat);
    seatTube.rotation.x = -0.22;
    seatTube.position.set(0, 0.66, -0.22);
    leanPivot.add(seatTube);

    const saddle = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.16, 8, 10), shortsMat);
    saddle.rotation.x = Math.PI * 0.5;
    saddle.scale.set(1.15, 1.0, 0.55);
    saddle.position.set(0, 0.96, -0.28);
    leanPivot.add(saddle);

    const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.016, 0.68, 10), chromeMat);
    fork.rotation.x = -0.24;
    fork.position.set(0, 0.68, 0.48);
    leanPivot.add(fork);

    const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.48, 10), chromeMat);
    handlebar.rotation.z = Math.PI * 0.5;
    handlebar.position.set(0, 0.98, 0.40);
    leanPivot.add(handlebar);

    // Pedal cranks at the bottom bracket (they turn with the pedal phase, the pedals stay level)
    const bikeFrame = {
      seat: new THREE.Vector3(0, 0.98, -0.28),
      bars: new THREE.Vector3(0, 0.98, 0.4),
      gripHalf: 0.22,
      bracket: new THREE.Vector3(0, 0.34, -0.145),
      crankLength: 0.17
    };
    const crankPivot = new THREE.Group();
    crankPivot.position.copy(bikeFrame.bracket);
    const crankGeo = new THREE.BoxGeometry(0.016, bikeFrame.crankLength, 0.03).translate(0, -bikeFrame.crankLength / 2, 0);
    const pedalGeo = new THREE.BoxGeometry(0.09, 0.018, 0.07);
    const pedals = [];
    for (const side of [1, -1]) {
      const arm = new THREE.Group();
      arm.rotation.x = side > 0 ? 0 : Math.PI;
      const crank = new THREE.Mesh(crankGeo, chromeMat);
      crank.position.x = side * 0.065;
      const pedal = new THREE.Mesh(pedalGeo, tireMat);
      pedal.position.set(side * 0.1, -bikeFrame.crankLength, 0);
      arm.add(crank, pedal);
      crankPivot.add(arm);
      pedals.push(pedal);
    }
    leanPivot.add(crankPivot);

    // Skinned rider (see pedestrians.js), posed every frame with its hands on the grips and feet on the pedals; the
    // helmet rides on its head
    const riderCrowd = new PersonCrowd(1, { farDistance: Infinity });
    riderCrowd.meshes.forEach((m) => this.scene.add(m));
    const riderRig = new PersonRig({ seed: 12.8, scale: 1.0, girth: 0.97, hair: 0.1 });
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), helmetMat);
    helmet.scale.set(0.95, 0.68, 1.28);
    this.scene.add(helmet);

    const bikeShadowGeo = new THREE.PlaneGeometry(0.85, 2.25);
    bikeShadowGeo.rotateX(-Math.PI * 0.5);
    const bikeShadow = new THREE.Mesh(bikeShadowGeo, createContactShadowMaterial());
    bikeShadow.position.set(0, 0.02, 0.0);
    bikeShadow.renderOrder = 998;
    root.add(bikeShadow);

    const headLight = new THREE.SpotLight(0xf2f7ff, 0, 20, 0.34, 0.76, 1.25);
    headLight.position.set(0, 1.32, 0.62);
    headLight.target.position.set(0, 0.0, 7.6);
    leanPivot.add(headLight, headLight.target);

    const customBikeSlots = new Map();
    const baseBikeChildren = [...leanPivot.children];
    const baseBikeFrame = {
      seat: bikeFrame.seat.clone(),
      bars: bikeFrame.bars.clone(),
      gripHalf: bikeFrame.gripHalf,
      bracket: bikeFrame.bracket.clone(),
      crankLength: bikeFrame.crankLength
    };
    let pendingBikeModel = null;
    const motoLoader = new GLTFLoader();

    const applyCustomBike = (key) => {
      pendingBikeModel = key || null;
      const isMoto = key === 'motorcycle';
      const hasMoto = isMoto && customBikeSlots.has('motorcycle');
      for (const ch of baseBikeChildren) {
        ch.visible = ch === headLight || ch === headLight.target ? true : !hasMoto;
      }
      for (const [k, grp] of customBikeSlots.entries()) grp.visible = (k === key);
      const src = hasMoto ? MOTO_FRAME : baseBikeFrame;
      bikeFrame.seat.copy(src.seat);
      bikeFrame.bars.copy(src.bars);
      bikeFrame.gripHalf = src.gripHalf;
      bikeFrame.bracket.copy(src.bracket);
      bikeFrame.crankLength = src.crankLength;
      if (hasMoto) crankPivot.rotation.x = 0;
    };
    // Motorcycle front points along local -Z -> rotate Math.PI so front faces +Z!
    loadNormalizedGLB(motoLoader, './models/motorcycle.glb', 2.25, Math.PI).then((grp) => {
      grp.visible = (pendingBikeModel === 'motorcycle');
      grp.name = 'CustomBike_motorcycle';
      leanPivot.add(grp);
      customBikeSlots.set('motorcycle', grp);
      if (pendingBikeModel === 'motorcycle') applyCustomBike('motorcycle');
    }).catch((err) => console.warn('[bike-glb] motorcycle load failed:', err));

    this.scene.add(root);

    return {
      type: 'cyclist',
      label: 'NYC Bike Lane Cyclist',
      mesh: root,
      leanPivot,
      setCustomModel: applyCustomBike,
      isMotoActive: () => pendingBikeModel === 'motorcycle',
      frontWheel,
      rearWheel,
      crankPivot,
      pedals,
      bikeFrame,
      riderCrowd,
      riderRig,
      helmet,
      headLight,
      position: new THREE.Vector3(5.2, 0.0, SPAWN_Z - 8),
      heading: 0,
      speed: 0,
      leanAngle: 0,
      pedalPhase: 0,
      cameraTargetOffset: new THREE.Vector3(0, 1.35, 0),
      chaseDistance: 4.8,
      chaseHeight: 2.05
    };
  }

  createBoatEntity() {
    const root = new THREE.Group();
    root.name = 'PlayerJetboat';
    root.visible = false;
    const tiltPivot = new THREE.Group();
    root.add(tiltPivot);

    const boatSlots = new Map();
    let pendingBoatModel = 'yacht';
    const loader = new GLTFLoader();

    const applyCustomBoat = (key = 'yacht') => {
      pendingBoatModel = key || 'yacht';
      for (const [k, grp] of boatSlots.entries()) grp.visible = (k === pendingBoatModel);
    };
    const loadSlot = (key, url, len, rotY) => {
      loadNormalizedGLB(loader, url, len, rotY).then((grp) => {
        grp.visible = (pendingBoatModel === key);
        grp.name = `CustomBoat_${key}`;
        tiltPivot.add(grp);
        boatSlots.set(key, grp);
        applyCustomBoat(pendingBoatModel);
      }).catch((err) => console.warn(`[boat-glb] ${key} load failed:`, err));
    };
    // yacht.glb bow is +X -> rotate -PI/2; boat.glb bow is -Z -> rotate PI!
    loadSlot('yacht', './models/yacht.glb', 10.5, -Math.PI * 0.5);
    loadSlot('boat', './models/boat.glb', 7.8, Math.PI);

    this.scene.add(root);
    return {
      type: 'boat',
      label: 'Turbo Jetboat',
      mesh: root,
      tiltPivot,
      setCustomModel: applyCustomBoat,
      position: new THREE.Vector3(BEACH_CENTER.x - BEACH_RADIUS - 22, WATER_Y, BEACH_CENTER.z),
      heading: -Math.PI * 0.5,
      speed: 0,
      maxSpeed: 36,
      accel: 12.0,
      turnRate: 1.55,
      cameraTargetOffset: new THREE.Vector3(0, 1.3, 0),
      chaseDistance: 14.5,
      chaseHeight: 4.8
    };
  }

  updateBoat(dt, elapsed) {
    const b = this.entities.boat;
    if (!b) return;
    const throttle = (this.keys.forward ? this.keys.forward : 0) - (this.keys.backward ? this.keys.backward : 0);
    const turn = (this.keys.left ? this.keys.left : 0) - (this.keys.right ? this.keys.right : 0);
    const maxS = b.maxSpeed || 36;
    const accel = b.accel || 12;
    if (throttle !== 0) {
      b.speed = Math.max(-maxS * 0.4, Math.min(maxS, b.speed + throttle * accel * dt));
    } else {
      b.speed *= Math.max(0, 1 - dt * 1.4);
    }
    const turnFactor = 0.45 + 0.55 * Math.min(1, Math.abs(b.speed) / 8);
    b.heading += turn * b.turnRate * turnFactor * dt;

    const nx = b.position.x + Math.sin(b.heading) * b.speed * dt;
    const nz = b.position.z + Math.cos(b.heading) * b.speed * dt;
    // Don't drive boats up onto solid Manhattan land or the high center of Beach Island
    const beachH = getBeachGroundHeight(nx, nz);
    const shore = getIslandBoundsAtZ(nz);
    const onManhattan = nx > shore.westX + 4 && nx < shore.eastX - 4 && nz > ISLAND_BOUNDS.minZ + 30 && nz < ISLAND_BOUNDS.maxZ;
    const inBounds = nx >= (shore.westX - 170) && nx <= 2445 && nz >= (ISLAND_BOUNDS.minZ + 120) && nz <= (ISLAND_BOUNDS.maxZ - 80);
    if (inBounds && beachH < WATER_Y + 0.25 && !onManhattan) {
      b.position.x = nx;
      b.position.z = nz;
    } else {
      // Stop forward movement cleanly at land or outer constructed-map edge (never go under outer meshes!)
      b.speed = Math.min(0, b.speed * 0.2);
    }
    b.position.y = WATER_Y - 0.05 + Math.sin(elapsed * 2.4) * 0.12;
    // Realistic wave pitch & banking roll on turns!
    const pitch = -Math.min(0.11, Math.abs(b.speed) / maxS * 0.09) + Math.sin(elapsed * 1.8) * 0.025;
    const roll = -turn * Math.min(0.22, Math.abs(b.speed) / 18 * 0.2);
    b.tiltPivot.rotation.set(pitch, 0, roll);
  }

  createIronManEntity() {
    const suit = buildIronManSuit('mk85');
    suit.root.visible = false;
    this.scene.add(suit.root);
    return {
      type: 'ironman',
      label: 'Iron Man Mark 85',
      mesh: suit.root,
      suit,
      suitStyle: 'mk85',
      position: new THREE.Vector3(0, 0.25, SPAWN_Z + 4),
      heading: Math.PI,
      speed: 0,
      verticalSpeed: 0,
      flying: false,
      firingTimer: 0,
      turnInput: 0,
      cameraTargetOffset: new THREE.Vector3(0, 1.35, 0),
      chaseDistance: 6.2,
      chaseHeight: 2.4
    };
  }

  applyGarageVehicle(vehicleDef, suitStyleId = 'mk85') {
    const prev = this.getActiveEntity();
    const px = prev.position.x, pz = prev.position.z, py = prev.position.y;
    const h = prev.heading;
    this.activeVehicleId = vehicleDef.id;

    if (vehicleDef.mode === 'ironman') {
      const ent = this.entities.ironman;
      const style = ent.suit.setStyle(suitStyleId);
      ent.suitStyle = style.id;
      ent.label = `Iron Man · ${style.name.split(' ')[0]}`;
      ent.position.set(px, Math.max(this.getGroundHeight(px, pz, 'person'), py), pz);
      ent.heading = h;
      ent.speed = 0;
      ent.verticalSpeed = 0;
      ent.flying = py > 3.0;
      this.setMode('ironman');
      return ent;
    }

    if (vehicleDef.mode === 'car') {
      const car = this.entities.car;
      this.carDriveConfig = {
        ...CAR_DRIVE,
        speed: vehicleDef.speed || CAR_DRIVE.speed,
        acceleration: vehicleDef.accel || CAR_DRIVE.acceleration
      };
      car.label = vehicleDef.name;
      car.setCustomModel?.(vehicleDef.model || null);
      if (!vehicleDef.model) {
        car.mesh.traverse((child) => {
          if (child.isMesh && child.material && child.material.color && child.name && /body|shell|chassis|door|hood/i.test(child.name)) {
            child.material.color.setHex(vehicleDef.color);
          }
        });
      }
      car.position.set(px, this.getGroundHeight(px, pz, 'car'), pz);
      car.heading = h;
      car.speed = 0;
      car.vx = car.vz = 0;
      this.setMode('car');
      return car;
    }

    if (vehicleDef.mode === 'boat') {
      const b = this.entities.boat;
      b.label = vehicleDef.name;
      b.maxSpeed = vehicleDef.speed || 36;
      b.accel = vehicleDef.accel || 12;
      b.setCustomModel?.(vehicleDef.model || 'yacht');
      // Place boat cleanly in the East River water right off Beach Island pier if currently on Manhattan land
      const cur = this.getActiveEntity().position;
      const inRiver = this.getGroundHeight(cur.x, cur.z, 'person') <= WATER_Y + 0.15;
      const bx = inRiver ? cur.x : BEACH_CENTER.x - BEACH_RADIUS - 22;
      const bz = inRiver ? cur.z : BEACH_CENTER.z;
      b.position.set(bx, WATER_Y, bz);
      b.heading = inRiver ? h : -Math.PI * 0.5;
      b.speed = 0;
      b._docked = true;
      b.mesh.visible = true;
      b.mesh.position.copy(b.position);
      b.mesh.rotation.y = b.heading;
      this.setMode('boat');
      return b;
    }

    const target = this.entities[vehicleDef.mode];
    if (target) {
      target.label = vehicleDef.name;
      if (vehicleDef.mode === 'cyclist') {
        target.setCustomModel?.(vehicleDef.model || null);
        this.bikeDriveConfig = vehicleDef.model === 'motorcycle'
          ? { ...BICYCLE_DRIVE, speed: vehicleDef.speed || 42, acceleration: vehicleDef.accel || 9.0 }
          : BICYCLE_DRIVE;
      }
      const ny = vehicleDef.mode === 'helicopter' ? Math.max(32, py + 12) : this.getGroundHeight(px, pz, vehicleDef.mode);
      target.position.set(px, ny, pz);
      target.heading = h;
      target.speed = 0;
      this.setMode(vehicleDef.mode);
      return target;
    }
    return prev;
  }

  toggleIronManFlight() {
    const ent = this.entities.ironman;
    if (!ent) return false;
    ent.flying = !ent.flying;
    if (ent.flying && ent.position.y < 1.8) {
      ent.verticalSpeed = 12;
      ent.position.y += 0.8;
    }
    return ent.flying;
  }

  // Finds exact highest intact surface directly beneath (x, z) — building rooftop (AABB, OBB & polygon!),
  // elevated railway platform, lawn, sidewalk, or road!
  findLandingY(x, z, fromY = 400) {
    let bestY = this.getGroundHeight(x, z, 'person');
    const railY = getRailwaySurfaceHeight(x, z, fromY);
    if (railY > bestY) bestY = railY;
    const probe = this._roofProbe ??= {
      car: false, sin: 0, cos: 1, hx: 0, hz: 0,
      radius: 0.42, extX: 0.42, extZ: 0.42, bottom: 0, top: 0.4, roofWalk: false
    };
    const hitOut = this._roofHit ??= { nx: 0, nz: 0, depth: 0 };
    const near = this.nearColliders(x, z, 1.5);
    for (let i = 0; i < near.length; i++) {
      const c = near[i];
      if (!c || c._destroyed) continue;
      const top = c.maxY ?? 0;
      if (top <= bestY || top > fromY + 1.5) continue;
      // Fast reject outside AABB, then exact footprint test for rotated OBB / polygon roofs!
      if (x + 0.42 < c.minX || x - 0.42 > c.maxX || z + 0.42 < c.minZ || z - 0.42 > c.maxZ) continue;
      const testY = Math.max((c.minY ?? 0) + 0.05, top - 0.15);
      if (buildingContact(c, x, testY, z, probe, hitOut)) {
        bestY = top;
      }
    }
    return bestY;
  }

  // Exact surface height beneath the player's feet (uses rooftops & elevated platforms when above ground!)
  getPersonSupportY(x, z) {
    const groundY = this.getGroundHeight(x, z, 'person');
    const p = this.entities?.person;
    if (p && (p._onRoof || p.position.y > groundY + 0.55)) {
      return Math.max(groundY, this.findLandingY(x, z, p.position.y + 1.6));
    }
    return groundY;
  }

  exitActiveVehicle() {
    const mode = this.activeMode;
    if (mode === 'person') return { landed: false, rooftop: false };
    const ent = this.getActiveEntity();
    const person = this.entities.person;
    const isAir = mode === 'helicopter' || (mode === 'ironman' && (ent.flying || ent.position.y > 2.5));

    let tx = ent.position.x;
    let tz = ent.position.z;
    let ty = ent.position.y;
    let rooftop = false;

    if (isAir) {
      // Land directly below on building rooftop, road, or lawn!
      const landY = this.findLandingY(tx, tz, ty);
      const groundY = this.getGroundHeight(tx, tz, 'person');
      rooftop = landY > groundY + 1.8;
      ty = landY;
      if (mode === 'ironman') {
        ent.flying = false;
        ent.verticalSpeed = 0;
        ent.position.y = landY;
      } else {
        ent.verticalSpeed = 0;
      }
    } else {
      // Step out cleanly beside the parked vehicle
      tx += Math.cos(ent.heading) * 2.2;
      tz -= Math.sin(ent.heading) * 2.2;
      ty = this.getGroundHeight(tx, tz, 'person');
      ent.speed = 0;
    }

    person.position.set(tx, ty, tz);
    person.heading = ent.heading;
    person.speed = 0;
    person.verticalVel = 0;
    person.jumping = false;
    person.jumpPrep = 0;
    person._onRoof = rooftop;
    person.mesh.position.copy(person.position);
    person.mesh.rotation.y = person.heading;
    if (person.rig?.reset) person.rig.reset(tx, tz, ent.heading, () => ty, this);
    this.setMode('person');
    return { landed: isAir, rooftop, y: ty };
  }

  // =========================================================================
  // 4. HELICOPTER (3D LOFTED MANHATTAN SIGHTSEEING TWIN-TURBINE CHOPPER)
  // =========================================================================
  createHelicopterEntity() {
    const root = new THREE.Group();
    root.name = 'PlayerHelicopter';

    const tiltPivot = new THREE.Group();
    root.add(tiltPivot);

    const heliLoftMat = createLoftedHelicopterMaterial();

    // 1. 3D Lofted Monocoque Fuselage + Tailboom + Twin-Turbine Cowling + Swept Fin + Stabilizers + Tubular Skids
    const heliBodyGeo = buildHelicopterBodyGeometry();
    const heliBodyMesh = new THREE.Mesh(heliBodyGeo, heliLoftMat);
    heliBodyMesh.castShadow = true;
    heliBodyMesh.receiveShadow = true;
    tiltPivot.add(heliBodyMesh);

    // 2. 4-Blade Main Rotor with Swashplate, Hub Dome & Yellow Safety Blade Tips (the blades motion-blurred)
    const mainRotorPivot = new THREE.Group();
    mainRotorPivot.position.set(0, 2.66, -0.35);
    const mainRotorGeo = buildHelicopterMainRotorGeometry();
    const mainRotorMesh = new THREE.Mesh(mainRotorGeo, heliLoftMat);
    mainRotorMesh.castShadow = true;
    mainRotorPivot.add(mainRotorMesh);

    const mainRotorDisc = createRotorDisc(MAIN_ROTOR);
    mainRotorPivot.add(mainRotorDisc.mesh);
    tiltPivot.add(mainRotorPivot);

    // 3. 4-Blade Tail Rotor Assembly on Swept Vertical Fin
    const tailRotorPivot = new THREE.Group();
    tailRotorPivot.position.set(0.18, 2.02, -5.62);
    const tailRotorGeo = buildHelicopterTailRotorGeometry();
    const tailRotorMesh = new THREE.Mesh(tailRotorGeo, heliLoftMat);
    tailRotorPivot.add(tailRotorMesh);
    const tailRotorDisc = createRotorDisc(TAIL_ROTOR);
    tailRotorDisc.mesh.rotation.z = -Math.PI / 2; // the disc turns about its +y, the tail rotor about +x
    tailRotorPivot.add(tailRotorDisc.mesh);
    tiltPivot.add(tailRotorPivot);

    // 4. FAA Port (Red), Starboard (Green) & Anti-Collision Fin Beacon (Red) Navigation Strobes
    const navRed = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 8, 8),
      new THREE.MeshBasicNodeMaterial({ color: 0xff2b2b })
    );
    navRed.position.set(-1.09, 1.54, -4.35);
    const navGreen = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 8, 8),
      new THREE.MeshBasicNodeMaterial({ color: 0x22ff66 })
    );
    navGreen.position.set(1.09, 1.54, -4.35);
    const navTail = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 8, 8),
      new THREE.MeshBasicNodeMaterial({ color: 0xff3b2b })
    );
    navTail.position.set(0, 2.84, -6.04);
    tiltPivot.add(navRed, navGreen, navTail);

    this.scene.add(root);

    return {
      type: 'helicopter',
      label: 'Sightseeing Helicopter',
      mesh: root,
      tiltPivot,
      mainRotorPivot,
      tailRotorPivot,
      mainRotorDisc,
      tailRotorDisc,
      position: new THREE.Vector3(-110, 96, SPAWN_Z - 60),
      heading: 0.62,
      speed: 0,
      verticalSpeed: 0,
      pitchAngle: 0,
      rollAngle: 0,
      cameraTargetOffset: new THREE.Vector3(0, 1.55, 0),
      chaseDistance: 11.4,
      chaseHeight: 3.3
    };
  }

  // On a raised curb island (city-config.js BLOCKS: the real blocks, malls & plazas), not in a park
  isPointOnSidewalk(x, z) {
    const b = blockAt(x, z);
    return !!b && !(b.park > 0.6 && !b.median);
  }

  getGroundHeight(x, z, mode = 'person') {
    // East River Beach Island sandy shore (slopes gently right into WATER_Y!)
    const beachY = getBeachGroundHeight(x, z);
    if (beachY > -Infinity) return beachY;
    // Allow swimming & boats cleanly over all river/harbor water outside Manhattan!
    if (mode === 'person' || mode === 'boat') {
      if (z < ISLAND_BOUNDS.minZ + 10 || z > ISLAND_BOUNDS.maxZ - 10) return WATER_Y;
      const shore = getIslandBoundsAtZ(z);
      if (x < shore.westX - 1 || x > shore.eastX + 1) return WATER_Y;
    }
    // Inside Central Park (5th Ave to Central Park West, 59th St to 110th St)
    const cp = CENTRAL_PARK_BOUNDS;
    if (x > cp.minX && x < cp.maxX && z > cp.minZ && z < cp.maxZ) {
      return 1.24;
    }
    // Inside Bryant Park's Great Lawn (west of the New York Public Library, 40th-42nd St)
    const lawn = bryantParkLawn;
    if (lawn && x > lawn.minX && x < lawn.maxX && z > lawn.minZ && z < lawn.maxZ) {
      return lawn.top;
    }
    if (mode === 'person') {
      return this.isPointOnSidewalk(x, z) ? ISLAND_BOUNDS.sidewalkHeight : 0.0;
    }
    return 0.0;
  }

  // Static colliders within `r` of (x, z), kept in their original order and indexed once into 48 m cells.
  nearColliders(x, z, r) {
    const CELL = 48;
    const key = (ix, iz) => (ix + 4096) * 8192 + (iz + 4096);
    if (!this._colliderCells) {
      this._colliderCells = new Map();
      this.colliders.forEach((c, i) => {
        c._order = i;
        for (let ix = Math.floor(c.minX / CELL); ix <= Math.floor(c.maxX / CELL); ix++) {
          for (let iz = Math.floor(c.minZ / CELL); iz <= Math.floor(c.maxZ / CELL); iz++) {
            const k = key(ix, iz);
            let list = this._colliderCells.get(k);
            if (!list) this._colliderCells.set(k, (list = []));
            list.push(c);
          }
        }
      });
      this._nearList = [];
      this._nearStamp = 0;
    }
    const out = this._nearList;
    out.length = 0;
    const stamp = ++this._nearStamp;
    for (let ix = Math.floor((x - r) / CELL); ix <= Math.floor((x + r) / CELL); ix++) {
      for (let iz = Math.floor((z - r) / CELL); iz <= Math.floor((z + r) / CELL); iz++) {
        const list = this._colliderCells.get(key(ix, iz));
        if (!list) continue;
        for (const c of list) {
          if (c._seen === stamp) continue;
          c._seen = stamp;
          out.push(c);
        }
      }
    }
    if (out.length > 1) out.sort((a, b) => a._order - b._order);
    return out;
  }

  // A ball of radius r at (x, y, z) against static collider c (from nearColliders): the push out of it in `out`
  // (nx, nz, depth). Ragdolls bounce off buildings & street furniture with it.
  sphereContact(c, x, y, z, r, out) {
    const body = this._sphereBody ??= { car: false, sin: 0, cos: 1, hx: 0, hz: 0, radius: 0, extX: 0, extZ: 0, bottom: 0, top: 0 };
    body.radius = body.extX = body.extZ = body.top = r;
    body.bottom = -r;
    return buildingContact(c, x, y, z, body, out);
  }

  resolveHorizontalCollision(pos, radius, carEntity = null, entity = carEntity) {
    // Keep EVERY mode cleanly inside the constructed Manhattan + river + Beach/Far Island map
    // (stops forward movement at outer map edges so players can never walk/swim underneath void/outer land!)
    const mode = entity?.type || this.activeMode;
    const heli = mode === 'helicopter' || (mode === 'ironman' && entity?.flying);
    const waterRoam = heli || mode === 'person' || mode === 'boat';

    const minZ = ISLAND_BOUNDS.minZ + (heli ? 80 : 120);
    const maxZ = ISLAND_BOUNDS.maxZ - 80;
    let hitEdge = false;
    if (pos.z < minZ) { pos.z = minZ; hitEdge = true; }
    else if (pos.z > maxZ) { pos.z = maxZ; hitEdge = true; }

    const shore = getIslandBoundsAtZ ? getIslandBoundsAtZ(pos.z) : null;
    if (heli) {
      const minAirX = (shore ? shore.westX - 350 : ISLAND_BOUNDS.minX - 350);
      const maxAirX = 2750;
      if (pos.x < minAirX) { pos.x = minAirX; hitEdge = true; }
      else if (pos.x > maxAirX) { pos.x = maxAirX; hitEdge = true; }
    } else if (waterRoam) {
      // Allow swimming & boating across Hudson River (up to 170m west) & East River (up to 2445m east, enclosing Beach & Far Island!)
      const minWaterX = shore ? shore.westX - 170 : ISLAND_BOUNDS.minX - 170;
      const maxWaterX = 2445; // strictly stops before Brooklyn decorative land mesh (x=2484)
      if (pos.x < minWaterX) { pos.x = minWaterX; hitEdge = true; }
      else if (pos.x > maxWaterX) { pos.x = maxWaterX; hitEdge = true; }
    } else if (shore) {
      const minShoreX = shore.westX + 8.0;
      const maxShoreX = shore.eastX - 8.0;
      if (pos.x < minShoreX) { pos.x = minShoreX; hitEdge = true; }
      else if (pos.x > maxShoreX) { pos.x = maxShoreX; hitEdge = true; }
    }
    if (hitEdge && entity) {
      // Immediately halt forward drift when pushing against the outer edge of the constructed world!
      if (typeof entity.speed === 'number' && entity.speed > 0) entity.speed = 0;
      if (carEntity && carEntity.speed) carEntity.speed *= 0.25;
      if (entity.vx !== undefined) entity.vx = 0;
      if (entity.vz !== undefined) entity.vz = 0;
    }

    const canVault = mode === 'person' && !!(entity?.jumping || entity?.jumpPrep > 0 || (entity?.verticalVel || 0) > 0.25 || this.keys?.up);
    const body = collisionBody(mode, radius, carEntity ? carEntity.heading : 0, 0, canVault);
    const { sin: sinH, cos: cosH, extX, extZ } = body;
    const contact = this._buildingContact ??= { nx: 0, nz: 0, depth: 0 };

    const reach = Math.max(extX, extZ) + 6;
    let gx = pos.x;
    let gz = pos.z;
    let near = this.nearColliders(gx, gz, reach);
    for (let i = 0; i < near.length; i++) {
      const c = near[i];
      if (buildingContact(c, pos.x, pos.y, pos.z, body, contact)) {
        const { nx, nz, depth } = contact;
        pos.x += nx * depth;
        pos.z += nz * depth;

        if (this._collisionListener && entity && entity.type !== 'person') {
          const sin = carEntity ? sinH : Math.sin(entity.heading);
          const cos = carEntity ? cosH : Math.cos(entity.heading);
          const approachSpeed = -((sin * entity.speed + (entity.vx || 0)) * nx + (cos * entity.speed + (entity.vz || 0)) * nz);
          const support = carEntity ? Math.abs(nx * cos - nz * sin) * 0.86 + Math.abs(nx * sin + nz * cos) * 2.18 : radius;
          this.reportCollision(entity, c, 'building', pos.x - nx * support, pos.y + (heli ? 1.1 : 0.56), pos.z - nz * support,
            nx, 0, nz, approachSpeed);
        }

        if (carEntity) {
          const totalVx = sinH * carEntity.speed + (carEntity.vx || 0);
          const totalVz = cosH * carEntity.speed + (carEntity.vz || 0);
          const vn = -(totalVx * nx + totalVz * nz);
          if (vn > 0.5) {
            const headOn = Math.abs(sinH * nx + cosH * nz);
            const sideDot = cosH * nx - sinH * nz;
            carEntity.vx = (carEntity.vx || 0) + nx * vn * 0.42;
            carEntity.vz = (carEntity.vz || 0) + nz * vn * 0.42;
            if (headOn > 0.72) {
              carEntity.speed = -carEntity.speed * 0.25;
            } else {
              carEntity.speed *= (1.0 - 0.62 * headOn);
              carEntity.angularVel = (carEntity.angularVel || 0) + sideDot * (sinH * nx + cosH * nz >= 0 ? -1 : 1) * Math.min(3.2, vn * 0.22);
            }
            carEntity.pitchVel = (carEntity.pitchVel || 0) + (sinH * nx + cosH * nz) * Math.min(14.0, vn) * 0.16;
            carEntity.rollVel = (carEntity.rollVel || 0) - sideDot * Math.min(14.0, vn) * 0.22;
            carEntity.heaveVel = (carEntity.heaveVel || 0) + Math.min(1.4, vn * 0.11);
            if (vn > 2.2) {
              carEntity.lastCollisionSpark = {
                x: pos.x - nx * extX * 0.92,
                y: 0.56,
                z: pos.z - nz * extZ * 0.92,
                nx,
                nz,
                speed: vn
              };
            }
          }
        }

        // A push that carried it far from where the candidates were gathered (dropped inside a building): gather
        // them again around where it is now, carrying on in the same order
        if (Math.abs(pos.x - gx) > 5 || Math.abs(pos.z - gz) > 5) {
          gx = pos.x;
          gz = pos.z;
          const order = c._order;
          near = this.nearColliders(gx, gz, reach);
          i = -1;
          while (i + 1 < near.length && near[i + 1]._order <= order) i++;
        }
      }
    }
  }

  // Pose the skinned characters once every entity has moved: the pedestrian's rig walks (or runs, turns, jumps) it to
  // where it now is, planting its feet on the ground; the cyclist sits on the bike, hands on the grips, feet on the
  // pedals, helmet on its head
  poseCharacters(dt, focusPos = null) {
    const focus = focusPos || this.getActiveEntity()?.position;
    const maxDistSq = 320 * 320;

    const p = this.entities.person;
    if (p) {
      if (this.activeMode === 'person') {
        p._charHidden = false;
        if (p.mesh) p.mesh.visible = true;
        const groundY = this.getPersonSupportY(p.position.x, p.position.z);
        const air = p.position.y - groundY;
        const jumpAir = p.jumping ? Math.max(0.006, air) : p.jumpPrep > 0 ? -(1 - p.jumpPrep / 0.085) : air > 0.3 ? air : 0;
        if (p.shadow) {
          p.shadow.position.y = groundY - p.position.y + 0.02;
          const sScale = Math.max(0.45, 1 - Math.max(0, jumpAir) * 0.35);
          p.shadow.scale.set(sScale, sScale, 1);
        }
        if (p.swimming) {
          if (p.shadow) p.shadow.visible = false;
          p.rig.swim(p.position.x, p.position.y, p.position.z, p.heading, p.swimPhase || 0, Math.abs(p.speed) > 0.35);
        } else if (p.punching) {
          if (p.shadow) p.shadow.visible = true;
          p.rig.punch(p.position.x, p.position.y, p.position.z, p.heading, p.punchPhase || 0);
        } else {
          if (p.shadow) p.shadow.visible = true;
          p.rig.update(dt, p.position.x, p.position.z, p.heading, personGround, this, jumpAir);
        }
        p.crowd.begin();
        p.crowd.add(p.rig, 0);
        p.crowd.end();
      } else {
        // Hide pedestrian completely while driving/riding/flying/boating (no phantom walker beside Garage vehicles!)
        if (p.mesh) p.mesh.visible = false;
        p._charHidden = true;
        p.rig.placed = false;
        p.crowd.begin();
        p.crowd.end();
      }
    }

    const b = this.entities.cyclist;
    if (b) {
      const dx = focus ? b.position.x - focus.x : 0;
      const dz = focus ? b.position.z - focus.z : 0;
      if (this.activeMode === 'cyclist' || dx * dx + dz * dz <= maxDistSq) {
        if (b.helmet) b.helmet.visible = true;
        const moved =
          this.activeMode === 'cyclist' ||
          b._riderHidden ||
          b._posedX !== b.position.x ||
          b._posedY !== b.position.y ||
          b._posedZ !== b.position.z ||
          b._posedH !== b.heading ||
          b._posedLean !== b.leanAngle ||
          b._posedPedal !== b.pedalPhase;
        b._riderHidden = false;
        if (moved) {
          b.riderRig.ride(b.leanPivot, b.pedalPhase, b.bikeFrame);
          b.riderCrowd.begin();
          b.riderCrowd.add(b.riderRig, 0);
          b.riderCrowd.end();
          b.helmet.quaternion.copy(b.riderRig.headQuaternion);
          b.helmet.position.set(0, 0.175, -0.012).applyQuaternion(b.helmet.quaternion).add(b.riderRig.headPosition);
          b._posedX = b.position.x;
          b._posedY = b.position.y;
          b._posedZ = b.position.z;
          b._posedH = b.heading;
          b._posedLean = b.leanAngle;
          b._posedPedal = b.pedalPhase;
        }
      } else if (!b._riderHidden) {
        b.riderCrowd.begin();
        b.riderCrowd.end();
        if (b.riderCrowd.updates > 2) {
          if (b.helmet) b.helmet.visible = false;
          b._riderHidden = true;
          b._posedX = NaN;
        }
      }
    }
  }

  // Pure visual update used during automated 60s SIM mode (zero physics fighting / zero shaking!)
  updateSimVisuals(dt, elapsed) {
    const heli = this.entities.helicopter;
    if (heli) {
      heli.mainRotorPivot.rotation.y = (heli.mainRotorPivot.rotation.y + dt * MAIN_ROTOR.rate) % (Math.PI * 2);
      heli.tailRotorPivot.rotation.x = (heli.tailRotorPivot.rotation.x + dt * TAIL_ROTOR.rate) % (Math.PI * 2);
      heli.mainRotorDisc.sweep.value = dt * 0.5 * MAIN_ROTOR.rate;
      heli.tailRotorDisc.sweep.value = dt * 0.5 * TAIL_ROTOR.rate;
      if (this.activeMode === 'helicopter') {
        heli.tiltPivot.rotation.x = 0.08;
        heli.tiltPivot.rotation.z = Math.sin(elapsed * 1.4) * 0.05;
      }
    }
    if (this.activeMode === 'car') {
      const c = this.entities.car;
      const forwardDist = (c.speed || 0) * dt;
      c.wheelSpin = (c.wheelSpin + forwardDist / 0.35) % (Math.PI * 2);
      c.chassisPivot.position.y = 0;
      c.chassisPivot.rotation.x = 0;
      c.chassisPivot.rotation.z = 0;
      for (const w of c.wheels) {
        w.tire.rotation.x = c.wheelSpin + (w.isFront ? 0.0 : 0.55);
      }
      const key = c.getActiveModelKey?.();
      const pivots = key ? c.customCarWheels?.get(key) : null;
      if (pivots) {
        for (const wp of pivots) {
          wp.pivot.rotation.x = (wp.pivot.rotation.x + forwardDist / wp.radius) % (Math.PI * 2);
        }
      }
    } else if (this.activeMode === 'cyclist') {
      const b = this.entities.cyclist;
      const wheelStep = ((b.speed || 0) * dt) / 0.35;
      if (b.frontWheel) b.frontWheel.rotation.x += wheelStep;
      if (b.rearWheel) b.rearWheel.rotation.x += wheelStep;
      b.leanPivot.rotation.z = 0;
    } else if (this.activeMode === 'ironman') {
      const im = this.entities.ironman;
      im.suit?.animate?.(dt, elapsed, {
        flying: true,
        boosting: (im.speed || 0) > 45,
        speed: im.speed || 0,
        vy: 0,
        firingTimer: 0,
        turnInput: 0
      });
    } else if (this.activeMode === 'boat') {
      const bt = this.entities.boat;
      if (bt?.wake) {
        const pulse = 0.88 + Math.sin(elapsed * 6.5) * 0.16;
        bt.wake.scale.set(pulse, 1, pulse * 1.15);
      }
    }
    if (this.entities.boat) {
      this.entities.boat.mesh.visible = this.activeMode === 'boat';
    }
    this.poseCharacters(dt, this.getActiveEntity()?.position);
  }

  update(dt, elapsed, focusPos = null) {
    const heli = this.entities.helicopter;
    heli.mainRotorPivot.rotation.y = (heli.mainRotorPivot.rotation.y + dt * MAIN_ROTOR.rate) % (Math.PI * 2);
    heli.tailRotorPivot.rotation.x = (heli.tailRotorPivot.rotation.x + dt * TAIL_ROTOR.rate) % (Math.PI * 2);
    // The blades blur over the angle they turn while a camera's shutter is open: half the frame (a 180° shutter)
    heli.mainRotorDisc.sweep.value = dt * 0.5 * MAIN_ROTOR.rate;
    heli.tailRotorDisc.sweep.value = dt * 0.5 * TAIL_ROTOR.rate;

    if (this.activeMode === 'person') {
      this.updatePerson(dt, elapsed);
    } else {
      // Keep player hidden inside their active vehicle (no phantom walking pedestrian alongside dropped vehicles!)
      const p = this.entities.person;
      const act = this.getActiveEntity();
      if (p) {
        p.speed = 0;
        p.jumping = false;
        p.jumpPrep = 0;
        p.verticalVel = 0;
        if (act) {
          p.position.copy(act.position);
          p.heading = act.heading;
        }
        if (p.mesh) p.mesh.visible = false;
      }
    }

    if (this.activeMode === 'car') {
      this.updateCar(dt, elapsed);
    } else if (this.activeMode === 'cyclist') {
      this.updateCyclist(dt, elapsed);
    } else if (this.activeMode === 'helicopter') {
      this.updateHelicopter(dt, elapsed);
    } else if (this.activeMode === 'ironman') {
      this.updateIronMan(dt, elapsed);
    } else if (this.activeMode === 'boat') {
      this.updateBoat(dt, elapsed);
    }
    if (this.entities.ironman) {
      this.entities.ironman.mesh.visible = this.activeMode === 'ironman';
    }
    if (this.entities.boat) {
      this.entities.boat.mesh.visible = this.activeMode === 'boat' || this.entities.boat._docked;
    }

    for (const key of Object.keys(this.entities)) {
      const e = this.entities[key];
      e.mesh.position.copy(e.position);
      e.mesh.rotation.y = e.heading;
    }

    // Modulate clustered vehicle & bike lights by time of day (off during Midday & Golden Hour; fade in at Dusk & Night)
    const glow = cityUniforms && cityUniforms.uInteriorGlow ? cityUniforms.uInteriorGlow.value : 0.48;
    const beamScale = headlightBeamScale(glow);
    const car = this.entities.car;
    if (car.headLights) {
      for (const spot of car.headLights) {
        // Accelerating does not change the headlamp output or range.
        spot.intensity = HEADLIGHTS.intensity * beamScale;
      }
    }
    const bike = this.entities.cyclist;
    if (bike.headLight) {
      const bikeActive = this.activeMode === 'cyclist';
      bike.headLight.intensity = bikeActive ? 115 * beamScale : 0;
    }

    this.poseCharacters(dt, focusPos);
  }

  updatePerson(dt) {
    if (dt <= 0) return;
    const p = this.entities.person;
    const maxSpeed = 8.2;
    const turnRate = 2.6;

    let targetSpeed = 0;
    if (this.keys.forward) targetSpeed = maxSpeed * this.keys.forward;
    else if (this.keys.backward) targetSpeed = -maxSpeed * 0.65 * this.keys.backward;

    if (this.keys.left) p.heading += turnRate * dt * this.keys.left;
    if (this.keys.right) p.heading -= turnRate * dt * this.keys.right;

    const accelerating = Math.abs(targetSpeed) > Math.abs(p.speed) && p.speed * targetSpeed >= 0;
    const acceleration = accelerating ? 5.5 * Math.abs(targetSpeed) / maxSpeed : 12;
    p.speed += Math.max(-acceleration * dt, Math.min(acceleration * dt, targetSpeed - p.speed));

    const prevX = p.position.x;
    const prevZ = p.position.z;
    p.prevX = prevX;
    p.prevZ = prevZ;
    const sinH = Math.sin(p.heading);
    const cosH = Math.cos(p.heading);
    const nextX = prevX + sinH * p.speed * dt;
    const nextZ = prevZ + cosH * p.speed * dt;
    p.position.x = nextX;
    p.position.z = nextZ;
    this.resolveHorizontalCollision(p.position, 0.48, null, p);

    // Prevent phantom speed buildup when blocked head-on by a building or shoreline boundary
    if (Math.abs(p.position.x - nextX) > 1e-6 || Math.abs(p.position.z - nextZ) > 1e-6) {
      const actualFwd = ((p.position.x - prevX) * sinH + (p.position.z - prevZ) * cosH) / dt;
      if (p.speed > 0 && actualFwd < p.speed) p.speed = Math.max(0, actualFwd);
      else if (p.speed < 0 && actualFwd > p.speed) p.speed = Math.min(0, actualFwd);
    }

    const groundY = this.getGroundHeight(p.position.x, p.position.z, 'person');
    const supportY = (p._onRoof || p.position.y > groundY + 0.55)
      ? Math.max(groundY, this.findLandingY(p.position.x, p.position.z, p.position.y + 1.6))
      : groundY;
    p._onRoof = supportY > groundY + 0.45;
    const inWater = !p._onRoof && groundY <= WATER_Y + 0.06;
    p.swimming = inWater;
    if (inWater) {
      // Half-body swimming: lower body submerged below WATER_Y, upper chest/head/arms clearly visible above surface!
      p.swimPhase = (p.swimPhase || 0) + dt * (Math.abs(p.speed) > 0.35 ? 6.2 : 2.2);
      const targetY = WATER_Y - 0.94;
      p.position.y += (targetY - p.position.y) * Math.min(1, dt * 10);
      p.verticalVel = 0;
      p.jumping = false;
      p.jumpPrep = 0;
      return;
    }
    const effectiveGround = supportY;
    const JumpLeadTime = 0.085;
    if (this.keys.up && p.position.y <= effectiveGround + 0.02 && !p.jumping && !(p.jumpPrep > 0)) {
      p.jumpPrep = JumpLeadTime;
    }
    if (p.jumpPrep > 0) {
      p.jumpPrep = Math.max(0, p.jumpPrep - dt);
      p.position.y += (effectiveGround - p.position.y) * (1 - Math.exp(-dt * 18));
      if (Math.abs(effectiveGround - p.position.y) < 1e-3) p.position.y = effectiveGround;
      if (p.jumpPrep === 0) {
        p.verticalVel = 7.4; // strong enough to vault cleanly over waterfront railings & fences!
        p.jumping = true;
      }
    }
    if (p.jumping || p.position.y > effectiveGround + 0.3) {
      if (p.position.y > effectiveGround + 0.3) {
        p.jumping = true;
        p.jumpPrep = 0;
      }
      p.verticalVel -= 14.5 * dt;
      p.position.y += p.verticalVel * dt;
      if (p.position.y <= effectiveGround) {
        p.position.y = effectiveGround;
        p.verticalVel = 0;
        p.jumping = false;
      }
    } else if (!(p.jumpPrep > 0)) {
      // Stepping up or down ordinary 0.22 m curbs stays grounded so the IK footsteps carry the body smoothly
      p.position.y += (effectiveGround - p.position.y) * (1 - Math.exp(-dt * 18));
      if (Math.abs(effectiveGround - p.position.y) < 1e-3) p.position.y = effectiveGround;
      p.verticalVel = 0;
      p.jumping = false;
    }
  }

  updateCar(dt) {
    if (dt <= 0) return;
    const c = this.entities.car;

    let throttle = 0;
    if (this.keys.forward) throttle = this.keys.forward;
    else if (this.keys.backward) throttle = -this.keys.backward;

    const braking = c.speed * throttle < 0;

    let steerInput = 0;
    if (this.keys.left) steerInput = this.keys.left;
    if (this.keys.right) steerInput = -this.keys.right;

    const prevX = c.position.x;
    const prevZ = c.position.z;
    c.prevX = prevX;
    c.prevZ = prevZ;
    // Short steps keep grip, impacts and suspension consistent at different display rates.
    const steps = Math.ceil(dt * 120);
    const step = dt / steps;
    const steerResponse = 1 - Math.exp(-10 * step);
    const yawResponse = 1 - Math.exp(-5 * step);
    const tireResponse = 1 - Math.exp(-4 * step);
    for (let i = 0; i < steps; i++) {
      const sin = Math.sin(c.heading), cos = Math.cos(c.heading);
      const vx = sin * c.speed + c.vx, vz = cos * c.speed + c.vz;
      const forward = vx * sin + vz * cos;
      const sideways = vx * cos - vz * sin;
      const speed = driveSpeed(forward, throttle, step, this.carDriveConfig || CAR_DRIVE);
      const acceleration = (speed - forward) / step;
      // Braking and cornering share tire grip; air resistance does not use it.
      const tireAcceleration = acceleration + CAR_DRIVE.drag * forward * Math.abs(forward);
      const grip = Math.sqrt(Math.max(0, CAR_DRIVE.grip ** 2 - tireAcceleration ** 2));
      // A handbrake slide preserves steering while reducing lateral grip; fade it out at low speed.
      const handbrake = forward * throttle < 0 ? Math.abs(throttle) * Math.min(1, Math.abs(forward) / 5) : 0;
      const lateralGrip = grip * (1 - 0.7 * handbrake);
      const steeringGrip = grip + (CAR_DRIVE.grip - grip) * handbrake;

      // Full lock at parking speeds, progressively less steering at road speeds.
      const turn = CAR_DRIVE.wheelbase * CAR_DRIVE.cornering;
      const maxSteer = Math.atan(turn / Math.max(speed * speed, turn / Math.tan(0.60)));
      c.steerAngle += (steerInput * maxSteer - c.steerAngle) * steerResponse;
      const yawLimit = steeringGrip / Math.max(2, Math.abs(speed));
      const targetYaw = Math.max(-yawLimit, Math.min(yawLimit, speed * Math.tan(c.steerAngle) / CAR_DRIVE.wheelbase));
      // Collision spin remains part of the yaw velocity; the tires gradually regain control.
      const yawStep = steeringGrip * 0.65 * step;
      c.angularVel += Math.max(-yawStep, Math.min(yawStep, (targetYaw - c.angularVel) * yawResponse));
      c.heading += c.angularVel * step;

      // Turning the chassis must not instantly rotate its momentum. Tires remove sideways slip
      // with a bounded force; longitudinal momentum, including impacts, stays in speed.
      const nextSin = Math.sin(c.heading), nextCos = Math.cos(c.heading);
      const worldX = sin * speed + cos * sideways;
      const worldZ = cos * speed - sin * sideways;
      c.speed = worldX * nextSin + worldZ * nextCos;
      const slip = worldX * nextCos - worldZ * nextSin;
      const correction = Math.max(-lateralGrip * step, Math.min(lateralGrip * step, -slip * tireResponse));
      c.vx = nextCos * (slip + correction);
      c.vz = -nextSin * (slip + correction);
      c.position.x += (nextSin * c.speed + c.vx) * step;
      c.position.z += (nextCos * c.speed + c.vz) * step;
      this.resolveHorizontalCollision(c.position, 1.35, c);

      const targetPitch = -Math.max(-1, Math.min(1, acceleration / CAR_DRIVE.acceleration)) * 0.026;
      const targetRoll = Math.max(-0.09, Math.min(0.09, correction / step * 0.012));
      c.pitchVel += ((targetPitch - c.chassisPivot.rotation.x) * 68 - c.pitchVel * 11.2) * step;
      c.rollVel += ((targetRoll - c.chassisPivot.rotation.z) * 68 - c.rollVel * 11.2) * step;
      c.chassisPivot.rotation.x = Math.max(-0.22, Math.min(0.22, c.chassisPivot.rotation.x + c.pitchVel * step));
      c.chassisPivot.rotation.z = Math.max(-0.26, Math.min(0.26, c.chassisPivot.rotation.z + c.rollVel * step));
      c.heaveVel += (-c.heaveY * 85 - c.heaveVel * 12) * step;
      c.heaveY = Math.max(-0.08, Math.min(0.14, c.heaveY + c.heaveVel * step));
    }
    c.position.y = this.getGroundHeight(c.position.x, c.position.z, 'car');
    c.chassisPivot.position.y = c.heaveY;

    if (c.carState) {
      c.carState.value.x = braking ? 1 : 0;
      c.carState.value.w = c.speed < -0.2 ? 1 : 0;
    }

    const forwardDist = (c.position.x - prevX) * Math.sin(c.heading) + (c.position.z - prevZ) * Math.cos(c.heading);
    const rawWheelStep = forwardDist / 0.35;
    const wheelStep = Math.sign(rawWheelStep) * Math.min(Math.abs(rawWheelStep), 0.48);
    c.wheelSpin = (c.wheelSpin + wheelStep) % (Math.PI * 2);
    for (const w of c.wheels) {
      w.tire.rotation.x = c.wheelSpin + (w.isFront ? 0.0 : 0.55);
      if (w.isFront) {
        w.steerPivot.rotation.y = c.steerAngle;
      }
    }
    // Also spin the real wheel pivots on GLB cars (sports-car.glb FL/FR/RL/RR, sedan-car.glb FrontWheels/BackWheels!)
    const activeKey = c.getActiveModelKey?.();
    const customPivots = activeKey ? c.customCarWheels?.get(activeKey) : null;
    if (customPivots) {
      for (const wp of customPivots) {
        const step = Math.sign(forwardDist / wp.radius) * Math.min(Math.abs(forwardDist / wp.radius), 0.55);
        wp.pivot.rotation.x = (wp.pivot.rotation.x + step) % (Math.PI * 2);
      }
    }
  }

  updateCyclist(dt) {
    if (dt <= 0) return;
    const b = this.entities.cyclist;

    const handbrake = b.speed > 0 ? +this.keys.up : 0;
    let throttle = 0;
    if (handbrake) throttle = -handbrake;
    else if (this.keys.forward) throttle = +this.keys.forward;
    else if (this.keys.backward) throttle = b.speed > 0 ? -this.keys.backward : -0.6 * this.keys.backward;

    // Pause briefly at zero after braking from forward travel so holding S stops cleanly before backing up
    if (b.speed > 0 && throttle < 0) {
      b.speed = driveSpeed(b.speed, throttle, dt, BICYCLE_DRIVE);
      if (b.speed < 0.05) {
        b.speed = 0;
        if (!handbrake) b._brakeHold = 0.25;
      }
    } else if (!handbrake && b._brakeHold > 0 && throttle < 0) {
      b._brakeHold = Math.max(0, b._brakeHold - dt);
      b.speed = 0;
    } else {
      b._brakeHold = 0;
      b.speed = driveSpeed(b.speed, throttle, dt, BICYCLE_DRIVE);
    }

    let turnInput = 0;
    if (this.keys.left) turnInput = this.keys.left;
    if (this.keys.right) turnInput = -this.keys.right;

    if (Math.abs(b.speed) > 0.15) {
      const dirSign = b.speed >= 0 ? 1 : -1;
      b.heading += turnInput * 2.15 * dirSign * dt;
    }

    const prevX = b.position.x;
    const prevZ = b.position.z;
    const sinH = Math.sin(b.heading);
    const cosH = Math.cos(b.heading);
    const nextX = prevX + sinH * b.speed * dt;
    const nextZ = prevZ + cosH * b.speed * dt;
    b.position.x = nextX;
    b.position.z = nextZ;
    this.resolveHorizontalCollision(b.position, 0.65, null, b);

    // Prevent phantom speed buildup when blocked head-on by a building or shoreline boundary
    if (Math.abs(b.position.x - nextX) > 1e-6 || Math.abs(b.position.z - nextZ) > 1e-6) {
      const actualFwd = ((b.position.x - prevX) * sinH + (b.position.z - prevZ) * cosH) / dt;
      if (b.speed > 0 && actualFwd < b.speed) b.speed = Math.max(0, actualFwd);
      else if (b.speed < 0 && actualFwd > b.speed) b.speed = Math.min(0, actualFwd);
    }
    b.position.y = this.getGroundHeight(b.position.x, b.position.z, 'cyclist');

    const targetLean = -turnInput * Math.min(1.0, Math.abs(b.speed) / 9.0) * 0.34;
    b.leanAngle += (targetLean - b.leanAngle) * Math.min(1, dt * 9);
    b.leanPivot.rotation.z = b.leanAngle;

    const wheelDelta = (b.speed / 0.35) * dt;
    b.frontWheel.rotation.x += wheelDelta;
    b.rearWheel.rotation.x += wheelDelta;

    // The cranks turn with the rear wheel while pedalling a bicycle; on the motorcycle keep feet steady on the pegs!
    if (b.isMotoActive?.()) {
      b.pedalPhase = 0;
      b.crankPivot.rotation.x = 0;
      for (const pedal of b.pedals) pedal.rotation.x = 0;
    } else {
      if (throttle > 0 && wheelDelta > 0) b.pedalPhase += wheelDelta / 3.2;
      b.crankPivot.rotation.x = b.pedalPhase;
      for (const pedal of b.pedals) pedal.rotation.x = -b.pedalPhase;
    }
  }

  updateHelicopter(dt, elapsed) {
    const h = this.entities.helicopter;
    const maxHorizSpeed = 52.0;
    const maxVertSpeed = 16.0;

    let fwdInput = 0;
    if (this.keys.forward) fwdInput = this.keys.forward;
    else if (this.keys.backward) fwdInput = -this.keys.backward;

    let yawInput = 0;
    if (this.keys.left) yawInput = this.keys.left;
    if (this.keys.right) yawInput = -this.keys.right;

    let vertInput = 0;
    if (this.keys.up) vertInput = this.keys.up;
    else if (this.keys.down) vertInput = -this.keys.down;

    if (fwdInput !== 0) {
      h.speed += fwdInput * 24.0 * dt;
      h.speed = Math.max(-maxHorizSpeed * 0.6, Math.min(maxHorizSpeed, h.speed));
    } else {
      h.speed *= Math.max(0, 1 - dt * 1.8);
    }

    if (vertInput !== 0) {
      h.verticalSpeed += vertInput * 22.0 * dt;
      h.verticalSpeed = Math.max(-maxVertSpeed, Math.min(maxVertSpeed, h.verticalSpeed));
    } else {
      h.verticalSpeed *= Math.max(0, 1 - dt * 3.5);
    }

    h.heading += yawInput * 1.45 * dt;

    h.position.x += Math.sin(h.heading) * h.speed * dt;
    h.position.z += Math.cos(h.heading) * h.speed * dt;
    h.position.y += h.verticalSpeed * dt;

    if (h.position.y < 0.25) {
      this.reportCollision(h, groundCollider, 'ground', h.position.x, 0.25, h.position.z, 0, 1, 0, -h.verticalSpeed);
    }
    h.position.y = Math.max(0.25, Math.min(380, h.position.y));
    this.resolveHorizontalCollision(h.position, 4.5, null, h);

    const targetPitch = (h.speed / maxHorizSpeed) * 0.24;
    const targetRoll = -yawInput * 0.28;
    h.pitchAngle += (targetPitch - h.pitchAngle) * Math.min(1, dt * 5);
    h.rollAngle += (targetRoll - h.rollAngle) * Math.min(1, dt * 5);

    h.tiltPivot.rotation.x = h.pitchAngle;
    h.tiltPivot.rotation.z = h.rollAngle;
    h.tiltPivot.position.y = Math.sin(elapsed * 2.6) * 0.18;
  }

  updateIronMan(dt, elapsed) {
    const im = this.entities.ironman;
    if (!im) return;

    const fwdInput = this.keys.forward ? +this.keys.forward : this.keys.backward ? -this.keys.backward : 0;
    const turnInput = (this.keys.left ? +this.keys.left : 0) - (this.keys.right ? +this.keys.right : 0);
    const vertInput = (this.keys.up ? +this.keys.up : 0) - (this.keys.down ? +this.keys.down : 0);
    const boosting = !!this.boosting || (this._pressedCodes && this._pressedCodes.has('ShiftLeft'));
    im.turnInput = turnInput;
    im.firingTimer = Math.max(0, (im.firingTimer || 0) - dt);

    // Holding Up while grounded automatically ignites flight!
    const groundY = this.getGroundHeight(im.position.x, im.position.z, 'person');
    if (!im.flying && this.keys.up) {
      im.flying = true;
      im.verticalSpeed = 14;
    }

    if (im.flying) {
      const maxSpeed = boosting ? 92 : 56;
      const accel = boosting ? 68 : 38;
      if (fwdInput !== 0) {
        im.speed += fwdInput * accel * dt;
        im.speed = Math.max(-28, Math.min(maxSpeed, im.speed));
      } else if (boosting) {
        im.speed += accel * 0.7 * dt;
        im.speed = Math.min(maxSpeed, im.speed);
      } else {
        im.speed *= Math.max(0, 1 - dt * 2.6);
      }

      if (vertInput !== 0) {
        im.verticalSpeed += vertInput * 42 * dt;
        im.verticalSpeed = Math.max(-32, Math.min(34, im.verticalSpeed));
      } else {
        im.verticalSpeed *= Math.max(0, 1 - dt * 4.5);
      }

      im.heading += turnInput * (boosting ? 1.85 : 2.35) * dt;
      im.position.x += Math.sin(im.heading) * im.speed * dt;
      im.position.z += Math.cos(im.heading) * im.speed * dt;
      im.position.y += im.verticalSpeed * dt;

      if (im.position.y <= groundY) {
        im.position.y = groundY;
        im.verticalSpeed = 0;
        if (vertInput < 0 && Math.abs(im.speed) < 6) im.flying = false;
      }
      im.position.y = Math.min(380, im.position.y);
      this.resolveHorizontalCollision(im.position, 0.7, null, im);
    } else {
      const maxWalk = boosting ? 19 : 10.5;
      const target = fwdInput * maxWalk;
      im.speed += (target - im.speed) * Math.min(1, dt * 8);
      im.heading += turnInput * 2.8 * dt;
      im.position.x += Math.sin(im.heading) * im.speed * dt;
      im.position.z += Math.cos(im.heading) * im.speed * dt;
      this.resolveHorizontalCollision(im.position, 0.55, null, im);
      im.position.y = groundY;
      im.verticalSpeed = 0;
    }

    im.suit.animate(dt, elapsed, {
      flying: im.flying,
      boosting,
      speed: im.speed,
      vy: im.verticalSpeed,
      firingTimer: im.firingTimer,
      turnInput
    });
  }
}

export { ThirdPersonControllerManager };
