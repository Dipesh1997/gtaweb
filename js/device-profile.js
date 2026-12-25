// Device optimization profile tailored for mid-range Android GPUs (e.g., Moto G62 5G / SM6375 / Adreno 619)
const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
const isMobile = typeof navigator !== 'undefined' && (isAndroid || /Mobi|iPhone|iPad/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && window.innerWidth < 1200));

const PRESETS = {
  perf: {
    id: 'perf',
    label: 'Performance (60fps)',
    renderScale: 0.48,
    pixelRatio: 1.0,
    antialias: false,
    useSSR: false,
    useGTAO: false,
    useBloom: false,
    useFSR: false,
    shadowSize: 1024,
    shadowEnabled: false,
    skipBoroughs: true,
    skipDynamicLights: true,
    skipHighwayTraffic: true,
    streamRadius: 95,
    maxCars: 10,
    maxBuses: 1,
    maxPeds: 16,
    pedBase: 12,
    maxRubble: 20,
    maxCraters: 28,
    maxSparks: 64,
    maxPolice: 4,
    farClip: 1600,
    cullMax: 320
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    renderScale: 0.68,
    pixelRatio: 1.0,
    antialias: false,
    useSSR: false,
    useGTAO: false,
    useBloom: true,
    useFSR: false,
    shadowSize: 1024,
    shadowEnabled: true,
    streamRadius: 380,
    maxCars: 55,
    maxBuses: 5,
    maxPeds: 110,
    pedBase: 76,
    maxRubble: 40,
    maxCraters: 64,
    maxSparks: 180,
    maxPolice: 6,
    farClip: 28000,
    cullMax: 1500
  },
  high: {
    id: 'high',
    label: 'High Quality',
    renderScale: 0.80,
    pixelRatio: 1.0,
    antialias: true,
    useSSR: true,
    useGTAO: false,
    useBloom: true,
    useFSR: true,
    shadowSize: 2048,
    shadowEnabled: true,
    streamRadius: 520,
    maxCars: 120,
    maxBuses: 8,
    maxPeds: 220,
    pedBase: 150,
    maxRubble: 52,
    maxCraters: 84,
    maxSparks: 220,
    maxPolice: 8,
    farClip: 45000,
    cullMax: 2000
  }
};

function getSavedPresetId() {
  try {
    const saved = localStorage.getItem('slopnyc-gfx-preset');
    if (saved && PRESETS[saved]) return saved;
  } catch { /* ignore */ }
  return isMobile ? 'perf' : 'high';
}

export const activePresetId = getSavedPresetId();
export const GFX = PRESETS[activePresetId];
export { isAndroid, isMobile, PRESETS };

export function setGraphicsPreset(id) {
  if (!PRESETS[id]) return;
  try { localStorage.setItem('slopnyc-gfx-preset', id); } catch { /* ignore */ }
  location.reload();
}

export function triggerHaptic(ms = 35, amp = 180) {
  try {
    if (window.AndroidHaptics && typeof window.AndroidHaptics.buzz === 'function') {
      window.AndroidHaptics.buzz(Math.round(ms), Math.round(amp));
    } else if (navigator.vibrate) {
      navigator.vibrate(Math.min(180, Math.round(ms)));
    }
  } catch { /* ignore */ }
}
