// Lumen Drift: save layer. Versioned, migrates the prototype save, keeps a backup, never throws on bad data.

const SAVE_KEY = "lumenDrift.save.v2";
const BACKUP_KEY = "lumenDrift.save.v2.bak";
const LEGACY_KEY = "lumenDriftSave.v1";

function defaultSettings() {
  return {
    masterVolume: 0.7,
    musicVolume: 0.35,
    effectsVolume: 0.8,
    reducedMotion: false,
    highContrast: false,
    screenShake: true,
    starGuide: true,
    control: null,   // "keys" | "stick"; null = auto (stick on touch screens)
    lang: "en"
  };
}

function freshProfile() {
  return {
    version: 2,
    stardust: 0,
    sectors: {},                       // index -> best stars (0-3)
    ships: { nova: true },
    selectedShip: "nova",
    hangar: { engine: 0, hull: 0, phase: 0, net: 0, salvage: 0 },
    trails: { nova: true },
    selectedTrail: "nova",
    stats: {
      runs: 0, cores: 0, captures: 0, abyssBest: 0, dailyDone: 0, dailyBest: 0,
      flawlessRuns: 0, bestCombo: 0, relicPicks: 0, stardustTotal: 0, seasonsTop: 0
    },
    achievements: {},
    boards: { abyss: [], daily: [] },  // local top-10 entries { score, date, extra }
    daily: { date: "", log: {} },   // log: day key -> best daily score that day
    season: { key: "", xp: 0, tier: 0 },
    tutorial: {},              // step id -> true once learned
    loadout: ["taurus"],
    settings: defaultSettings()
  };
}

const TUTORIAL_IDS = ["control", "move", "loop", "dash", "collect", "cast"];

function sanitizeTutorial(raw) {
  const out = {};
  for (const id of TUTORIAL_IDS) out[id] = !!(raw && typeof raw === "object" && raw[id] === true);
  return out;
}

// Daily results per day: keep the most recent 400 days with a valid key and a finite score.
function sanitizeDailyLog(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const keys = Object.keys(raw).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort().slice(-400);
  for (const k of keys) {
    const v = raw[k];
    if (typeof v === "number" && isFinite(v)) out[k] = Math.max(0, Math.floor(v));
  }
  return out;
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function num(value, fallback, min = 0) {
  return Number.isFinite(value) && value >= min ? value : fallback;
}

function bool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function plainMap(value, allowed) {
  const out = {};
  if (!value || typeof value !== "object") return out;
  for (const key of Object.keys(value)) {
    if (allowed && !hasOwn(allowed, key)) continue;
    const v = value[key];
    if (typeof v === "number" && Number.isFinite(v)) out[key] = v;
    else if (typeof v === "boolean") out[key] = v;
  }
  return out;
}

function sanitizeBoard(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(e => e && Number.isFinite(e.score) && typeof e.date === "string")
    .slice(0, 10)
    .map(e => ({ score: Math.max(0, Math.floor(e.score)), date: e.date.slice(0, 10), extra: String(e.extra || "").slice(0, 40) }));
}

function sanitize(raw) {
  const base = freshProfile();
  if (!raw || typeof raw !== "object") return base;
  const s = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
  const stats = raw.stats && typeof raw.stats === "object" ? raw.stats : {};
  const hangarIn = raw.hangar && typeof raw.hangar === "object" ? raw.hangar : {};
  const hangar = {};
  for (const key of Object.keys(base.hangar)) {
    hangar[key] = Math.min(5, Math.floor(num(hangarIn[key], 0)));
  }
  const ships = plainMap(raw.ships, SHIPS);     // only known ship ids survive
  ships.nova = true;
  const trails = plainMap(raw.trails, TRAILS);  // only known trail ids survive
  trails.nova = true;
  const sectors = {};
  const sectorIn = plainMap(raw.sectors, null);
  for (const key of Object.keys(sectorIn)) {
    const idx = Number(key);
    if (Number.isInteger(idx) && idx >= 1 && idx <= 30) {
      sectors[idx] = Math.min(3, Math.max(0, Math.floor(sectorIn[key])));
    }
  }
  const achievements = {};
  if (raw.achievements && typeof raw.achievements === "object" && !Array.isArray(raw.achievements)) {
    for (const k of Object.keys(raw.achievements)) if (raw.achievements[k] === true) achievements[k] = true;
  }
  const season = raw.season && typeof raw.season === "object" ? raw.season : {};
  return {
    version: 2,
    stardust: num(raw.stardust, 0),
    sectors,
    ships,
    selectedShip: hasOwn(ships, raw.selectedShip) ? raw.selectedShip : "nova",
    hangar,
    trails,
    selectedTrail: hasOwn(trails, raw.selectedTrail) ? raw.selectedTrail : "nova",
    stats: {
      runs: num(stats.runs, 0),
      cores: num(stats.cores, 0),
      captures: num(stats.captures, 0),
      abyssBest: num(stats.abyssBest, 0),
      dailyDone: num(stats.dailyDone, 0),
      dailyBest: num(stats.dailyBest, 0),
      flawlessRuns: num(stats.flawlessRuns, 0),
      bestCombo: num(stats.bestCombo, 0),
      relicPicks: num(stats.relicPicks, 0),
      stardustTotal: num(stats.stardustTotal, 0),
      seasonsTop: num(stats.seasonsTop, 0)
    },
    achievements,
    boards: {
      abyss: sanitizeBoard(raw.boards && raw.boards.abyss),
      daily: sanitizeBoard(raw.boards && raw.boards.daily)
    },
    daily: {
      date: typeof (raw.daily && raw.daily.date) === "string" ? raw.daily.date.slice(0, 10) : "",
      log: sanitizeDailyLog(raw.daily && raw.daily.log)
    },
    season: {
      key: typeof season.key === "string" ? season.key.slice(0, 12) : "",
      xp: num(season.xp, 0),
      tier: Math.min(12, Math.floor(num(season.tier, 0)))
    },
    tutorial: sanitizeTutorial(raw.tutorial),
    loadout: resolveLoadout(raw.loadout, unlockedCharts(totalStars({ sectors }))),
    settings: {
      masterVolume: Math.min(1, num(s.masterVolume, 0.7)),
      musicVolume: Math.min(1, num(s.musicVolume, 0.35)),
      effectsVolume: Math.min(1, num(s.effectsVolume, 0.8)),
      reducedMotion: bool(s.reducedMotion, false),
      highContrast: bool(s.highContrast, false),
      screenShake: bool(s.screenShake, true),
      starGuide: bool(s.starGuide, true),
      control: s.control === "keys" || s.control === "stick" ? s.control : null,
      lang: ["en", "zh-Hant"].includes(s.lang) ? s.lang : "en"
    }
  };
}

// Prototype (v1) saves stored `credits`, `unlockedTrails`, and `settings`. Map what carries over.
function migrateLegacy(v1) {
  const profile = freshProfile();
  profile.stardust = num(v1.credits, 0);
  profile.stats.runs = num(v1.runs, 0);
  profile.stats.abyssBest = num(v1.bestScore, 0);
  const trailNames = { Nova: "nova", Solar: "solar" };
  for (const name of Array.isArray(v1.unlockedTrails) ? v1.unlockedTrails : []) {
    const id = trailNames[name];
    if (id) profile.trails[id] = true;
  }
  profile.settings = sanitize({ settings: v1.settings }).settings;
  return profile;
}

function migrate(raw) {
  if (raw && raw.version === 2) return sanitize(raw);
  if (raw && typeof raw === "object" && ("credits" in raw || "unlockedTrails" in raw)) return migrateLegacy(raw);
  return sanitize(raw);
}

function getStorage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

// Returns { profile, source } where source is "fresh" | "saved" | "backup" | "legacy" | "recovered".
function load(storage = getStorage()) {
  if (!storage) return { profile: freshProfile(), source: "fresh" };
  const tryParse = key => {
    try {
      const text = storage.getItem(key);
      return text ? JSON.parse(text) : undefined;
    } catch {
      return undefined;
    }
  };
  const main = tryParse(SAVE_KEY);
  if (main !== undefined) return { profile: migrate(main), source: "saved" };
  const backup = tryParse(BACKUP_KEY);
  if (backup !== undefined) return { profile: migrate(backup), source: "backup" };
  const legacy = tryParse(LEGACY_KEY);
  if (legacy !== undefined) return { profile: migrate(legacy), source: "legacy" };
  return { profile: freshProfile(), source: "fresh" };
}

// Writes the previous good save to the backup key first, then the new one. Returns true on success.
function save(profile, storage = getStorage()) {
  if (!storage) return false;
  try {
    const previous = storage.getItem(SAVE_KEY);
    if (previous) storage.setItem(BACKUP_KEY, previous);
    storage.setItem(SAVE_KEY, JSON.stringify(sanitize(profile)));
    return true;
  } catch {
    return false;
  }
}

function encodeText(text) {
  if (typeof btoa === "function") return btoa(unescape(encodeURIComponent(text)));
  return Buffer.from(text, "utf8").toString("base64");
}

function decodeText(code) {
  if (typeof atob === "function") return decodeURIComponent(escape(atob(code)));
  return Buffer.from(code, "base64").toString("utf8");
}

// A portable text code the player can copy to back up or move the save.
function exportCode(profile) {
  return "LD2-" + encodeText(JSON.stringify(sanitize(profile)));
}

// Throws a readable Error on invalid input; the caller shows the message.
function importCode(code) {
  const trimmed = String(code || "").trim();
  if (!trimmed.startsWith("LD2-")) throw new Error("err.notCode");
  let parsed;
  try {
    parsed = JSON.parse(decodeText(trimmed.slice(4)));
  } catch {
    throw new Error("err.damaged");
  }
  if (!parsed || parsed.version !== 2) throw new Error("err.version");
  return sanitize(parsed);
}

if (typeof module !== "undefined") {
  module.exports = { SAVE_KEY, BACKUP_KEY, freshProfile, sanitize, migrate, load, save, exportCode, importCode };
}
