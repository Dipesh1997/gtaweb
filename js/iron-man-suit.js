// Articulated Iron Man Suit entity inspired by Aegis suit architecture (suits.js / hero.js)
// Free-roam flight + hover + boost + palm repulsor/unibeam emitters + boot thruster wakes.
import * as THREE from 'three/webgpu';

export const SUIT_STYLES = [
  {
    id: 'mk85',
    name: 'Mark 85 (Crimson & Gold)',
    primary: 0xb80d18,
    secondary: 0xd9a84e,
    under: 0x26262d,
    glow: 0x5be8ff
  },
  {
    id: 'stealth',
    name: 'Night Ops (Obsidian & Gold)',
    primary: 0x1a1c24,
    secondary: 0xc9963a,
    under: 0x0e1015,
    glow: 0xffb347
  },
  {
    id: 'titan',
    name: 'Titan Silver (Arc Cobalt)',
    primary: 0xc8d2de,
    secondary: 0x2a5496,
    under: 0x202733,
    glow: 0x3ef0ff
  }
];

function createPart(geo, mat, parent, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}

export function buildIronManSuit(styleId = 'mk85') {
  const style = SUIT_STYLES.find((s) => s.id === styleId) || SUIT_STYLES[0];
  const root = new THREE.Group();
  root.name = 'IronManSuit';

  const body = new THREE.Group();
  root.add(body);

  const primaryMat = new THREE.MeshStandardNodeMaterial({ color: style.primary, metalness: 0.82, roughness: 0.24 });
  const secondaryMat = new THREE.MeshStandardNodeMaterial({ color: style.secondary, metalness: 0.88, roughness: 0.20 });
  const underMat = new THREE.MeshStandardNodeMaterial({ color: style.under, metalness: 0.45, roughness: 0.55 });
  const glowMat = new THREE.MeshBasicNodeMaterial({ color: style.glow });
  const flameMat = new THREE.MeshBasicNodeMaterial({
    color: style.glow,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  // Torso (broad heroic chest + tapered waist)
  createPart(new THREE.BoxGeometry(0.46, 0.42, 0.27), primaryMat, body, 0, 1.24, 0);
  createPart(new THREE.BoxGeometry(0.32, 0.22, 0.22), underMat, body, 0, 0.96, 0);
  createPart(new THREE.BoxGeometry(0.38, 0.14, 0.24), primaryMat, body, 0, 0.84, 0);
  // Gold shoulder ribs & collar
  createPart(new THREE.BoxGeometry(0.48, 0.08, 0.28), secondaryMat, body, 0, 1.44, 0);
  // Arc reactor (chest core)
  const reactorRing = createPart(new THREE.CylinderGeometry(0.075, 0.075, 0.03, 12), secondaryMat, body, 0, 1.28, 0.14);
  reactorRing.rotation.x = Math.PI / 2;
  const reactorCore = createPart(new THREE.CylinderGeometry(0.055, 0.055, 0.038, 12), glowMat, body, 0, 1.28, 0.146);
  reactorCore.rotation.x = Math.PI / 2;

  // Back flight stabilizer fins + glowing spine arc thruster vents (visible in 3rd-person chase!)
  const finL = createPart(new THREE.BoxGeometry(0.045, 0.36, 0.24), primaryMat, body, 0.19, 1.28, -0.20);
  finL.rotation.z = -0.24;
  finL.rotation.x = -0.25;
  const finR = createPart(new THREE.BoxGeometry(0.045, 0.36, 0.24), primaryMat, body, -0.19, 1.28, -0.20);
  finR.rotation.z = 0.24;
  finR.rotation.x = -0.25;
  createPart(new THREE.BoxGeometry(0.24, 0.32, 0.08), secondaryMat, body, 0, 1.26, -0.155);
  createPart(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 12), glowMat, body, 0, 1.28, -0.20).rotation.x = Math.PI / 2;
  createPart(new THREE.BoxGeometry(0.05, 0.09, 0.03), glowMat, body, 0.10, 1.15, -0.19);
  createPart(new THREE.BoxGeometry(0.05, 0.09, 0.03), glowMat, body, -0.10, 1.15, -0.19);
  // Sleek beveled shoulder pauldrons
  createPart(new THREE.SphereGeometry(0.125, 10, 8), primaryMat, body, 0.27, 1.40, 0);
  createPart(new THREE.SphereGeometry(0.125, 10, 8), primaryMat, body, -0.27, 1.40, 0);

  // Head + Gold faceplate + glowing eyes
  const head = new THREE.Group();
  head.position.set(0, 1.56, 0.01);
  body.add(head);
  createPart(new THREE.BoxGeometry(0.24, 0.27, 0.26), primaryMat, head, 0, 0.05, 0);
  createPart(new THREE.BoxGeometry(0.20, 0.23, 0.06), secondaryMat, head, 0, 0.04, 0.12);
  createPart(new THREE.BoxGeometry(0.065, 0.022, 0.02), glowMat, head, 0.05, 0.08, 0.155);
  createPart(new THREE.BoxGeometry(0.065, 0.022, 0.02), glowMat, head, -0.05, 0.08, 0.155);

  // Arms + Palm Repulsors
  function makeArm(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.30, 1.38, 0);
    body.add(pivot);
    createPart(new THREE.SphereGeometry(0.105, 8, 8), primaryMat, pivot, side * 0.02, 0, 0);
    createPart(new THREE.BoxGeometry(0.13, 0.28, 0.13), secondaryMat, pivot, side * 0.03, -0.16, 0);
    createPart(new THREE.BoxGeometry(0.15, 0.29, 0.15), primaryMat, pivot, side * 0.03, -0.42, 0.01);
    const palm = createPart(new THREE.SphereGeometry(0.048, 8, 8), glowMat, pivot, side * 0.03, -0.57, 0.02);
    const palmFlare = createPart(new THREE.ConeGeometry(0.075, 0.36, 8), flameMat, pivot, side * 0.03, -0.74, 0.02);
    palmFlare.rotation.x = Math.PI;
    palmFlare.visible = false;
    return { pivot, palm, palmFlare };
  }
  const armL = makeArm(1);
  const armR = makeArm(-1);

  // Legs + Jet Boot Thrusters
  function makeLeg(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.125, 0.80, 0);
    body.add(pivot);
    createPart(new THREE.BoxGeometry(0.17, 0.38, 0.17), secondaryMat, pivot, 0, -0.20, 0);
    createPart(new THREE.BoxGeometry(0.19, 0.40, 0.19), primaryMat, pivot, 0, -0.56, 0.01);
    createPart(new THREE.BoxGeometry(0.18, 0.10, 0.28), primaryMat, pivot, 0, -0.75, 0.05);
    // Boot thruster jet cone
    const jet = createPart(new THREE.ConeGeometry(0.085, 0.85, 8), flameMat, pivot, 0, -1.20, -0.02);
    jet.rotation.x = Math.PI;
    jet.visible = false;
    return { pivot, jet };
  }
  const legL = makeLeg(1);
  const legR = makeLeg(-1);

  // Apply/switch style colors dynamically without rebuilding geometry
  function setStyle(id) {
    const next = SUIT_STYLES.find((s) => s.id === id) || SUIT_STYLES[0];
    primaryMat.color.setHex(next.primary);
    secondaryMat.color.setHex(next.secondary);
    underMat.color.setHex(next.under);
    glowMat.color.setHex(next.glow);
    flameMat.color.setHex(next.glow);
    return next;
  }

  // Update pose (idle, walking, hovering, cruising/boosting, firing)
  function animate(dt, elapsed, state) {
    const { flying, boosting, speed, vy, firingTimer } = state;
    if (flying) {
      const forwardFrac = Math.min(1, Math.abs(speed) / 42);
      const targetPitch = boosting ? 1.25 : 0.22 + forwardFrac * 0.82;
      body.rotation.x += (targetPitch - body.rotation.x) * Math.min(1, dt * 8);
      body.position.y = 0.25 + Math.sin(elapsed * 4.5) * (boosting ? 0.02 : 0.08);
      const bank = Math.max(-0.55, Math.min(0.55, -(state.turnInput || 0) * (0.28 + forwardFrac * 0.35)));
      body.rotation.z += (bank - body.rotation.z) * Math.min(1, dt * 9);

      // Arms swept back during flight, or forward when firing repulsors
      const armPitch = firingTimer > 0 ? -1.45 - body.rotation.x * 0.6 : 0.35;
      armL.pivot.rotation.x += (armPitch - armL.pivot.rotation.x) * Math.min(1, dt * 12);
      armR.pivot.rotation.x += (armPitch - armR.pivot.rotation.x) * Math.min(1, dt * 12);
      armL.pivot.rotation.z = 0.16;
      armR.pivot.rotation.z = -0.16;
      legL.pivot.rotation.x = 0.08 + Math.sin(elapsed * 6) * 0.03;
      legR.pivot.rotation.x = -0.04 + Math.cos(elapsed * 6) * 0.03;

      const jetScale = boosting ? 2.4 + Math.sin(elapsed * 45) * 0.45 : 0.9 + forwardFrac * 0.8 + Math.max(0, vy / 22) * 0.5 + Math.sin(elapsed * 32) * 0.15;
      legL.jet.visible = legR.jet.visible = true;
      legL.jet.scale.set(1, jetScale, 1);
      legR.jet.scale.set(1, jetScale, 1);
      armL.palmFlare.visible = armR.palmFlare.visible = true;
      const pScale = firingTimer > 0 ? 2.2 : 0.55 + (boosting ? 0.9 : 0.0);
      armL.palmFlare.scale.set(1, pScale, 1);
      armR.palmFlare.scale.set(1, pScale, 1);
    } else {
      body.rotation.x += (0 - body.rotation.x) * Math.min(1, dt * 10);
      body.rotation.z += (0 - body.rotation.z) * Math.min(1, dt * 10);
      body.position.y = 0;
      const walkAmt = Math.min(1, Math.abs(speed) / 7);
      const stride = Math.sin(elapsed * 10.5) * walkAmt * 0.65;
      legL.pivot.rotation.x = stride;
      legR.pivot.rotation.x = -stride;
      armL.pivot.rotation.x = firingTimer > 0 ? -1.45 : -stride * 0.7;
      armR.pivot.rotation.x = firingTimer > 0 ? -1.45 : stride * 0.7;
      armL.pivot.rotation.z = 0.08;
      armR.pivot.rotation.z = -0.08;
      legL.jet.visible = legR.jet.visible = false;
      armL.palmFlare.visible = armR.palmFlare.visible = firingTimer > 0;
      if (firingTimer > 0) {
        armL.palmFlare.scale.set(1, 1.8, 1);
        armR.palmFlare.scale.set(1, 1.8, 1);
      }
    }
  }

  return {
    root,
    body,
    palms: [armL.palm, armR.palm],
    feet: [legL.jet, legR.jet],
    reactorCore,
    setStyle,
    animate
  };
}
