// Lumen Drift: content and pure rules. No DOM access in this file.

// Build flags live apart from content. A store demo build sets demo: true (Zone 1 only).
const BUILD = { demo: false };

const CONTENT = Object.freeze({
  version: 2,
  zones: ["Orion Reach", "Lyra Fold", "Cygnus Storm", "Draco Deep", "Andromeda Gate"],
  zoneGateStars: [0, 12, 24, 36, 48], // total stars needed to open each zone
  sectorsPerZone: 6,
  sectorCount: 30,
  dailyDuration: 60,
  seasonTiers: 12,
  seasonXpPerTier: 100
});

// ---------- seeded randomness and date keys ----------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Local calendar day, "YYYY-MM-DD". Daily Drift uses this so each player's day rolls over at their midnight.
function dayKey(date) {
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${mm}-${dd}`;
}

function dayKeySeed(key) {
  return Number(key.replace(/-/g, "")) >>> 0;
}

// ISO-8601 week key, "YYYY-Wnn". Season and weekly modifiers reset on this boundary.
function isoWeekKey(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function weekSeed(key) {
  const [year, week] = key.split("-W");
  return (Number(year) * 100 + Number(week)) * 7919 >>> 0;
}

// ---------- campaign ----------

const SECTOR_KINDS = ["survive", "cores", "captures", "shards", "survive", "captures"];

function zoneOf(index) {
  return Math.floor((index - 1) / CONTENT.sectorsPerZone);
}

function sectorDef(index) {
  const kind = SECTOR_KINDS[(index - 1) % SECTOR_KINDS.length];
  const timeLimit = Math.min(150, 80 + index * 2);   // a little more time than before
  const targets = {
    survive: Math.round(timeLimit * 0.7),
    cores: 3 + Math.floor(index / 3),
    captures: 3 + Math.floor(index / 2),
    shards: 20 + index * 3
  };
  const zone = zoneOf(index);
  return {
    index,
    zone,
    zoneName: CONTENT.zones[zone],
    name: `Sector ${index}`,
    kind,
    target: targets[kind],
    timeLimit,
    difficulty: 1 + (index - 1) * 0.07,
    density: Math.min(1, 0.6 + (index - 1) * 0.08),   // fewer drones early, so zone 1 teaches the loop
    par: 700 + index * 110        // score for 3 stars
  };
}

function objectiveText(def) {
  switch (def.kind) {
    case "survive": return tx("obj.survive", { target: def.target });
    case "cores": return tx("obj.cores", { target: def.target });
    case "captures": return tx("obj.captures", { target: def.target });
    case "shards": return tx("obj.shards", { target: def.target });
    default: return "";
  }
}

// result: { completed, hullRatio, score }
function starsFor(def, result) {
  if (!result.completed) return 0;
  let stars = 1;
  if (result.hullRatio >= 0.5) stars++;
  if (result.score >= def.par) stars++;
  return stars;
}

function totalStars(progress) {
  return Object.values(progress.sectors || {}).reduce((sum, s) => sum + s, 0);
}

function zoneUnlocked(zone, progress) {
  if (BUILD.demo && zone > 0) return false;
  return totalStars(progress) >= CONTENT.zoneGateStars[zone];
}

function sectorUnlocked(index, progress) {
  if (index < 1 || index > CONTENT.sectorCount) return false;
  if (!zoneUnlocked(zoneOf(index), progress)) return false;
  if (index === 1) return true;
  return (progress.sectors[index - 1] || 0) > 0;
}

// ---------- ships, hangar, trails ----------

const SHIPS = Object.freeze({
  nova:   { id: "nova",   name: "Nova",   cost: 0,    speed: 210, hull: 100, dashCd: 2.5, magnet: 80,  color: "#83edff", desc: "Balanced. Learn the loop here." },
  vesper: { id: "vesper", name: "Vesper", cost: 400,  speed: 250, hull: 80,  dashCd: 2.2, magnet: 70,  color: "#ffd76a", desc: "Fast and light. Fragile." },
  atlas:  { id: "atlas",  name: "Atlas",  cost: 900,  speed: 184, hull: 150, dashCd: 3.0, magnet: 95,  color: "#9effb0", desc: "Armoured and slower. Forgiving." },
  quasar: { id: "quasar", name: "Quasar", cost: 1500, speed: 224, hull: 105, dashCd: 1.8, magnet: 125, color: "#ff8ad8", desc: "Quick dash, long pickup reach." }
});

const HANGAR = Object.freeze({
  engine:  { name: "Engine",       desc: "+6% speed per level",          max: 5 },
  hull:    { name: "Hull plating", desc: "+10 max hull per level",       max: 5 },
  phase:   { name: "Phase coil",   desc: "+15% dash distance per level", max: 5 },
  net:     { name: "Lumen net",    desc: "+12% pickup reach per level",  max: 5 },
  salvage: { name: "Salvage",      desc: "+10% stardust per level",      max: 5 }
});

const TRAILS = Object.freeze({
  nova:    { id: "nova",    name: "Nova",    cost: 0,    color: "#75e8ff" },
  solar:   { id: "solar",   name: "Solar",   cost: 250,  color: "#ffd76a" },
  nebula:  { id: "nebula",  name: "Nebula",  cost: 600,  color: "#d77bff" },
  ember:   { id: "ember",   name: "Ember",   cost: 1000, color: "#ff8a4c" }
});

// Cost to buy the next level, given the current level.
function upgradeCost(level) {
  return Math.round(100 * Math.pow(1.7, level));
}

// Effective ship stats after hangar upgrades.
function shipStats(shipId, hangar) {
  const base = Object.prototype.hasOwnProperty.call(SHIPS, shipId) ? SHIPS[shipId] : SHIPS.nova;
  const h = hangar || {};
  return {
    speed: base.speed * (1 + 0.06 * (h.engine || 0)),
    maxHull: base.hull + 10 * (h.hull || 0),
    dashCd: base.dashCd,
    dashPower: 1 + 0.15 * (h.phase || 0),
    magnet: base.magnet * (1 + 0.12 * (h.net || 0)),
    color: base.color
  };
}

// ---------- in-run relics (level-up picks) ----------

const RELICS = Object.freeze([
  { id: "ion",       name: "Ion Drive",   desc: "+12% speed",                 apply: r => { r.speed *= 1.12; } },
  { id: "plating",   name: "Light Shield", desc: "+10 max hull, restore 25",  apply: r => { r.maxHull += 10; r.hull = Math.min(r.maxHull, r.hull + 25); } },
  { id: "coil",      name: "Phase Coil",  desc: "+25% dash, -0.3s cooldown",  apply: r => { r.dashPower *= 1.25; r.dashCdMod -= 0.3; } },
  { id: "net",       name: "Lumen Net",   desc: "+55 pickup reach",           apply: r => { r.magnet += 55; } },
  { id: "bloom",     name: "Star Bloom",  desc: "Cores twice as common",      apply: r => { r.coreChance = Math.min(0.4, r.coreChance * 2); } },
  { id: "overdrive", name: "Overdrive",   desc: "+25% score",                 apply: r => { r.scoreMult *= 1.25; } }
]);

// Pick `count` distinct relics using rng.
function pickRelics(rng, count = 3) {
  const pool = RELICS.slice();
  const picks = [];
  while (picks.length < count && pool.length) {
    const i = Math.floor(rng() * pool.length);
    picks.push(pool.splice(i, 1)[0]);
  }
  return picks;
}

// ---------- Abyss weekly modifiers ----------

const ABYSS_MODS = Object.freeze([
  { id: "heavy", name: "Heavy Gravity", desc: "Drones move 25% faster", hazardSpeed: 1.25 },
  { id: "rich",  name: "Rich Field",    desc: "Pickups appear twice as often", collectRate: 2 },
  { id: "swarm", name: "Swarm Front",   desc: "Swarm drones arrive early", swarmEarly: true },
  { id: "quiet", name: "Quiet Void",    desc: "Fewer drones, slower ramp", hazardCount: 0.7, rampScale: 0.6 }
]);

function abyssModForWeek(weekKey) {
  return ABYSS_MODS[weekSeed(weekKey) % ABYSS_MODS.length];
}

// ---------- rewards ----------

// result: { score, cores, captures, completed }
function stardustFor(result, salvageLevel) {
  const base = Math.floor(result.score / 60)
    + result.cores * 3
    + result.captures * 2
    + (result.completed ? 20 : 4);
  return Math.max(1, Math.round(base * (1 + 0.1 * (salvageLevel || 0))));
}

function seasonXpFor(result) {
  return Math.floor(result.score / 50) + result.captures;
}

function seasonTierFor(xp) {
  return Math.min(CONTENT.seasonTiers, Math.floor(xp / CONTENT.seasonXpPerTier));
}

// Reward for reaching a tier (1-based). Every third tier is a trail, others are stardust.
const SEASON_TRAILS = ["solar", "nebula", "ember", "solar"];
function seasonReward(tier) {
  if (tier % 3 === 0) {
    const trailIndex = Math.floor(tier / 3) - 1;
    return { type: "trail", trail: SEASON_TRAILS[trailIndex] || "ember", label: `${TRAILS[SEASON_TRAILS[trailIndex] || "ember"].name} trail` };
  }
  const amount = 40 + tier * 15;
  return { type: "stardust", amount, label: `${amount} stardust` };
}

// ---------- profile statistics (used by achievements) ----------

function profileStats(profile) {
  const sectors = profile.sectors || {};
  const cleared = Object.keys(sectors).filter(k => sectors[k] > 0).map(Number);
  let zonesCleared = 0;
  for (let z = 0; z < CONTENT.zones.length; z++) {
    const first = z * CONTENT.sectorsPerZone + 1;
    let all = true;
    for (let i = first; i < first + CONTENT.sectorsPerZone; i++) {
      if (!(sectors[i] > 0)) { all = false; break; }
    }
    if (all) zonesCleared++;
  }
  const hangar = profile.hangar || {};
  const s = profile.stats || {};
  return {
    runs: s.runs || 0,
    sectorsCleared: cleared.length,
    perfect: Object.values(sectors).filter(v => v >= 3).length,
    zonesCleared,
    cores: s.cores || 0,
    captures: s.captures || 0,
    abyssBest: s.abyssBest || 0,
    dailyDone: s.dailyDone || 0,
    flawlessRuns: s.flawlessRuns || 0,
    bestCombo: s.bestCombo || 0,
    relicPicks: s.relicPicks || 0,
    stardustTotal: s.stardustTotal || 0,
    seasonsTop: s.seasonsTop || 0,
    shipsOwned: Object.keys(profile.ships || {}).length,
    upgradesMaxed: Object.keys(HANGAR).filter(k => (hangar[k] || 0) >= HANGAR[k].max).length
  };
}

const ACHIEVEMENTS = Object.freeze([
  { id: "first_flight",  name: "First Drift",      desc: "Start your first run",                reward: 25,  test: s => s.runs >= 1 },
  { id: "first_light",   name: "First Light",      desc: "Clear any sector",                    reward: 50,  test: s => s.sectorsCleared >= 1 },
  { id: "zone_two",      name: "Two Realms",       desc: "Clear 2 zones",                       reward: 150, test: s => s.zonesCleared >= 2 },
  { id: "zone_three",    name: "Three Realms",     desc: "Clear 3 zones",                       reward: 250, test: s => s.zonesCleared >= 3 },
  { id: "zone_all",      name: "Andromeda Bound",  desc: "Clear every zone",                    reward: 500, test: s => s.zonesCleared >= 5 },
  { id: "perfect_3",     name: "Triple Bright",    desc: "Earn 3 stars in a sector",            reward: 60,  test: s => s.perfect >= 1 },
  { id: "perfect_10",    name: "Constellation",    desc: "Earn 3 stars in 10 sectors",          reward: 200, test: s => s.perfect >= 10 },
  { id: "perfect_30",    name: "Flawless Sky",     desc: "Earn 3 stars in all 30 sectors",      reward: 600, test: s => s.perfect >= 30 },
  { id: "core_50",       name: "Core Collector",   desc: "Collect 50 gold cores in total",      reward: 120, test: s => s.cores >= 50 },
  { id: "capture_100",   name: "Drone Warden",     desc: "Capture 100 drones in total",         reward: 150, test: s => s.captures >= 100 },
  { id: "abyss_3k",      name: "Deep Lumen",       desc: "Score 3000 in Abyss",                 reward: 150, test: s => s.abyssBest >= 3000 },
  { id: "abyss_10k",     name: "Abyss Walker",     desc: "Score 10000 in Abyss",                reward: 400, test: s => s.abyssBest >= 10000 },
  { id: "daily_7",       name: "Daily Devotee",    desc: "Finish 7 Daily Drifts",               reward: 200, test: s => s.dailyDone >= 7 },
  { id: "flawless_1",    name: "Untouchable",      desc: "Clear a sector without damage",       reward: 100, test: s => s.flawlessRuns >= 1 },
  { id: "flawless_5",    name: "Ghost Pilot",      desc: "Clear 5 sectors without damage",      reward: 300, test: s => s.flawlessRuns >= 5 },
  { id: "combo_8",       name: "Chain Light",      desc: "Reach an 8x combo",                   reward: 80,  test: s => s.bestCombo >= 8 },
  { id: "relic_30",      name: "Relic Hunter",     desc: "Pick 30 relics across runs",          reward: 120, test: s => s.relicPicks >= 30 },
  { id: "stardust_5k",   name: "Stardust Hoarder", desc: "Earn 5000 stardust in total",         reward: 200, test: s => s.stardustTotal >= 5000 },
  { id: "season_top",    name: "Season Crowned",   desc: "Reach the top tier of a Season",      reward: 250, test: s => s.seasonsTop >= 1 },
  { id: "ships_4",       name: "Full Hangar",      desc: "Own all four ships",                  reward: 300, test: s => s.shipsOwned >= 4 },
  { id: "maxed",         name: "Tuned Ship",       desc: "Max every hangar upgrade",            reward: 500, test: s => s.upgradesMaxed >= 5 }
]);

function newAchievements(profile) {
  const stats = profileStats(profile);
  const have = profile.achievements || {};
  return ACHIEVEMENTS.filter(a => !have[a.id] && a.test(stats));
}

if (typeof module !== "undefined") {
  module.exports = {
    CONTENT, mulberry32, dayKey, dayKeySeed, isoWeekKey, weekSeed,
    SECTOR_KINDS, zoneOf, sectorDef, objectiveText, starsFor, totalStars, zoneUnlocked, sectorUnlocked,
    SHIPS, HANGAR, TRAILS, upgradeCost, shipStats,
    RELICS, pickRelics, ABYSS_MODS, abyssModForWeek,
    stardustFor, seasonXpFor, seasonTierFor, seasonReward,
    profileStats, ACHIEVEMENTS, newAchievements
  };
}
