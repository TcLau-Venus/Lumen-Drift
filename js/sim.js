// Lumen Drift: run simulation. Pure logic. No DOM. Depends only on content.js.

const LOOP_MIN_POINTS = 16;     // about 1.6 s of movement before a loop can close
const LOOP_CLOSE_DIST = 40;     // px from the loop's first point
const LOOP_MIN_AREA = 2400;     // px^2; smaller loops are discarded, not captured
const LOOP_MAX_POINTS = 120;    // about 12 s of trail
const LOOP_COOLDOWN = 2.6;      // seconds before the next loop can close
const DRONE_CAPTURE_REWARD = 30; // score per drone inside a closed loop (was 60)
const LOOP_AREA_RATE = 0.012;    // score per px^2 of loop area
const LOOP_AREA_CAP = 90;        // cap on the area bonus
const LOOP_STREAK_WINDOW = 6;    // loops closed this close together count as a streak
const LOOP_STREAK_STEP = 0.1;    // each streak step cuts the loop reward by this fraction
const LOOP_STREAK_FLOOR = 0.6;   // a streak never cuts a loop below 60% reward
// Hull recovery. Passive mend is slow and only refills to 70%, so clean flying is rewarded.
const REGEN_DELAY = 6;           // seconds without damage before passive mend starts
const REGEN_INTERVAL = 2.5;      // seconds per 1 hull while mending passively
const REGEN_CAP = 0.7;           // passive mend stops at this fraction of max hull
const MEND_CHANCE = 0.06;        // share of pickups that are mend crystals
const MEND_HEAL = 12;            // hull restored by a mend crystal
const LEVEL_HEAL = 6;            // hull restored on each level-up
const GRACE_SECONDS = 6;        // no hazards spawn for the first seconds of a run
const CAST_COST = 35;           // star power for a successful cast
const CAST_FAIL_COST = 10;      // a drawing that is not recognized still costs power
const CAST_TIME_SCALE = 0.3;    // world speed while casting; the ship moves at full speed
const CAST_SECONDS = 6;         // time allowed for one cast
const CAST_COOLDOWN = 1.5;
const POWER_MAX = 100;
const KILL_SCORE = 30;

function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const ENEMY_TYPES = Object.freeze({
  seeker:  { radius: 12, speed: 70,  damage: 14, shape: "diamond" },
  orbiter: { radius: 12, speed: 62,  damage: 12, shape: "triangle" },
  pulse:   { radius: 16, speed: 92,  damage: 20, shape: "hexagon" },
  swarm:   { radius: 7,  speed: 110, damage: 8,  shape: "chip" }
});

function xpNeeded(level) {
  return 12 + level * 5;
}

function pointInPolygon(point, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < (b.x - a.x) * (point.y - a.y) / ((b.y - a.y) || 1e-5) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function polygonArea(points) {
  if (!Array.isArray(points) || points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

class Run {
  // opts: { mode: "sector"|"abyss"|"daily", def, shipId, hangar, width, height, rng, abyssMod }
  constructor(opts) {
    this.mode = opts.mode;
    this.def = opts.def || null;
    this.rng = opts.rng || Math.random;
    this.w = opts.width;
    this.h = opts.height;
    this.salvage = (opts.hangar && opts.hangar.salvage) || 0;

    const st = shipStats(opts.shipId, opts.hangar);
    this.speed = st.speed;
    this.maxHull = st.maxHull;
    this.hull = st.maxHull;
    this.dashBaseCd = st.dashCd;
    this.dashCdMod = 0;
    this.dashPower = st.dashPower;
    this.magnet = st.magnet;
    this.coreChance = 0.12;
    this.scoreMult = 1;

    const mod = opts.abyssMod || null;
    this.collectRate = (mod && mod.collectRate) || 1;
    this.hazardSpeed = (mod && mod.hazardSpeed) || 1;
    this.hazardCount = ((mod && mod.hazardCount) || 1) * (this.def ? this.def.density : 1);
    this.rampScale = (mod && mod.rampScale) || 1;
    this.swarmEarly = Boolean(mod && mod.swarmEarly);

    this.timeLimit = this.mode === "sector" ? this.def.timeLimit
      : this.mode === "daily" ? CONTENT.dailyDuration
      : Infinity;

    this.time = 0;
    this.grace = GRACE_SECONDS;
    this.player = { x: this.w / 2, y: this.h / 2, angle: 0 };
    this.input = { x: 0, y: 0, dash: false };
    this.invuln = 0;
    this.freezeT = 0;     // Libra: drones crawl while this runs
    this.boostT = 0;      // Capricornus: faster ship
    this.doubleT = 0;     // Gemini: loop rewards doubled
    this.cleanT = 0;          // seconds since the last hit
    this.regenAcc = 0;
    this.lastLoopT = -Infinity;
    this.loopStreak = 0;
    this.dashCd = 0;

    this.enemies = [];
    this.pickups = [];
    this.points = [];
    this.sampleT = 0;
    this.loopCd = 0;

    this.score = 0;
    this.shards = 0;
    this.cores = 0;
    this.captures = 0;
    this.hits = 0;
    this.combo = 0;
    this.comboT = 0;
    this.bestCombo = 0;
    this.xp = 0;
    this.level = 1;
    this.pendingLevels = 0;
    this.relicChoices = null;
    this.relicPicks = 0;

    this.loadout = (opts.loadout || []).slice(0, LOADOUT_SIZE);
    this.power = 60;
    this.castCooldown = 0;
    this.cast = null;
    this.marks = [];
    this.kills = 0;

    this.spawnClock = 0;
    this.pickupClock = 0.5;
    this.status = "running";     // "running" | "won" | "lost"
    this.completed = false;
    this.events = [];
  }

  // ---------- derived values ----------

  get intensity() {
    if (this.mode === "sector") return Math.min(3.5, this.def.difficulty * (1 + this.time / 90));
    if (this.mode === "daily") return Math.min(3, 2.2 + this.time / 60);
    return Math.min(5, (1 + this.time / 40) * this.rampScale);
  }

  get progress() {
    if (this.mode !== "sector") return 0;
    switch (this.def.kind) {
      case "survive": return this.time;
      case "cores": return this.cores;
      case "captures": return this.captures;
      case "shards": return this.shards;
      default: return 0;
    }
  }

  get timeLeft() {
    return this.timeLimit === Infinity ? Infinity : Math.max(0, this.timeLimit - this.time);
  }

  // ---------- input and control ----------

  setInput(x, y, dash) {
    this.input.x = Math.max(-1, Math.min(1, x || 0));
    this.input.y = Math.max(-1, Math.min(1, y || 0));
    if (dash) this.input.dash = true;
  }

  resize(width, height) {
    this.w = width;
    this.h = height;
    this.player.x = Math.max(18, Math.min(width - 18, this.player.x));
    this.player.y = Math.max(18, Math.min(height - 18, this.player.y));
  }

  chooseRelic(id) {
    if (!this.relicChoices) return false;
    const relic = this.relicChoices.find(r => r.id === id);
    if (!relic) return false;
    relic.apply(this);
    this.relicPicks++;
    this.relicChoices = null;
    this.events.push({ type: "relic", id });
    this.openRelicsIfPending();
    return true;
  }

  openRelicsIfPending() {
    if (this.pendingLevels > 0 && !this.relicChoices && this.status === "running") {
      this.pendingLevels--;
      this.relicChoices = pickRelics(this.rng, 3);
      this.events.push({ type: "levelup", level: this.level });
    }
  }

  // ---------- main step ----------

  step(dt) {
    if (this.status !== "running" || this.relicChoices) return;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    this.grace = Math.max(0, this.grace - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    this.freezeT = Math.max(0, this.freezeT - dt);
    this.boostT = Math.max(0, this.boostT - dt);
    this.doubleT = Math.max(0, this.doubleT - dt);
    this.cleanT += dt;
    this.updatePassiveMend(dt);
    this.dashCd = Math.max(0, this.dashCd - dt);
    if (this.comboT > 0) {
      this.comboT -= dt;
      if (this.comboT <= 0) this.combo = 0;
    }

    this.castCooldown = Math.max(0, this.castCooldown - dt);
    this.updatePlayer(dt);
    if (this.cast) this.updateCast(dt);
    else this.updateLoop(dt, Boolean(this.input.x || this.input.y));
    const world = this.cast ? dt * CAST_TIME_SCALE : dt;   // casting slows the world, not the ship
    this.updateSpawns(world);
    this.updateEnemies(world);
    this.updateMarks(world);
    if (this.status !== "running") return;
    this.updatePickups(world);
    this.checkEnd();
  }

  updatePlayer(dt) {
    let { x, y } = this.input;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    if (len > 0) this.player.angle = Math.atan2(y, x);
    const speed = this.speed * (this.boostT > 0 ? 1.6 : 1);
    this.player.x = Math.max(18, Math.min(this.w - 18, this.player.x + x * speed * dt));
    this.player.y = Math.max(18, Math.min(this.h - 18, this.player.y + y * speed * dt));
    if (this.input.dash) {
      this.input.dash = false;
      this.dash(x, y);
    }
  }

  dash(x, y) {
    if (this.dashCd > 0) return;
    let dx = x;
    let dy = y;
    if (!dx && !dy) { dx = Math.cos(this.player.angle); dy = Math.sin(this.player.angle); }
    const dist = 85 * this.dashPower;
    this.player.x = Math.max(18, Math.min(this.w - 18, this.player.x + dx * dist));
    this.player.y = Math.max(18, Math.min(this.h - 18, this.player.y + dy * dist));
    this.invuln = Math.max(this.invuln, 0.3);
    this.dashCd = Math.max(0.8, this.dashBaseCd + this.dashCdMod);
    this.events.push({ type: "dash", x: this.player.x, y: this.player.y });
  }

  // Constellation: record the trail while moving, close a loop when the path returns to its start.
  updateLoop(dt, moving) {
    this.loopCd = Math.max(0, this.loopCd - dt);
    this.sampleT -= dt;
    if (moving && this.sampleT <= 0) {
      this.points.push({ x: this.player.x, y: this.player.y });
      if (this.points.length > LOOP_MAX_POINTS) this.points.shift();
      this.sampleT = 0.1;
    }
    if (this.points.length < LOOP_MIN_POINTS || this.loopCd > 0) return;
    const origin = this.points[0];
    const dist = Math.hypot(this.player.x - origin.x, this.player.y - origin.y);
    if (dist > LOOP_CLOSE_DIST) return;
    const area = polygonArea(this.points);
    if (area < LOOP_MIN_AREA) {
      this.points = [];
      return;
    }
    this.closeLoop(area);
  }

  closeLoop(area) {
    const poly = this.points;
    const caught = this.enemies.filter(e => pointInPolygon(e, poly));
    this.enemies = this.enemies.filter(e => !pointInPolygon(e, poly));
    // Circling is strong but not free: spaced-out loops pay full, repeated loops pay less.
    const streakOn = this.time - this.lastLoopT <= LOOP_STREAK_WINDOW;
    this.loopStreak = streakOn ? this.loopStreak + 1 : 0;
    this.lastLoopT = this.time;
    const fatigue = Math.max(LOOP_STREAK_FLOOR, 1 - LOOP_STREAK_STEP * this.loopStreak);
    const base = caught.length * DRONE_CAPTURE_REWARD + Math.min(LOOP_AREA_CAP, area * LOOP_AREA_RATE);
    const reward = Math.round(base * this.scoreMult * fatigue * (this.doubleT > 0 ? 2 : 1));
    this.score += reward;
    this.captures += caught.length;
    this.points = [];
    this.loopCd = LOOP_COOLDOWN;
    this.events.push({ type: "capture", count: caught.length, reward, poly,
      x: this.player.x, y: this.player.y, caught: caught.map(e => ({ x: e.x, y: e.y })) });
    this.checkObjective();
  }

  // ---------- constellation casting ----------

  // slot: index into the loadout. guide: true places the chart and requires flying its path.
  beginCast(slot = 0, guide = false) {
    if (this.cast || this.status !== "running" || this.relicChoices) return false;
    const id = this.loadout[slot];
    if (!id) return false;
    if (this.castCooldown > 0) return false;
    if (this.power < CAST_COST) {
      this.events.push({ type: "nopower" });
      return false;
    }
    const half = CHART_SIZE / 2 + 12;
    const ahead = 180;
    const cx = Math.max(half, Math.min(this.w - half, this.player.x + Math.cos(this.player.angle) * ahead));
    const cy = Math.max(half, Math.min(this.h - half, this.player.y + Math.sin(this.player.angle) * ahead));
    this.cast = {
      id, slot, guide,
      path: CONSTELLATIONS[id].path,
      stars: chartStarsAt(id, cx, cy),
      cx, cy,
      step: 0,
      points: [],
      sampleT: 0,
      timeLeft: CAST_SECONDS,
      t: 0
    };
    this.points = [];
    this.events.push({ type: "castStart", id, guide, cx, cy });
    return true;
  }

  cancelCast() {
    this.cast = null;
  }

  updateCast(dt) {
    const c = this.cast;
    c.t += dt;
    c.timeLeft -= dt;
    const moving = Boolean(this.input.x || this.input.y);
    c.sampleT -= dt;
    if (moving && c.sampleT <= 0) {
      c.points.push({ x: this.player.x, y: this.player.y });
      c.sampleT = 0.04;
    }
    if (c.guide && c.step < c.path.length) {
      const target = c.stars[c.path[c.step]];
      if (Math.hypot(this.player.x - target.x, this.player.y - target.y) <= GUIDE_RADIUS) {
        c.step++;
        this.events.push({ type: "star", x: target.x, y: target.y, step: c.step, total: c.path.length });
        if (c.step >= c.path.length) { this.endCast(); return; }
      }
    }
    if (c.timeLeft <= 0) this.endCast();
  }

  // Resolves the cast. Guided: all path stars visited in order. Free: the drawing must match an equipped chart.
  endCast() {
    const c = this.cast;
    if (!c) return null;
    this.cast = null;
    let id = c.id;
    let ok;
    if (c.guide) {
      ok = c.step >= c.path.length;
    } else {
      const r = recognize(c.points, this.loadout);
      id = r.id;
      ok = Boolean(id) && this.loadout.includes(id);
    }
    if (ok) {
      this.power -= CAST_COST;
      this.castCooldown = CAST_COOLDOWN;
      this.applySkill(id, c);
    } else {
      this.power = Math.max(0, this.power - CAST_FAIL_COST);
    }
    this.events.push({ type: "cast", ok, id });
    return { ok, id };
  }

  killEnemy(e) {
    const i = this.enemies.indexOf(e);
    if (i < 0) return;
    this.enemies.splice(i, 1);
    this.score += Math.round(KILL_SCORE * this.scoreMult);
    this.kills++;
    this.events.push({ type: "kill", x: e.x, y: e.y });
  }

  // Direction the player drew (first to last sample), or the ship's heading if the drawing is too short.
  drawnDirection(c) {
    const a = c.points[0];
    const b = c.points[c.points.length - 1];
    if (a && b && Math.hypot(b.x - a.x, b.y - a.y) > 20) {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    }
    return { x: Math.cos(this.player.angle), y: Math.sin(this.player.angle) };
  }

  applySkill(id, c) {
    const p = this.player;
    const dir = this.drawnDirection(c);
    const nearest = (n) => this.enemies
      .slice()
      .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))
      .slice(0, n);
    if (id === "taurus") {
      // Charge along the drawn direction, destroying drones near the path.
      const from = { x: p.x, y: p.y };
      const dist = 180;
      p.x = Math.max(18, Math.min(this.w - 18, p.x + dir.x * dist));
      p.y = Math.max(18, Math.min(this.h - 18, p.y + dir.y * dist));
      for (const e of this.enemies.slice()) {
        if (pointSegmentDistance(e, from, p) < 36) this.killEnemy(e);
      }
      this.invuln = Math.max(this.invuln, 0.4);
      this.events.push({ type: "skill", id, x1: from.x, y1: from.y, x2: p.x, y2: p.y });
    } else if (id === "leo") {
      // Roar: a ring of force around the ship.
      for (const e of this.enemies.slice()) {
        if (Math.hypot(e.x - p.x, e.y - p.y) < 170) this.killEnemy(e);
      }
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 170 });
    } else if (id === "scorpius") {
      // Sting: mark the three nearest drones. Marks burst after two seconds.
      for (const e of nearest(3)) this.marks.push({ enemy: e, t: 2.0 });
      this.events.push({ type: "skill", id, targets: nearest(3).map(e => ({ x: e.x, y: e.y })) });
    } else if (id === "sagittarius") {
      // Arrow: a piercing beam along the drawn direction.
      const from = { x: p.x, y: p.y };
      const to = { x: p.x + dir.x * 700, y: p.y + dir.y * 700 };
      for (const e of this.enemies.slice()) {
        if (pointSegmentDistance(e, from, to) < 22) this.killEnemy(e);
      }
      this.events.push({ type: "skill", id, x1: from.x, y1: from.y, x2: to.x, y2: to.y });
    } else if (id === "aquarius") {
      // Flood: push nearby drones away.
      for (const e of this.enemies) {
        const dx = e.x - p.x;
        const dy = e.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d < 220 && d > 0) {
          e.x += dx / d * 150;
          e.y += dy / d * 150;
        }
      }
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 220 });
    } else if (id === "aries") {
      // Ward: invulnerable for four seconds.
      this.invuln = Math.max(this.invuln, 4);
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 60 });
    } else if (id === "gemini") {
      // Twin: loop rewards are doubled for twelve seconds.
      this.doubleT = 12;
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 80 });
    } else if (id === "cancer") {
      // Shell: restore 30 hull at once.
      this.heal(30, p.x, p.y);
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 60 });
    } else if (id === "virgo") {
      // Harvest: every core and shard on the field is pulled in.
      const all = this.pickups.splice(0);
      for (const pk of all) this.collect(pk);
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 260 });
    } else if (id === "libra") {
      // Balance: drones move at a fraction of their speed for three seconds.
      this.freezeT = 3;
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 200 });
    } else if (id === "capricornus") {
      // Climb: the ship moves 60% faster for five seconds.
      this.boostT = 5;
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 90 });
    } else if (id === "pisces") {
      // Undertow: drones within 260 px are pulled 120 px toward the ship.
      for (const e of this.enemies) {
        const dx = p.x - e.x;
        const dy = p.y - e.y;
        const d = Math.hypot(dx, dy);
        if (d < 260 && d > 0) {
          const pull = Math.min(120, Math.max(0, d - 14));
          e.x += dx / d * pull;
          e.y += dy / d * pull;
        }
      }
      this.events.push({ type: "skill", id, x: p.x, y: p.y, r: 260 });
    } else if (id === "orion") {
      // Hunt: destroy the three nearest drones at once.
      const targets = nearest(3);
      for (const e of targets) this.killEnemy(e);
      this.events.push({ type: "skill", id, targets: targets.map(e => ({ x: e.x, y: e.y })) });
    }
  }

  updateMarks(dt) {
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const m = this.marks[i];
      m.t -= dt;
      if (m.t > 0) continue;
      this.marks.splice(i, 1);
      const e = m.enemy;
      if (!this.enemies.includes(e)) continue;
      for (const other of this.enemies.slice()) {
        if (Math.hypot(other.x - e.x, other.y - e.y) < 70) this.killEnemy(other);
      }
      this.events.push({ type: "explode", x: e.x, y: e.y, r: 70 });
    }
  }

  updateSpawns(dt) {
    if (this.grace > 0) return;
    const intensity = this.intensity;
    const cap = Math.floor(Math.min(34, (8 + 4 * intensity) * this.hazardCount));
    this.spawnClock -= dt;
    if (this.spawnClock <= 0 && this.enemies.length < cap) {
      this.spawnEnemyGroup(intensity);
      const interval = Math.max(0.3, Math.min(1.0, 1.1 - 0.12 * intensity)) / this.hazardCount;
      this.spawnClock = interval * (0.75 + this.rng() * 0.5);
    }
  }

  spawnEnemyGroup(intensity) {
    const r = this.rng();
    const swarmChance = this.swarmEarly ? 1.2 : 1.8;
    let type = "seeker";
    if (intensity >= swarmChance && r < 0.25) type = "swarm";
    else if (intensity >= 2.2 && r < 0.2) type = "pulse";
    else if (intensity >= 1.5 && r < 0.3) type = "orbiter";
    const origin = this.spawnPoint();
    const count = type === "swarm" ? 3 : 1;
    for (let i = 0; i < count; i++) {
      const jitter = count === 1 ? 0 : (i - 1) * 18;
      this.enemies.push({
        x: origin.x + jitter,
        y: origin.y + (count === 1 ? 0 : Math.abs(jitter) * 0.5),
        type,
        age: 0,
        phase: this.rng() * Math.PI * 2
      });
    }
  }

  // Outside the screen edges, at least 170 px from the player when possible.
  spawnPoint() {
    const margin = 25;
    let point = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const edge = Math.floor(this.rng() * 4);
      const candidate = edge === 0 ? { x: this.rng() * this.w, y: -margin }
        : edge === 1 ? { x: this.w + margin, y: this.rng() * this.h }
        : edge === 2 ? { x: this.rng() * this.w, y: this.h + margin }
        : { x: -margin, y: this.rng() * this.h };
      point = candidate;
      if (Math.hypot(candidate.x - this.player.x, candidate.y - this.player.y) > 170) break;
    }
    return point;
  }

  updateEnemies(dt) {
    if (this.freezeT > 0) dt *= 0.15;
    const intensity = this.intensity;
    const speedScale = Math.min(1.9, 1 + 0.08 * (intensity - 1)) * this.hazardSpeed;
    for (const e of this.enemies) {
      const spec = ENEMY_TYPES[e.type];
      e.age += dt;
      const dx = this.player.x - e.x;
      const dy = this.player.y - e.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      let vx;
      let vy;
      if (e.type === "orbiter") {
        vx = ux - uy * 0.78;
        vy = uy + ux * 0.78;
        const m = Math.hypot(vx, vy) || 1;
        vx /= m;
        vy /= m;
      } else if (e.type === "pulse") {
        const beat = 0.6 + 0.6 * (0.5 + 0.5 * Math.sin(e.age * 4 + e.phase));
        vx = ux * beat;
        vy = uy * beat;
      } else {
        vx = ux;
        vy = uy;
      }
      const v = spec.speed * speedScale;
      e.heading = Math.atan2(vy, vx);   // drones face where they are going
      e.x += vx * v * dt;
      e.y += vy * v * dt;

      if (this.invuln <= 0 && Math.hypot(this.player.x - e.x, this.player.y - e.y) <= 11 + spec.radius + 1) {
        this.takeHit(spec.damage);
        if (this.status !== "running") return;
      }
    }
  }

  takeHit(damage) {
    this.hits++;
    this.hull -= damage;
    this.cleanT = 0;
    this.regenAcc = 0;
    this.invuln = 1.0;
    this.events.push({ type: "hit", x: this.player.x, y: this.player.y, damage });
    if (this.hull <= 0) {
      this.hull = 0;
      this.end("lost");
    }
  }

  // Slow recovery after a clean stretch, capped at REGEN_CAP of max hull.
  updatePassiveMend(dt) {
    const cap = this.maxHull * REGEN_CAP;
    if (this.hull <= 0 || this.hull >= cap || this.cleanT < REGEN_DELAY) {
      this.regenAcc = 0;
      return;
    }
    this.regenAcc += dt;
    while (this.regenAcc >= REGEN_INTERVAL && this.hull < cap) {
      this.regenAcc -= REGEN_INTERVAL;
      this.hull = Math.min(cap, this.hull + 1);
    }
  }

  heal(amount, x, y) {
    const before = this.hull;
    this.hull = Math.min(this.maxHull, this.hull + amount);
    const gained = Math.round(this.hull - before);
    if (gained > 0) this.events.push({ type: "heal", amount: gained, x, y });
  }

  updatePickups(dt) {
    this.pickupClock -= dt;
    if (this.pickupClock <= 0 && this.pickups.length < 24) {
      this.spawnPickup();
      this.pickupClock = (0.9 + this.rng() * 0.8) / this.collectRate;
    }
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.phase += dt * 3;
      const dx = this.player.x - p.x;
      const dy = this.player.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < this.magnet) {
        p.x += dx * Math.min(1, dt * 4);
        p.y += dy * Math.min(1, dt * 4);
      }
      if (Math.hypot(this.player.x - p.x, this.player.y - p.y) < 14) {
        this.pickups.splice(i, 1);
        this.collect(p);
      }
    }
  }

  spawnPickup() {
    let x = 0;
    let y = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      x = 30 + this.rng() * (this.w - 60);
      y = 30 + this.rng() * (this.h - 60);
      if (Math.hypot(x - this.player.x, y - this.player.y) > 60) break;
    }
    const core = this.rng() < this.coreChance;
    const mend = !core && this.rng() < MEND_CHANCE;
    this.pickups.push({ x, y, core, mend, phase: this.rng() * Math.PI * 2 });
  }

  collect(p) {
    if (this.comboT > 0) this.combo = Math.min(8, this.combo + 1);
    else this.combo = 1;
    this.comboT = 3;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const mult = 1 + Math.min(1, (this.combo - 1) * 0.12);
    if (p.mend) {
      this.heal(MEND_HEAL, p.x, p.y);
      this.score += Math.round(10 * mult * this.scoreMult);
    } else if (p.core) {
      this.cores++;
      this.power = Math.min(POWER_MAX, this.power + 10);
      this.score += Math.round(120 * mult * this.scoreMult);
      this.events.push({ type: "core", x: p.x, y: p.y });
    } else {
      this.shards++;
      this.power = Math.min(POWER_MAX, this.power + 3);
      this.score += Math.round(10 * mult * this.scoreMult);
      this.xp += 1;
      this.events.push({ type: "shard", x: p.x, y: p.y });
      while (this.xp >= xpNeeded(this.level)) {
        this.xp -= xpNeeded(this.level);
        this.level++;
        this.pendingLevels++;
        this.heal(LEVEL_HEAL, p.x, p.y);
      }
      this.openRelicsIfPending();
    }
    this.checkObjective();
  }

  checkObjective() {
    if (this.mode !== "sector" || this.status !== "running") return;
    if (this.progress >= this.def.target) this.end("won");
  }

  checkEnd() {
    if (this.status !== "running") return;
    this.checkObjective();                       // survive objectives complete with time
    if (this.status !== "running") return;
    if (this.mode === "sector" && this.time >= this.timeLimit) this.end("lost");
    if (this.mode === "daily" && this.time >= CONTENT.dailyDuration) this.end("won");
  }

  end(status) {
    if (this.status !== "running") return;
    this.status = status;
    this.completed = status === "won";
    this.relicChoices = null;
    this.events.push({ type: "end", status });
  }

  // Final numbers, scored the same way for every mode.
  result() {
    const timeBonus = this.mode === "sector" && this.status === "won" ? Math.round(this.timeLeft) * 10 : 0;
    const hullBonus = Math.round(this.hull) * 3;
    return {
      mode: this.mode,
      status: this.status,
      completed: this.completed,
      score: Math.round(this.score + hullBonus + timeBonus),
      cores: this.cores,
      captures: this.captures,
      shards: this.shards,
      hits: this.hits,
      flawless: this.completed && this.hits === 0,
      bestCombo: this.bestCombo,
      relicPicks: this.relicPicks,
      time: this.time,
      hullRatio: this.hull / this.maxHull,
      timeLeft: this.timeLeft === Infinity ? 0 : this.timeLeft,
      salvage: this.salvage
    };
  }

  takeEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }
}

if (typeof module !== "undefined") {
  module.exports = { Run, pointInPolygon, polygonArea, xpNeeded, ENEMY_TYPES, LOOP_MIN_POINTS, LOOP_MIN_AREA, CAST_COST, CAST_FAIL_COST, POWER_MAX };
}
