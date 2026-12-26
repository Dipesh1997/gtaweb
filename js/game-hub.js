// Game Hub: wires DestructionSystem, PoliceSystem, MissionsSystem, Garage (incl. Iron Man Suit),
// Weapons Bag, mobile touch action controls, Wanted stars, Escape distance bar, and Mission Toast!
import * as THREE from 'three/webgpu';
import { DestructionSystem } from './destruction-system.js';
import { PoliceSystem, ESCAPE_DIST_H, ESCAPE_DIST_V, TACKLE_STRUGGLE_DURATION } from './police-system.js';
import { MissionsSystem } from './missions-system.js';
import { WEAPONS } from './weapons-system.js';
import { GARAGE_VEHICLES } from './garage-system.js';
import { SUIT_STYLES } from './iron-man-suit.js';
import { GFX, PRESETS, setGraphicsPreset, triggerHaptic } from './device-profile.js';
import { PropsAndDamageSystem } from './props-and-damage.js';
import { CitySimulator } from './city-simulator.js';

export function initGameHub({ scene, controllerManager, cameraSystem, allColliders, buildingSlices, streetDetails, trafficSystem, onSelectMode, onOpenMap }) {
  let activeWeaponIdx = 2; // Start with Grenade Launcher so explosions immediately pop! (all 6 in Weapons Bag)
  let activeSuitStyle = 'mk85';
  let fireHeld = false;
  let fireCooldown = 0;
  let toastTimer = null;
  let tapToAimEnabled = false;

  // --- Toast Helper ---
  let toastEl = null;
  function showToast(text, color = '#fde047', duration = 2200) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.style.borderColor = color;
    toastEl.style.color = color;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
  }

  // --- Core Gameplay Systems ---
  const missions = new MissionsSystem(scene, (ev) => {
    if (ev.type === 'complete') {
      showToast(`MISSION PASSED! +$${ev.mission.reward} · +${ev.xpGain || 250} XP`, '#4ade80', 3000);
      triggerHaptic(180, 255);
    } else if (ev.type === 'levelup') {
      setTimeout(() => showToast(`⭐ LEVEL UP! LVL ${ev.level} (${ev.xp} XP)`, '#facc15', 2800), 1200);
      triggerHaptic(140, 220);
    }
  });

  const destruction = new DestructionSystem(scene, allColliders, buildingSlices, {
    onDamage: (dmg) => missions.recordDamage(dmg),
    onCollapse: () => {
      missions.recordCollapse();
      showToast('BUILDING COLLAPSED! +$2,500', '#ff6a1a', 1800);
      missions.addCash(2500);
    },
    onShake: (amt) => cameraSystem.addShake(amt),
    onHeat: (h) => police.addHeat(h),
    getPoliceTargets: () => police.getTargets(),
    getTrafficTargets: () => ({
      cars: trafficSystem?.cars,
      buses: trafficSystem?.buses,
      peds: trafficSystem?.peds
    }),
    onHitPolice: (u, dmg, origin) => police.damageUnit(u, dmg, origin),
    onBlastCars: (pt, r, dmg) => {
      // Shove player car slightly if standing right on a huge blast
      const ent = controllerManager.getActiveEntity();
      const d = Math.hypot(ent.position.x - pt.x, ent.position.z - pt.z);
      if (d < r * 0.7 && dmg > 150 && controllerManager.activeMode === 'car') {
        cameraSystem.addShake(0.6);
        propsDamage?.damageCarHood(0.32, 'blast');
      }
    },
    onBlastArea: (pt, r, dmg) => {
      propsDamage?.blastArea(pt, r, dmg || 100);
      beachRef?.damageNear?.(pt, r, dmg || 120);
    }
  });

  const police = new PoliceSystem(scene, controllerManager, destruction, {
    onEvaded: (stars) => {
      const bonus = missions.recordEvaded(stars);
      const nextCap = police.getMaxPoliceCount();
      const xpGain = stars * 100;
      const tierUp = police.escapeCount > 0 && police.escapeCount % 10 === 0;
      showToast(
        tierUp
          ? `EVADED! +$${bonus} · +${xpGain} XP · 5s SAFE · NEXT: ${nextCap} UNITS!`
          : `EVADED! +$${bonus} · +${xpGain} XP · 5s SAFE`,
        tierUp ? '#facc15' : '#34d399',
        tierUp ? 3400 : 2600
      );
      triggerHaptic(120, 200);
    },
    onUnitDestroyed: () => {
      missions.recordPoliceDestroyed();
      showToast('POLICE UNIT DESTROYED +$500', '#38bdf8', 1600);
    },
    onPlayerHit: () => {
      cameraSystem.addShake(0.28);
      const m = controllerManager.activeMode;
      if (m === 'car' || m === 'cyclist' || m === 'helicopter' || m === 'boat') {
        propsDamage?.damageCarHood(0.055, 'gunfire');
      }
    },
    onVehicleCrash: ({ damage }) => {
      cameraSystem.addShake(0.55);
      propsDamage?.damageCarHood(damage, 'building');
      showToast('💥 POLICE RAMMED YOUR VEHICLE!', '#ff5a1a', 1500);
    },
    onTacklePulse: () => {
      cameraSystem.addShake(0.22);
    },
    onBusted: ({ reason, fine }) => {
      missions.cash = Math.max(0, missions.cash - fine);
      bustedTitleEl.textContent = reason === 'WASTED' ? 'WASTED' : 'BUSTED';
      bustedSubEl.textContent = reason === 'WASTED'
        ? `Police overpowered you after 30s struggle · -$${fine}`
        : `Police subdued you after 30s struggle · Fine -$${fine}`;
      bustedModal.classList.remove('hidden');
      triggerHaptic(220, 255);
    }
  });

  const propsDamage = new PropsAndDamageSystem(scene, {
    controllerManager,
    streetDetails,
    trafficSystem,
    destructionSystem: destruction,
    policeSystem: police,
    onToast: showToast,
    onShake: (amt) => cameraSystem.addShake(amt),
    onCrime: (type) => {
      if (type === 'npc') missions.addCash(0);
    },
    onVehicleWrecked: ({ reward }) => {
      missions.addCash(reward || 250);
      missions.addXp(25, 'wreck');
    },
    onVehicleExploded: (mode) => {
      controllerManager.exitActiveVehicle();
      onSelectMode?.('person');
      updateFlightUI();
      showModeBar(5000);
      police.playerHp = Math.max(0, police.playerHp - 55);
      if (police.playerHp <= 0) {
        police.bustedActive = true;
        police.clearWanted(false);
        bustedTitleEl.textContent = 'WASTED';
        bustedSubEl.textContent = `Your ${mode} exploded while you were inside · -$300`;
        missions.cash = Math.max(0, missions.cash - 300);
        bustedModal.classList.remove('hidden');
      } else {
        showToast('💥 VEHICLE EXPLODED! -55 HP', '#ff3b30', 2600);
      }
    }
  });

  // --- Build Mobile GTA HUD DOM ---
  const hud = document.createElement('div');
  hud.className = 'gta-hud';
  hud.innerHTML = `
    <div id="gta-reticle"></div>
    <div id="tap-aim-ping"></div>
    <div id="gta-toast"></div>
    <div id="train-fade"></div>

    <div id="train-ride-hud" class="hidden">
      <div id="train-ride-row">
        <span id="train-ride-label">🚆 TRANSIT</span>
        <button id="btn-skip-ride" type="button">SKIP</button>
      </div>
      <div id="train-ride-track"><div id="train-ride-fill"></div></div>
      <div id="train-ride-time">10.0s</div>
    </div>

    <div id="station-eta-pill" class="hidden"></div>

    <div id="sim-hud" class="hidden">
      <div id="sim-hud-row">
        <span id="sim-hud-label">🎬 SIMULATING</span>
        <button id="btn-stop-sim" type="button">STOP</button>
      </div>
      <div id="sim-hud-track"><div id="sim-hud-fill"></div></div>
      <div id="sim-hud-time">60.0s</div>
    </div>

    <div id="elev-hud" class="hidden">
      <div id="elev-hud-label">🛗 ELEVATOR</div>
      <div id="elev-hud-track"><div id="elev-hud-fill"></div></div>
    </div>

    <div id="police-tackle-hud" class="hidden">
      <div id="police-tackle-label">🚨 POLICE TACKLING! STRUGGLE 30.0s</div>
      <div id="police-tackle-track"><div id="police-tackle-fill"></div></div>
      <div id="police-tackle-sub">Move away to break free · Hold out 30s before arrest</div>
    </div>

    <div id="vehicle-crit-warn" class="hidden">⚠️ VEHICLE BELOW 20% — LEAVE NOW!</div>

    <div id="busted-modal" class="hidden" role="dialog" aria-label="Busted">
      <div id="busted-box">
        <div id="busted-title">BUSTED</div>
        <div id="busted-sub">Police subdued you after 30s struggle</div>
        <button id="btn-busted-respawn" type="button">RESPAWN</button>
      </div>
    </div>

    <div id="gta-wanted-wrap">
      <div id="gta-stars" aria-label="Wanted level">
        <span class="gta-star">★</span><span class="gta-star">★</span><span class="gta-star">★</span><span class="gta-star">★</span><span class="gta-star">★</span>
      </div>
      <div id="gta-escape-bar"></div>
    </div>

    <button id="btn-open-credits" type="button" title="View Credits &amp; Licenses">📜 CREDITS</button>

    <div id="gta-mission-card">
      <div class="gta-cash-row">
        <span id="gta-cash">$0</span>
        <span id="gta-xp-badge" style="color:#fde047;font-size:10px;font-weight:900;">LVL 1</span>
        <span id="gta-stats-mini">🏚 0</span>
      </div>
      <div class="gta-hp-row">
        <span id="gta-hp-label">❤️ PLAYER 100%</span>
        <div id="gta-hp-track"><div id="gta-hp-fill"></div></div>
      </div>
      <div id="gta-veh-hp-row" class="gta-hp-row hidden">
        <span id="gta-veh-hp-label">🚗 VEHICLE 100%</span>
        <div id="gta-veh-hp-track"><div id="gta-veh-hp-fill"></div></div>
      </div>
      <div id="gta-mission-title">MISSION</div>
      <div id="gta-mission-desc"></div>
      <div id="gta-mission-prog-wrap">
        <div id="gta-mission-prog-track"><div id="gta-mission-prog-fill"></div></div>
        <span id="gta-mission-prog-text"></span>
      </div>
    </div>

    <div id="gta-quick-bar">
      <button id="btn-open-map-gta" class="gta-pill-btn" type="button" title="Open Full Map">🗺 MAP</button>
      <button id="btn-simulate" class="gta-pill-btn sim" type="button" title="60s Auto City Simulation">🎬 SIM</button>
      <button id="btn-open-garage" class="gta-pill-btn garage" type="button">🤖 GARAGE</button>
      <button id="btn-open-weapons" class="gta-pill-btn weapons" type="button">💼 BAG</button>
      <button id="btn-reset-city" class="gta-pill-btn danger" type="button" title="Rebuild destroyed buildings">♻</button>
    </div>

    <label id="tap-aim-toggle" title="Click left mouse or touch anywhere on screen to aim &amp; fire">
      <input id="chk-tap-aim" type="checkbox" />
      <span>🎯 Tap Aim &amp; Fire</span>
    </label>

    <div id="gta-action-pad">
      <div class="gta-action-row">
        <button id="btn-exit-vehicle" class="gta-round-btn" type="button" hidden>EXIT</button>
        <button id="btn-fly-down" class="gta-round-btn" type="button" hidden>▼</button>
        <button id="btn-jump-up" class="gta-round-btn" type="button">▲</button>
        <button id="btn-fly-toggle" class="gta-round-btn" type="button" hidden>FLY</button>
      </div>
      <div class="gta-action-row">
        <button id="btn-elevator" class="gta-pill-btn" type="button" hidden>🛗 UP</button>
        <button id="btn-board-train" class="gta-pill-btn" type="button" hidden>🚆 BOARD</button>
        <button id="btn-steal-enter" class="gta-round-btn" type="button" hidden><span>🚗</span><span id="steal-lbl">ENTER</span></button>
        <button id="btn-boost" class="gta-round-btn" type="button" hidden>BOOST</button>
        <button id="btn-weapon-cycle" class="gta-round-btn" type="button"><span class="w-ico">💣</span><span id="w-cycle-lbl">BAG</span></button>
        <button id="btn-fire" class="gta-round-btn" type="button"><span class="w-ico">🔥</span><span>FIRE</span></button>
      </div>
    </div>

    <div id="gta-garage-modal" class="gta-modal hidden" role="dialog" aria-label="Garage">
      <div class="gta-modal-box">
        <div class="gta-modal-head">
          <h3>GARAGE &amp; IRON MAN SUIT</h3>
          <button id="btn-close-garage" class="gta-close" type="button">CLOSE</button>
        </div>
        <div id="gta-garage-grid" class="gta-grid"></div>
        <div class="gta-style-row" id="gta-suit-styles"></div>
      </div>
    </div>

    <div id="gta-weapons-modal" class="gta-modal hidden" role="dialog" aria-label="Weapons Bag">
      <div class="gta-modal-box">
        <div class="gta-modal-head">
          <h3>WEAPONS BAG (DIFFERENT BLASTS)</h3>
          <button id="btn-close-weapons" class="gta-close" type="button">CLOSE</button>
        </div>
        <div id="gta-weapons-grid" class="gta-grid"></div>
      </div>
    </div>

    <div id="gta-credits-modal" class="gta-modal hidden" role="dialog" aria-label="Credits and Licenses">
      <div class="gta-modal-box credits-modal-box">
        <div class="gta-modal-head">
          <h3>📜 CREDITS &amp; LICENSES</h3>
          <button id="btn-close-credits" class="gta-close" type="button">CLOSE</button>
        </div>
        <div class="credits-scroll">
          <div class="credits-section-title">CORE PROJECTS &amp; ARCHITECTURE</div>
          <ul class="credits-list">
            <li><strong>Slop New York</strong> (<code>mrdoob/slop-newyork</code>) — Base procedural NYC open-world simulation &amp; city architecture · <em>MIT License</em></li>
            <li><strong>AEGIS</strong> (<code>Mnilax/aegis</code>) — Free-roam destruction/flight concepts &amp; <code>aegis-titan.glb</code> sculpted flight armor suit · <em>AEGIS Attribution License</em></li>
          </ul>

          <div class="credits-section-title">3D MODELS — VEHICLES, TRAINS &amp; STATIONS</div>
          <ul class="credits-list">
            <li><strong>Police Car</strong> (<code>BwwnUrWGmV</code>) — Quaternius · <em>CC0 1.0 Public Domain</em></li>
            <li><strong>Car / Street Sedan</strong> (<code>HQ0hvRM2XR</code>) — Quaternius · <em>CC BY 3.0</em></li>
            <li><strong>CAR Model / Apex V12 Sports Car</strong> (<code>5zUWP5UsLg-</code>) — Ignition Labs · <em>CC BY 3.0</em></li>
            <li><strong>Motorcycle / Super Moto</strong> (<code>dse64pqMKAR</code>) — Poly by Google · <em>CC BY 3.0</em></li>
            <li><strong>Railway Carriage (Engine)</strong> (<code>e4aGfJGafPd</code>) — Poly by Google · <em>CC BY 3.0</em></li>
            <li><strong>Railway Carriage (Passenger)</strong> (<code>1EHZsD3ja38</code>) — Poly by Google · <em>CC BY 3.0</em></li>
            <li><strong>train track 2 black</strong> (<code>0LrARHcOWtE</code>) — Jeremy Eyring · <em>CC BY 3.0</em></li>
            <li><strong>Japanese Train Station</strong> (<code>f2ZQl-lX0gM</code>) — Andrew-John Hickman · <em>CC BY 3.0</em></li>
            <li><strong>Elevator</strong> (<code>8Yfw9zU245s</code>) — Poly by Google · <em>CC BY 3.0</em></li>
          </ul>

          <div class="credits-section-title">3D MODELS — BEACH ISLAND &amp; WATER LIFE</div>
          <ul class="credits-list">
            <li><strong>Beach Scene</strong> (<code>8VLdvsxYaEg</code>) — Poly by Google · <em>CC BY 3.0</em></li>
            <li><strong>Island</strong> (<code>fG9iP5afr7U</code>) — Poly by Google · <em>CC BY 3.0</em></li>
            <li><strong>Orange Chaise Lounge Chair</strong> (<code>8ir-Gw1ZObm</code>) — S. Paul Michael · <em>CC BY 3.0</em></li>
            <li><strong>Seagull</strong> (<code>dUFuQoM-k3s</code>) — Poly by Google · <em>CC BY 3.0</em></li>
            <li><strong>Beach Umbrella</strong> (<code>936irBEUnpu</code>) — Poly by Google · <em>CC BY 3.0</em></li>
            <li><strong>Palm Tree</strong> (<code>41Ai8nhT--M</code>) — Poly by Google · <em>CC BY 3.0</em></li>
            <li><strong>Yacht / Turbo Jetboat</strong> (<code>9znU2c-dTSR</code>) — Alex Safayan · <em>CC BY 3.0</em></li>
            <li><strong>Boat / Wave Cruiser</strong> (<code>e02dSDtIoo1</code>) — Poly by Google · <em>CC BY 3.0</em></li>
          </ul>

          <div class="credits-section-title">LIBRARIES, PLATFORMS &amp; TOOLS</div>
          <ul class="credits-list">
            <li><strong>Three.js</strong> (WebGPU, TSL Shading Language, GLTFLoader &amp; addons) — <code>mrdoob/three.js</code> r188dev · <em>MIT License</em></li>
            <li><strong>Poly Pizza / Poly by Google</strong> — 3D model platform &amp; open CC0 / CC BY 3.0 assets (<code>poly.pizza</code>)</li>
            <li><strong>Google Antigravity</strong> — AI development &amp; engineering assistant</li>
          </ul>

          <div class="credits-missing-box">
            If some credits are missing or need updating, please mail me at
            <a href="mailto:dipeshedge@gmail.com">dipeshedge@gmail.com</a> — we will add your credits soon!
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(hud);

  toastEl = hud.querySelector('#gta-toast');
  const reticleEl = hud.querySelector('#gta-reticle');
  const tapAimPing = hud.querySelector('#tap-aim-ping');
  const tapAimWrap = hud.querySelector('#tap-aim-toggle');
  const chkTapAim = hud.querySelector('#chk-tap-aim');

  const setTapAim = (enabled) => {
    tapToAimEnabled = !!enabled;
    chkTapAim.checked = tapToAimEnabled;
    tapAimWrap.classList.toggle('checked', tapToAimEnabled);
    document.body.classList.toggle('tap-aim-active', tapToAimEnabled);
    showToast(
      tapToAimEnabled ? '🎯 TAP / LEFT-CLICK TO AIM & FIRE ON' : 'TAP AIM & FIRE OFF',
      tapToAimEnabled ? '#4ade80' : '#94a3b8',
      1500
    );
  };
  chkTapAim.addEventListener('change', (e) => setTapAim(e.target.checked));
  tapAimWrap.addEventListener('pointerdown', (e) => e.stopPropagation());
  tapAimWrap.addEventListener('click', (e) => e.stopPropagation());

  function showTapPing(x, y, locked = false) {
    tapAimPing.style.left = `${x}px`;
    tapAimPing.style.top = `${y}px`;
    tapAimPing.classList.toggle('locked', locked);
    tapAimPing.classList.remove('animate');
    void tapAimPing.offsetWidth;
    tapAimPing.classList.add('animate');
  }

  // Screen-space & ray-cone approximate lock: prioritizes revolving Police, then nearest Bus/Van/Car/NPC!
  const _projV = new THREE.Vector3();
  function findNearestApproxTarget(origin, dir, maxDist, screenPt = null) {
    const cam = cameraSystem.camera;
    const rect = cam && document.getElementById('canvas-container')?.getBoundingClientRect();
    const w = rect?.width || window.innerWidth;
    const h = rect?.height || window.innerHeight;
    const refX = screenPt ? screenPt.x : w * 0.5;
    const refY = screenPt ? screenPt.y : h * 0.46;

    const scoreCandidate = (tx, ty, tz, maxPx, maxDeg) => {
      const dx = tx - origin.x, dy = ty - origin.y, dz = tz - origin.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > maxDist + 24 || dist < 1.0) return Infinity;
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
      if (dot < 0.25) return Infinity;
      let pxDist = Infinity;
      if (cam) {
        _projV.set(tx, ty, tz).project(cam);
        if (_projV.z >= -1 && _projV.z <= 1) {
          const sx = (_projV.x * 0.5 + 0.5) * w + (rect?.left || 0);
          const sy = (-_projV.y * 0.5 + 0.5) * h + (rect?.top || 0);
          pxDist = Math.hypot(sx - refX, sy - refY);
        }
      }
      const inScreen = pxDist <= maxPx;
      const inCone = dot >= Math.cos(THREE.MathUtils.degToRad(maxDeg));
      if (!inScreen && !inCone) return Infinity;
      return (Number.isFinite(pxDist) ? pxDist : (1 - dot) * 400) + dist * 0.12;
    };

    // 1. Priority: revolving Police units (choppers, cruisers, patrol boats)
    const units = police.getTargets();
    let best = null;
    let bestScore = Infinity;
    if (units) {
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u.alive) continue;
        const uy = u.y + (u.air ? 1.5 : 1.1);
        const s = scoreCandidate(u.x, uy, u.z, screenPt ? (u.air ? 140 : 110) : (u.air ? 105 : 88), screenPt ? (u.air ? 20 : 16) : (u.air ? 16 : 12));
        if (s < bestScore) {
          bestScore = s;
          best = { kind: 'police', unit: u, point: new THREE.Vector3(u.x, uy, u.z) };
        }
      }
    }
    if (best) return best;

    // 2. Fallback: nearest Bus, Van, Car, or Street NPC near cursor/reticle!
    const lists = [trafficSystem?.buses, trafficSystem?.cars];
    for (const list of lists) {
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (!v || !v.edge || v.x > 90000) continue;
        const vy = v.bus ? 1.8 : 1.1;
        const s = scoreCandidate(v.x, vy, v.z, screenPt ? (v.bus ? 95 : 75) : (v.bus ? 75 : 58), screenPt ? 12 : 9);
        if (s < bestScore) {
          bestScore = s;
          best = { kind: 'traffic', vehicle: v, point: new THREE.Vector3(v.x, vy, v.z) };
        }
      }
    }
    const peds = trafficSystem?.peds;
    if (peds) {
      for (let i = 0; i < peds.length; i++) {
        const ped = peds[i];
        if (!ped || !ped.placed || ped._killed) continue;
        const s = scoreCandidate(ped.x, 1.05, ped.z, screenPt ? 56 : 42, screenPt ? 8 : 6);
        if (s < bestScore) {
          bestScore = s;
          best = { kind: 'ped', ped, point: new THREE.Vector3(ped.x, 1.05, ped.z) };
        }
      }
    }
    return best;
  }
  const starsEls = [...hud.querySelectorAll('.gta-star')];
  const escapeBar = hud.querySelector('#gta-escape-bar');
  const cashEl = hud.querySelector('#gta-cash');
  const xpBadgeEl = hud.querySelector('#gta-xp-badge');
  const statsMiniEl = hud.querySelector('#gta-stats-mini');
  const hpFill = hud.querySelector('#gta-hp-fill');
  const hpLabel = hud.querySelector('#gta-hp-label');
  const vehHpRow = hud.querySelector('#gta-veh-hp-row');
  const vehHpLabel = hud.querySelector('#gta-veh-hp-label');
  const vehHpFill = hud.querySelector('#gta-veh-hp-fill');
  const vehCritWarn = hud.querySelector('#vehicle-crit-warn');
  const mTitle = hud.querySelector('#gta-mission-title');
  const mDesc = hud.querySelector('#gta-mission-desc');
  const mProgFill = hud.querySelector('#gta-mission-prog-fill');
  const mProgText = hud.querySelector('#gta-mission-prog-text');
  const creditsBtn = hud.querySelector('#btn-open-credits');
  const creditsModal = hud.querySelector('#gta-credits-modal');
  const closeCreditsBtn = hud.querySelector('#btn-close-credits');
  creditsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    garageModal.classList.add('hidden');
    weaponsModal.classList.add('hidden');
    creditsModal.classList.toggle('hidden');
  });
  closeCreditsBtn.addEventListener('click', () => creditsModal.classList.add('hidden'));
  creditsModal.addEventListener('click', (e) => { if (e.target === creditsModal) creditsModal.classList.add('hidden'); });
  const fireBtn = hud.querySelector('#btn-fire');
  const weaponCycleBtn = hud.querySelector('#btn-weapon-cycle');
  const flyToggleBtn = hud.querySelector('#btn-fly-toggle');
  const boostBtn = hud.querySelector('#btn-boost');
  const jumpUpBtn = hud.querySelector('#btn-jump-up');
  const flyDownBtn = hud.querySelector('#btn-fly-down');
  const exitBtn = hud.querySelector('#btn-exit-vehicle');
  const stealBtn = hud.querySelector('#btn-steal-enter');
  const stealLbl = hud.querySelector('#steal-lbl');
  const boardTrainBtn = hud.querySelector('#btn-board-train');
  const trainRideHud = hud.querySelector('#train-ride-hud');
  const trainRideLabel = hud.querySelector('#train-ride-label');
  const trainRideFill = hud.querySelector('#train-ride-fill');
  const trainRideTime = hud.querySelector('#train-ride-time');
  const trainFadeEl = hud.querySelector('#train-fade');
  const stationEtaPill = hud.querySelector('#station-eta-pill');
  const skipRideBtn = hud.querySelector('#btn-skip-ride');
  const elevBtn = hud.querySelector('#btn-elevator');
  const elevHud = hud.querySelector('#elev-hud');
  const elevHudLabel = hud.querySelector('#elev-hud-label');
  const elevHudFill = hud.querySelector('#elev-hud-fill');
  const tackleHud = hud.querySelector('#police-tackle-hud');
  const tackleLabel = hud.querySelector('#police-tackle-label');
  const tackleFill = hud.querySelector('#police-tackle-fill');
  const bustedModal = hud.querySelector('#busted-modal');
  const bustedTitleEl = hud.querySelector('#busted-title');
  const bustedSubEl = hud.querySelector('#busted-sub');
  const bustedRespawnBtn = hud.querySelector('#btn-busted-respawn');
  bustedRespawnBtn.addEventListener('click', () => {
    bustedModal.classList.add('hidden');
    police.bustedActive = false;
    police.playerHp = police.maxPlayerHp;
    police.clearWanted(false);
    const p = controllerManager.entities.person;
    onSelectMode?.('person');
    const ox = 0.4, oz = 340.0;
    const gy = controllerManager.getGroundHeight(ox, oz, 'person');
    p._onRoof = false;
    p.verticalVel = 0;
    p.jumping = false;
    p.position.set(ox, gy, oz);
    p.heading = Math.PI;
    p.speed = 0;
    p.rig?.reset?.(ox, oz, Math.PI, () => gy, controllerManager);
    if (p.mesh) { p.mesh.visible = true; p.mesh.position.copy(p.position); p.mesh.rotation.y = p.heading; }
    cameraSystem.resetForTeleport();
    showToast('RELEASED ON 5TH AVE', '#4ade80', 1800);
  });
  let elevTarget = null;
  let elevRiding = false;

  elevBtn.addEventListener('click', () => {
    if (!railwayRef || !elevTarget) return;
    if (controllerManager.activeMode === 'car' || controllerManager.activeMode === 'cyclist') onSelectMode?.('person');
    const active = controllerManager.getActiveEntity();
    const ok = railwayRef.rideElevator(elevTarget.stationIdx, elevTarget.direction, {
      onComplete: (st, dir) => {
        elevRiding = false;
        const p = controllerManager.entities.person;
        onSelectMode?.('person');
        if (dir === 'up') {
          p.position.set(st.spawnX, st.platformY, st.spawnZ);
          p.heading = st.spawnYaw;
          p._onRoof = true;
          p.rig?.reset?.(st.spawnX, st.spawnZ, st.spawnYaw, () => st.platformY, controllerManager);
          showToast(`ARRIVED: ${st.name.toUpperCase()} PLATFORM`, '#38bdf8', 2200);
        } else {
          const gy = controllerManager.getGroundHeight(st.elevOutX, st.elevOutZ, 'person');
          p.position.set(st.elevOutX, gy, st.elevOutZ);
          p.heading = st.yaw;
          p._onRoof = false;
          p.rig?.reset?.(st.elevOutX, st.elevOutZ, st.yaw, () => gy, controllerManager);
          showToast(`EXITED: ${st.name.toUpperCase()} TO STREET`, '#4ade80', 1800);
        }
        p.speed = 0;
        p.verticalVel = 0;
        if (p.mesh) { p.mesh.visible = true; p.mesh.position.copy(p.position); p.mesh.rotation.y = p.heading; }
        cameraSystem.resetForTeleport();
        triggerHaptic(55, 190);
      }
    });
    if (!ok) return;
    elevRiding = true;
    elevBtn.hidden = true;
    if (active.mesh) active.mesh.visible = false;
    triggerHaptic(45, 170);
  });
  const simBtn = hud.querySelector('#btn-simulate');
  const simHud = hud.querySelector('#sim-hud');
  const simHudLabel = hud.querySelector('#sim-hud-label');
  const simHudFill = hud.querySelector('#sim-hud-fill');
  const simHudTime = hud.querySelector('#sim-hud-time');
  const stopSimBtn = hud.querySelector('#btn-stop-sim');
  let railwayRef = null;
  let beachRef = null;
  let boardingActive = false;

  const simulator = new CitySimulator({
    controllerManager,
    cameraSystem,
    onSelectMode: (m) => onSelectMode?.(m),
    onToast: showToast
  });
  simulator.setTrafficSystem(trafficSystem);

  function setRailwaySystem(rs) {
    railwayRef = rs;
    simulator.setRailwaySystem(rs);
  }

  function setBeachSystem(bs) {
    beachRef = bs;
    bs?.setDestroyCallback?.((item, pt) => {
      if (item.kind === 'npc') {
        propsDamage.npcKilled = (propsDamage.npcKilled || 0) + 1;
        police.addHeat(1.0);
        showToast('BEACH NPC DOWN +★', '#ff5a1a', 1400);
      } else if (item.kind === 'boat') {
        missions.addCash(750);
        police.addHeat(1.2);
        destruction.detonate(new THREE.Vector3(pt.x, pt.y + 1.0, pt.z), new THREE.Vector3(0, 1, 0), { blastRadius: 10, damage: 180, color: 0xff6a1a, heat: 0.4, hapticMs: 120, shake: 0.55 }, null);
        showToast(`${item.name} DESTROYED +$750`, '#ff6a1a', 1800);
      } else if (item.kind === 'seagull') {
        propsDamage.propsDestroyed = (propsDamage.propsDestroyed || 0) + 1;
        showToast('SEAGULL DOWN!', '#e2e8f0', 1100);
      } else if (item.kind === 'palm') {
        propsDamage.propsDestroyed = (propsDamage.propsDestroyed || 0) + 1;
        showToast('PALM TREE TOPPLED!', '#4ade80', 1200);
      } else {
        propsDamage.propsDestroyed = (propsDamage.propsDestroyed || 0) + 1;
        showToast(`${item.name} SMASHED!`, '#fde047', 1100);
      }
      cameraSystem.addShake(item.kind === 'boat' ? 0.55 : 0.22);
      triggerHaptic(item.kind === 'boat' ? 120 : 40, 200);
    });
  }

  simBtn.addEventListener('click', () => {
    if (simulator.active) simulator.stop(false);
    else simulator.start();
    simBtn.classList.toggle('active', simulator.active);
    simBtn.textContent = simulator.active ? '⏹ SIM' : '🎬 SIM';
  });
  stopSimBtn.addEventListener('click', () => {
    simulator.stop(false);
    simBtn.classList.remove('active');
    simBtn.textContent = '🎬 SIM';
  });

  function disembarkToStation(dest) {
    boardingActive = false;
    const active = controllerManager.getActiveEntity();
    active.position.set(dest.spawnX, dest.platformY, dest.spawnZ);
    active.heading = dest.spawnYaw;
    active.speed = 0;
    active.verticalVel = 0;
    active._onRoof = true;
    if (active.mesh) {
      active.mesh.visible = true;
      active.mesh.position.copy(active.position);
      active.mesh.rotation.y = active.heading;
    }
    if (active.rig?.reset) active.rig.reset(dest.spawnX, dest.spawnZ, dest.spawnYaw, () => dest.platformY, controllerManager);
    cameraSystem.resetForTeleport();
    showToast(`ARRIVED: ${dest.name.toUpperCase()} STATION`, '#38bdf8', 2400);
    triggerHaptic(90, 180);
  }

  boardTrainBtn.addEventListener('click', () => {
    if (!railwayRef) return;
    if (controllerManager.activeMode === 'car' || controllerManager.activeMode === 'cyclist') onSelectMode?.('person');
    const active = controllerManager.getActiveEntity();
    if (!railwayRef.boardTrain(active.position, { onArrive: disembarkToStation })) return;
    boardingActive = true;
    boardTrainBtn.hidden = true;
    if (active.mesh) active.mesh.visible = false;
    showToast('BOARDED! TOP-SIDE VIEW · 10s', '#38bdf8', 2000);
    triggerHaptic(100, 180);
  });
  skipRideBtn.addEventListener('click', () => railwayRef?.skipRide());
  const modeSwitchEl = document.getElementById('mode-switch');
  let modeBarTimer = null;
  let nearbyVehicleTarget = null;

  function showModeBar(ms = 5000) {
    if (!modeSwitchEl) return;
    modeSwitchEl.classList.add('show-mode-bar');
    clearTimeout(modeBarTimer);
    modeBarTimer = setTimeout(() => modeSwitchEl.classList.remove('show-mode-bar'), ms);
  }

  function findNearestStealableVehicle() {
    if (controllerManager.activeMode !== 'person') return null;
    const p = controllerManager.entities.person.position;
    let best = null;
    let bestD = 7.0;

    // 1. Check player's own parked vehicles
    for (const key of ['car', 'cyclist', 'helicopter', 'ironman', 'boat']) {
      const ent = controllerManager.entities[key];
      if (!ent || !ent.mesh) continue;
      if ((key === 'ironman' || key === 'boat') && !ent.mesh.visible && controllerManager.activeVehicleId !== key) continue;
      const d = Math.hypot(ent.position.x - p.x, ent.position.z - p.z);
      if (d < (key === 'boat' ? 10.0 : bestD) && Math.abs(ent.position.y - p.y) < 4.5) {
        bestD = d;
        best = { type: 'parked', mode: key, dist: d, label: key === 'ironman' ? 'SUIT' : key === 'boat' ? 'BOARD' : 'ENTER' };
      }
    }

    // 2. Check live AI street traffic cars & buses
    const checkTraffic = (list, isBus) => {
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        if (!v || !v.edge || v.x > 90000) continue;
        const d = Math.hypot(v.x - p.x, v.z - p.z);
        const reach = isBus ? 9.5 : bestD;
        if (d < reach && d < bestD + (isBus ? 2.5 : 0)) {
          bestD = d;
          best = { type: 'traffic', vehicle: v, isBus, dist: d, label: isBus ? 'HIJACK BUS' : v.isPolice ? 'STEAL COP' : 'STEAL' };
        }
      }
    };
    checkTraffic(trafficSystem?.cars, false);
    checkTraffic(trafficSystem?.buses, true);

    // 3. Check active Police Cruisers (not airborne drones or water patrol boats)
    for (let i = 0; i < police.units.length; i++) {
      const u = police.units[i];
      if (!u.alive || u.air || u.boat) continue;
      const d = Math.hypot(u.x - p.x, u.z - p.z);
      if (d < 8.5 && d < bestD + 1.5) {
        bestD = d;
        best = { type: 'police', unit: u, dist: d, label: 'STEAL COP' };
      }
    }

    // 4. Check live AI Boats & Yachts cruising on the East River!
    const aiBoats = beachRef?.getAiBoats?.() || [];
    for (let i = 0; i < aiBoats.length; i++) {
      const b = aiBoats[i];
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      if (d < 15.0 && Math.abs(p.y - b.y) < 6.0) {
        bestD = d;
        best = { type: 'ai_boat', boat: b, dist: d, label: b.name?.includes('YACHT') ? 'BOARD YACHT' : 'BOARD BOAT' };
      }
    }
    return best;
  }
  const garageModal = hud.querySelector('#gta-garage-modal');
  const weaponsModal = hud.querySelector('#gta-weapons-modal');

  function updateWeaponUI() {
    const w = WEAPONS[activeWeaponIdx];
    fireBtn.querySelector('.w-ico').textContent = w.icon;
    weaponCycleBtn.querySelector('.w-ico').textContent = w.icon;
    hud.querySelector('#w-cycle-lbl').textContent = w.short;
    hud.querySelectorAll('[data-weapon-idx]').forEach((el) => {
      el.classList.toggle('selected', Number(el.dataset.weaponIdx) === activeWeaponIdx);
    });
  }

  function updateFlightUI() {
    const mode = controllerManager.activeMode;
    const isIron = mode === 'ironman';
    const isHeli = mode === 'helicopter';
    flyToggleBtn.hidden = !isIron;
    boostBtn.hidden = !isIron;
    flyDownBtn.hidden = !(isIron || isHeli);
    jumpUpBtn.hidden = !(isIron || isHeli || mode === 'person');
    exitBtn.hidden = mode === 'person';
    if (isIron) {
      flyToggleBtn.classList.toggle('active', !!controllerManager.entities.ironman?.flying);
      flyToggleBtn.textContent = controllerManager.entities.ironman?.flying ? 'LAND' : 'FLY';
    }
  }

  // Garage drop-and-walk-to-enter animation state (vehicle drops near player; player walks 2-3 steps to enter!)
  let pendingPickup = null;

  function startGarageDropPickup(def) {
    garageModal.classList.add('hidden');
    if (def.id === 'ironman') {
      controllerManager.applyGarageVehicle(def, activeSuitStyle);
      propsDamage.repairCar();
      onSelectMode?.(controllerManager.activeMode);
      showModeBar(5000);
      updateFlightUI();
      renderGarage();
      showToast('IRON MAN SUIT ENGAGED! TAP FLY', '#5be8ff', 2000);
      triggerHaptic(55, 210);
      return;
    }
    if (def.mode === 'boat') {
      controllerManager.applyGarageVehicle(def, activeSuitStyle);
      propsDamage.repairCar();
      onSelectMode?.('boat');
      showModeBar(5000);
      updateFlightUI();
      renderGarage();
      showToast(`${def.name.toUpperCase()} LAUNCHED IN EAST RIVER!`, '#38bdf8', 2200);
      triggerHaptic(55, 200);
      return;
    }

    // Drop vehicle right at the player's spot & immediately seat them inside ready to drive!
    const prev = controllerManager.getActiveEntity();
    const px = prev.position.x, pz = prev.position.z, h = prev.heading;
    const ent = controllerManager.applyGarageVehicle(def, activeSuitStyle);
    const vGroundY = controllerManager.getGroundHeight(px, pz, def.mode === 'helicopter' ? 'person' : def.mode);
    if (ent) {
      ent.position.set(px, def.mode === 'helicopter' ? Math.max(vGroundY + 0.25, vGroundY) : vGroundY, pz);
      ent.heading = h;
      ent.speed = 0;
      if (ent.mesh) {
        ent.mesh.visible = true;
        ent.mesh.position.copy(ent.position);
        ent.mesh.rotation.y = h;
      }
      if (def.mode === 'cyclist' && ent.riderCrowd) {
        ent.riderCrowd.meshes.forEach((m) => { m.visible = true; });
        if (ent.helmet) ent.helmet.visible = true;
      }
    }
    propsDamage.repairCar();
    onSelectMode?.(controllerManager.activeMode);
    showModeBar(5000);
    updateFlightUI();
    renderGarage();
    destruction.spawnSparks(new THREE.Vector3(px, vGroundY + 0.4, pz), new THREE.Vector3(0, 1, 0), 8, 0xfde047, 10);
    cameraSystem.addShake(0.2);
    showToast(`${def.name.toUpperCase()} READY — DRIVE!`, '#4ade80', 1800);
    triggerHaptic(50, 200);
  }

  // GTA-style Punch & Pull-Out-Driver Hijack Animation state + tumbling ejected driver pool
  let pendingHijack = null;
  const ejectedDrivers = [];
  function spawnEjectedDriver(x, y, z, outX, outZ, shirtColor = 0x3b82f6) {
    const g = new THREE.Group();
    const skinMat = new THREE.MeshStandardNodeMaterial({ color: 0xe0ac69, roughness: 0.7 });
    const shirtMat = new THREE.MeshStandardNodeMaterial({ color: shirtColor, roughness: 0.8 });
    const pantsMat = new THREE.MeshStandardNodeMaterial({ color: 0x1e293b, roughness: 0.85 });
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.22), shirtMat);
    torso.position.y = 0.95;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), skinMat);
    head.position.y = 1.38;
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.65, 0.20), pantsMat);
    legs.position.y = 0.36;
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.12), shirtMat);
    armL.position.set(-0.28, 0.96, 0);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.12), shirtMat);
    armR.position.set(0.28, 0.96, 0);
    g.add(torso, head, legs, armL, armR);
    g.position.set(x, y + 0.3, z);
    scene.add(g);
    ejectedDrivers.push({
      mesh: g, vx: outX * 5.8, vy: 3.4, vz: outZ * 5.8,
      rotX: 3.5, rotZ: -2.8, life: 2.3, rested: false
    });
  }

  function finishHijack(hj) {
    if (hj.target.type === 'traffic') {
      const v = hj.target.vehicle;
      const carColor = v.paint ? new THREE.Color(v.paint[0], v.paint[1], v.paint[2]).getHex() : 0xd91a2a;
      v.edge = null;
      v.speed = 0;
      v.x = 99999;
      v.z = 99999;
      const playerCar = controllerManager.entities.car;
      playerCar.position.set(hj.vx, controllerManager.getGroundHeight(hj.vx, hj.vz, 'car'), hj.vz);
      playerCar.heading = hj.vyaw;
      playerCar.speed = 0;
      playerCar.vx = playerCar.vz = 0;
      if (hj.target.isBus) {
        playerCar.setCustomModel?.('nyc-bus');
        playerCar.label = 'Hijacked NYC Bus';
        controllerManager.carDriveConfig = { speed: 29, reverseSpeed: 10, acceleration: 4.5, powerSpeed: 14, rolling: 0.18, drag: 0.0014, coast: 0.55, brake: 9.0, wheelbase: 5.2, grip: 9, cornering: 8.5 };
      } else if (v.isPolice) {
        playerCar.setCustomModel?.('police-car');
        playerCar.label = 'Stolen Police Cruiser';
        controllerManager.carDriveConfig = { speed: 48, reverseSpeed: 12, acceleration: 6.8, powerSpeed: 17, rolling: 0.18, drag: 0.0012, coast: 0.6, brake: 10.5, wheelbase: 2.76, grip: 11, cornering: 11.5 };
      } else {
        const bt = v.bodyType || 'sedan';
        if (bt === 'taxi') {
          playerCar.setCustomModel?.(null);
          playerCar.label = 'Stolen NYC Taxi';
          controllerManager.carDriveConfig = { speed: 42, reverseSpeed: 11, acceleration: 5.4, powerSpeed: 16, rolling: 0.18, drag: 0.0012, coast: 0.6, brake: 9.5, wheelbase: 2.76, grip: 10, cornering: 11 };
        } else {
          playerCar.setStolenTrafficModel?.(bt, carColor);
          const labels = {
            sedan: 'Stolen Sedan',
            suv: 'Stolen SUV',
            minivan: 'Stolen Minivan',
            pickup: 'Stolen Pickup Truck',
            van: 'Stolen Cargo Van'
          };
          const cfgs = {
            sedan:   { speed: 44, reverseSpeed: 11, acceleration: 5.8, powerSpeed: 16, rolling: 0.18, drag: 0.0012, coast: 0.6, brake: 9.8, wheelbase: 2.76, grip: 10.5, cornering: 11.2 },
            suv:     { speed: 40, reverseSpeed: 11, acceleration: 5.0, powerSpeed: 15, rolling: 0.18, drag: 0.0013, coast: 0.58, brake: 9.2, wheelbase: 2.8, grip: 10, cornering: 10.2 },
            minivan: { speed: 36, reverseSpeed: 10, acceleration: 4.5, powerSpeed: 14, rolling: 0.18, drag: 0.0014, coast: 0.56, brake: 8.8, wheelbase: 3.0, grip: 9.5, cornering: 9.5 },
            pickup:  { speed: 38, reverseSpeed: 10, acceleration: 4.8, powerSpeed: 15, rolling: 0.18, drag: 0.0014, coast: 0.56, brake: 9.0, wheelbase: 3.4, grip: 9.5, cornering: 9.4 },
            van:     { speed: 34, reverseSpeed: 10, acceleration: 4.2, powerSpeed: 13.5, rolling: 0.18, drag: 0.0015, coast: 0.55, brake: 8.6, wheelbase: 3.4, grip: 9.2, cornering: 8.8 }
          };
          playerCar.label = labels[bt] || 'Stolen Car';
          controllerManager.carDriveConfig = cfgs[bt] || cfgs.sedan;
        }
      }
      propsDamage.repairCar();
      controllerManager.setMode('car');
      onSelectMode?.('car');
      cameraSystem.resetForTeleport();
      police.addHeat(v.isPolice ? 1.4 : hj.target.isBus ? 1.1 : 0.75);
      const stolenMsg = hj.target.isBus
        ? '🚌 BUS HIJACKED! +★'
        : v.isPolice
          ? '🚓 POLICE CAR STOLEN! +★★'
          : ({ van: '🚐 VAN STOLEN! +★', pickup: '🛻 PICKUP STOLEN! +★', minivan: '🚐 MINIVAN STOLEN! +★', suv: '🚙 SUV STOLEN! +★', taxi: '🚕 TAXI STOLEN! +★' }[v.bodyType] || '🚗 SEDAN STOLEN! +★');
      showToast(stolenMsg, '#ff5a1a', 1900);
    } else if (hj.target.type === 'police') {
      const u = hj.target.unit;
      u.alive = false;
      u.mesh.removeFromParent();
      const playerCar = controllerManager.entities.car;
      playerCar.setCustomModel?.('police-car');
      playerCar.position.set(hj.vx, controllerManager.getGroundHeight(hj.vx, hj.vz, 'car'), hj.vz);
      playerCar.heading = hj.vyaw;
      playerCar.speed = 0;
      playerCar.vx = playerCar.vz = 0;
      playerCar.label = 'Stolen Police Cruiser';
      controllerManager.carDriveConfig = { speed: 48, reverseSpeed: 12, acceleration: 6.8, powerSpeed: 17, rolling: 0.18, drag: 0.0012, coast: 0.6, brake: 10.5, wheelbase: 2.76, grip: 11, cornering: 11.5 };
      propsDamage.repairCar();
      controllerManager.setMode('car');
      onSelectMode?.('car');
      cameraSystem.resetForTeleport();
      police.addHeat(1.4);
      showToast('🚓 POLICE CAR STOLEN! +★★', '#ff5a1a', 1900);
    }
    updateFlightUI();
    showModeBar(5000);
    triggerHaptic(75, 220);
  }

  // Build Garage cards
  const garageGrid = hud.querySelector('#gta-garage-grid');
  function renderGarage() {
    garageGrid.innerHTML = GARAGE_VEHICLES.map((v) => `
      <button class="gta-card ${v.id === 'ironman' ? 'ironman-card' : ''} ${controllerManager.activeVehicleId === v.id ? 'selected' : ''}" data-veh-id="${v.id}" type="button">
        <span class="c-ico">${v.icon}</span>
        <span class="c-name">${v.name}</span>
        <span class="c-sub">${v.type} · ${Math.round(v.speed * 2.237)} mph</span>
        <span class="c-badge">${v.badge}</span>
      </button>
    `).join('');
    garageGrid.querySelectorAll('[data-veh-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const def = GARAGE_VEHICLES.find((x) => x.id === btn.dataset.vehId);
        if (!def) return;
        startGarageDropPickup(def);
      });
    });

    const styleRow = hud.querySelector('#gta-suit-styles');
    styleRow.innerHTML = `<span style="font-size:11px;color:#94a3b8;align-self:center;font-weight:700;">SUIT FINISH:</span>` +
      SUIT_STYLES.map((s) => `
        <button class="gta-style-btn ${activeSuitStyle === s.id ? 'active' : ''}" data-suit-style="${s.id}" type="button">${s.name}</button>
      `).join('');
    styleRow.querySelectorAll('[data-suit-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSuitStyle = btn.dataset.suitStyle;
        if (controllerManager.entities.ironman) {
          controllerManager.entities.ironman.suit.setStyle(activeSuitStyle);
        }
        renderGarage();
      });
    });
  }

  // Build Weapons Bag cards
  const weaponsGrid = hud.querySelector('#gta-weapons-grid');
  function renderWeapons() {
    weaponsGrid.innerHTML = WEAPONS.map((w, idx) => `
      <button class="gta-card ${idx === activeWeaponIdx ? 'selected' : ''}" data-weapon-idx="${idx}" type="button">
        <span class="c-ico">${w.icon}</span>
        <span class="c-name">${w.name}</span>
        <span class="c-sub">${w.desc}</span>
        <span class="c-badge">DMG ${w.damage} · R ${Math.round(w.blastRadius)}m</span>
      </button>
    `).join('');
    weaponsGrid.querySelectorAll('[data-weapon-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeWeaponIdx = Number(btn.dataset.weaponIdx);
        updateWeaponUI();
        weaponsModal.classList.add('hidden');
        showToast(`${WEAPONS[activeWeaponIdx].name.toUpperCase()} EQUIPPED`, '#7dd3fc', 1400);
      });
    });
  }

  // Wire Buttons
  hud.querySelector('#btn-open-map-gta').addEventListener('click', () => onOpenMap?.());
  hud.querySelector('#btn-open-garage').addEventListener('click', () => { renderGarage(); garageModal.classList.remove('hidden'); });
  hud.querySelector('#btn-close-garage').addEventListener('click', () => garageModal.classList.add('hidden'));
  hud.querySelector('#btn-open-weapons').addEventListener('click', () => { renderWeapons(); weaponsModal.classList.remove('hidden'); });
  hud.querySelector('#btn-close-weapons').addEventListener('click', () => weaponsModal.classList.add('hidden'));
  hud.querySelector('#btn-reset-city').addEventListener('click', () => {
    destruction.resetCity();
    propsDamage.repairCar();
    beachRef?.resetAll?.();
    police.clearWanted(false);
    showToast('CITY REBUILT & CAR REPAIRED!', '#4ade80', 1800);
  });

  weaponCycleBtn.addEventListener('click', () => {
    renderWeapons();
    weaponsModal.classList.remove('hidden');
  });

  // True per-pointer multitouch hold helper: lets player drive/fly with left thumb while holding FIRE / BOOST / UP / DOWN with right thumb!
  const activeHoldReleases = [];
  const bindHold = (btn, onChange, onStart = null) => {
    const heldIds = new Set();
    const sync = () => {
      const active = heldIds.size > 0;
      btn.classList.toggle('pressed', active);
      onChange(active);
    };
    const releaseId = (id) => {
      if (!heldIds.delete(id)) return;
      if (btn.hasPointerCapture?.(id)) btn.releasePointerCapture(id);
      sync();
    };
    const releaseAll = () => {
      if (heldIds.size === 0) return;
      for (const id of [...heldIds]) {
        if (btn.hasPointerCapture?.(id)) btn.releasePointerCapture(id);
      }
      heldIds.clear();
      sync();
    };
    activeHoldReleases.push(releaseAll);
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      heldIds.add(e.pointerId);
      btn.setPointerCapture?.(e.pointerId);
      sync();
      onStart?.();
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      btn.addEventListener(ev, (e) => releaseId(e.pointerId));
    }
  };
  const releaseAllHolds = () => { for (const fn of activeHoldReleases) fn(); };
  window.addEventListener('blur', releaseAllHolds);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAllHolds(); });

  // Fire button (true multitouch hold for continuous firing while driving, flying, or walking!)
  bindHold(fireBtn, (v) => { fireHeld = v; }, () => fireNow());

  // Fly toggle + Boost + Up/Down controls (each independent per-finger pointer!)
  flyToggleBtn.addEventListener('click', () => {
    const flying = controllerManager.toggleIronManFlight();
    updateFlightUI();
    showToast(flying ? 'THRUSTERS IGNITED' : 'LANDING MODE', flying ? '#5be8ff' : '#fde047', 1100);
    triggerHaptic(35, 160);
  });

  bindHold(boostBtn, (v) => { controllerManager.boosting = v; boostBtn.classList.toggle('active', v); });
  bindHold(jumpUpBtn, (v) => controllerManager.setTouchInput('up', v ? 1 : 0));
  bindHold(flyDownBtn, (v) => controllerManager.setTouchInput('down', v ? 1 : 0));

  // Smart EXIT: lands on building rooftop, lawn, or road directly below when flying!
  exitBtn.addEventListener('click', () => {
    const res = controllerManager.exitActiveVehicle();
    onSelectMode?.('person');
    updateFlightUI();
    showModeBar(5000);
    if (res.rooftop) showToast(`LANDED ON ROOFTOP (${Math.round(res.y)}m)`, '#38bdf8', 1800);
    else if (res.landed) showToast('TOUCHDOWN ON STREET', '#4ade80', 1400);
    else showToast('EXITED VEHICLE', '#fde047', 1100);
    triggerHaptic(30, 140);
  });

  // STEAL / ENTER nearest vehicle when walking (with punch + pull-out-driver hijack animation!)
  stealBtn.addEventListener('click', () => {
    if (pendingHijack) return;
    const target = nearbyVehicleTarget || findNearestStealableVehicle();
    if (!target) return;
    if (target.type === 'parked') {
      controllerManager.setMode(target.mode);
      onSelectMode?.(target.mode);
      showToast(`ENTERED ${target.mode.toUpperCase()}`, '#4ade80', 1300);
      updateFlightUI();
      showModeBar(5000);
      stealBtn.hidden = true;
      return;
    }
    if (target.type === 'ai_boat') {
      const b = target.boat;
      const isYacht = /YACHT/i.test(b.name || '');
      const bx = b.x, bz = b.z, bh = b.mesh?.rotation?.y || 0;
      beachRef?.takeAiBoat?.(b);
      const boatEnt = controllerManager.entities.boat;
      if (boatEnt) {
        boatEnt.setCustomModel?.(isYacht ? 'yacht' : 'boat');
        boatEnt.position.set(bx, beachRef?.waterY ?? -2.2, bz);
        boatEnt.heading = bh;
        boatEnt.speed = 0;
        boatEnt.mesh.visible = true;
        boatEnt.mesh.position.copy(boatEnt.position);
        boatEnt.mesh.rotation.y = bh;
      }
      propsDamage.repairCar();
      controllerManager.setMode('boat');
      onSelectMode?.('boat');
      showToast(isYacht ? '🛥️ BOARDED YACHT — READY!' : '🚤 BOARDED SPEEDBOAT — READY!', '#38bdf8', 1900);
      updateFlightUI();
      showModeBar(5000);
      stealBtn.hidden = true;
      return;
    }
    // Street car / bus / police cruiser -> play Punch & Pull-Out-Driver animation before entering!
    const src = target.type === 'police' ? target.unit : target.vehicle;
    const vx = src.x, vz = src.z, vyaw = target.type === 'police' ? (src.heading || 0) : (src.yaw || 0);
    if (target.type === 'traffic') src.speed = 0;
    else { src.vx = 0; src.vz = 0; }
    const outX = -Math.cos(vyaw), outZ = Math.sin(vyaw);
    const doorX = vx + outX * 1.45, doorZ = vz + outZ * 1.45;
    pendingHijack = {
      target, vx, vz, vyaw, outX, outZ, doorX, doorZ,
      t: 0, punched: false, duration: 0.98
    };
    stealBtn.hidden = true;
    showToast('👊 PUNCHING & PULLING DRIVER OUT!', '#fb923c', 1100);
    triggerHaptic(35, 170);
  });

  // Keyboard shortcuts for desktop testing too (F fire, G garage, Tab weapons, R fly)
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyF') { fireHeld = true; fireNow(); }
    if (e.code === 'KeyG') { renderGarage(); garageModal.classList.toggle('hidden'); }
    if (e.code === 'KeyX') { renderWeapons(); weaponsModal.classList.toggle('hidden'); }
    if (e.code === 'KeyR' && controllerManager.activeMode === 'ironman') {
      controllerManager.toggleIronManFlight();
      updateFlightUI();
    }
    if (e.code === 'KeyT') setTapAim(!tapToAimEnabled);
    if (e.code === 'ShiftLeft') controllerManager.boosting = true;
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyF') fireHeld = false;
    if (e.code === 'ShiftLeft') controllerManager.boosting = false;
  });

  // Tap / Left-Click anywhere on the 3D canvas to aim & fire when the checkmark is ON!
  const canvasTapTracker = new Map();
  const canTapFireEvent = (e) => {
    if (!tapToAimEnabled) return false;
    if (simulator.active || elevRiding || boardingActive || police.bustedActive) return false;
    if (!garageModal.classList.contains('hidden') || !weaponsModal.classList.contains('hidden') || !creditsModal.classList.contains('hidden')) return false;
    const fm = document.getElementById('fullmap-modal');
    if (fm && !fm.classList.contains('hidden')) return false;
    const t = e.target;
    if (!t || (t.tagName !== 'CANVAS' && t.id !== 'canvas-container')) return false;
    if (t.closest?.('#minimap-card, #fullmap-modal, .popover, .gta-hud, .hud')) return false;
    return true;
  };
  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !canTapFireEvent(e)) return;
    if (e.pointerType === 'mouse') {
      // Desktop left-click fires instantly at cursor location!
      fireNow({ x: e.clientX, y: e.clientY });
    } else {
      canvasTapTracker.set(e.pointerId, { x: e.clientX, y: e.clientY, t: performance.now() });
    }
  }, { passive: true });
  window.addEventListener('pointerup', (e) => {
    const start = canvasTapTracker.get(e.pointerId);
    if (!start) return;
    canvasTapTracker.delete(e.pointerId);
    if (!canTapFireEvent(e)) return;
    const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    const dur = performance.now() - start.t;
    if (moved < 24 && dur < 450) {
      fireNow({ x: e.clientX, y: e.clientY });
    }
  }, { passive: true });
  window.addEventListener('pointercancel', (e) => canvasTapTracker.delete(e.pointerId), { passive: true });

  // Android back button closes modals cleanly before minimizing app
  window.__onAndroidBack = () => {
    if (!bustedModal.classList.contains('hidden')) {
      bustedRespawnBtn.click();
      return true;
    }
    if (simulator.active) {
      simulator.stop(false);
      simBtn.classList.remove('active');
      simBtn.textContent = '🎬 SIM';
      return true;
    }
    const stModal = document.getElementById('station-confirm-modal');
    if (stModal && !stModal.classList.contains('hidden')) { stModal.classList.add('hidden'); return true; }
    if (!creditsModal.classList.contains('hidden')) { creditsModal.classList.add('hidden'); return true; }
    if (!garageModal.classList.contains('hidden')) { garageModal.classList.add('hidden'); return true; }
    if (!weaponsModal.classList.contains('hidden')) { weaponsModal.classList.add('hidden'); return true; }
    return false;
  };

  function getMuzzleWorld() {
    const ent = controllerManager.getActiveEntity();
    const h = ent.heading || 0;
    const mode = controllerManager.activeMode;
    const isBus = mode === 'car' && ent.getActiveModelKey?.() === 'nyc-bus';
    const fwd = isBus ? 5.8 : mode === 'boat' ? 3.8 : mode === 'helicopter' ? 3.2 : mode === 'car' ? 2.6 : mode === 'ironman' ? 1.8 : 1.4;
    const up = isBus ? 2.4 : mode === 'boat' ? 1.9 : mode === 'helicopter' ? 1.4 : mode === 'car' ? 1.6 : 1.35;
    return new THREE.Vector3(
      ent.position.x + Math.sin(h) * fwd,
      ent.position.y + up,
      ent.position.z + Math.cos(h) * fwd
    );
  }

  function fireNow(screenPt = null) {
    if (fireCooldown > 0) return;
    const w = WEAPONS[activeWeaponIdx];
    fireCooldown = w.fireRate;

    const ent = controllerManager.getActiveEntity();
    if (ent.type === 'ironman') ent.firingTimer = 0.25;

    const muzzle = getMuzzleWorld();
    const { origin, dir } = screenPt
      ? cameraSystem.getAimRayAtScreen(screenPt.x, screenPt.y)
      : cameraSystem.getAimRay();
    const lockTarget = findNearestApproxTarget(origin, dir, w.range, screenPt);
    const lockUnit = lockTarget?.kind === 'police' ? lockTarget.unit : null;
    const aimHit = lockTarget ? null : destruction.raycast(origin, dir, w.range);
    const targetPt = lockTarget
      ? lockTarget.point
      : (aimHit ? aimHit.point : new THREE.Vector3().copy(origin).addScaledVector(dir, w.range));
    const shootDir = new THREE.Vector3().subVectors(targetPt, muzzle).normalize();

    if (screenPt) {
      showTapPing(screenPt.x, screenPt.y, !!lockTarget);
    }

    if (w.instant) {
      const pellets = w.pellets || 1;
      for (let i = 0; i < pellets; i++) {
        const d = shootDir.clone();
        if (w.spread) {
          d.x += (Math.random() - 0.5) * w.spread;
          d.y += (Math.random() - 0.5) * w.spread;
          d.z += (Math.random() - 0.5) * w.spread;
          d.normalize();
        }
        if (lockTarget && (i === 0 || !w.spread)) {
          destruction.spawnBeam(muzzle, targetPt, w.color, w.beam ? 0.42 : w.id === 'shotgun' ? 0.09 : 0.12, w.beam ? 0.16 : 0.10);
          destruction.detonate(targetPt, new THREE.Vector3(0, 1, 0), w, null);
          reticleEl.classList.add('hit-flash');
          setTimeout(() => reticleEl.classList.remove('hit-flash'), 90);
          continue;
        }
        const hit = destruction.raycast(muzzle, d, w.range);
        const beachHit = beachRef?.damageRay?.(muzzle, d, hit ? hit.dist || w.range : w.range, w.damage || 100);
        const end = beachHit ? beachHit.point : (hit ? hit.point : new THREE.Vector3().copy(muzzle).addScaledVector(d, w.range));
        destruction.spawnBeam(muzzle, end, w.color, w.beam ? 0.42 : w.id === 'shotgun' ? 0.09 : 0.12, w.beam ? 0.16 : 0.10);
        if (beachHit || hit) {
          if (hit && !beachHit) destruction.detonate(hit.point, hit.normal, w, hit.building || null);
          reticleEl.classList.add('hit-flash');
          setTimeout(() => reticleEl.classList.remove('hit-flash'), 90);
        }
      }
    } else {
      destruction.spawnProjectile(muzzle, shootDir, w, lockUnit);
      triggerHaptic(w.hapticMs * 0.4, 150);
    }
  }

  updateWeaponUI();
  updateFlightUI();
  renderGarage();
  renderWeapons();

  let uiTimer = 0;
  function update(dt, elapsed, skipSimStep = false) {
    fireCooldown = Math.max(0, fireCooldown - dt);
    if (fireHeld && fireCooldown <= 0) fireNow();

    destruction.update(dt, cameraSystem.camera.position);
    if (!simulator.active) propsDamage.update(dt, elapsed);
    if (!simulator.active) police.update(dt, elapsed);
    if (!skipSimStep) simulator.update(dt, elapsed);

    // Animate real Hand-Punch & Pull-Out-Driver Hijack sequence (zero spark bubbles!)
    if (pendingHijack && !simulator.active) {
      const hj = pendingHijack;
      hj.t += dt;
      const p = controllerManager.entities.person;
      const gy = controllerManager.getGroundHeight(hj.doorX, hj.doorZ, 'person');
      const prog = Math.min(1, hj.t / hj.duration);
      p.position.x += (hj.doorX - p.position.x) * Math.min(1, dt * 14);
      p.position.z += (hj.doorZ - p.position.z) * Math.min(1, dt * 14);
      p.position.y = gy;
      p.heading = Math.atan2(hj.vx - p.position.x, hj.vz - p.position.z);
      p.speed = 0;
      p.punching = true;
      p.punchPhase = prog;
      if (p.mesh) { p.mesh.position.copy(p.position); p.mesh.rotation.y = p.heading; }
      if (!hj.punched && prog >= 0.44) {
        hj.punched = true;
        cameraSystem.addShake(0.28);
        triggerHaptic(105, 235);
        const shirtCol = hj.target.type === 'police' || hj.target.vehicle?.isPolice ? 0x1e3a8a : hj.target.isBus ? 0x0284c7 : 0xef4444;
        spawnEjectedDriver(hj.doorX, gy, hj.doorZ, hj.outX, hj.outZ, shirtCol);
      }
      if (hj.t >= hj.duration) {
        p.punching = false;
        p.punchPhase = 0;
        finishHijack(hj);
        pendingHijack = null;
      }
    }

    // Update tumbling ejected drivers pulled out of stolen vehicles!
    for (let i = ejectedDrivers.length - 1; i >= 0; i--) {
      const dr = ejectedDrivers[i];
      dr.life -= dt;
      if (dr.life <= 0) {
        dr.mesh.removeFromParent();
        ejectedDrivers.splice(i, 1);
        continue;
      }
      if (!dr.rested) {
        dr.vy -= 18 * dt;
        dr.mesh.position.x += dr.vx * dt;
        dr.mesh.position.y += dr.vy * dt;
        dr.mesh.position.z += dr.vz * dt;
        dr.mesh.rotation.x += dr.rotX * dt;
        dr.mesh.rotation.z += dr.rotZ * dt;
        if (dr.mesh.position.y <= 0.25) {
          dr.mesh.position.y = 0.25;
          if (Math.abs(dr.vy) > 1.8) {
            dr.vy = -dr.vy * 0.3;
            dr.vx *= 0.5;
            dr.vz *= 0.5;
          } else {
            dr.rested = true;
          }
        }
      }
    }

    const ent = controllerManager.getActiveEntity();

    // Update 60s Simulator HUD
    const simState = simulator.getState();
    if (simState) {
      simHud.classList.remove('hidden');
      simHudLabel.textContent = simState.label;
      simHudFill.style.width = `${Math.round(simState.progress * 100)}%`;
      simHudTime.textContent = `${simState.remaining.toFixed(1)}s left`;
      simBtn.classList.add('active');
      simBtn.textContent = '⏹ SIM';
      reticleEl.style.opacity = '0';
    } else {
      simHud.classList.add('hidden');
      simBtn.classList.remove('active');
      simBtn.textContent = '🎬 SIM';
    }

    // Update Elevator side-cam UP/DOWN indicator every frame
    const elevState = railwayRef?.getElevatorState?.();
    if (elevState) {
      elevHud.classList.toggle('hidden', !!simState);
      elevBtn.hidden = true;
      elevHudLabel.textContent = elevState.direction === 'up'
        ? `🛗 Rising to ${elevState.stationName}...`
        : `🛗 Exiting ${elevState.stationName} to Street...`;
      elevHudFill.style.width = `${Math.round(elevState.progress * 100)}%`;
      reticleEl.style.opacity = '0';
    } else {
      elevHud.classList.add('hidden');
      if (elevRiding && ent.mesh) { elevRiding = false; ent.mesh.visible = true; }
    }

    // Update 30-second Police Tackle / Struggle warning bar every frame
    if (!simState && !police.bustedActive && police.stars > 0 && police.struggleTimer > 0.05) {
      tackleHud.classList.remove('hidden');
      const rem = Math.max(0, police.struggleRemaining);
      const pct = Math.max(0, Math.min(100, (rem / TACKLE_STRUGGLE_DURATION) * 100));
      tackleLabel.textContent = `🚨 POLICE TACKLING! STRUGGLE ${rem.toFixed(1)}s`;
      tackleFill.style.width = `${pct.toFixed(1)}%`;
    } else {
      tackleHud.classList.add('hidden');
    }

    // Update 10-second slow top-side train ride HUD & fade every frame for buttery smoothness
    const ride = railwayRef?.getRideState?.();
    if (ride) {
      trainRideHud.classList.toggle('hidden', !!simState);
      stationEtaPill.classList.add('hidden');
      boardTrainBtn.hidden = true;
      trainRideLabel.textContent = `🚆 ${ride.fromName} → ${ride.toName}`;
      trainRideFill.style.width = `${Math.round(ride.progress * 100)}%`;
      trainRideTime.textContent = `${ride.remaining.toFixed(1)}s`;
      trainFadeEl.style.opacity = String(ride.fade.toFixed(3));
      reticleEl.style.opacity = '0';
    } else {
      trainRideHud.classList.add('hidden');
      trainFadeEl.style.opacity = '0';
      if (!simState && !elevState) reticleEl.style.opacity = '1';
      if (boardingActive && ent.mesh) { boardingActive = false; ent.mesh.visible = true; }
    }

    const mInfo = missions.update({
      activeVehicleId: controllerManager.activeVehicleId,
      playerY: ent.position.y
    }, elapsed);

    uiTimer += dt;
    if (uiTimer >= 0.12) {
      uiTimer = 0;
      updateFlightUI();
      if (!ride && controllerManager.activeMode === 'person') {
        nearbyVehicleTarget = findNearestStealableVehicle();
        if (nearbyVehicleTarget) {
          stealBtn.hidden = false;
          stealLbl.textContent = nearbyVehicleTarget.label;
        } else {
          stealBtn.hidden = true;
        }
      } else {
        nearbyVehicleTarget = null;
        stealBtn.hidden = true;
      }

      // Station Elevator UP / DOWN button (at street level OR on elevated station platform!)
      if (!ride && !simState && !elevState && railwayRef && controllerManager.activeMode !== 'helicopter' && controllerManager.activeMode !== 'ironman') {
        const elSt = railwayRef.getElevatorStatus(ent.position);
        if (elSt) {
          elevTarget = elSt;
          elevBtn.hidden = false;
          elevBtn.textContent = elSt.direction === 'up' ? '🛗 UP' : '🛗 DOWN';
        } else {
          elevTarget = null;
          elevBtn.hidden = true;
        }
      } else {
        elevTarget = null;
        elevBtn.hidden = true;
      }

      // Station ETA & BOARD TRAIN prompt when standing on a station platform!
      if (!ride && !simState && railwayRef) {
        const st = railwayRef.getStationStatus(ent.position);
        if (st) {
          stationEtaPill.classList.remove('hidden');
          if (st.boardable) {
            stationEtaPill.classList.add('ready');
            stationEtaPill.textContent = `🚆 ${st.fromStation.name} → ${st.toStation.name} · BOARD NOW!`;
            boardTrainBtn.hidden = false;
          } else {
            stationEtaPill.classList.remove('ready');
            stationEtaPill.textContent = `🚆 Next train in ${st.etaSec}s · ${st.fromStation.name}`;
            boardTrainBtn.hidden = true;
          }
        } else {
          stationEtaPill.classList.add('hidden');
          boardTrainBtn.hidden = true;
        }
      }
      cashEl.textContent = `$${missions.cash.toLocaleString('en-US')}`;
      if (xpBadgeEl) xpBadgeEl.textContent = `LVL ${missions.level} · ${missions.xp}XP`;
      statsMiniEl.textContent = `🏚${destruction.collapsedCount} 🚓${police.destroyedCount} 👤${propsDamage.npcKilled} 🌳${propsDamage.propsDestroyed}`;
      const pHp = Math.max(0, Math.min(100, Math.round(police.playerHp)));
      hpFill.style.width = `${pHp}%`;
      hpLabel.textContent = `❤️ PLAYER ${pHp}%`;

      // Separate Vehicle Health bar + pulsing <20% exit warning!
      const mMode = controllerManager.activeMode;
      const inVeh = (mMode === 'car' || mMode === 'cyclist' || mMode === 'helicopter' || mMode === 'boat') && !simState && !ride && !elevState;
      if (inVeh) {
        const vHp = propsDamage.vehicleHealth;
        const vIcon = mMode === 'cyclist' ? '🏍️' : mMode === 'helicopter' ? '🚁' : mMode === 'boat' ? '🛥️' : '🚗';
        vehHpRow.classList.remove('hidden');
        vehHpLabel.textContent = `${vIcon} VEHICLE ${vHp}%`;
        vehHpFill.style.width = `${vHp}%`;
        vehHpFill.classList.toggle('low', vHp < 50 && vHp >= 20);
        vehHpFill.classList.toggle('crit', vHp < 20);
        const isCrit = vHp < 20;
        vehCritWarn.classList.toggle('hidden', !isCrit);
        exitBtn.classList.toggle('crit-exit', isCrit);
      } else {
        vehHpRow.classList.add('hidden');
        vehCritWarn.classList.add('hidden');
        exitBtn.classList.remove('crit-exit');
      }
      mTitle.textContent = `MISSION ${missions.completedCount + 1}: ${mInfo.mission.title}`;
      mDesc.textContent = mInfo.mission.desc;
      mProgFill.style.width = `${Math.round(mInfo.progress * 100)}%`;
      mProgText.textContent = mInfo.text;

      // Wanted Stars & Distance/Altitude Escape Readout
      starsEls.forEach((el, idx) => {
        const active = idx < police.stars;
        el.classList.toggle('active', active);
        el.classList.toggle('flashing', active && !police.isEscaping);
        el.classList.toggle('escaping', active && police.isEscaping);
      });
      if (police.stars > 0) {
        escapeBar.classList.add('show');
        tapAimWrap.classList.toggle('police-alert', police.units.length > 0 && !tapToAimEnabled);
        if (!police.policeDispatched && police.dispatchTimer > 0) {
          escapeBar.classList.remove('safe');
          escapeBar.textContent = `🚓 POLICE ARRIVING IN ${police.dispatchTimer.toFixed(1)}s`;
        } else if (police.isEscaping) {
          const needTime = 4.8 + (police.stars - 1) * 0.65;
          const rem = Math.max(0, needTime - police.evadeTimer).toFixed(1);
          escapeBar.classList.add('safe');
          escapeBar.textContent = `SAFE! CLEARING IN ${rem}s`;
        } else {
          escapeBar.classList.remove('safe');
          const dH = Number.isFinite(police.nearestDistH) ? Math.round(police.nearestDistH) : 0;
          const alt = Math.round(ent.position.y);
          escapeBar.textContent = `ESCAPE: ${dH}/${ESCAPE_DIST_H}m  OR  ↑${alt}/${ESCAPE_DIST_V}m`;
        }
      } else {
        escapeBar.classList.remove('show', 'safe');
        tapAimWrap.classList.remove('police-alert');
      }
      tapAimWrap.classList.toggle('hidden', !!simState || !!ride || !!elevState);
    }
  }

  return {
    update,
    setRailwaySystem,
    setBeachSystem,
    simulator,
    destruction,
    propsDamage,
    police,
    missions,
    updateFlightUI,
    showModeBar,
    showToast
  };
}
