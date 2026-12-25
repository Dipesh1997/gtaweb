// Real AEGIS Titan Iron Man Suit (loaded offline from ./models/aegis-titan.glb)
// Exact joint hierarchy & mirrored winding extracted from AEGIS (aegis-ref/src/hero.js & titan19.js).
// Supports 3 metallic finish presets, dynamic flight leaning, dorsal thruster vents, palm repulsors & jet boots.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Palette order matches AEGIS titan.glb material slots 0..11:
// [0=rubber, 1=dark, 2=shell, 3=edge, 4=accent, 5=ceramic, 6=vent, 7=strip, 8=light, 9=brass, 10=gold, 11=alloy]
export const SUIT_STYLES = [
  {
    id: 'mk85',
    name: 'AEGIS Mark 85 (Crimson & Gold)',
    primary: 0xbe0712,
    secondary: 0xfce6a0,
    under: 0x363339,
    glow: 0x7ae2ff,
    slots: [0x08070b, 0x363339, 0xbe0712, 0x79767a, 0xd9131c, 0x6e0713, 0x050408, 0x7ae2ff, 0xcdfaff, 0xb59c6f, 0xfce6a0, 0x80683c]
  },
  {
    id: 'stealth',
    name: 'AEGIS Onyx (Obsidian & Gold)',
    primary: 0x17171d,
    secondary: 0xeccf90,
    under: 0x303035,
    glow: 0xffc261,
    slots: [0x07070a, 0x303035, 0x17171d, 0x787a88, 0x845f34, 0x0c0d10, 0x010102, 0xffc261, 0xfff6ce, 0xc69558, 0xeccf90, 0x4e4541]
  },
  {
    id: 'titan',
    name: 'AEGIS Stratos (Cobalt & Silver)',
    primary: 0xd6e9fc,
    secondary: 0x438af1,
    under: 0x182d47,
    glow: 0x42cbff,
    slots: [0x060e17, 0x182d47, 0xd6e9fc, 0x94acbf, 0x1263ce, 0x0f2956, 0x0c1625, 0x42cbff, 0xd6faff, 0x438af1, 0x92bedc, 0x566480]
  }
];

let cachedTitanParts = null;
let titanLoadPromise = null;

function loadTitanParts() {
  if (cachedTitanParts) return Promise.resolve(cachedTitanParts);
  if (titanLoadPromise) return titanLoadPromise;
  titanLoadPromise = new GLTFLoader().loadAsync('./models/aegis-titan.glb').then((gltf) => {
    const parts = [];
    gltf.scene.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      const matName = String(obj.material?.name ?? '2');
      const slot = Math.max(0, Math.min(11, parseInt(matName, 10) || 0));
      parts.push({ name: obj.name || '', geometry: obj.geometry, slot });
    });
    cachedTitanParts = parts;
    console.info(`[aegis-suit] Loaded aegis-titan.glb (${parts.length} armor parts)`);
    return parts;
  }).catch((err) => {
    console.warn('[aegis-suit] Failed to load aegis-titan.glb:', err);
    titanLoadPromise = null;
    return [];
  });
  return titanLoadPromise;
}

// Mirror geometry across local X plane while flipping triangle winding & normals cleanly (matches titan19.js!)
function mirrorGeometryX(srcGeo) {
  const geo = srcGeo.clone();
  const pos = geo.attributes.position;
  if (pos) {
    for (let i = 0; i < pos.count; i++) pos.setX(i, -pos.getX(i));
    pos.needsUpdate = true;
  }
  const nrm = geo.attributes.normal;
  if (nrm) {
    for (let i = 0; i < nrm.count; i++) nrm.setX(i, -nrm.getX(i));
    nrm.needsUpdate = true;
  }
  const idx = geo.index;
  if (idx) {
    const arr = idx.array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    idx.needsUpdate = true;
  }
  geo.computeBoundingSphere();
  return geo;
}

function makeJoint(parent, x = 0, y = 0, z = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

export function buildIronManSuit(styleId = 'mk85') {
  const initStyle = SUIT_STYLES.find((s) => s.id === styleId) || SUIT_STYLES[0];
  const root = new THREE.Group();
  root.name = 'AEGISIronManSuit';

  // Keep `body` in world-forward space (+Z = forward, +Y = up) so pitch/bank NEVER invert!
  // Put the static Math.PI flip on `modelFlip` (since AEGIS titan.glb's local +Z is BACK).
  const body = new THREE.Group();
  root.add(body);
  const modelFlip = new THREE.Group();
  modelFlip.rotation.y = Math.PI;
  body.add(modelFlip);

  // Authentic 12-slot PBR WebGPU materials for AEGIS armor plates
  const finishProps = [
    { metalness: 0.14, roughness: 0.68, emissive: false }, // 0 rubber
    { metalness: 0.80, roughness: 0.34, emissive: false }, // 1 dark graphite
    { metalness: 0.84, roughness: 0.22, emissive: false }, // 2 main shell enamel
    { metalness: 0.88, roughness: 0.24, emissive: false }, // 3 machined edge
    { metalness: 0.84, roughness: 0.18, emissive: false }, // 4 accent lacquer
    { metalness: 0.80, roughness: 0.22, emissive: false }, // 5 ceramic underplate
    { metalness: 0.22, roughness: 0.65, emissive: false }, // 6 vent recess
    { metalness: 0.1,  roughness: 0.15, emissive: true  }, // 7 light strip
    { metalness: 0.0,  roughness: 0.10, emissive: true  }, // 8 hot arc core / eyes
    { metalness: 0.86, roughness: 0.28, emissive: false }, // 9 brass frame
    { metalness: 0.90, roughness: 0.24, emissive: false }, // 10 gold faceplate/collar
    { metalness: 0.84, roughness: 0.27, emissive: false }  // 11 joint alloy
  ];
  const slotMats = finishProps.map((fp, i) => {
    if (fp.emissive) {
      return new THREE.MeshBasicNodeMaterial({ color: initStyle.slots[i] });
    }
    return new THREE.MeshStandardNodeMaterial({
      color: initStyle.slots[i],
      metalness: fp.metalness,
      roughness: fp.roughness
    });
  });

  const flameMat = new THREE.MeshBasicNodeMaterial({
    color: initStyle.glow,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const glowCoreMat = slotMats[8];

  // Exact anatomical skeleton from aegis-ref/src/hero.js (meters!)
  const pivot = makeJoint(modelFlip, 0, 1.035, 0);
  const hip = makeJoint(pivot, 0, 0, 0);
  const spine = makeJoint(pivot, 0, 0.085, 0);
  const head = makeJoint(spine, 0, 0.612, -0.006);
  const chest = makeJoint(spine, 0, 0.369, -0.204);

  // Subtle chest Arc Reactor glow disc (visible front & reflections)
  const reactorCore = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.025, 16), glowCoreMat);
  reactorCore.rotation.x = Math.PI * 0.5;
  chest.add(reactorCore);

  // Dorsal stabilizers / hatches (back of torso, +Z local)
  const hatchL = makeJoint(spine, 0.059, 0.49, 0.236);
  const hatchR = makeJoint(spine, -0.059, 0.49, 0.236);
  const scoopL = makeJoint(spine, 0.107, 0.433, 0.168);
  const scoopR = makeJoint(spine, -0.107, 0.433, 0.168);

  function buildLimb(s) {
    const arm = makeJoint(spine, s * 0.221, 0.458, 0);
    const guard = makeJoint(arm, 0, 0, 0);
    const elbow = makeJoint(arm, 0, -0.325, 0);
    const wrist = makeJoint(elbow, 0, -0.287, 0);
    const knuckles = makeJoint(wrist, 0, -0.099, -0.001);
    const tips = makeJoint(knuckles, 0, -0.047, 0);
    const distal = makeJoint(tips, 0, -0.026, 0);
    const thumb = makeJoint(wrist, s * 0.043, -0.043, -0.014);
    const thumbTip = makeJoint(thumb, 0, -0.028, 0);

    const thigh = makeJoint(hip, s * 0.093, 0, 0);
    const knee = makeJoint(thigh, 0, -0.451, 0);
    const boot = makeJoint(knee, 0, -0.445, 0);

    // Palm repulsor emitter & jet cone
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), glowCoreMat);
    palm.position.set(0, -0.08, 0.02);
    wrist.add(palm);
    const palmFlare = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.34, 10), flameMat);
    palmFlare.position.set(0, -0.24, 0.02);
    palmFlare.rotation.x = Math.PI;
    palmFlare.visible = false;
    wrist.add(palmFlare);

    // Jet boot thruster cone
    const jet = new THREE.Mesh(new THREE.ConeGeometry(0.088, 0.92, 10), flameMat);
    jet.position.set(0, -0.56, 0.01);
    jet.rotation.x = Math.PI;
    jet.visible = false;
    boot.add(jet);

    return { s, arm, guard, elbow, wrist, knuckles, tips, distal, thumb, thumbTip, thigh, knee, boot, palm, palmFlare, jet };
  }

  const limbL = buildLimb(1);
  const limbR = buildLimb(-1);

  // Quick minimal silhouette placeholder shown only for ~100ms while aegis-titan.glb finishes loading
  const fallbackGroup = new THREE.Group();
  const fbTorso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.24), slotMats[2]);
  fbTorso.position.set(0, 0.30, 0);
  const fbHead = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 10), slotMats[10]);
  fbHead.position.set(0, 0.72, 0);
  fallbackGroup.add(fbTorso, fbHead);
  spine.add(fallbackGroup);

  // Mount real AEGIS Titan armor plates onto every joint!
  let mounted = false;
  loadTitanParts().then((parts) => {
    if (!parts.length || mounted) return;
    mounted = true;
    fallbackGroup.visible = false;

    const addPart = (joint, geo, slot, mirror = false) => {
      const m = new THREE.Mesh(mirror ? mirrorGeometryX(geo) : geo, slotMats[slot]);
      m.castShadow = true;
      m.receiveShadow = false;
      joint.add(m);
    };

    const limbs = [limbL, limbR];
    for (const p of parts) {
      const [id, , detailStr] = p.name.split('__');
      // Keep full hero detail (tier 0 + 1; skip ultra-tiny tier-2 rivets on mobile GPU for crisp 60fps!)
      if (detailStr === '2') continue;

      if (id === 'head') {
        addPart(head, p.geometry, p.slot, false);
        addPart(head, p.geometry, p.slot, true);
      } else if (id === 'spine') {
        addPart(spine, p.geometry, p.slot, false);
        addPart(spine, p.geometry, p.slot, true);
      } else if (id === 'collarRight') {
        addPart(spine, p.geometry, p.slot, false);
      } else if (id === 'collarLeft') {
        addPart(spine, p.geometry, p.slot, true);
      } else if (id === 'hip') {
        addPart(hip, p.geometry, p.slot, false);
        addPart(hip, p.geometry, p.slot, true);
      } else if (id === 'hatch') {
        addPart(hatchL, p.geometry, p.slot, false);
        addPart(hatchR, p.geometry, p.slot, true);
      } else if (id === 'scoop') {
        addPart(scoopL, p.geometry, p.slot, false);
        addPart(scoopR, p.geometry, p.slot, true);
      } else {
        for (const limb of limbs) {
          const target = limb[id];
          if (target) addPart(target, p.geometry, p.slot, limb.s < 0);
        }
      }
    }
  });

  function setStyle(id) {
    const next = SUIT_STYLES.find((s) => s.id === id) || SUIT_STYLES[0];
    for (let i = 0; i < 12; i++) {
      slotMats[i].color.setHex(next.slots[i]);
    }
    flameMat.color.setHex(next.glow);
    return next;
  }

  // Smooth articulated animation in pure world-forward space (+Z = forward -> positive X pitch leans HEAD forward!)
  function animate(dt, elapsed, state) {
    const { flying, boosting, speed, vy, firingTimer } = state;
    const damp = Math.min(1, dt * 9);

    if (flying) {
      const fwd = Math.min(1, Math.abs(speed) / 42);
      const targetPitch = boosting ? 1.24 : 0.20 + fwd * 0.85;
      body.rotation.x += (targetPitch - body.rotation.x) * Math.min(1, dt * 8);
      pivot.position.y = 1.08 + Math.sin(elapsed * 4.5) * (boosting ? 0.025 : 0.07);
      const bank = Math.max(-0.55, Math.min(0.55, -(state.turnInput || 0) * (0.28 + fwd * 0.35)));
      body.rotation.z += (bank - body.rotation.z) * damp;

      // Deploy dorsal air-brake flaps while flying / boosting!
      const flap = boosting ? 0.42 : 0.18 + fwd * 0.2;
      hatchL.rotation.x = hatchR.rotation.x = flap;
      scoopL.rotation.y = -flap * 0.6;
      scoopR.rotation.y = flap * 0.6;

      // Iconic sideways stabilizer arms in flight (out to sides, NOT swept backwards!), or forward repulsor firing stance
      const armPitch = firingTimer > 0 ? 1.55 - body.rotation.x * 0.6 : 0.0;
      const armOut = firingTimer > 0 ? 0.08 : (boosting ? 0.34 : 0.42);
      limbL.arm.rotation.x += (armPitch - limbL.arm.rotation.x) * Math.min(1, dt * 12);
      limbR.arm.rotation.x += (armPitch - limbR.arm.rotation.x) * Math.min(1, dt * 12);
      limbL.arm.rotation.z += (armOut - limbL.arm.rotation.z) * Math.min(1, dt * 10);
      limbR.arm.rotation.z += (-armOut - limbR.arm.rotation.z) * Math.min(1, dt * 10);
      limbL.elbow.rotation.x = firingTimer > 0 ? 0.06 : 0.05;
      limbR.elbow.rotation.x = firingTimer > 0 ? 0.06 : 0.05;
      limbL.thigh.rotation.x = -0.06 + Math.sin(elapsed * 6) * 0.025;
      limbR.thigh.rotation.x = 0.05 + Math.cos(elapsed * 6) * 0.025;
      limbL.knee.rotation.x = -0.08;
      limbR.knee.rotation.x = -0.08;

      const jetScale = boosting
        ? 2.35 + Math.sin(elapsed * 45) * 0.4
        : 0.92 + fwd * 0.78 + Math.max(0, vy / 22) * 0.45 + Math.sin(elapsed * 32) * 0.14;
      limbL.jet.visible = limbR.jet.visible = true;
      limbL.jet.scale.set(1, jetScale, 1);
      limbR.jet.scale.set(1, jetScale, 1);
      limbL.palmFlare.visible = limbR.palmFlare.visible = true;
      const pScale = firingTimer > 0 ? 2.2 : 0.52 + (boosting ? 0.85 : 0.0);
      limbL.palmFlare.scale.set(1, pScale, 1);
      limbR.palmFlare.scale.set(1, pScale, 1);
    } else {
      body.rotation.x += (0 - body.rotation.x) * damp;
      body.rotation.z += (0 - body.rotation.z) * damp;
      pivot.position.y = 1.035;
      hatchL.rotation.x = hatchR.rotation.x = 0;
      scoopL.rotation.y = scoopR.rotation.y = 0;

      const walkAmt = Math.min(1, Math.abs(speed) / 7);
      const stride = Math.sin(elapsed * 10.2) * walkAmt * 0.58;
      limbL.thigh.rotation.x = stride;
      limbR.thigh.rotation.x = -stride;
      limbL.knee.rotation.x = -Math.max(0, -stride) * 0.55;
      limbR.knee.rotation.x = -Math.max(0, stride) * 0.55;
      limbL.arm.rotation.x = firingTimer > 0 ? 1.48 : -stride * 0.65;
      limbR.arm.rotation.x = firingTimer > 0 ? 1.48 : stride * 0.65;
      limbL.arm.rotation.z = 0.08;
      limbR.arm.rotation.z = -0.08;
      limbL.elbow.rotation.x = firingTimer > 0 ? 0.06 : 0.16;
      limbR.elbow.rotation.x = firingTimer > 0 ? 0.06 : 0.16;
      limbL.jet.visible = limbR.jet.visible = false;
      limbL.palmFlare.visible = limbR.palmFlare.visible = firingTimer > 0;
      if (firingTimer > 0) {
        limbL.palmFlare.scale.set(1, 1.85, 1);
        limbR.palmFlare.scale.set(1, 1.85, 1);
      }
    }
  }

  return {
    root,
    body,
    palms: [limbL.palm, limbR.palm],
    feet: [limbL.jet, limbR.jet],
    reactorCore,
    setStyle,
    animate
  };
}
