// Lumen Drift: zodiac constellations as star charts. Pure logic, no DOM.
// Each chart is a set of stars in a unit box (0..1, y down) and a path that visits them in order.
// The path may revisit stars, so a whole chart can be drawn in one continuous stroke.

const CONSTELLATIONS = Object.freeze({
  taurus: {
    id: "taurus", name: "金牛座", skill: "冲撞", unlock: 0,
    stars: [[0.15, 0.25], [0.5, 0.65], [0.85, 0.25], [0.35, 0.95]],
    path: [0, 1, 2, 1, 3]
  },
  leo: {
    id: "leo", name: "狮子座", skill: "狮吼", unlock: 3,
    stars: [[0.75, 0.1], [0.6, 0.15], [0.45, 0.3], [0.5, 0.5], [0.4, 0.7], [0.1, 0.55], [0.12, 0.85]],
    path: [0, 1, 2, 3, 4, 3, 5, 6, 3]
  },
  scorpius: {
    id: "scorpius", name: "天蝎座", skill: "毒针", unlock: 6,
    stars: [[0.9, 0.2], [0.75, 0.35], [0.6, 0.45], [0.5, 0.62], [0.36, 0.8], [0.2, 0.8], [0.12, 0.68], [0.2, 0.58]],
    path: [0, 1, 2, 3, 4, 5, 6, 7]
  },
  sagittarius: {
    id: "sagittarius", name: "射手座", skill: "箭矢", unlock: 9,
    stars: [[0.2, 0.45], [0.45, 0.3], [0.7, 0.45], [0.5, 0.7], [0.92, 0.22]],
    path: [3, 0, 1, 2, 3, 2, 4]
  },
  aquarius: {
    id: "aquarius", name: "水瓶座", skill: "洪流", unlock: 12,
    stars: [[0.08, 0.3], [0.28, 0.2], [0.5, 0.35], [0.72, 0.2], [0.92, 0.35],
      [0.08, 0.7], [0.28, 0.6], [0.5, 0.75], [0.72, 0.6], [0.92, 0.75]],
    path: [0, 1, 2, 3, 4, 9, 8, 7, 6, 5]
  },
  aries: {
    id: "aries", name: "白羊座", skill: "护盾", unlock: 2,
    stars: [[0.1, 0.7], [0.3, 0.25], [0.6, 0.2], [0.85, 0.45], [0.7, 0.8]],
    path: [0, 1, 2, 3, 4]
  },
  gemini: {
    id: "gemini", name: "双子座", skill: "双影", unlock: 5,
    stars: [[0.3, 0.1], [0.3, 0.9], [0.7, 0.1], [0.7, 0.9], [0.3, 0.5], [0.7, 0.5]],
    path: [0, 1, 4, 5, 2, 3]
  },
  cancer: {
    id: "cancer", name: "巨蟹座", skill: "蟹壳", unlock: 8,
    stars: [[0.15, 0.2], [0.4, 0.5], [0.15, 0.8], [0.85, 0.2], [0.6, 0.5], [0.85, 0.8]],
    path: [0, 1, 2, 1, 4, 5, 4, 3]
  },
  virgo: {
    id: "virgo", name: "处女座", skill: "丰收", unlock: 11,
    stars: [[0.1, 0.2], [0.3, 0.5], [0.5, 0.2], [0.7, 0.5], [0.9, 0.2], [0.5, 0.9]],
    path: [0, 1, 2, 3, 4, 3, 5]
  },
  libra: {
    id: "libra", name: "天秤座", skill: "平衡", unlock: 14,
    stars: [[0.1, 0.35], [0.9, 0.35], [0.5, 0.15], [0.5, 0.85], [0.2, 0.6], [0.8, 0.6]],
    path: [4, 0, 1, 5, 1, 2, 3]
  },
  capricornus: {
    id: "capricornus", name: "摩羯座", skill: "攀登", unlock: 17,
    stars: [[0.05, 0.85], [0.3, 0.3], [0.5, 0.6], [0.7, 0.15], [0.95, 0.85]],
    path: [0, 1, 2, 3, 4]
  },
  pisces: {
    id: "pisces", name: "双鱼座", skill: "潮汐", unlock: 20,
    stars: [[0.15, 0.2], [0.85, 0.2], [0.5, 0.5], [0.15, 0.8], [0.85, 0.8]],
    path: [0, 1, 2, 3, 2, 4]
  },
  orion: {
    id: "orion", name: "猎户座", skill: "猎杀", unlock: 15, bonus: true,
    stars: [[0.2, 0.1], [0.8, 0.15], [0.75, 0.9], [0.15, 0.85], [0.18, 0.5], [0.78, 0.5]],
    path: [0, 1, 5, 2, 3, 4, 0, 4, 5]
  }
});

const CHART_IDS = Object.keys(CONSTELLATIONS);
const DEFAULT_LOADOUT = ["taurus", "leo", "orion"];  // taurus and leo are unlocked from the start, orion at 15 stars
const LOADOUT_SIZE = 3;
const RECOGNIZE_POINTS = 32;
const RECOGNIZE_THRESHOLD = 0.45;  // score 0..1; below this a drawing is not recognized
const GUIDE_RADIUS = 34;           // px: how close the ship must pass each star in guided mode
const CHART_SIZE = 230;            // px: width of a chart on screen

// Points along a chart's path, straight between consecutive stars (world-independent, unit box).
function chartPolyline(id) {
  const c = CONSTELLATIONS[id];
  if (!c) return [];
  const out = [];
  for (let i = 0; i < c.path.length - 1; i++) {
    const a = c.stars[c.path[i]];
    const b = c.stars[c.path[i + 1]];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      out.push({ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t });
    }
  }
  return out;
}

// Star positions on screen, centred on (cx, cy).
function chartStarsAt(id, cx, cy, size = CHART_SIZE) {
  const c = CONSTELLATIONS[id];
  if (!c) return [];
  return c.stars.map(([x, y]) => ({ x: cx + (x - 0.5) * size, y: cy + (y - 0.5) * size }));
}

// ---------- recognition ($1-style: resample, normalise, compare with rotation search) ----------

function pathLength(pts) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return d;
}

function resample(points, n = RECOGNIZE_POINTS) {
  if (!points || points.length < 2) return [];
  const pts = points.map(p => ({ x: p.x, y: p.y }));
  const interval = pathLength(pts) / (n - 1);
  if (interval === 0) return Array.from({ length: n }, () => ({ x: pts[0].x, y: pts[0].y }));
  const out = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1];
    const b = pts[i];
    let d = Math.hypot(b.x - a.x, b.y - a.y);
    while (acc + d >= interval && out.length < n) {
      const t = (interval - acc) / d;
      const q = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      out.push(q);
      d = Math.hypot(b.x - q.x, b.y - q.y);
      a = q;
      acc = 0;
    }
    acc += d;
  }
  while (out.length < n) out.push({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y });
  return out.slice(0, n);
}

// Centre on the centroid and scale the bounding box to 1.
function normalise(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const centred = pts.map(p => ({ x: p.x - cx, y: p.y - cy }));
  const xs = centred.map(p => p.x);
  const ys = centred.map(p => p.y);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) || 1;
  return centred.map(p => ({ x: p.x / size, y: p.y / size }));
}

function rotate(pts, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return pts.map(p => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
}

function meanDistance(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
  return d / a.length;
}

const TEMPLATES = {};
function template(id) {
  if (!TEMPLATES[id]) TEMPLATES[id] = normalise(resample(chartPolyline(id)));
  return TEMPLATES[id];
}

// Best match for a drawn trail. A drawing may follow a chart in either direction.
function scoreAgainst(id, drawn) {
  const t = template(id);
  const reversed = t.slice().reverse();
  let best = Infinity;
  for (let deg = -20; deg <= 20; deg += 4) {
    const a = rotate(drawn, deg * Math.PI / 180);
    best = Math.min(best, meanDistance(a, t), meanDistance(a, reversed));
  }
  // 0.2 of the box is a poor match; 0 mean distance is a perfect one.
  return Math.max(0, 1 - best / 0.2);
}

// Returns { id, score } for the best chart, or { id: null, score } if nothing clears the threshold.
function recognize(points, allowed = CHART_IDS) {
  if (!points || points.length < 8) return { id: null, score: 0 };
  const drawn = normalise(resample(points));
  let best = { id: null, score: 0 };
  for (const id of allowed) {
    const s = scoreAgainst(id, drawn);
    if (s > best.score) best = { id, score: s };
  }
  if (best.score < RECOGNIZE_THRESHOLD) return { id: null, score: best.score };
  return best;
}

// ---------- loadout and unlocks ----------

function unlockedCharts(totalStars) {
  return CHART_IDS.filter(id => totalStars >= CONSTELLATIONS[id].unlock);
}

// A missing loadout (new or old save) gets the first unlocked charts; a saved one is only cleaned.
function resolveLoadout(list, unlocked) {
  if (!Array.isArray(list)) return unlocked.slice(0, LOADOUT_SIZE);
  return cleanLoadout(list, unlocked);
}

function cleanLoadout(list, unlocked) {
  const out = [];
  for (const id of Array.isArray(list) ? list : []) {
    if (out.length >= LOADOUT_SIZE) break;
    if (CONSTELLATIONS[id] && unlocked.includes(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

if (typeof module !== "undefined") {
  module.exports = {
    CONSTELLATIONS, CHART_IDS, DEFAULT_LOADOUT, LOADOUT_SIZE, RECOGNIZE_THRESHOLD, GUIDE_RADIUS, CHART_SIZE,
    chartPolyline, chartStarsAt, resample, normalise, scoreAgainst, recognize, unlockedCharts, cleanLoadout, resolveLoadout
  };
}
