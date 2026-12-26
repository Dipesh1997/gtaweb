// Elevated Manhattan Railway Loop, Connected Multi-Car Train & Station using downloaded Poly Pizza GLBs.
// Verified 0 building/landmark overlaps along:
//   5th Ave (x=0.4, w=18.3m) -> 57th St (z=-1204.3, w=18.3m) -> 3rd Ave (x=621.9, w=21.3m) -> 23rd St (z=1515.2, w=17.7m)
// Elevated at RAIL_Y = 9.2m so cars, buses, traffic signals & lamps pass cleanly underneath!
// Character height = 1.75m -> engine & carriages scaled to ~3.4–3.6m tall (~2x character height).
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GFX } from './device-profile.js';

export const RAIL_Y = 9.2;
// Top surface of train-station.glb blue platform deck (mat17 raw maxY=-0.566, minY=-0.952, scale=4.04, yOff=-0.15 => +1.41m above RAIL_Y)
export const PLATFORM_Y = RAIL_Y + 1.41;
const XW = 0.4;       // 5th Ave centerline
const XE = 621.9;     // 3rd Ave centerline
const ZN = -1204.3;   // 57th St centerline
const ZS = 1515.2;    // 23rd St centerline
const CORNER_R = 8.0; // fits cleanly inside 18m x 18m intersections (0 corner building hits!)
const STATION_POS = { x: XW, z: 315.0 }; // 5th Ave & 38th St — right ahead of default spawn (x=0, z=400)!

// Station GLB track channel runs along local X (platforms at local Z = ±3.8..7.7m):
//   N-S avenues (5th Ave, 3rd Ave) -> yaw = Math.PI * 0.5
//   E-W streets (57th St, 23rd St) -> yaw = 0
// Player always spawns at the CENTER of the blue platform (platX=0, platZ=±4.9) on the side where trains roll LEFT -> RIGHT,
// facing down the platform toward the incoming train so the chase camera is unobstructed!
function makeStation(id, name, sub, x, z, yaw, trainLocalDir = 1) {
  const platSide = trainLocalDir > 0 ? 1 : -1;
  const platOffset = 4.9 * platSide; // dead center of safe blue platform deck, clear of tracks & pink pillars
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  // Face toward the arriving train (-trainLocalDir along station local X)
  const faceX = -trainLocalDir;
  // Footpath/sidewalk elevator coordinates (elz=12.2 clears 18.3m AND 21.3m roadways so cars never pass through!)
  const elx = -6.0;
  const elz = 12.2 * platSide;
  return {
    id, name, sub, x, z, yaw, platSide, trainLocalDir,
    platformY: PLATFORM_Y,
    spawnX: x + platOffset * sin,
    spawnZ: z + platOffset * cos,
    spawnYaw: Math.atan2(faceX * cos, -faceX * sin),
    elevX: x + elx * cos + elz * sin,
    elevZ: z - elx * sin + elz * cos,
    elevLocalX: elx,
    elevLocalZ: elz,
    // Ground exit point cleanly beside the elevator cab on the sidewalk!
    elevOutX: x + (elx - 2.6) * cos + (elz + 1.2 * platSide) * sin,
    elevOutZ: z - (elx - 2.6) * sin + (elz + 1.2 * platSide) * cos
  };
}

export const RAIL_STATIONS = [
  makeStation('st_38th', 'Grand 38th St', '5th Ave & 38th St · Midtown', XW, 315.0, Math.PI * 0.5, 1),
  makeStation('st_cps', 'Central Park S', '5th Ave & 55th St · Uptown', XW, -1040.0, Math.PI * 0.5, 1),
  makeStation('st_east', 'Midtown East', '3rd Ave & 42nd St · Chrysler', XE, 0.3, Math.PI * 0.5, -1),
  makeStation('st_flatiron', 'Flatiron 23rd St', '23rd St & Park Ave · Madison Sq', 311.0, ZS, 0, -1)
];

// Build a smooth closed arc-length-parameterized polyline loop (clockwise from SW corner going North)
function buildLoopPath() {
  const pts = [];
  const addArc = (cx, cz, startA, endA, segs = 10) => {
    for (let i = 0; i <= segs; i++) {
      const a = startA + (endA - startA) * (i / segs);
      pts.push({ x: cx + Math.cos(a) * CORNER_R, z: cz + Math.sin(a) * CORNER_R });
    }
  };
  const addLine = (x0, z0, x1, z1, step = 20) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / step));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      pts.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t });
    }
  };

  // West leg (5th Ave): south -> north
  addLine(XW, ZS - CORNER_R, XW, ZN + CORNER_R, 25);
  // NW corner
  addArc(XW + CORNER_R, ZN + CORNER_R, Math.PI, Math.PI * 1.5, 10);
  // North leg (57th St): west -> east
  addLine(XW + CORNER_R, ZN, XE - CORNER_R, ZN, 25);
  // NE corner
  addArc(XE - CORNER_R, ZN + CORNER_R, Math.PI * 1.5, Math.PI * 2, 10);
  // East leg (3rd Ave): north -> south
  addLine(XE, ZN + CORNER_R, XE, ZS - CORNER_R, 25);
  // SE corner
  addArc(XE - CORNER_R, ZS - CORNER_R, 0, Math.PI * 0.5, 10);
  // South leg (23rd St): east -> west
  addLine(XE - CORNER_R, ZS, XW + CORNER_R, ZS, 25);
  // SW corner
  addArc(XW + CORNER_R, ZS - CORNER_R, Math.PI * 0.5, Math.PI, 10);

  // Precompute cumulative arc lengths
  const cum = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    cum.push(total);
  }
  total += Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z);

  function sample(dist) {
    let s = ((dist % total) + total) % total;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const i0 = lo;
    const i1 = (lo + 1) % pts.length;
    const d0 = cum[i0];
    const segLen = (i1 === 0 ? total : cum[i1]) - d0 || 1;
    const t = Math.max(0, Math.min(1, (s - d0) / segLen));
    const x = pts[i0].x + (pts[i1].x - pts[i0].x) * t;
    const z = pts[i0].z + (pts[i1].z - pts[i0].z) * t;
    const heading = Math.atan2(pts[i1].x - pts[i0].x, pts[i1].z - pts[i0].z);
    return { x, z, heading };
  }

  return { pts, total, sample };
}

// Merge all meshes sharing a material inside a GLTF scene into minimal draw calls for Moto G62 FPS!
function batchGLTFByMaterial(root, scale = 1) {
  root.updateMatrixWorld(true);
  const buckets = new Map();
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const geo = obj.geometry.clone();
    geo.applyMatrix4(obj.matrixWorld);
    if (scale !== 1) geo.scale(scale, scale, scale);
    // Ensure consistent attributes (strip unused tangent/uv1 if mismatched)
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    // Normalize normals
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    const key = mat.uuid;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { mat, geos: [] }));
    b.geos.push(nonIdx);
  });

  const group = new THREE.Group();
  for (const { mat, geos } of buckets.values()) {
    // Only keep common attributes across all geos in this bucket
    const hasUV = geos.every((g) => !!g.attributes.uv);
    const hasColor = geos.every((g) => !!g.attributes.color);
    for (const g of geos) {
      for (const name of Object.keys(g.attributes)) {
        if (name === 'position' || name === 'normal') continue;
        if (name === 'uv' && hasUV) continue;
        if (name === 'color' && hasColor) continue;
        g.deleteAttribute(name);
      }
    }
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = false;
    m.receiveShadow = true;
    group.add(m);
    for (const g of geos) g.dispose();
  }
  return group;
}

export function getRailwaySurfaceHeight(x, z, fromY = 400) {
  if (fromY < RAIL_Y - 0.5) return -Infinity;
  // Station blue platform decks sit at PLATFORM_Y (+1.41m above RAIL_Y) on either side of the track channel
  for (let i = 0; i < RAIL_STATIONS.length; i++) {
    const st = RAIL_STATIONS[i];
    const dx = x - st.x, dz = z - st.z;
    if (Math.abs(dx) > 10.5 || Math.abs(dz) > 10.5) continue;
    const c = Math.cos(st.yaw), s = Math.sin(st.yaw);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    if (Math.abs(lx) <= 9.2 && Math.abs(lz) >= 3.2 && Math.abs(lz) <= 8.5) {
      return fromY >= PLATFORM_Y - 0.8 ? PLATFORM_Y : RAIL_Y;
    }
    if (Math.abs(lx) <= 9.2 && Math.abs(lz) < 3.2) return RAIL_Y;
  }
  // Elevated track deck width ≈ 4.6m (half 2.3m)
  const onWest = Math.abs(x - XW) <= 2.4 && z >= ZN - 2.4 && z <= ZS + 2.4;
  const onEast = Math.abs(x - XE) <= 2.4 && z >= ZN - 2.4 && z <= ZS + 2.4;
  const onNorth = Math.abs(z - ZN) <= 2.4 && x >= XW - 2.4 && x <= XE + 2.4;
  const onSouth = Math.abs(z - ZS) <= 2.4 && x >= XW - 2.4 && x <= XE + 2.4;
  if (onWest || onEast || onNorth || onSouth) return RAIL_Y;
  return -Infinity;
}

export function createRailwaySystem(scene) {
  const group = new THREE.Group();
  group.name = 'ManhattanRailwaySystem';
  scene.add(group);

  const loop = buildLoopPath();
  const loader = new GLTFLoader();
  const steelMat = new THREE.MeshStandardNodeMaterial({ color: 0x3b424c, roughness: 0.55, metalness: 0.72 });
  const deckMat = new THREE.MeshStandardNodeMaterial({ color: 0x4b4e52, roughness: 0.85, metalness: 0.15 });
  const couplerMat = new THREE.MeshStandardNodeMaterial({ color: 0x1e2228, roughness: 0.5, metalness: 0.85 });

  // 1. Build elevated viaduct deck & sidewalk-edge steel portal arches (zero street/car/building overlap!)
  const buildViaduct = () => {
    const deckSegs = [];
    const colMatrices = [];
    const crossMatrices = [];
    const step = GFX.id === 'perf' ? 48 : 24;
    const dummy = new THREE.Object3D();

    for (let s = 0; s < loop.total; s += step) {
      const a = loop.sample(s);
      const b = loop.sample(s + step);
      const mx = (a.x + b.x) * 0.5, mz = (a.z + b.z) * 0.5;
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz) + 0.6;
      const yaw = Math.atan2(dx, dz);

      const g = new THREE.BoxGeometry(3.8, 0.36, len);
      g.rotateY(yaw);
      g.translate(mx, RAIL_Y - 0.18, mz);
      deckSegs.push(g);

      // Steel portal arches every 48m along straight legs (straddling the roadway cleanly!)
      if (Math.floor(s / step) % 2 === 0 && (Math.abs(Math.abs(a.x - XW)) < 1 || Math.abs(Math.abs(a.x - XE)) < 1 || Math.abs(a.z - ZN) < 1 || Math.abs(a.z - ZS) < 1)) {
        // Keep away from station hall footprint
        if (RAIL_STATIONS.some((st) => Math.hypot(a.x - st.x, a.z - st.z) < 16)) continue;
        const nx = Math.cos(a.heading), nz = -Math.sin(a.heading);
        const span = 8.4; // Columns sit right along outer curb/sidewalk edge — clears all traffic lanes!
        for (const side of [-1, 1]) {
          dummy.position.set(a.x + nx * side * span, (RAIL_Y - 0.36) * 0.5, a.z + nz * side * span);
          dummy.rotation.set(0, a.heading, 0);
          dummy.scale.set(0.55, RAIL_Y - 0.36, 0.55);
          dummy.updateMatrix();
          colMatrices.push(dummy.matrix.clone());
        }
        // Horizontal girder beam bridging the two curb columns underneath the deck
        dummy.position.set(a.x, RAIL_Y - 0.58, a.z);
        dummy.rotation.set(0, a.heading, 0);
        dummy.scale.set(span * 2 + 0.8, 0.45, 0.65);
        dummy.updateMatrix();
        crossMatrices.push(dummy.matrix.clone());
      }
    }

    const deckMesh = new THREE.Mesh(mergeGeometries(deckSegs, false), deckMat);
    deckMesh.name = 'RailwayViaductDeck';
    deckMesh.receiveShadow = true;
    group.add(deckMesh);
    for (const g of deckSegs) g.dispose();

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const colInst = new THREE.InstancedMesh(unitBox, steelMat, colMatrices.length);
    colMatrices.forEach((m, i) => colInst.setMatrixAt(i, m));
    colInst.instanceMatrix.needsUpdate = true;
    const beamInst = new THREE.InstancedMesh(unitBox, steelMat, crossMatrices.length);
    crossMatrices.forEach((m, i) => beamInst.setMatrixAt(i, m));
    beamInst.instanceMatrix.needsUpdate = true;
    group.add(colInst, beamInst);
  };
  buildViaduct();

  // 2. Active train consists (2 trains moving smoothly along the loop, pausing at the station!)
  // Start Train 0 right near 5th Ave & 38th St approaching the station so players immediately see it!
  const trains = [
    { s: (ZS - CORNER_R) - 385, speed: 19, targetSpeed: 19, stopTimer: 0, wasAtStation: false, cars: [] },
    { s: loop.total * 0.5, speed: 19, targetSpeed: 19, stopTimer: 0, wasAtStation: false, cars: [] }
  ];
  const carLengths = { engine: 18.4, carriage: 13.0 };
  const GAP = 0.85;
  const couplerGeo = new THREE.BoxGeometry(0.45, 0.35, GAP + 1.2);

  // Compute exact station arc position on 5th Ave (West leg: s = (ZS - CORNER_R) - z)
  const stationS = (ZS - CORNER_R) - STATION_POS.z;

  // Load 1: Track GLB -> InstancedMesh around the whole 6.7 km loop (only 1-3 draw calls!)
  loader.load('./models/train-track.glb', (gltf) => {
    const trackScale = 1.115; // [2.90m W, 0.35m H, 22.58m L]
    const segLen = 20.25 * trackScale;
    const count = Math.ceil(loop.total / segLen);
    const batched = batchGLTFByMaterial(gltf.scene, trackScale);
    const dummy = new THREE.Object3D();

    batched.children.forEach((child) => {
      if (!child.isMesh) return;
      const geo = child.geometry;
      geo.computeBoundingBox();
      const yOff = -geo.boundingBox.min.y;
      const inst = new THREE.InstancedMesh(geo, child.material, count);
      inst.name = 'RailwayTrackInst';
      for (let i = 0; i < count; i++) {
        const p = loop.sample(i * segLen + segLen * 0.5);
        dummy.position.set(p.x, RAIL_Y + yOff, p.z);
        dummy.rotation.set(0, p.heading, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      group.add(inst);
    });
  }, undefined, (err) => console.warn('[rail] track load failed:', err));

  // Load 2: Railway Station GLB -> cloned cleanly at all 4 named stations along the loop!
  loader.load('./models/train-station.glb', (gltf) => {
    const stationScale = 4.04; // ~18.5m W x 8.4m H x 17.4m L
    const template = batchGLTFByMaterial(gltf.scene, stationScale);
    const box = new THREE.Box3().setFromObject(template);
    const center = box.getCenter(new THREE.Vector3());
    const signGeo = new THREE.BoxGeometry(6.5, 0.7, 0.3);
    const signMat = new THREE.MeshBasicNodeMaterial({ color: 0xffd046 });

    for (const st of RAIL_STATIONS) {
      const holder = new THREE.Group();
      holder.name = `RailwayStation_${st.id}`;
      const mesh = template.clone(true);
      mesh.position.set(-center.x, -box.min.y - 0.15, -center.z);
      holder.add(mesh);

      const signBar = new THREE.Mesh(signGeo, signMat);
      signBar.position.set(0, 9.2, 8.5);
      holder.add(signBar);

      holder.position.set(st.x, RAIL_Y, st.z);
      holder.rotation.y = st.yaw || 0;
      group.add(holder);
    }
    console.info(`[rail] ${RAIL_STATIONS.length} named stations placed along loop`);
  }, undefined, (err) => console.warn('[rail] station load failed:', err));

  // Load 3 & 4: Train Engine + 3 Connected Carriages!
  const SCALE_TRAIN = 0.031; // 1.75m character ratio -> engine 3.52m tall, carriages 3.40m tall!
  Promise.all([
    loader.loadAsync('./models/train-engine.glb'),
    loader.loadAsync('./models/train-carriage.glb')
  ]).then(([engGltf, carGltf]) => {
    const engTemplate = batchGLTFByMaterial(engGltf.scene, SCALE_TRAIN);
    const carTemplate = batchGLTFByMaterial(carGltf.scene, SCALE_TRAIN);

    const engBox = new THREE.Box3().setFromObject(engTemplate);
    const engSize = engBox.getSize(new THREE.Vector3());
    const engOffsetY = -engBox.min.y;
    carLengths.engine = engSize.z;

    const carBox = new THREE.Box3().setFromObject(carTemplate);
    const carSize = carBox.getSize(new THREE.Vector3());
    const carOffsetY = -carBox.min.y;
    carLengths.carriage = carSize.z;

    const numCars = GFX.id === 'perf' ? 3 : 4; // Engine + 2 or 3 connected carriages!

    for (const train of trains) {
      let backDist = 0;
      for (let i = 0; i < numCars; i++) {
        const isEngine = i === 0;
        const model = (isEngine ? engTemplate : carTemplate).clone(true);
        const holder = new THREE.Group();
        model.position.y = isEngine ? engOffsetY : carOffsetY;
        // train-engine.glb bullet nose points along local -Z; rotate 180° so engine nose leads the +Z travel direction!
        if (isEngine) model.rotation.y = Math.PI;
        holder.add(model);

        // Bright warm headlight on engine nose
        if (isEngine) {
          const light = new THREE.Mesh(
            new THREE.SphereGeometry(0.28, 6, 6),
            new THREE.MeshBasicNodeMaterial({ color: 0xfff5c8 })
          );
          light.position.set(0, 1.45, carLengths.engine * 0.49);
          holder.add(light);
        }

        // Steel coupler bar connecting each carriage right behind the previous unit!
        let coupler = null;
        if (i > 0) {
          coupler = new THREE.Mesh(couplerGeo, couplerMat);
          coupler.position.set(0, 1.05, (isEngine ? carLengths.engine : carLengths.carriage) * 0.5 + GAP * 0.5);
          holder.add(coupler);
        }

        const len = isEngine ? carLengths.engine : carLengths.carriage;
        const offset = i === 0 ? 0 : backDist + GAP + len * 0.5;
        backDist = i === 0 ? len * 0.5 : offset + len * 0.5;

        group.add(holder);
        train.cars.push({ mesh: holder, offset, isEngine });
      }
    }
    console.info(`[rail] Connected train ready: 1 engine (${carLengths.engine.toFixed(1)}m) + ${numCars - 1} carriages (${carLengths.carriage.toFixed(1)}m)`);
  }).catch((err) => console.warn('[rail] train load failed:', err));

  // Exact arc-length stops for all 4 stations (ordered clockwise along the loop!)
  const legW = (ZS - CORNER_R) - (ZN + CORNER_R);
  const legArc = Math.PI * 0.5 * CORNER_R;
  const legN = (XE - CORNER_R) - (XW + CORNER_R);
  const legE = legW;
  const stationStopArcs = [
    (ZS - CORNER_R) - 315.0,                                                      // 0: Grand 38th St
    (ZS - CORNER_R) - (-1040.0),                                                  // 1: Central Park S
    legW + legArc + legN + legArc + (0.3 - (ZN + CORNER_R)),                      // 2: Midtown East
    legW + legArc + legN + legArc + legE + legArc + ((XE - CORNER_R) - 311.0)     // 3: Flatiron 23rd St
  ];
  RAIL_STATIONS.forEach((st, i) => { st.stopArc = stationStopArcs[i]; });

  // Helper: signed shortest forward distance along loop from sFrom to sTo
  const forwardDist = (sFrom, sTo) => ((sTo - sFrom) % loop.total + loop.total) % loop.total;
  const signedDist = (a, b) => ((((a - b) % loop.total) + loop.total * 1.5) % loop.total) - loop.total * 0.5;
  const easeInOut = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, t)));

  // Active 10-second slow top-side transit ride state
  const RIDE_DURATION = 10.0;
  let ride = null;
  let rideCallbacks = null;
  let nearbySpawnCooldown = 0;
  const _rideCamPos = new THREE.Vector3();
  const _rideCamLook = new THREE.Vector3();

  function positionTrainCars(train) {
    for (const car of train.cars) {
      const p = loop.sample(train.s - car.offset);
      car.mesh.position.set(p.x, RAIL_Y + 0.34, p.z);
      car.mesh.rotation.y = p.heading;
    }
  }

  function summonTrainForStation(stationIdOrIdx, leadDist = 118) {
    const idx = typeof stationIdOrIdx === 'number'
      ? stationIdOrIdx
      : RAIL_STATIONS.findIndex((st) => st.id === stationIdOrIdx);
    if (idx < 0 || !trains[0].cars.length) return;
    const stopS = stationStopArcs[idx];
    // Pick the farthest non-riding train so we never yank a train the player is watching depart!
    const candidates = trains.filter((t, i) => t.cars.length && (!ride || ride.trainIdx !== i));
    if (!candidates.length) return;
    candidates.sort((a, b) => Math.abs(signedDist(b.s, stopS)) - Math.abs(signedDist(a.s, stopS)));
    const train = candidates[0];
    // If any train is already stopped at or close upstream of this station, keep it!
    const existing = trains.find((t) => t.cars.length && Math.abs(signedDist(t.s, stopS)) < 160 && forwardDist(t.s, stopS) < 160);
    if (existing) return;
    train.s = (stopS - leadDist + loop.total) % loop.total;
    train.speed = 19;
    train.targetSpeed = 19;
    train.stopTimer = 0;
    train.lastStopIdx = -1;
    nearbySpawnCooldown = 10.0;
    positionTrainCars(train);
  }

  function getStationStatus(playerPos) {
    if (!playerPos || playerPos.y < RAIL_Y - 2.0) return null;
    let stIdx = -1;
    let bestD = 32;
    for (let i = 0; i < RAIL_STATIONS.length; i++) {
      const st = RAIL_STATIONS[i];
      const d = Math.hypot(playerPos.x - st.x, playerPos.z - st.z);
      if (d < bestD) { bestD = d; stIdx = i; }
    }
    if (stIdx < 0) return null;
    const stopS = stationStopArcs[stIdx];
    const fromStation = RAIL_STATIONS[stIdx];
    const toIdx = (stIdx + 1) % RAIL_STATIONS.length;
    const toStation = RAIL_STATIONS[toIdx];

    let nearestTrainIdx = -1;
    let nearestEta = Infinity;
    let boardable = false;

    for (let i = 0; i < trains.length; i++) {
      const t = trains[i];
      if (!t.cars.length) continue;
      const distAbs = Math.abs(signedDist(t.s, stopS));
      if (distAbs < 14 && (t.stopTimer > 0 || t.speed < 4.5)) {
        boardable = true;
        nearestTrainIdx = i;
        nearestEta = 0;
        break;
      }
      const fwd = forwardDist(t.s, stopS);
      if (fwd < nearestEta) {
        nearestEta = fwd;
        nearestTrainIdx = i;
      }
    }
    return {
      stationIdx: stIdx,
      fromStation,
      toIdx,
      toStation,
      boardable,
      trainIdx: nearestTrainIdx,
      etaSec: boardable ? 0 : Math.min(99, Math.max(1, Math.round(nearestEta / 19)))
    };
  }

  function boardTrain(playerPos, callbacks = {}) {
    if (ride) return false;
    const status = getStationStatus(playerPos);
    if (!status || !status.boardable || status.trainIdx < 0) return false;
    rideCallbacks = callbacks;
    ride = {
      active: true,
      trainIdx: status.trainIdx,
      fromIdx: status.stationIdx,
      toIdx: status.toIdx,
      fromStation: status.fromStation,
      toStation: status.toStation,
      fromS: stationStopArcs[status.stationIdx],
      toS: stationStopArcs[status.toIdx],
      t: 0,
      duration: callbacks.duration || RIDE_DURATION,
      fade: 0,
      switchedLeg: false
    };
    trains[ride.trainIdx].stopTimer = 0;
    trains[ride.trainIdx].lastStopIdx = -1;
    return true;
  }

  function finishRide() {
    if (!ride) return;
    const dest = ride.toStation;
    const destIdx = ride.toIdx;
    const train = trains[ride.trainIdx];
    const cb = rideCallbacks;
    train.s = stationStopArcs[destIdx];
    train.speed = 0;
    train.targetSpeed = 0;
    train.stopTimer = 7.0;
    train.lastStopIdx = destIdx;
    positionTrainCars(train);
    ride = null;
    rideCallbacks = null;
    if (cb?.onArrive) cb.onArrive(dest);
  }

  function skipRide() {
    if (ride) finishRide();
  }

  function getRideState() {
    if (!ride) return null;
    return {
      active: true,
      fromName: ride.fromStation.name,
      toName: ride.toStation.name,
      progress: Math.min(1, ride.t / ride.duration),
      remaining: Math.max(0, ride.duration - ride.t),
      fade: ride.fade
    };
  }

  function getRideCamera() {
    if (!ride) return null;
    const train = trains[ride.trainIdx];
    if (!train || !train.cars.length) return null;
    // Focus slightly behind the nose (center of engine + 2 carriages)
    const p = loop.sample(train.s - 18);
    // Exact side vector so train ALWAYS moves LEFT -> RIGHT on screen:
    //   look dir L = (Fz, 0, -Fx) -> camOffset = -L = (-Fz, +19, +Fx)
    const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    const sideDist = 34;
    const camH = 20;
    _rideCamLook.set(p.x, RAIL_Y + 2.3, p.z);
    _rideCamPos.set(p.x - fz * sideDist, RAIL_Y + camH, p.z + fx * sideDist);
    return { pos: _rideCamPos, look: _rideCamLook };
  }

  // Load 5: Station Elevators (Poly by Google elevator.glb) connecting street sidewalk <-> elevated PLATFORM_Y!
  const ELEV_DURATION = 3.2;
  const ELEV_GROUND_Y = 0.22;
  const elevators = [];
  let elevRide = null;
  let elevCallbacks = null;
  const _elevCamPos = new THREE.Vector3();
  const _elevCamLook = new THREE.Vector3();

  // Build visible steel guide shafts & connecting skybridges immediately at all 4 stations
  const shaftSteelMat = new THREE.MeshStandardNodeMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.78 });
  const shaftGlassMat = new THREE.MeshStandardNodeMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.16, roughness: 0.15, depthWrite: false });
  const bridgeMat = new THREE.MeshStandardNodeMaterial({ color: 0x475569, roughness: 0.78, metalness: 0.25 });
  const beaconMat = new THREE.MeshBasicNodeMaterial({ color: 0x38bdf8 });
  const railPostGeo = new THREE.BoxGeometry(0.18, PLATFORM_Y + 3.6, 0.18);
  const glassGeo = new THREE.BoxGeometry(2.35, PLATFORM_Y + 3.2, 2.35);
  const bridgeGeo = new THREE.BoxGeometry(2.5, 0.28, 5.4);
  const topCapGeo = new THREE.BoxGeometry(2.65, 0.28, 2.65);

  for (const st of RAIL_STATIONS) {
    const shaft = new THREE.Group();
    shaft.name = `StationElevator_${st.id}`;
    shaft.position.set(st.elevX, 0, st.elevZ);
    shaft.rotation.y = st.yaw;

    // 4 steel corner guide rails from street level up to station roof height
    for (const cx of [-1.22, 1.22]) {
      for (const cz of [-1.22, 1.22]) {
        const post = new THREE.Mesh(railPostGeo, shaftSteelMat);
        post.position.set(cx, (PLATFORM_Y + 3.6) * 0.5, cz);
        shaft.add(post);
      }
    }
    const glass = new THREE.Mesh(glassGeo, shaftGlassMat);
    glass.position.set(0, (PLATFORM_Y + 3.2) * 0.5, 0);
    shaft.add(glass);

    const topCap = new THREE.Mesh(topCapGeo, shaftSteelMat);
    topCap.position.set(0, PLATFORM_Y + 3.6, 0);
    shaft.add(topCap);

    // Glowing cyan ground beacon so players spot the street-level station elevator effortlessly!
    const beacon = new THREE.Mesh(topCapGeo, beaconMat);
    beacon.scale.set(1.02, 0.65, 1.02);
    beacon.position.set(0, 3.65, 0);
    shaft.add(beacon);

    // Connecting skybridge walkway straight from sidewalk elevator upper doorway onto the blue platform!
    const bridge = new THREE.Mesh(bridgeGeo, bridgeMat);
    bridge.position.set(0, PLATFORM_Y - 0.14, -st.platSide * 3.15);
    shaft.add(bridge);

    // Moving cab placeholder (filled once elevator.glb finishes loading)
    const cabHolder = new THREE.Group();
    cabHolder.position.set(0, ELEV_GROUND_Y, 0);
    shaft.add(cabHolder);

    group.add(shaft);
    elevators.push({ station: st, shaft, cab: cabHolder, cabY: ELEV_GROUND_Y });
  }

  loader.load('./models/elevator.glb', (gltf) => {
    const raw = gltf.scene;
    const box = new THREE.Box3().setFromObject(raw);
    const size = box.getSize(new THREE.Vector3());
    const scale = 3.4 / Math.max(size.y, 0.001);
    const template = batchGLTFByMaterial(raw, scale);
    const sbox = new THREE.Box3().setFromObject(template);
    const center = sbox.getCenter(new THREE.Vector3());
    template.position.set(-center.x, -sbox.min.y, -center.z);

    for (const el of elevators) {
      el.cab.add(template.clone(true));
    }
    console.info(`[rail] ${elevators.length} Poly by Google elevators placed at stations`);
  }, undefined, (err) => console.warn('[rail] elevator load failed:', err));

  function getElevatorStatus(playerPos) {
    if (!playerPos || ride || elevRide) return null;
    for (let i = 0; i < elevators.length; i++) {
      const el = elevators[i];
      const st = el.station;
      const dElev = Math.hypot(playerPos.x - st.elevX, playerPos.z - st.elevZ);
      const dSt = Math.hypot(playerPos.x - st.x, playerPos.z - st.z);
      if (playerPos.y < 5.0 && (dElev < 15 || dSt < 18)) {
        return { stationIdx: i, station: st, direction: 'up', label: 'RIDE UP' };
      }
      if (playerPos.y >= 8.0 && (dElev < 18 || dSt < 26)) {
        return { stationIdx: i, station: st, direction: 'down', label: 'RIDE DOWN' };
      }
    }
    return null;
  }

  function rideElevator(stationIdx, direction = 'up', callbacks = {}) {
    if (elevRide || ride) return false;
    const el = elevators[stationIdx];
    if (!el) return false;
    elevCallbacks = callbacks;
    const startY = direction === 'up' ? ELEV_GROUND_Y : PLATFORM_Y;
    const endY = direction === 'up' ? PLATFORM_Y : ELEV_GROUND_Y;
    el.cabY = startY;
    el.cab.position.y = startY;
    elevRide = {
      active: true,
      idx: stationIdx,
      station: el.station,
      direction,
      startY,
      endY,
      t: 0,
      duration: callbacks.duration || ELEV_DURATION
    };
    return true;
  }

  function finishElevatorRide() {
    if (!elevRide) return;
    const done = elevRide;
    const cb = elevCallbacks;
    const el = elevators[done.idx];
    if (el) {
      el.cabY = done.endY;
      el.cab.position.y = done.endY;
    }
    elevRide = null;
    elevCallbacks = null;
    if (done.direction === 'up') summonTrainForStation(done.idx, 118);
    if (cb?.onComplete) cb.onComplete(done.station, done.direction);
  }

  function getElevatorState() {
    if (!elevRide) return null;
    return {
      active: true,
      stationName: elevRide.station.name,
      direction: elevRide.direction,
      progress: Math.min(1, elevRide.t / elevRide.duration),
      remaining: Math.max(0, elevRide.duration - elevRide.t)
    };
  }

  function getElevatorCamera() {
    if (!elevRide) return null;
    const el = elevators[elevRide.idx];
    const st = el.station;
    const sin = Math.sin(st.yaw), cos = Math.cos(st.yaw);
    // Crisp SIDE camera positioned out along the open street side (local -X -> world (-cos, +sin)) so 0 buildings block the view!
    const sideDist = 14.5;
    const outSide = 5.5 * st.platSide; // slightly outside the shaft edge for full clear shaft + station framing!
    const cx = st.elevX - sideDist * cos + outSide * sin;
    const cz = st.elevZ + sideDist * sin + outSide * cos;
    const cy = el.cabY + 2.6;
    _elevCamLook.set(st.elevX, el.cabY + 1.5, st.elevZ);
    _elevCamPos.set(cx, Math.max(2.0, cy), cz);
    return { pos: _elevCamPos, look: _elevCamLook };
  }

  function update(dt, playerPos = null) {
    // 0. Active UP / DOWN station elevator side-camera animation!
    if (elevRide) {
      elevRide.t += dt;
      const u = Math.min(1, elevRide.t / elevRide.duration);
      const e = easeInOut(u);
      const el = elevators[elevRide.idx];
      if (el) {
        el.cabY = elevRide.startY + (elevRide.endY - elevRide.startY) * e;
        el.cab.position.y = el.cabY;
      }
      if (u >= 1) finishElevatorRide();
    }

    // 1. Active 10-second slow top-side transit ride animation!
    if (ride) {
      ride.t += dt;
      const t = ride.t;
      const train = trains[ride.trainIdx];
      // Depart slowly from start station (0..45%), soft dip mid-city (45..54%), arrive slowly into next station (54..100%)
      const d1 = ride.duration * 0.45;
      const dMid = ride.duration * 0.09;
      const d2 = Math.max(0.1, ride.duration - d1 - dMid);
      if (t < d1) {
        const u = t / d1;
        const dist = 108 * (u * u * (3 - 2 * u) * 0.45 + u * 0.55);
        train.s = (ride.fromS + dist) % loop.total;
        ride.fade = 0;
      } else if (t < d1 + dMid) {
        const u = (t - d1) / dMid;
        ride.fade = Math.sin(u * Math.PI);
        if (!ride.switchedLeg && u >= 0.5) {
          ride.switchedLeg = true;
          train.s = (ride.toS - 108 + loop.total) % loop.total;
        } else if (!ride.switchedLeg) {
          train.s = (ride.fromS + 108 + (t - d1) * 20) % loop.total;
        } else {
          train.s = (ride.toS - 108 + (t - (d1 + dMid * 0.5)) * 20 + loop.total) % loop.total;
        }
      } else {
        const u = Math.min(1, (t - (d1 + dMid)) / d2);
        const dist = 108 * (1 - easeInOut(u));
        train.s = (ride.toS - dist + loop.total) % loop.total;
        ride.fade = 0;
      }
      positionTrainCars(train);

      // Keep the other train moving gently on the loop
      const other = trains[ride.trainIdx === 0 ? 1 : 0];
      if (other?.cars.length) {
        other.s = (other.s + 16 * dt) % loop.total;
        positionTrainCars(other);
      }

      if (t >= ride.duration) finishRide();
      return;
    }

    // 2. Keep a real train arriving from the LEFT roughly every 10 seconds when player waits on a station platform!
    nearbySpawnCooldown = Math.max(0, nearbySpawnCooldown - dt);
    if (playerPos && playerPos.y >= RAIL_Y - 2.0 && nearbySpawnCooldown <= 0) {
      for (let k = 0; k < RAIL_STATIONS.length; k++) {
        const st = RAIL_STATIONS[k];
        if (Math.hypot(playerPos.x - st.x, playerPos.z - st.z) < 42) {
          const hasNear = trains.some((t) => t.cars.length && (Math.abs(signedDist(t.s, st.stopArc)) < 260 && forwardDist(t.s, st.stopArc) < 260 || (t.stopTimer > 0 && t.lastStopIdx === k)));
          if (!hasNear) summonTrainForStation(k, 185);
          break;
        }
      }
    }

    for (const train of trains) {
      if (!train.cars.length) continue;
      let minDist = Infinity;
      let nearestIdx = -1;
      for (let k = 0; k < stationStopArcs.length; k++) {
        const d = Math.abs(signedDist(train.s, stationStopArcs[k]));
        if (d < minDist) { minDist = d; nearestIdx = k; }
      }
      if (minDist < 6 && train.lastStopIdx !== nearestIdx) {
        train.lastStopIdx = nearestIdx;
        train.stopTimer = 7.0; // generous boarding window at every station!
      } else if (minDist > 48 && train.lastStopIdx === nearestIdx) {
        train.lastStopIdx = -1;
      }

      if (train.stopTimer > 0) {
        train.stopTimer -= dt;
        train.targetSpeed = 0;
      } else if (minDist < 55 && train.lastStopIdx !== nearestIdx) {
        train.targetSpeed = Math.max(6, (minDist / 55) * 19);
      } else {
        train.targetSpeed = 19;
      }

      train.speed += (train.targetSpeed - train.speed) * Math.min(1, dt * 1.8);
      train.s = (train.s + train.speed * dt) % loop.total;
      positionTrainCars(train);
    }
  }

  function startRideFromStation(stationIdx = 3, callbacks = {}) {
    if (ride) finishRide();
    const stIdx = ((stationIdx % RAIL_STATIONS.length) + RAIL_STATIONS.length) % RAIL_STATIONS.length;
    const toIdx = (stIdx + 1) % RAIL_STATIONS.length;
    const train = trains[0];
    if (!train || !train.cars.length) return false;
    rideCallbacks = callbacks;
    ride = {
      active: true,
      trainIdx: 0,
      fromIdx: stIdx,
      toIdx,
      fromStation: RAIL_STATIONS[stIdx],
      toStation: RAIL_STATIONS[toIdx],
      fromS: stationStopArcs[stIdx],
      toS: stationStopArcs[toIdx],
      t: 0,
      duration: callbacks.duration || RIDE_DURATION,
      fade: 0,
      switchedLeg: false
    };
    train.s = stationStopArcs[stIdx];
    train.stopTimer = 0;
    train.lastStopIdx = -1;
    positionTrainCars(train);
    return true;
  }

  function skipElevator() {
    if (!elevRide) return;
    finishElevatorRide();
  }

  return {
    group, update, stationPos: STATION_POS, stations: RAIL_STATIONS, railY: RAIL_Y, platformY: PLATFORM_Y, loopLength: loop.total,
    summonTrainForStation, getStationStatus, boardTrain, startRideFromStation, skipRide, getRideState, getRideCamera,
    getElevatorStatus, rideElevator, skipElevator, getElevatorState, getElevatorCamera,
    getTrainPositions: () => trains.filter((t) => t.cars.length > 0).map((t) => {
      const p = loop.sample(t.s);
      return { x: p.x, z: p.z };
    }),
    loopBounds: { xw: XW, xe: XE, zn: ZN, zs: ZS }
  };
}

