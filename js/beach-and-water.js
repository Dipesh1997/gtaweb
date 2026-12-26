// East River Beach Island, Poly by Google Beach Assets, Animated Seagulls, Beach Life & AI Boats!
// Placed dead center in wide-open East River water (z=1400, 1,252m wide, >2km from all bridges & piers!)
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ISLAND_BOUNDS } from './city-config.js';
import { GFX } from './device-profile.js';
import { PersonCrowd, PersonRig } from './pedestrians.js';

export const WATER_Y = ISLAND_BOUNDS.waterLevel; // -2.2
export const BEACH_CENTER = { x: 1960, z: 1400 };
export const BEACH_RADIUS = 58; // walkable sandy beach island radius
export const BEACH_SPAWN = { x: 1930, z: 1402, heading: Math.PI * 0.42 }; // on sunny sand facing chairs, umbrellas, palms, seagulls & far island!

// Visible scenic Far Island across open East River channel (~152m shore-to-shore from Beach Island — reachable by swim or boat!)
export const FAR_ISLAND_CENTER = { x: 2210, z: 1400 };
export const FAR_ISLAND_RADIUS = 40;
export const FAR_ISLAND_SPAWN = { x: 2184, z: 1400, heading: Math.PI * 0.5 };

// Smooth walkable sandy elevation for BOTH Beach Island and Far Island (returns -Infinity outside so player swims cleanly!)
export function getBeachGroundHeight(x, z) {
  const dx = x - BEACH_CENTER.x;
  const dz = z - BEACH_CENTER.z;
  // Solid timber pier deck stretching west from shore out toward the jetboats!
  if (dx >= -BEACH_RADIUS - 10 && dx <= -BEACH_RADIUS + 18 && Math.abs(dz) <= 2.35) {
    return WATER_Y + 0.85;
  }
  const d = Math.hypot(dx, dz);
  if (d < BEACH_RADIUS) {
    const t = d / BEACH_RADIUS;
    if (t < 0.55) return WATER_Y + 2.35;
    const s = (t - 0.55) / 0.45;
    return WATER_Y + 2.35 * (1 - s * s * (3 - 2 * s));
  }
  // Far Island walkable sandy dome across the turquoise channel!
  const fd = Math.hypot(x - FAR_ISLAND_CENTER.x, z - FAR_ISLAND_CENTER.z);
  if (fd < FAR_ISLAND_RADIUS) {
    const t = fd / FAR_ISLAND_RADIUS;
    if (t < 0.52) return WATER_Y + 2.6;
    const s = (t - 0.52) / 0.48;
    return WATER_Y + 2.6 * (1 - s * s * (3 - 2 * s));
  }
  return -Infinity;
}

function normalizeGLB(root, targetSize, rotY = 0, centerYBottom = true) {
  root.rotation.y = rotY;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.z, 0.0001);
  const scale = targetSize / maxDim;
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  const sbox = new THREE.Box3().setFromObject(root);
  const c = sbox.getCenter(new THREE.Vector3());
  const holder = new THREE.Group();
  root.position.set(-c.x, centerYBottom ? -sbox.min.y : -c.y, -c.z);
  holder.add(root);
  return holder;
}

export function createBeachAndWaterSystem(scene) {
  const group = new THREE.Group();
  group.name = 'EastRiverBeachIsland';
  scene.add(group);

  const loader = new GLTFLoader();

  // 1. Walkable sunny sandy beach dome (guaranteed solid match with getBeachGroundHeight!)
  const sandGeo = new THREE.CylinderGeometry(BEACH_RADIUS * 0.56, BEACH_RADIUS * 1.04, 2.8, 36, 1);
  const sandMat = new THREE.MeshStandardNodeMaterial({ color: 0xe6c788, roughness: 0.96, metalness: 0.0 });
  const sandMesh = new THREE.Mesh(sandGeo, sandMat);
  sandMesh.position.set(BEACH_CENTER.x, WATER_Y + 0.95, BEACH_CENTER.z);
  sandMesh.receiveShadow = true;
  group.add(sandMesh);

  // Subtle turquoise shallow-water ring hugging the shoreline for gorgeous tropical contrast!
  const shoalGeo = new THREE.RingGeometry(BEACH_RADIUS * 0.92, BEACH_RADIUS * 1.55, 42);
  shoalGeo.rotateX(-Math.PI * 0.5);
  const shoalMat = new THREE.MeshBasicNodeMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.28,
    depthWrite: false
  });
  const shoalMesh = new THREE.Mesh(shoalGeo, shoalMat);
  shoalMesh.position.set(BEACH_CENTER.x, WATER_Y + 0.06, BEACH_CENTER.z);
  group.add(shoalMesh);

  // White surf foam collar right at water's edge
  const foamGeo = new THREE.RingGeometry(BEACH_RADIUS * 0.96, BEACH_RADIUS * 1.06, 42);
  foamGeo.rotateX(-Math.PI * 0.5);
  const foamMat = new THREE.MeshBasicNodeMaterial({
    color: 0xf0f9ff,
    transparent: true,
    opacity: 0.55,
    depthWrite: false
  });
  const foamMesh = new THREE.Mesh(foamGeo, foamMat);
  foamMesh.position.set(BEACH_CENTER.x, WATER_Y + 0.09, BEACH_CENTER.z);
  group.add(foamMesh);

  // Simple timber beach pier stretching west out into the East River toward the parked Jetboats!
  const pierMat = new THREE.MeshStandardNodeMaterial({ color: 0x8d6346, roughness: 0.88 });
  const pierDeck = new THREE.Mesh(new THREE.BoxGeometry(28, 0.35, 4.6), pierMat);
  pierDeck.position.set(BEACH_CENTER.x - BEACH_RADIUS + 4, WATER_Y + 0.67, BEACH_CENTER.z);
  group.add(pierDeck);
  const postGeo = new THREE.CylinderGeometry(0.18, 0.22, 2.2, 6);
  for (let i = 0; i < 4; i++) {
    const px = BEACH_CENTER.x - BEACH_RADIUS - 8 + i * 8;
    for (const sz of [-2.0, 2.0]) {
      const post = new THREE.Mesh(postGeo, pierMat);
      post.position.set(px, WATER_Y + 0.1, BEACH_CENTER.z + sz);
      group.add(post);
    }
  }

  // Helper to place prop right on the sandy beach surface
  const placeOnSand = (obj, lx, lz, rotY = 0, sink = 0.05) => {
    const wx = BEACH_CENTER.x + lx, wz = BEACH_CENTER.z + lz;
    const gy = getBeachGroundHeight(wx, wz);
    obj.position.set(wx, (gy > WATER_Y ? gy : WATER_Y + 0.15) - sink, wz);
    obj.rotation.y = rotY;
    group.add(obj);
  };
  const placeOnFarIsland = (obj, lx, lz, rotY = 0, sink = 0.05) => {
    const wx = FAR_ISLAND_CENTER.x + lx, wz = FAR_ISLAND_CENTER.z + lz;
    const gy = getBeachGroundHeight(wx, wz);
    obj.position.set(wx, (gy > WATER_Y ? gy : WATER_Y + 0.15) - sink, wz);
    obj.rotation.y = rotY;
    group.add(obj);
  };

  // 1b. Scenic Far Island across the turquoise East River channel (~152m from Beach Island shore!)
  const farSandMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(FAR_ISLAND_RADIUS * 0.54, FAR_ISLAND_RADIUS * 1.05, 3.1, 28, 1),
    sandMat
  );
  farSandMesh.position.set(FAR_ISLAND_CENTER.x, WATER_Y + 1.08, FAR_ISLAND_CENTER.z);
  farSandMesh.receiveShadow = true;
  group.add(farSandMesh);

  const farShoal = new THREE.Mesh(
    new THREE.RingGeometry(FAR_ISLAND_RADIUS * 0.92, FAR_ISLAND_RADIUS * 1.65, 32).rotateX(-Math.PI * 0.5),
    shoalMat
  );
  farShoal.position.set(FAR_ISLAND_CENTER.x, WATER_Y + 0.06, FAR_ISLAND_CENTER.z);
  group.add(farShoal);

  const farFoam = new THREE.Mesh(
    new THREE.RingGeometry(FAR_ISLAND_RADIUS * 0.95, FAR_ISLAND_RADIUS * 1.08, 32).rotateX(-Math.PI * 0.5),
    foamMat
  );
  farFoam.position.set(FAR_ISLAND_CENTER.x, WATER_Y + 0.09, FAR_ISLAND_CENTER.z);
  group.add(farFoam);

  // Floating channel guide buoys leading from Beach Island east shore straight to Far Island (swim or boat!)
  const buoyWhite = new THREE.MeshStandardNodeMaterial({ color: 0xf8fafc, roughness: 0.6 });
  const buoyOrange = new THREE.MeshBasicNodeMaterial({ color: 0xff6b2b });
  const buoyBaseGeo = new THREE.CylinderGeometry(0.65, 0.78, 1.35, 10);
  const buoyTopGeo = new THREE.SphereGeometry(0.5, 10, 8);
  const channelBuoys = [];
  [2054, 2096, 2138].forEach((bx, idx) => {
    const b = new THREE.Group();
    const base = new THREE.Mesh(buoyBaseGeo, buoyWhite);
    base.position.y = 0.2;
    const top = new THREE.Mesh(buoyTopGeo, buoyOrange);
    top.position.y = 1.05;
    b.add(base, top);
    b.position.set(bx, WATER_Y, 1400 + (idx % 2 === 0 ? -2.5 : 2.5));
    group.add(b);
    channelBuoys.push({ mesh: b, phase: idx * 1.4 });
  });

  // 2. Load requested Poly by Google "Island" backdrop onto Far Island so it stands out across the water!
  loader.load('./models/beach-island.glb', (gltf) => {
    const island = normalizeGLB(gltf.scene, 72, 0.4, true);
    placeOnFarIsland(island, 4, -2, 0.4, 2.2);
    console.info('[beach] Far Island GLB placed');
  }, undefined, (e) => console.warn('[beach] island fail:', e));

  // 3. Load requested Poly by Google "Beach scene" cove accent (south-east shore)
  loader.load('./models/beach-scene.glb', (gltf) => {
    const sceneProp = normalizeGLB(gltf.scene, 56, 1.2, true);
    placeOnSand(sceneProp, 16, 36, 1.2, 0.6);
    console.info('[beach] Beach scene GLB placed');
  }, undefined, (e) => console.warn('[beach] beach-scene fail:', e));

  // 4. Load requested S. Paul Michael "Orange Chaise Lounge Chair" (8 chairs lined along waterfront!)
  const chairSpots = [
    [-26, -12], [-26, -6], [-26, 10], [-26, 16],
    [-16, -20], [-16, -14], [-16, 20], [-16, 26]
  ];
  const destructibleProps = []; // chairs, umbrellas, perched gulls
  loader.load('./models/beach-chair.glb', (gltf) => {
    const template = normalizeGLB(gltf.scene, 2.05, Math.PI * 0.5, true);
    chairSpots.forEach(([lx, lz], i) => {
      const c = template.clone(true);
      placeOnSand(c, lx, lz, -Math.PI * 0.5 + (i % 2 === 0 ? 0.08 : -0.06), 0.02);
      destructibleProps.push({ kind: 'prop', name: 'CHAIR', mesh: c, x: c.position.x, y: c.position.y + 0.4, z: c.position.z, baseY: c.position.y, baseRotX: 0, baseRotZ: 0, radius: 1.5, alive: true, falling: 0 });
    });
    // 2 lounge chairs on Far Island too!
    [[-16, -6], [-16, 6]].forEach(([lx, lz], i) => {
      const c = template.clone(true);
      placeOnFarIsland(c, lx, lz, -Math.PI * 0.5 + i * 0.12, 0.02);
      destructibleProps.push({ kind: 'prop', name: 'CHAIR', mesh: c, x: c.position.x, y: c.position.y + 0.4, z: c.position.z, baseY: c.position.y, baseRotX: 0, baseRotZ: 0, radius: 1.5, alive: true, falling: 0 });
    });
    console.info('[beach] 10 Orange Chaise Lounge Chairs placed (8 Beach + 2 Far Island)');
  }, undefined, (e) => console.warn('[beach] chair fail:', e));

  // 5. Load Poly by Google "Beach umbrella" (5 colorful umbrellas shading the lounge chairs!)
  const umbrellaSpots = [[-26, -9], [-26, 13], [-16, -17], [-16, 23], [-6, 4]];
  loader.load('./models/beach-umbrella.glb', (gltf) => {
    const template = normalizeGLB(gltf.scene, 3.2, 0, true);
    umbrellaSpots.forEach(([lx, lz], i) => {
      const u = template.clone(true);
      placeOnSand(u, lx, lz, i * 1.1, 0.08);
      destructibleProps.push({ kind: 'prop', name: 'UMBRELLA', mesh: u, x: u.position.x, y: u.position.y + 1.4, z: u.position.z, baseY: u.position.y, baseRotX: 0, baseRotZ: 0, radius: 1.8, alive: true, falling: 0 });
    });
    const farUmb = template.clone(true);
    placeOnFarIsland(farUmb, -16, 0, 0.5, 0.08);
    destructibleProps.push({ kind: 'prop', name: 'UMBRELLA', mesh: farUmb, x: farUmb.position.x, y: farUmb.position.y + 1.4, z: farUmb.position.z, baseY: farUmb.position.y, baseRotX: 0, baseRotZ: 0, radius: 1.8, alive: true, falling: 0 });
    console.info('[beach] 6 Beach umbrellas placed (5 Beach + 1 Far Island)');
  }, undefined, (e) => console.warn('[beach] umbrella fail:', e));

  // 6. Load Poly by Google "Palm tree" (7 swaying tropical palms — destroyable/topplable!)
  const palmSpots = [
    [-4, -22], [10, -24], [24, -8], [18, 16], [4, 24], [-10, 28], [-12, -28]
  ];
  const palms = [];
  loader.load('./models/palm-tree.glb', (gltf) => {
    const template = normalizeGLB(gltf.scene, 8.8, 0, true);
    palmSpots.forEach(([lx, lz], i) => {
      const p = template.clone(true);
      const s = 0.85 + (i % 3) * 0.18;
      p.scale.setScalar(s);
      placeOnSand(p, lx, lz, i * 0.9, 0.25);
      palms.push({ kind: 'palm', name: 'PALM TREE', mesh: p, x: p.position.x, y: p.position.y + 3.0, z: p.position.z, radius: 2.2, phase: i * 1.3, alive: true, fallProgress: 0, fallDir: i * 1.1 });
    });
    // 4 tall landmark palms on Far Island so it reads clearly right across the East River!
    [[-10, -14], [12, -16], [14, 14], [-8, 16]].forEach(([lx, lz], i) => {
      const p = template.clone(true);
      p.scale.setScalar(1.05 + (i % 2) * 0.22);
      placeOnFarIsland(p, lx, lz, i * 1.4, 0.25);
      palms.push({ kind: 'palm', name: 'PALM TREE', mesh: p, x: p.position.x, y: p.position.y + 3.0, z: p.position.z, radius: 2.2, phase: (i + 7) * 1.3, alive: true, fallProgress: 0, fallDir: i * 1.1 });
    });
    console.info('[beach] 11 Palm trees placed (7 Beach + 4 Far Island)');
  }, undefined, (e) => console.warn('[beach] palm fail:', e));

  // 7. Load Poly by Google "Seagull" (animated flock + perched — all destroyable!)
  const flyingGulls = [];
  loader.load('./models/seagull.glb', (gltf) => {
    const template = normalizeGLB(gltf.scene, 1.05, Math.PI * 0.5, false);
    const numFly = GFX.id === 'perf' ? 6 : 8;
    for (let i = 0; i < numFly; i++) {
      const g = template.clone(true);
      group.add(g);
      flyingGulls.push({
        kind: 'seagull', name: 'SEAGULL',
        mesh: g,
        angle: (i / numFly) * Math.PI * 2,
        radius: 26 + (i % 3) * 14,
        alt: WATER_Y + 12 + (i % 4) * 3.5,
        speed: 0.26 + (i % 3) * 0.08,
        phase: i * 1.1,
        cx: BEACH_CENTER.x, cz: BEACH_CENTER.z,
        x: BEACH_CENTER.x, y: WATER_Y + 12, z: BEACH_CENTER.z,
        hitRadius: 2.4,
        alive: true, falling: false, vy: 0
      });
    }
    // 4 extra gulls circling the distant Far Island!
    const numFar = GFX.id === 'perf' ? 3 : 4;
    for (let i = 0; i < numFar; i++) {
      const g = template.clone(true);
      group.add(g);
      flyingGulls.push({
        kind: 'seagull', name: 'SEAGULL',
        mesh: g,
        angle: (i / numFar) * Math.PI * 2,
        radius: 22 + (i % 2) * 12,
        alt: WATER_Y + 13 + (i % 3) * 3.0,
        speed: -0.28 - (i % 2) * 0.07,
        phase: (i + 10) * 1.2,
        cx: FAR_ISLAND_CENTER.x, cz: FAR_ISLAND_CENTER.z,
        x: FAR_ISLAND_CENTER.x, y: WATER_Y + 13, z: FAR_ISLAND_CENTER.z,
        hitRadius: 2.4,
        alive: true, falling: false, vy: 0
      });
    }
    // 3 perched seagulls right near the pier and lounge chairs!
    [[-34, 8], [-22, 2], [-38, -5]].forEach(([lx, lz], i) => {
      const g = template.clone(true);
      placeOnSand(g, lx, lz, i * 1.8, -0.35);
      destructibleProps.push({ kind: 'seagull', name: 'SEAGULL', mesh: g, x: g.position.x, y: g.position.y + 0.3, z: g.position.z, baseY: g.position.y, baseRotX: 0, baseRotZ: 0, radius: 1.5, alive: true, falling: 0 });
    });
    console.info('[beach] Seagull flock placed');
  }, undefined, (e) => console.warn('[beach] seagull fail:', e));

  // 8. Real Skinned/Animated Beach NPCs (PersonCrowd + PersonRig — zero cylinders, killable with cars/guns!)
  const beachNpcSpecs = [
    { lx: -24, lz: -8, seed: 3.1, scale: 1.0, girth: 0.96, hair: 0.2, moveAmp: 5.5, speed: 0.34, phase: 0.0 },
    { lx: -18, lz: 6, seed: 14.7, scale: 0.97, girth: 0.94, hair: 0.85, moveAmp: 4.5, speed: 0.28, phase: 1.4 },
    { lx: -30, lz: 12, seed: 27.3, scale: 1.02, girth: 1.04, hair: 0.4, moveAmp: 6.0, speed: 0.31, phase: 2.6 },
    { lx: -14, lz: -12, seed: 41.9, scale: 0.95, girth: 0.92, hair: 0.95, moveAmp: 0, speed: 0, phase: 3.8 },
    { lx: -22, lz: 18, seed: 55.2, scale: 1.01, girth: 1.0, hair: 0.15, moveAmp: 4.0, speed: 0.26, phase: 5.1 }
  ];
  const beachCrowd = new PersonCrowd(beachNpcSpecs.length, { farDistance: 280 });
  beachCrowd.meshes.forEach((m) => {
    m.frustumCulled = false; // bones live in world space at (1960, 0, 1400)
    group.add(m);
  });
  const beachGroundFn = (_ctx, x, z) => {
    const gy = getBeachGroundHeight(x, z);
    return gy > WATER_Y ? gy : WATER_Y + 0.15;
  };
  const beachNpcs = beachNpcSpecs.map((sp) => {
    const wx = BEACH_CENTER.x + sp.lx;
    const wz = BEACH_CENTER.z + sp.lz;
    const gy = beachGroundFn(null, wx, wz);
    const rig = new PersonRig({ seed: sp.seed, scale: sp.scale, girth: sp.girth, hair: sp.hair });
    rig.reset?.(wx, wz, sp.phase, beachGroundFn, null);
    return {
      kind: 'npc', name: 'BEACH NPC',
      rig, baseX: wx, baseZ: wz, x: wx, y: gy, z: wz, yaw: sp.phase,
      moveAmp: sp.moveAmp, speed: sp.speed, phase: sp.phase,
      alive: true, radius: 1.4
    };
  });

  // 9. Live AI Boats & Jetboats cruising around the Beach Island (destroyable with guns/blasts/ramming!)
  const aiBoats = [];
  const wakeGeo = new THREE.RingGeometry(1.4, 3.2, 14);
  wakeGeo.rotateX(-Math.PI * 0.5);
  const wakeMat = new THREE.MeshBasicNodeMaterial({ color: 0xf0f9ff, transparent: true, opacity: 0.5, depthWrite: false });
  const loadAiBoat = (url, size, rotY, radius, speed, startAngle, label) => {
    loader.load(url, (gltf) => {
      const b = normalizeGLB(gltf.scene, size, rotY, true);
      const wake = new THREE.Mesh(wakeGeo, wakeMat);
      wake.position.set(0, 0.14, -size * 0.45);
      b.add(wake);
      group.add(b);
      aiBoats.push({
        kind: 'boat', name: label,
        mesh: b, radius, speed, angle: startAngle, phase: startAngle,
        x: BEACH_CENTER.x + Math.cos(startAngle) * radius,
        y: WATER_Y,
        z: BEACH_CENTER.z + Math.sin(startAngle) * radius,
        hitRadius: size * 0.55,
        hp: 100, alive: true, sinking: false, sinkT: 0
      });
    }, undefined, (e) => console.warn('[beach] ai boat fail:', e));
  };
  loadAiBoat('./models/yacht.glb', 11.0, -Math.PI * 0.5, 118, 0.13, 0.2, 'SPEED YACHT');
  loadAiBoat('./models/boat.glb', 7.8, Math.PI, 92, -0.17, 2.4, 'SPEED BOAT');

  // Simple lightweight burst pool for feathers, wood splinters, debris & boat explosions!
  const burstGeo = new THREE.BoxGeometry(0.45, 0.45, 0.45);
  const bursts = [];
  for (let i = 0; i < 18; i++) {
    const m = new THREE.Mesh(burstGeo, new THREE.MeshBasicNodeMaterial({ color: 0xffffff }));
    m.visible = false;
    group.add(m);
    bursts.push({ mesh: m, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.8 });
  }
  let burstIdx = 0;
  function spawnBurst(x, y, z, color, count = 4, speed = 7) {
    for (let i = 0; i < count; i++) {
      const b = bursts[burstIdx++ % bursts.length];
      b.mesh.material.color.setHex(color);
      b.mesh.position.set(x, y, z);
      b.mesh.visible = true;
      b.mesh.scale.setScalar(0.6 + Math.random() * 0.9);
      b.vx = (Math.random() - 0.5) * speed * 2;
      b.vy = 2.5 + Math.random() * speed;
      b.vz = (Math.random() - 0.5) * speed * 2;
      b.life = 0;
      b.maxLife = 0.65 + Math.random() * 0.45;
    }
  }

  let onDestroyCallback = null;
  function setDestroyCallback(fn) { onDestroyCallback = fn; }

  function killTarget(item, impactPos = null) {
    if (!item.alive) return false;
    item.alive = false;
    const px = impactPos?.x ?? item.x;
    const py = impactPos?.y ?? item.y;
    const pz = impactPos?.z ?? item.z;
    if (item.kind === 'npc') {
      spawnBurst(px, py + 1.0, pz, 0xef4444, 5, 6);
    } else if (item.kind === 'seagull') {
      item.falling = true;
      item.vy = -4.0;
      spawnBurst(px, py, pz, 0xf8fafc, 6, 7);
    } else if (item.kind === 'palm') {
      item.fallProgress = 0.001;
      spawnBurst(px, py + 1.5, pz, 0x4ade80, 6, 8);
    } else if (item.kind === 'boat') {
      item.sinking = true;
      item.sinkT = 0;
      spawnBurst(px, WATER_Y + 1.8, pz, 0xff6a1a, 10, 12);
    } else {
      item.falling = 0.001;
      spawnBurst(px, py + 0.5, pz, 0xf59e0b, 4, 7);
    }
    if (onDestroyCallback) onDestroyCallback(item, { x: px, y: py, z: pz });
    return true;
  }

  function damageNear(pt, radius, dmg = 100) {
    let hits = 0;
    const checkList = (list, rKey = 'radius') => {
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        if (!it.alive) continue;
        const d = Math.hypot(it.x - pt.x, it.z - pt.z);
        const dy = Math.abs((it.y ?? WATER_Y) - pt.y);
        if (d <= radius + (it[rKey] || 1.8) && dy <= radius + 8) {
          if (it.kind === 'boat' && it.hp > dmg) {
            it.hp -= dmg;
            spawnBurst(it.x, WATER_Y + 1.2, it.z, 0xffa500, 4, 6);
          } else {
            if (killTarget(it, { x: it.x, y: it.y, z: it.z })) hits++;
          }
        }
      }
    };
    checkList(beachNpcs);
    checkList(palms);
    checkList(destructibleProps);
    checkList(flyingGulls, 'hitRadius');
    checkList(aiBoats, 'hitRadius');
    return hits;
  }

  // Exact ray-sphere hit test so Repulsor / Shotgun / Unibeam shoot seagulls, boats, palms, chairs & beach NPCs!
  function damageRay(origin, dir, maxDist = 200, dmg = 100) {
    let best = null;
    let bestT = maxDist;
    const testList = (list, rKey = 'radius') => {
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        if (!it.alive) continue;
        const ox = it.x - origin.x;
        const oy = (it.y + (it.kind === 'npc' ? 0.9 : 0.3)) - origin.y;
        const oz = it.z - origin.z;
        const proj = ox * dir.x + oy * dir.y + oz * dir.z;
        if (proj < 0 || proj > bestT) continue;
        const dSq = ox * ox + oy * oy + oz * oz - proj * proj;
        const r = (it[rKey] || 1.8) + 0.9;
        if (dSq <= r * r) {
          bestT = proj;
          best = it;
        }
      }
    };
    testList(beachNpcs);
    testList(flyingGulls, 'hitRadius');
    testList(palms);
    testList(destructibleProps);
    testList(aiBoats, 'hitRadius');
    if (!best) return null;
    const hitPt = new THREE.Vector3(origin.x + dir.x * bestT, origin.y + dir.y * bestT, origin.z + dir.z * bestT);
    if (best.kind === 'boat' && best.hp > dmg) {
      best.hp -= dmg;
      spawnBurst(hitPt.x, hitPt.y, hitPt.z, 0xffa500, 4, 6);
    } else {
      killTarget(best, hitPt);
    }
    return { target: best, point: hitPt };
  }

  function resetAll() {
    beachNpcs.forEach((n) => {
      n.alive = true;
      n.x = n.baseX; n.z = n.baseZ;
      n.rig.reset?.(n.x, n.z, n.phase, beachGroundFn, null);
    });
    palms.forEach((p) => { p.alive = true; p.fallProgress = 0; p.mesh.visible = true; p.mesh.rotation.x = 0; p.mesh.rotation.z = 0; });
    destructibleProps.forEach((p) => { p.alive = true; p.falling = 0; p.mesh.visible = true; p.mesh.position.y = p.baseY; p.mesh.rotation.x = 0; p.mesh.rotation.z = 0; });
    flyingGulls.forEach((g) => { g.alive = true; g.falling = false; g.vy = 0; g.mesh.visible = true; });
    aiBoats.forEach((b) => { b.alive = true; b.sinking = false; b.sinkT = 0; b.hp = 100; b.mesh.visible = true; b.mesh.rotation.x = 0; });
  }

  // 10. Player swimming ripple ring pool (expands around swimmer in the water!)
  const swimRingGeo = new THREE.RingGeometry(0.45, 0.72, 16);
  swimRingGeo.rotateX(-Math.PI * 0.5);
  const swimRings = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(swimRingGeo, new THREE.MeshBasicNodeMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0, depthWrite: false }));
    m.visible = false;
    group.add(m);
    swimRings.push({ mesh: m, life: 0, maxLife: 1.4 });
  }
  let ringIdx = 0;
  let ringTimer = 0;

  // Also spawn crisp white boat wake rings behind player when driving a water vehicle!
  function update(dt, elapsed, playerEnt, activeMode) {
    // Gentle tropical surf pulse & bobbing channel buoys
    foamMat.opacity = 0.42 + Math.sin(elapsed * 2.1) * 0.16;
    for (let i = 0; i < channelBuoys.length; i++) {
      const cb = channelBuoys[i];
      cb.mesh.position.y = WATER_Y + Math.sin(elapsed * 2.4 + cb.phase) * 0.16;
      cb.mesh.rotation.z = Math.sin(elapsed * 1.7 + cb.phase) * 0.09;
    }

    // Gentle palm breeze sway & topple physics
    for (let i = 0; i < palms.length; i++) {
      const p = palms[i];
      if (p.alive) {
        p.mesh.rotation.z = Math.sin(elapsed * 1.3 + p.phase) * 0.032;
      } else if (p.fallProgress > 0 && p.fallProgress < 1) {
        p.fallProgress = Math.min(1, p.fallProgress + dt * 1.45);
        const e = p.fallProgress * p.fallProgress;
        p.mesh.rotation.z = e * (Math.PI * 0.47);
      }
    }

    // Props & perched gulls tumble away when hit
    for (let i = 0; i < destructibleProps.length; i++) {
      const pr = destructibleProps[i];
      if (!pr.alive && pr.falling > 0) {
        pr.falling += dt;
        pr.mesh.rotation.z += dt * 4.5;
        pr.mesh.rotation.x += dt * 2.2;
        pr.mesh.position.y = pr.baseY + Math.sin(Math.min(1, pr.falling * 2) * Math.PI) * 1.6 - pr.falling * 2.4;
        if (pr.falling > 1.2) { pr.mesh.visible = false; pr.falling = 0; }
      }
    }

    // Animated circling seagulls (banking & bobbing smoothly, tumbling down when shot!)
    for (let i = 0; i < flyingGulls.length; i++) {
      const g = flyingGulls[i];
      if (g.alive) {
        g.angle += g.speed * dt;
        const x = (g.cx ?? BEACH_CENTER.x) + Math.cos(g.angle) * g.radius;
        const z = (g.cz ?? BEACH_CENTER.z) + Math.sin(g.angle) * g.radius;
        const y = g.alt + Math.sin(elapsed * 2.2 + g.phase) * 1.2;
        const h = Math.atan2(-Math.sin(g.angle), Math.cos(g.angle));
        g.x = x; g.y = y; g.z = z;
        g.mesh.position.set(x, y, z);
        g.mesh.rotation.set(Math.sin(elapsed * 5.0 + g.phase) * 0.08, h, -0.22);
      } else if (g.falling) {
        g.vy -= 14 * dt;
        g.mesh.position.y += g.vy * dt;
        g.mesh.rotation.z += dt * 7;
        g.mesh.rotation.x += dt * 5;
        if (g.mesh.position.y < WATER_Y - 1.5) {
          g.mesh.visible = false;
          g.falling = false;
        }
      }
    }

    // Real skinned/animated Beach NPCs strolling smoothly across the sunny sand!
    beachCrowd.begin();
    for (let i = 0; i < beachNpcs.length; i++) {
      const n = beachNpcs[i];
      if (!n.alive) continue;
      if (n.moveAmp > 0) {
        const off = Math.sin(elapsed * n.speed + n.phase) * n.moveAmp;
        const dir = Math.cos(elapsed * n.speed + n.phase) >= 0 ? 0 : Math.PI;
        n.x = n.baseX + Math.sin(n.phase) * off * 0.3;
        n.z = n.baseZ + off;
        n.yaw = dir;
      }
      n.y = beachGroundFn(null, n.x, n.z);
      n.rig.update(dt, n.x, n.z, n.yaw, beachGroundFn, null, 0);
      beachCrowd.add(n.rig, i);
    }
    beachCrowd.end();

    // Live AI Jetboats/Boats cruising smoothly around Beach Island (sink when destroyed!)
    for (let i = 0; i < aiBoats.length; i++) {
      const b = aiBoats[i];
      if (b.alive) {
        b.angle += b.speed * dt;
        const x = BEACH_CENTER.x + Math.cos(b.angle) * b.radius;
        const z = BEACH_CENTER.z + Math.sin(b.angle) * b.radius;
        const dir = b.speed >= 0 ? 1 : -1;
        const h = Math.atan2(-Math.sin(b.angle) * dir, Math.cos(b.angle) * dir);
        b.x = x; b.y = WATER_Y; b.z = z;
        b.mesh.position.set(x, WATER_Y - 0.05 + Math.sin(elapsed * 2.5 + b.phase) * 0.12, z);
        b.mesh.rotation.set(Math.sin(elapsed * 1.8 + b.phase) * 0.025, h, dir * -0.05);
      } else if (b.sinking) {
        b.sinkT += dt;
        b.mesh.position.y -= dt * 2.2;
        b.mesh.rotation.x += dt * 0.45;
        if (b.sinkT > 3.5) { b.mesh.visible = false; b.sinking = false; }
      }
    }

    // Ramming / vehicle collision checks against Beach NPCs, palms, chairs, gulls & speedboats!
    if (playerEnt && Math.abs(playerEnt.speed || 0) > 2.5) {
      const px = playerEnt.position.x, py = playerEnt.position.y, pz = playerEnt.position.z;
      const hitPad = activeMode === 'boat' ? 4.2 : activeMode === 'car' ? 2.4 : activeMode === 'helicopter' ? 4.0 : 1.5;
      const canRam = activeMode === 'car' || activeMode === 'cyclist' || activeMode === 'boat' || activeMode === 'helicopter' || activeMode === 'ironman';
      if (canRam) {
        for (const list of [beachNpcs, palms, destructibleProps, aiBoats, flyingGulls]) {
          for (let i = 0; i < list.length; i++) {
            const it = list[i];
            if (!it.alive) continue;
            const d = Math.hypot(it.x - px, it.z - pz);
            const dy = Math.abs((it.y ?? WATER_Y) - py);
            if (d < hitPad + (it.radius || it.hitRadius || 1.5) && dy < (it.kind === 'seagull' ? 5.0 : 4.0)) {
              killTarget(it, { x: it.x, y: it.y, z: it.z });
            }
          }
        }
      }
    }

    // Update debris / feather / explosion bursts
    for (let i = 0; i < bursts.length; i++) {
      const b = bursts[i];
      if (!b.mesh.visible) continue;
      b.life += dt;
      if (b.life >= b.maxLife) { b.mesh.visible = false; continue; }
      b.vy -= 18 * dt;
      b.mesh.position.x += b.vx * dt;
      b.mesh.position.y += b.vy * dt;
      b.mesh.position.z += b.vz * dt;
      b.mesh.rotation.x += dt * 6;
      b.mesh.rotation.y += dt * 5;
      b.mesh.scale.setScalar(Math.max(0.05, (1 - b.life / b.maxLife) * 0.9));
    }

    // Water ripples around swimming player or moving jetboat!
    const inWater = playerEnt && ((activeMode === 'person' && playerEnt.swimming) || activeMode === 'boat');
    if (inWater) {
      ringTimer -= dt;
      if (ringTimer <= 0) {
        ringTimer = activeMode === 'boat' ? 0.14 : (Math.abs(playerEnt.speed) > 0.5 ? 0.26 : 0.65);
        const r = swimRings[ringIdx++ % swimRings.length];
        r.life = 0;
        r.maxLife = activeMode === 'boat' ? 1.1 : 1.3;
        r.mesh.visible = true;
        const backOff = activeMode === 'boat' ? -3.4 : 0;
        const h = playerEnt.heading || 0;
        r.mesh.position.set(
          playerEnt.position.x + Math.sin(h) * backOff,
          WATER_Y + 0.12,
          playerEnt.position.z + Math.cos(h) * backOff
        );
        r.mesh.scale.setScalar(activeMode === 'boat' ? 1.6 : 0.75);
      }
    }
    for (let i = 0; i < swimRings.length; i++) {
      const r = swimRings[i];
      if (!r.mesh.visible) continue;
      r.life += dt;
      const u = r.life / r.maxLife;
      if (u >= 1) {
        r.mesh.visible = false;
        continue;
      }
      r.mesh.scale.setScalar((activeMode === 'boat' ? 1.6 : 0.75) + u * 2.6);
      r.mesh.material.opacity = (1 - u) * 0.6;
    }
  }

  return {
    group, update,
    setDestroyCallback, damageNear, damageRay, resetAll,
    getAiBoats: () => aiBoats.filter((b) => b.alive && !b.sinking),
    takeAiBoat: (boat) => {
      if (!boat || !boat.alive) return false;
      boat.alive = false;
      boat.sinking = false;
      boat.mesh.visible = false;
      return true;
    },
    center: BEACH_CENTER,
    spawn: BEACH_SPAWN,
    radius: BEACH_RADIUS,
    farIsland: {
      center: FAR_ISLAND_CENTER,
      spawn: FAR_ISLAND_SPAWN,
      radius: FAR_ISLAND_RADIUS
    },
    waterY: WATER_Y
  };
}
