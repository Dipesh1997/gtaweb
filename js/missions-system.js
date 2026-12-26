// GTA-style Mission System — escalating Midtown objectives with cash rewards & 3D beacon pillar!
import * as THREE from 'three/webgpu';
import { TELEPORT_LOCATIONS } from './city-config.js';

export const MISSION_LIST = [
  {
    id: 'demo_start',
    title: 'First Blast',
    desc: 'Deal $2,500 in city destruction using your Weapons Bag',
    target: 2500,
    reward: 1500,
    waypointKey: 'timessq',
    check: (s) => Math.min(2500, s.missionDamage),
    format: (v, t) => `$${v} / $${t}`
  },
  {
    id: 'iron_flight',
    title: 'Suit Up: Mark 85',
    desc: 'Open GARAGE → equip Iron Man Suit → fly above 60 m',
    target: 60,
    reward: 2500,
    waypointKey: 'empire',
    check: (s) => (s.activeVehicleId === 'ironman' ? Math.max(s.missionMaxAlt, Math.round(s.playerY)) : s.missionMaxAlt),
    format: (v, t) => `${Math.min(v, t)}m / ${t}m`
  },
  {
    id: 'tower_drop',
    title: 'Skyscraper Takedown',
    desc: 'Collapse 2 buildings with RPG, Unibeam, or Nuke',
    target: 2,
    reward: 4000,
    waypointKey: 'timesSquare' in TELEPORT_LOCATIONS ? 'timesSquare' : 'timessq',
    check: (s) => s.missionCollapsed,
    format: (v, t) => `${Math.min(v, t)} / ${t}`
  },
  {
    id: 'police_blitz',
    title: 'Interceptor Blitz',
    desc: 'Destroy 3 pursuing NYPD units',
    target: 3,
    reward: 4500,
    waypointKey: 'grandcentral',
    check: (s) => s.missionPoliceDestroyed,
    format: (v, t) => `${Math.min(v, t)} / ${t}`
  },
  {
    id: 'sky_escape',
    title: 'Heat Escape',
    desc: 'Reach 2+ Wanted Stars, then escape police distance!',
    target: 1,
    reward: 6000,
    waypointKey: 'centralpark',
    check: (s) => s.missionEvaded ? 1 : 0,
    format: (v) => (v ? 'ESCAPED!' : 'Evade 180m / 85m ↑')
  },
  {
    id: 'chaos_king',
    title: 'Manhattan Chaos',
    desc: 'Collapse 4 more buildings across the city',
    target: 4,
    reward: 10000,
    waypointKey: 'owtc',
    check: (s) => s.missionCollapsed,
    format: (v, t) => `${Math.min(v, t)} / ${t}`
  }
];

export function computeLevel(xp) {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 250)) + 1;
}

export class MissionsSystem {
  constructor(scene, onEvent) {
    this.scene = scene;
    this.onEvent = onEvent;
    this.cash = 0;
    this.xp = 0;
    this.level = 1;
    this.completedCount = 0;
    this.index = 0;
    this.resetCounters();

    // Load saved progress
    try {
      const saved = JSON.parse(localStorage.getItem('slopnyc-progress'));
      if (saved) {
        this.cash = saved.cash || 0;
        this.xp = saved.xp || 0;
        this.level = computeLevel(this.xp);
        this.completedCount = saved.completedCount || 0;
        this.index = (saved.index || 0) % MISSION_LIST.length;
      }
    } catch { /* ignore */ }

    // 3D golden beacon pillar showing active mission location
    const beaconGeo = new THREE.CylinderGeometry(1.6, 3.2, 220, 12, 1, true);
    const beaconMat = new THREE.MeshBasicNodeMaterial({
      color: 0xffd046,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    this.beacon = new THREE.Mesh(beaconGeo, beaconMat);
    this.beacon.name = 'MissionBeacon';
    this.beacon.position.y = 110;
    scene.add(this.beacon);

    this.placeBeacon();
  }

  resetCounters() {
    this.missionDamage = 0;
    this.missionCollapsed = 0;
    this.missionPoliceDestroyed = 0;
    this.missionMaxAlt = 0;
    this.missionEvaded = false;
  }

  getCurrent() {
    return MISSION_LIST[this.index % MISSION_LIST.length];
  }

  placeBeacon() {
    const m = this.getCurrent();
    const loc = TELEPORT_LOCATIONS[m.waypointKey] || TELEPORT_LOCATIONS.timessq || { x: 0, z: 0 };
    this.beaconPos = { x: loc.x, z: loc.z };
    this.beacon.position.set(loc.x, 110, loc.z);
  }

  save() {
    try {
      localStorage.setItem('slopnyc-progress', JSON.stringify({
        cash: this.cash,
        xp: this.xp,
        level: this.level,
        completedCount: this.completedCount,
        index: this.index
      }));
    } catch { /* ignore */ }
  }

  addXp(amount, reason = '') {
    const gain = Math.max(0, Math.round(amount));
    if (!gain) return { levelUp: false, level: this.level, xp: this.xp };
    const prevLevel = this.level;
    this.xp += gain;
    this.level = computeLevel(this.xp);
    this.save();
    // Optional Google Play Games Services XP sync (safe no-op when offline/signed out/on web)
    try {
      window.AndroidPlayGames?.submitXp?.(this.xp, this.level, String(reason || ''));
    } catch { /* ignore */ }
    const levelUp = this.level > prevLevel;
    if (levelUp) {
      this.onEvent?.({ type: 'levelup', level: this.level, xp: this.xp });
    }
    return { levelUp, level: this.level, xp: this.xp, gain };
  }

  addCash(amount) {
    this.cash += Math.round(amount);
    this.save();
  }

  recordDamage(val) {
    this.missionDamage += val * 10;
  }

  recordCollapse() {
    this.missionCollapsed++;
    this.addXp(60, 'collapse');
  }

  recordPoliceDestroyed() {
    this.missionPoliceDestroyed++;
    this.addCash(500);
    this.addXp(50, 'police');
  }

  recordEvaded(stars) {
    const bonus = stars * 750;
    const xpGain = stars * 100;
    this.addCash(bonus);
    this.addXp(xpGain, 'escape');
    if (stars >= 2) this.missionEvaded = true;
    return bonus;
  }

  update(state, elapsed) {
    if (state.activeVehicleId === 'ironman') {
      this.missionMaxAlt = Math.max(this.missionMaxAlt, Math.round(state.playerY));
    }
    this.beacon.rotation.y = elapsed * 0.8;
    const m = this.getCurrent();
    const val = m.check({
      ...state,
      missionDamage: this.missionDamage,
      missionCollapsed: this.missionCollapsed,
      missionPoliceDestroyed: this.missionPoliceDestroyed,
      missionMaxAlt: this.missionMaxAlt,
      missionEvaded: this.missionEvaded
    });
    if (val >= m.target) {
      this.completedCount++;
      this.addCash(m.reward);
      this.addXp(250, 'mission:' + m.id);
      const finished = m;
      this.index = (this.index + 1) % MISSION_LIST.length;
      this.resetCounters();
      this.placeBeacon();
      this.save();
      this.onEvent?.({ type: 'complete', mission: finished, xpGain: 250, next: this.getCurrent() });
    }
    return {
      mission: m,
      value: val,
      text: m.format(val, m.target),
      progress: Math.min(1, val / m.target)
    };
  }
}
