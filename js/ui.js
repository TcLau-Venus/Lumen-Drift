// Lumen Drift: menus, input, audio, progression glue, and the main loop.

(() => {
  const $ = sel => document.querySelector(sel);
  const canvas = $("#game");
  const ctx = canvas.getContext("2d");
  const screenEl = $("#screen");
  const navEl = $("#nav");
  const hud = $("#hud");
  const runInfo = $("#runInfo");
  const hintEl = $("#hint");
  const toastEl = $("#toast");
  const dashBtn = $("#dashBtn");
  const castBtn = $("#castBtn");
  const slotsEl = $("#slots");
  const pauseBtn = $("#pauseBtn");
  const isTouch = window.matchMedia("(hover: none), (pointer: coarse)").matches;

  const App = {
    profile: null,
    state: "menu",          // menu | playing | paused | relic | results
    run: null,              // active Run, or null on menus
    idle: null,             // backdrop Run for menus (never stepped)
    kind: null,             // "sector" | "abyss" | "daily"
    def: null,              // sector definition for sector runs
    keys: new Set(),
    slot: 0,
    countdown: 0,           // seconds left of the start countdown
    outroT: 0,              // seconds left of the sector outcome beat
    stage: { half: false, final: false },
    goT: 0,                 // seconds the GO label stays up
    freeze: 0,              // hit-stop: seconds the world holds still
    joy: null,              // touch joystick { id, ox, oy, x, y }
    dashQueued: false,
    lastT: performance.now(),
    shake: 0,
    hintUntil: 0,
    lastResult: null,
    resetArmed: false,
    saveOk: true
  };

  const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);

  const reducedMotion = () => App.profile.settings.reducedMotion;

  // ---------- localised labels ----------

  const zoneLabel = z => tx(`zone.${z}`);
  const sectorLabel = i => tx("sector.name", { n: i });
  const shipLabel = id => tx(`ship.${id}.name`);
  const trailLabel = id => tx(`trail.${id}.name`);
  const upgLabel = (key, field) => tx(`upg.${key}.${field}`);
  const relicLabel = (id, field) => tx(`relic.${id}.${field}`);
  const modLabel = (id, field) => tx(`mode.${id}.${field}`);
  const achLabel = (id, field) => tx(`ach.${id}.${field}`);
  const chartLabel = (id, field) => tx(`chart.${id}.${field}`);

  // Board notes are stored as keys so they read correctly in either language.
  const noteLabel = extra => {
    if (extra === "daily") return tx("board.daily");
    if (["heavy", "rich", "swarm", "quiet"].includes(extra)) return modLabel(extra, "name");
    return extra;
  };

  // Apply the chosen language to the static HTML and the document.
  function applyLang() {
    document.documentElement.lang = getLang() === "zh-Hant" ? "zh-Hant" : "en";
    document.title = tx("app.title");
    document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = tx(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-aria]").forEach(el => el.setAttribute("aria-label", tx(el.dataset.i18nAria)));
  }

  // ---------- persistence and feedback ----------

  function persist() {
    App.saveOk = save(App.profile);
    if (!App.saveOk) toast(tx("ui.saveFail"), 4000);
    return App.saveOk;
  }

  let toastTimer = 0;
  function toast(message, ms = 1800) {
    toastEl.textContent = message;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), ms);
  }

  // ---------- audio (procedural, no asset licensing needed) ----------

  const Audio = (() => {
    let ac = null;
    let drone = null;
    let droneGain = null;

    const musicLevel = () => {
      const s = App.profile.settings;
      return s.musicVolume * s.masterVolume * 0.018;
    };

    function ensure() {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        try { ac = new AC(); } catch { return; }
      }
      if (ac.state === "suspended") ac.resume();
      if (!drone) {
        drone = ac.createOscillator();
        droneGain = ac.createGain();
        drone.type = "sine";
        drone.frequency.value = 55;
        droneGain.gain.value = musicLevel();
        drone.connect(droneGain).connect(ac.destination);
        drone.start();
      }
    }

    function refresh() {
      if (ac && droneGain) droneGain.gain.setTargetAtTime(musicLevel(), ac.currentTime, 0.08);
    }

    function tone(freq, dur = 0.08, type = "sine", vol = 0.08) {
      if (!ac || ac.state !== "running") return;
      const s = App.profile.settings;
      const g = ac.createGain();
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      g.gain.value = vol * s.effectsVolume * s.masterVolume;
      g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
      o.connect(g).connect(ac.destination);
      o.start();
      o.stop(ac.currentTime + dur);
    }

    return { ensure, refresh, tone };
  })();

  // ---------- helpers for the menus ----------

  function showScreen(html, cls = "") {
    screenEl.innerHTML = `<div class="panel ${cls}"><div class="panel-in">${html}</div></div>`;
    screenEl.classList.remove("hidden");
    syncNav();
  }

  function hideScreen() {
    screenEl.classList.add("hidden");
    screenEl.innerHTML = "";
    syncNav();
  }

  // The navigation bar is the only way between menu screens. It shows whenever a menu is open
  // (not during a run, pause, or outcome), and it is rebuilt so the active item and locks are current.
  const NAV_ITEMS = [
    { act: "home", icon: "star", label: "nav.home" },
    { act: "play", icon: "bolt", label: "nav.play" },
    { act: "daily", icon: "daily", label: "menu.daily" },
    { act: "hangar", icon: "hangar", label: "menu.hangar" },
    { act: "logbook", icon: "log", label: "menu.logbook" },
    { act: "how", icon: "touch", label: "menu.guide" },
    { act: "settings", icon: "settings", label: "menu.settings" }
  ];
  App.navAct = "home";
  App.achFilter = "all";
  App.hangarTab = "skills";
  App.skillSel = null;

  function syncNav() {
    const on = App.state === "menu" && !screenEl.classList.contains("hidden");
    navEl.classList.toggle("hidden", !on);
    document.getElementById("app").classList.toggle("nav-on", on);
    if (on) renderNav();
  }

  function renderNav() {
    const dailyDone = App.profile.daily.date === today();
    const items = NAV_ITEMS.map(it => {
      const icon = it.act === "daily" && dailyDone ? "check" : it.icon;
      const active = App.navAct === it.act;
      return `<button class="nav-item${active ? " active" : ""}" type="button" data-act="${it.act}" data-nav="${it.act}" ${active ? 'aria-current="page"' : ""}>${Art.icon(icon, 20)}<span>${tx(it.label)}</span></button>`;
    }).join("");
    navEl.innerHTML = `<span class="nav-brand">${Art.icon("sparkle", 18)}<b>${tx("app.title")}</b></span><div class="nav-items">${items}</div>`;
  }

  navEl.addEventListener("click", e => {
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    App.navAct = el.dataset.nav || App.navAct;
    const fn = Actions[el.dataset.act];
    if (fn) fn(el.dataset);
  });

  function addBoardEntry(list, score, date, extra) {
    if (!(score > 0)) return;
    list.push({ score: Math.floor(score), date, extra });
    list.sort((a, b) => b.score - a.score);
    list.splice(10);
  }

  function boardHtml(list, emptyText) {
    if (!list.length) return `<p class="small">${emptyText}</p>`;
    return `<table class="board"><thead><tr><th>${tx("board.rank")}</th><th>${tx("board.date")}</th><th>${tx("board.note")}</th><th>${tx("board.score")}</th></tr></thead><tbody>${
      list.map((e, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(e.date)}</td><td>${escapeHtml(noteLabel(e.extra))}</td><td>${e.score.toLocaleString()}</td></tr>`).join("")
    }</tbody></table>`;
  }

  function currentWeek() { return isoWeekKey(new Date()); }
  function today() { return dayKey(new Date()); }

  function nextSectorToPlay(p) {
    for (let i = 1; i <= CONTENT.sectorCount; i++) {
      if (sectorUnlocked(i, p) && !(p.sectors[i] > 0)) return i;
    }
    return null;
  }

  // ---------- screens ----------

  const LOOP_PATH = "M60 8 C98 6 114 40 98 64 C84 84 36 84 22 64 C8 42 22 8 60 8 Z";

  // Keys (WASD) or the virtual stick. Unset means: stick on touch screens, keys elsewhere.
  function controlMode() {
    const c = App.profile.settings.control;
    if (c === "keys" || c === "stick") return c;
    return matchMedia("(pointer: coarse)").matches ? "stick" : "keys";
  }

  // First-run tutorial: one card per action, in the first sectors. Each card clears when the action is done.
  const TUT = [
    { id: "control", sector: 1, pic: () => "" },
    { id: "move", sector: 1, pic: () => {
      const keys = `<div class="keys"><span class="keyrow"><span class="key">A</span><span class="key">S</span><span class="key">D</span></span><span class="key">W</span></div>`;
      return controlMode() === "stick" ? stickArt() : keys;
    } },
    { id: "loop", sector: 1, pic: () => `<svg viewBox="0 0 120 90" class="g-svg" aria-hidden="true"><path d="${LOOP_PATH}" fill="rgba(255,215,106,.12)" stroke="#ffd76a" stroke-width="2"/><circle r="4" fill="#fff"><animateMotion dur="2.6s" repeatCount="indefinite" path="${LOOP_PATH}"/></circle></svg>` },
    { id: "dash", sector: 1, pic: () => `<div class="keys"><span class="key wide">Space</span></div>` },
    { id: "collect", sector: 1, pic: () => `<div class="g-row">${Art.svgCore(40)}${Art.svgShard(40)}</div>` },
    { id: "cast", sector: 2, pic: () => `<div class="g-row">${Art.svgChart("taurus", "#ffd76a", 52)}</div><div class="keys"><span class="key">C</span></div>` }
  ];
  let tutorShown = null;
  const STICK_RANGE = 34;   // px of finger travel for full speed; smaller is more sensitive
  let moveHeld = 0;

  function stickArt() {
    return `<svg viewBox="0 0 60 60" class="stick-art" aria-hidden="true"><circle cx="30" cy="30" r="26" fill="none" stroke="#75e8ff" stroke-width="2" opacity=".5"/><circle cx="30" cy="30" r="11" fill="rgba(117,232,255,.45)"/></svg>`;
  }

  function tutorStep() {
    if (App.state !== "playing" || App.kind !== "sector" || !App.def) return null;
    return TUT.find(st => st.sector === App.def.index && !App.profile.tutorial[st.id]) || null;
  }

  function updateTutorial() {
    const el = $("#tutor");
    const step = tutorStep();
    const key = step ? step.id : "";
    if (key === tutorShown) return;
    tutorShown = key;
    if (!step) { el.className = "tutor hidden"; el.innerHTML = ""; return; }
    if (step.id === "control") {
      el.innerHTML = `<div class="tutor-card tutor-choose">
        <div class="tutor-txt"><b>${tx("tut.control.t")}</b><span>${tx("tut.control.b")}</span></div>
        <div class="tutor-choices">
          <button class="primary" type="button" data-act="pickControl" data-id="keys">${Art.icon("touch", 16)} ${tx("control.keys")}</button>
          <button class="secondary" type="button" data-act="pickControl" data-id="stick">${Art.icon("sparkle", 16)} ${tx("control.stick")}</button>
        </div>
      </div>`;
      el.className = "tutor show";
      return;
    }
    el.innerHTML = `<div class="tutor-card">
      <div class="tutor-pic">${step.pic()}</div>
      <div class="tutor-txt"><b>${tx(`tut.${step.id}.t`)}</b><span>${tx(`tut.${step.id}.b`)}</span></div>
      <button class="ghost tiny" type="button" data-act="tutorSkip">${tx("tut.skip")}</button>
    </div>`;
    el.className = "tutor show";
  }

  function tutorNote(id) {
    const st = TUT.find(x => x.id === id);
    if (!st || App.state !== "playing" || App.kind !== "sector" || !App.def || App.def.index !== st.sector) return;
    if (App.profile.tutorial[id]) return;
    App.profile.tutorial[id] = true;
    persist();
    tutorShown = null;
    updateTutorial();
  }
  const KIND_ICON = { survive: "clock", cores: "gem", captures: "loop", shards: "crystal" };
  const RELIC_ICON = { ion: "relicIon", plating: "relicPlating", coil: "relicCoil", net: "relicNet", bloom: "relicBloom", overdrive: "relicOverdrive" };
  const UPGRADE_ICON = { engine: "bolt", hull: "hull", phase: "dash", net: "touch", salvage: "sparkle" };
  const reduced = () => App.profile.settings.reducedMotion;

  // Short objective label: icon plus target, no words.
  const goalHtml = def => `${Art.icon(KIND_ICON[def.kind], 16)}<b>${def.kind === "survive" ? `${def.target}s` : def.target}</b>`;

  // Three mini bars that show a ship's strengths relative to the roster.

  // Four labelled stats for a ship, with hangar upgrades already applied.
  // The four ship parameters as a radar: each axis is labelled with its name and value.
  // Every axis is scaled against the best ship at this hangar level, so shapes compare directly.
  function shipStatsHtml(id, hangar) {
    const st = shipStats(id, hangar);
    const all = Object.keys(SHIPS).map(sid => shipStats(sid, hangar));
    const best = k => Math.max(...all.map(a => a[k]));
    const bestCd = Math.min(...all.map(a => a.dashCd));
    const axes = [
      { label: tx("radar.speed"), value: String(Math.round(st.speed)), norm: st.speed / best("speed"), hint: tx("stat.speedHint") },
      { label: tx("radar.hull"), value: String(Math.round(st.maxHull)), norm: st.maxHull / best("maxHull"), hint: tx("stat.hullHint") },
      { label: tx("radar.dash"), value: `${st.dashCd.toFixed(1)}${tx("stat.unit")}`, norm: bestCd / st.dashCd, hint: tx("stat.dashHint") },
      { label: tx("radar.reach"), value: String(Math.round(st.magnet)), norm: st.magnet / best("magnet"), hint: tx("stat.reachHint") }
    ];
    const cx = 110;
    const cy = 100;
    const R = 52;
    const angles = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];   // speed top, hull right, dash bottom, reach left
    const at = (i, r) => [cx + Math.cos(angles[i]) * r, cy + Math.sin(angles[i]) * r];
    const ring = f => angles.map((_, i) => at(i, R * f).join(",")).join(" ");
    const data = axes.map((ax, i) => at(i, R * Math.max(0.12, Math.min(1, ax.norm))).join(",")).join(" ");
    const spokes = angles.map((_, i) => { const [x, y] = at(i, R); return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="radar-spoke"/>`; }).join("");
    const labels = axes.map((ax, i) => {
      const [x, y] = at(i, R + 16);
      const anchor = i === 1 ? "start" : i === 3 ? "end" : "middle";
      const dy = i === 0 ? -14 : i === 2 ? 26 : 0;
      return `<g class="radar-label"><title>${escapeHtml(ax.hint)}</title>
        <text x="${x.toFixed(1)}" y="${(y + dy).toFixed(1)}" text-anchor="${anchor}" class="rl-name">${escapeHtml(ax.label)}</text>
        <text x="${x.toFixed(1)}" y="${(y + dy + 13).toFixed(1)}" text-anchor="${anchor}" class="rl-value">${escapeHtml(ax.value)}</text></g>`;
    }).join("");
    const color = SHIPS[id] ? SHIPS[id].color : "#75e8ff";
    return `<div class="radar-wrap">
      <svg viewBox="0 0 220 215" class="radar" role="img" aria-label="${escapeHtml(shipLabel(id))}">
        <polygon points="${ring(0.25)}" class="radar-ring"/><polygon points="${ring(0.5)}" class="radar-ring"/>
        <polygon points="${ring(0.75)}" class="radar-ring"/><polygon points="${ring(1)}" class="radar-ring outer"/>
        ${spokes}
        <polygon points="${data}" class="radar-area" style="fill:${color}33;stroke:${color}"/>
        ${axes.map((ax, i) => { const [x, y] = at(i, R * Math.max(0.12, Math.min(1, ax.norm))); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${color}"/>`; }).join("")}
        ${labels}
      </svg>
    </div>`;
  }

  // Home: the landing page. Ship, equipped star charts, records, season, and today's daily, plus the start button.
  function showHome() {
    App.state = "menu";
    App.navAct = "home";
    const p = App.profile;
    const stats = profileStats(p);
    const ship = SHIPS[p.selectedShip];
    const loadout = p.loadout.length
      ? p.loadout.map(id => `<span class="loadout-slot">${Art.svgChart(id, "#e6fcff", 40)}<b>${escapeHtml(chartLabel(id, "skill"))}</b></span>`).join("")
      : `<span class="note">${tx("home.noLoadout")}</span>`;
    const dailyDone = p.daily.date === today();
    const season = p.season.key === currentWeek() ? p.season : { xp: 0, tier: 0 };
    const seasonPct = season.tier >= CONTENT.seasonTiers ? 100 : (season.xp % CONTENT.seasonXpPerTier) / CONTENT.seasonXpPerTier * 100;
    const seasonText = season.tier >= CONTENT.seasonTiers
      ? tx("logbook.seasonDone")
      : tx("logbook.season", { tier: season.tier, max: CONTENT.seasonTiers, xp: season.xp % CONTENT.seasonXpPerTier, need: CONTENT.seasonXpPerTier });
    const cleared = Object.values(p.sectors).filter(v => v > 0).length;
    const stat = (icon, value, label) => `<div class="hero-stat">${Art.icon(icon, 18)}<b>${value}</b><small>${label}</small></div>`;
    showScreen(`
      <section class="home-hero">
        <div class="hero-main">
          <p class="status-chip">${tx("home.status")} · <b>${tx("home.nominal")}</b></p>
          <h1 class="hero-title">${tx("app.title")}</h1>
          <p class="hero-sub">${tx("home.tagline")}</p>
          <div class="hero-actions">
            <button class="primary big" type="button" data-act="start">${Art.icon("bolt", 26)}<b>${tx("home.start")}</b></button>
            <button class="ghost" type="button" data-act="map">${Art.icon("map", 18)} ${tx("home.map")}</button>
          </div>
          <p class="record">${Art.icon("star", 16)} <span>${BUILD.demo ? tx("app.demo") : tx("menu.record", { n: cleared, total: CONTENT.sectorCount })}</span></p>
        </div>
        <div class="hero-ship">
          ${Art.svgShip(ship.id, ship.color, 210)}
          <b>${escapeHtml(shipLabel(ship.id))}</b>
          <small class="fx-text">${escapeHtml(tx(`ship.${ship.id}.desc`))}</small>
        </div>
        <aside class="hero-stats" aria-label="${tx("home.data")}">
          ${stat("sector", `${stats.sectorsCleared}/${CONTENT.sectorCount}`, tx("home.cleared"))}
          ${stat("sparkle", stats.stardustTotal.toLocaleString(), tx("home.stardust"))}
          ${stat("star", stats.perfect, tx("home.perfect"))}
          ${stat("abyss", p.stats.abyssBest.toLocaleString(), tx("home.abyss"))}
        </aside>
      </section>
      <div class="home-cards">
        <section class="dash-card">
          <h3>${tx("home.ship")}</h3>
          <div class="card-art">${Art.svgShip(ship.id, ship.color, 64)}<b>${escapeHtml(shipLabel(ship.id))}</b></div>
          <button class="ghost" type="button" data-act="hangar">${tx("home.change")}</button>
        </section>
        <section class="dash-card">
          <h3>${tx("home.skills")} <small>${p.loadout.length}/${LOADOUT_SIZE}</small></h3>
          <div class="loadout-row">${loadout}</div>
          <button class="ghost" type="button" data-act="hangar">${tx("home.change")}</button>
        </section>
        <section class="dash-card">
          <h3>${tx("home.daily")}</h3>
          <p class="note">${dailyDone ? tx("home.dailyDone") : tx("home.dailyTodo")}</p>
          <button class="${dailyDone ? "ghost" : "secondary"}" type="button" data-act="daily">${tx("home.calendar")}</button>
        </section>
        <section class="dash-card">
          <h3>${tx("home.season")}</h3>
          <div class="bar"><span style="width:${seasonPct}%"></span></div>
          <p class="season-label">${seasonText}</p>
        </section>
      </div>
      <p class="legal">${Art.icon("lock", 13)} ${tx("menu.saved")}</p>
    `, "wide home");
  }

  // Start page: choose a way to play. Continue goes straight to the next unplayed sector.
  function showStart() {
    App.state = "menu";
    App.navAct = "play";
    const p = App.profile;
    const abyssOk = p.sectors[3] > 0;
    const dailyDone = p.daily.date === today();
    const next = nextSectorToPlay(p);
    showScreen(`
      <p class="eyebrow">${tx("start.title")}</p>
      <div class="menu-grid three">
        <button class="primary big" type="button" data-act="map"><i class="led on"></i>${Art.icon("map", 30)}<b>${tx("menu.map")}</b></button>
        <button class="secondary big" type="button" data-act="${abyssOk ? "abyss" : "map"}" title="${abyssOk ? "" : tx("menu.abyssLock")}"><i class="led ${abyssOk ? "on" : "off"}"></i>${Art.icon(abyssOk ? "abyss" : "lock", 30)}<b>${tx("menu.abyss")}</b></button>
        <button class="secondary big" type="button" data-act="daily"><i class="led ${dailyDone ? "done" : "on"}"></i>${Art.icon(dailyDone ? "check" : "daily", 30)}<b>${tx("menu.daily")}</b></button>
      </div>
      ${next ? `<div class="button-row"><button class="secondary" type="button" data-act="sector" data-index="${next}">${Art.icon("bolt", 16)} ${tx("start.continue", { sector: sectorLabel(next) })}</button></div>` : ""}
    `, "wide");
  }

  // Daily: a month calendar. Each past day shows its best daily score; today has the play button.
  function showDaily() {
    App.state = "menu";
    App.navAct = "daily";
    const p = App.profile;
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const days = new Date(y, m + 1, 0).getDate();
    const lead = new Date(y, m, 1).getDay();   // Sunday = 0
    const todayKey = today();
    const log = p.daily.log || {};
    const locale = getLang() === "zh-Hant" ? "zh-TW" : "en-US";
    const monthName = new Date(y, m, 1).toLocaleDateString(locale, { month: "long", year: "numeric" });
    const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + i).toLocaleDateString(locale, { weekday: "short" }));
    const prefix = `${y}-${String(m + 1).padStart(2, "0")}-`;
    let played = 0;
    let cells = Array.from({ length: lead }, () => `<div class="cal-day blank" aria-hidden="true"></div>`).join("");
    for (let d = 1; d <= days; d++) {
      const key = `${prefix}${String(d).padStart(2, "0")}`;
      const score = log[key];
      if (score !== undefined) played++;
      const isToday = key === todayKey;
      const state = key > todayKey ? "future" : isToday ? "today" : score !== undefined ? "played" : "missed";
      const rec = score !== undefined ? score.toLocaleString(locale) : key > todayKey ? "" : "—";
      const action = isToday
        ? `<button class="primary tiny" type="button" data-act="playDaily">${Art.icon("daily", 14)} ${tx(score !== undefined ? "daily.replay" : "daily.play")}</button>`
        : "";
      cells += `<div class="cal-day ${state}"><span class="cal-num">${d}</span><span class="cal-rec">${rec}</span>${action}</div>`;
    }
    showScreen(`
      <p class="eyebrow">${tx("daily.title")}</p>
      <h2 class="zone-title">${escapeHtml(monthName)}</h2>
      <p class="note">${tx("daily.summary", { n: played, total: days })}</p>
      <div class="cal-head">${weekdays.map(w => `<span>${escapeHtml(w)}</span>`).join("")}</div>
      <div class="cal">${cells}</div>
      <p class="note">${tx("daily.rules")}</p>
      <div class="button-row"><button class="ghost" type="button" data-act="play">${Art.icon("map", 16)} ${tx("ui.back")}</button></div>
    `, "wide");
  }

  function showMap(zoneArg) {
    App.state = "menu";
    App.navAct = "play";
    const p = App.profile;
    const nextIdx = nextSectorToPlay(p);
    const defaultZone = nextIdx ? zoneOf(nextIdx) : 0;
    const zone = Number.isInteger(zoneArg) ? zoneArg : defaultZone;
    const tabs = CONTENT.zones.map((_, z) => {
      const open = zoneUnlocked(z, p);
      const gate = CONTENT.zoneGateStars[z];
      return `<button class="tab" type="button" data-act="zone" data-zone="${z}" aria-selected="${z === zone}" aria-label="${escapeHtml(zoneLabel(z))}" ${open ? "" : "disabled"}>${open ? "" : Art.icon("lock", 13)}<span>${z + 1}</span>${open ? "" : `<em>${Art.icon("star", 12)}${gate}</em>`}</button>`;
    }).join("");
    const first = zone * CONTENT.sectorsPerZone + 1;
    const cards = [];
    for (let i = first; i < first + CONTENT.sectorsPerZone; i++) {
      const def = sectorDef(i);
      const open = sectorUnlocked(i, p);
      const got = p.sectors[i] || 0;
      cards.push(`<button class="sector ${open ? "" : "locked"} ${i === nextIdx ? "current" : ""}" type="button" data-act="sector" data-index="${i}" ${open ? "" : "disabled"}>
        <span class="sector-num">${i}</span>
        ${open ? Art.stars(got, 18) : Art.icon("lock", 22)}
        <span class="sector-goal">${open ? `${escapeHtml(objectiveText(def))}<em>${tx("intro.par", { n: def.par })}</em>` : ""}</span>
      </button>`);
    }
    const mod = abyssModForWeek(currentWeek());
    const abyssOpen = p.sectors[3] > 0;
    const dailyBest = p.boards.daily[0];
    const dailyToday = dailyBest && dailyBest.date === today() ? dailyBest.score.toLocaleString() : "–";
    showScreen(`
      <p class="eyebrow">${Art.icon("star", 14)} ${totalStars(p)}${BUILD.demo ? tx("ui.demoTag") : ""}</p>
      <h2 class="zone-title">${escapeHtml(zoneLabel(zone))}</h2>
      <div class="tabs" role="tablist">${tabs}</div>
      <div class="sector-grid">${cards.join("")}</div>
      <div class="mode-cards">
        <button class="card" type="button" data-act="${abyssOpen ? "abyss" : "none"}" ${abyssOpen ? "" : "disabled"}>
          ${Art.icon(abyssOpen ? "abyss" : "lock", 34)}<strong>${tx("menu.abyss")}</strong>
          <span class="chip">${escapeHtml(modLabel(mod.id, "name"))}</span>
          <span class="chip gold">${Art.icon("star", 13)} ${p.stats.abyssBest.toLocaleString()}</span>
        </button>
        <button class="card" type="button" data-act="daily">
          ${Art.icon("daily", 34)}<strong>${tx("menu.daily")}</strong>
          <span class="chip gold">${Art.icon("star", 13)} ${dailyToday}</span>
        </button>
      </div>
      <div class="button-row"><button class="ghost" type="button" data-act="title">${Art.icon("map", 16)} ${tx("ui.back")}</button></div>
    `, `wide zone-${zone}`);
  }

  const HANGAR_GROUPS = [
    { id: "combat", ids: ["aries", "leo", "scorpius", "sagittarius"] },
    { id: "defence", ids: ["taurus", "cancer", "libra", "capricornus"] },
    { id: "gather", ids: ["gemini", "virgo", "pisces", "aquarius"] },
    { id: "special", ids: ["orion"] },
  ];

  function hangarSkillsHtml() {
    const p = App.profile;
    const unlocked = unlockedCharts(totalStars(p));
    const selId = App.skillSel && CONSTELLATIONS[App.skillSel] ? App.skillSel : (p.loadout[0] || unlocked[0] || CHART_IDS[0]);
    const lockText = c => c.bonus ? tx("guide.unlockBonus") : tx("hangar.unlockAt", { n: c.unlock });
    const node = id => {
      const c = CONSTELLATIONS[id];
      const on = unlocked.includes(id);
      const eq = p.loadout.includes(id);
      return `<button class="skill-node ${eq ? "equipped" : ""} ${on ? "" : "locked"} ${selId === id ? "focus" : ""}" type="button" data-act="selChart" data-id="${id}" aria-pressed="${selId === id}">
        <span class="sn-art">${on ? Art.svgChart(id, eq ? "#ffd76a" : "#75e8ff", 48) : Art.icon("lock", 22)}</span>
        <b>${chartLabel(id, "skill")}</b>
        <small>${on ? (eq ? tx("hangar.equipped") : chartLabel(id, "name")) : lockText(c)}</small>
      </button>`;
    };
    const rows = HANGAR_GROUPS.map(g => `<div class="tree-row">
        <div class="tree-root"><span>${tx(`hangar.g.${g.id}`)}</span></div>
        <div class="tree-nodes">${g.ids.map(node).join("")}</div>
      </div>`).join("");
    const c = CONSTELLATIONS[selId];
    const ok = unlocked.includes(selId);
    const eq = p.loadout.includes(selId);
    const detail = `<aside class="skill-detail">
        <div class="sd-art">${ok ? Art.svgChart(selId, eq ? "#ffd76a" : "#75e8ff", 150) : Art.icon("lock", 56)}</div>
        <h3>${chartLabel(selId, "skill")}</h3>
        <p class="sd-sub">${chartLabel(selId, "name")}</p>
        <p class="sd-desc">${chartLabel(selId, "effect")}</p>
        <dl class="res-rows sd-rows">
          <div><dt>${tx("hangar.slot")}</dt><dd>${p.loadout.length}/${LOADOUT_SIZE}</dd></div>
          <div><dt>${tx("hangar.status")}</dt><dd>${eq ? tx("hangar.equipped") : ok ? tx("hangar.ready") : lockText(c)}</dd></div>
        </dl>
        ${ok
          ? `<button class="${eq ? "secondary" : "primary"} sd-btn" type="button" data-act="toggleChart" data-id="${selId}">${eq ? Art.icon("check", 16) : Art.icon("bolt", 16)} ${eq ? tx("hangar.unequip") : tx("hangar.equip")}</button>`
          : `<span class="tag">${Art.icon("lock", 14)} ${lockText(c)}</span>`}
      </aside>`;
    return `<p class="note">${tx("hangar.treeNote")}</p>
      <div class="skill-stage">${detail}<div class="skill-tree">${rows}</div></div>`;
  }

  function hangarShipsHtml() {
    const p = App.profile;
    const ships = Object.values(SHIPS).map(s => {
      const owned = Boolean(p.ships[s.id]);
      const selected = p.selectedShip === s.id;
      const action = owned
        ? (selected ? `<span class="tag on">${Art.icon("check", 14)}</span>` : `<button class="secondary" type="button" data-act="pickShip" data-id="${s.id}">${tx("hangar.fly")}</button>`)
        : `<button class="secondary" type="button" data-act="buyShip" data-id="${s.id}">${Art.icon("sparkle", 14)} ${s.cost}</button>`;
      return `<div class="ship-card ${selected ? "selected" : ""} ${owned ? "" : "locked"}">
        ${Art.svgShip(s.id, s.color, 84)}<strong>${shipLabel(s.id)}</strong><small class="fx-text">${tx(`ship.${s.id}.desc`)}</small>${shipStatsHtml(s.id, p.hangar)}${action}</div>`;
    }).join("");
    return `<p class="note">${tx("hangar.statsNote")}</p><div class="ship-grid">${ships}</div>`;
  }

  function hangarShopHtml() {
    const p = App.profile;
    const upgrades = Object.keys(HANGAR).map(key => {
      const u = HANGAR[key];
      const level = p.hangar[key] || 0;
      const segs = Array.from({ length: u.max }, (_, i) => `<i class="${i < level ? "on" : ""}"></i>`).join("");
      const action = level >= u.max
        ? `<span class="tag on">${Art.icon("check", 14)}</span>`
        : `<button class="primary price" type="button" data-act="buyUpg" data-id="${key}">${Art.icon("sparkle", 14)} ${upgradeCost(level)}</button>`;
      return `<div class="shop-tile"><span class="shop-ico">${Art.icon(UPGRADE_ICON[key], 40)}</span><strong>${upgLabel(key, "name")}</strong><small>${upgLabel(key, "desc")}</small><div class="segs">${segs}</div>${action}</div>`;
    }).join("");
    const trails = Object.values(TRAILS).map(t => {
      const owned = Boolean(p.trails[t.id]);
      const selected = p.selectedTrail === t.id;
      const action = owned
        ? `<button class="secondary price" type="button" data-act="pickTrail" data-id="${t.id}" ${selected ? "disabled" : ""}>${selected ? Art.icon("check", 14) : tx("hangar.use")}</button>`
        : `<button class="primary price" type="button" data-act="buyTrail" data-id="${t.id}">${Art.icon("sparkle", 14)} ${t.cost}</button>`;
      return `<div class="shop-tile ${selected ? "selected" : ""}"><span class="shop-ico"><span class="orb" style="--c:${t.color}"></span></span><strong>${trailLabel(t.id)}</strong><small>${tx("hangar.trailNote")}</small>${action}</div>`;
    }).join("");
    return `<p class="note">${tx("hangar.shopNote")}</p>
      <h3>${tx("hangar.upgrades")}</h3><div class="shop-grid">${upgrades}</div>
      <h3>${tx("hangar.trails")}</h3><div class="shop-grid">${trails}</div>`;
  }

  function showHangar() {
    App.state = "menu";
    App.navAct = "hangar";
    const p = App.profile;
    const tab = App.hangarTab || "skills";
    const tabs = [["skills", tx("hangar.starCharts")], ["ships", tx("hangar.ships")], ["shop", tx("hangar.shop")]]
      .map(([id, text]) => `<button class="${tab === id ? "primary" : "secondary"}" type="button" data-act="hangarTab" data-id="${id}" ${tab === id ? "aria-pressed=\"true\"" : ""}>${text}</button>`).join("");
    const body = tab === "ships" ? hangarShipsHtml() : tab === "shop" ? hangarShopHtml() : hangarSkillsHtml();
    showScreen(`
      <header class="hangar-head">
        <div>
          <p class="eyebrow">${tx("hangar.title")}</p>
          <p class="hangar-cur"><span>${Art.icon("sparkle", 16)} ${p.stardust.toLocaleString()}</span><small>${tx("results.stardust")}</small></p>
        </div>
        <div class="lb-tabs">${tabs}</div>
      </header>
      ${body}
      <div class="button-row"><button class="ghost" type="button" data-act="title">${Art.icon("map", 16)} ${tx("ui.back")}</button></div>
    `, "wide hangar");
  }

  function showLogbook() {
    App.state = "menu";
    App.navAct = "logbook";
    const p = App.profile;
    const stats = profileStats(p);
    const week = currentWeek();
    const seasonXp = p.season.key === week ? p.season.xp : 0;
    const seasonTier = p.season.key === week ? p.season.tier : 0;
    const pct = seasonTier >= CONTENT.seasonTiers ? 100 : (seasonXp % CONTENT.seasonXpPerTier) / CONTENT.seasonXpPerTier * 100;
    const filter = App.achFilter || "all";
    const gotCount = Object.keys(p.achievements).length;
    const rows = [
      ["loop", stats.runs, tx("logbook.runsPlayed"), tx("logbook.runsPlayedHint")],
      ["clock", `${stats.sectorsCleared}/30`, tx("logbook.sectorsCleared"), tx("logbook.sectorsClearedHint")],
      ["star", stats.perfect, tx("logbook.perfectRuns"), tx("logbook.perfectRunsHint")],
      ["sparkle", stats.stardustTotal.toLocaleString(), tx("logbook.stardustEarned"), tx("logbook.stardustEarnedHint")],
    ];
    const statRows = rows.map(([icon, value, label, hint]) => `<div class="lb-row">
        <span class="lb-ico">${Art.icon(icon, 20)}</span>
        <div class="info"><strong>${label}</strong><small>${hint}</small></div>
        <span class="lb-val">${value}</span>
      </div>`).join("");
    const tabs = [["all", tx("logbook.filterAll")], ["earned", tx("logbook.filterEarned")], ["locked", tx("logbook.filterLocked")]]
      .map(([id, text]) => `<button class="${filter === id ? "primary" : "secondary"}" type="button" data-act="achFilter" data-id="${id}" ${filter === id ? "aria-pressed=\"true\"" : ""}>${text}</button>`).join("");
    const achv = ACHIEVEMENTS.filter(a => {
      const got = Boolean(p.achievements[a.id]);
      return filter === "all" || (filter === "earned" ? got : !got);
    }).map(a => {
      const got = Boolean(p.achievements[a.id]);
      return `<div class="ach ${got ? "got" : ""}">
        <span class="ach-ico">${got ? Art.icon("star", 24) : Art.icon("lock", 20)}</span>
        <div class="info"><strong>${escapeHtml(achLabel(a.id, "name"))}</strong><small>${escapeHtml(achLabel(a.id, "desc"))}</small><small class="reward">${tx("logbook.reward", { n: a.reward })}</small></div>
        <span class="tag ${got ? "on" : ""}">${got ? tx("logbook.earned") : tx("logbook.locked")}</span>
      </div>`;
    }).join("");
    showScreen(`
      <p class="eyebrow">${tx("logbook.title")}</p>
      <div class="lb-rows">${statRows}</div>
      <div class="card season">
        <p class="season-title">${Art.icon("trail", 16)} ${tx("logbook.seasonTitle", { tier: seasonTier, max: CONTENT.seasonTiers })}</p>
        <div class="bar"><span style="width:${pct}%"></span></div>
        <p class="season-label">${seasonTier >= CONTENT.seasonTiers ? tx("logbook.seasonDone") : tx("logbook.season", { tier: seasonTier, max: CONTENT.seasonTiers, xp: seasonXp % CONTENT.seasonXpPerTier, need: CONTENT.seasonXpPerTier })}</p>
        <div class="season-track">${Array.from({ length: CONTENT.seasonTiers }, (_, i) => `<i class="${i < seasonTier ? "on" : ""}"></i>`).join("")}</div>
      </div>
      <h3>${tx("logbook.badges", { got: gotCount, total: ACHIEVEMENTS.length })}</h3>
      <div class="lb-tabs">${tabs}</div>
      <div class="ach-list">${achv}</div>
      <div class="board-pair">
        <div><h3>${Art.icon("abyss", 16)} ${tx("logbook.abyss")}</h3>${boardHtml(p.boards.abyss, tx("board.empty"))}</div>
        <div><h3>${Art.icon("daily", 16)} ${tx("logbook.daily")}</h3>${boardHtml(p.boards.daily, tx("board.empty"))}</div>
      </div>
      <div class="button-row"><button class="ghost" type="button" data-act="title">${Art.icon("map", 16)} ${tx("ui.back")}</button></div>
    `, "wide");
  }

  function showSettings(message = "") {
    App.state = "menu";
    App.navAct = "settings";
    const s = App.profile.settings;
    const row = (label, icon, control) => `<div class="set-row"><span class="set-label">${Art.icon(icon, 18)}<span>${label}</span></span>${control}</div>`;
    const box = (key, icon, label) => row(label, icon, `<label class="toggle ${s[key] ? "on" : ""}"><input type="checkbox" data-set="${key}" aria-label="${label}" ${s[key] ? "checked" : ""}><span class="knob"></span></label>`);
    const slider = (key, icon, label) => row(label, icon, `<input class="range" type="range" min="0" max="1" step="0.05" value="${s[key]}" data-set="${key}" aria-label="${label}">`);
    const ctlBtn = (id, text) => `<button class="${controlMode() === id ? "primary" : "secondary"}" type="button" data-act="control" data-id="${id}" ${controlMode() === id ? "aria-pressed=\"true\"" : ""}>${text}</button>`;
    const lang = getLang();
    const langBtn = (code, text) => `<button class="${lang === code ? "primary" : "secondary"}" type="button" data-act="lang" data-id="${code}" ${lang === code ? "aria-pressed=\"true\"" : ""}>${text}</button>`;
    showScreen(`
      <p class="eyebrow">${tx("settings.title")}</p>
      <div class="settings-list">
        ${row(tx("settings.language"), "map", `<div class="lang-pick">${langBtn("en", "English")}${langBtn("zh-Hant", "繁體中文")}</div>`)}
        ${slider("masterVolume", "settings", tx("settings.master"))}
        ${slider("musicVolume", "abyss", tx("settings.music"))}
        ${slider("effectsVolume", "bolt", tx("settings.effects"))}
        ${box("reducedMotion", "pause", tx("settings.reducedMotion"))}
        ${box("highContrast", "star", tx("settings.highContrast"))}
        ${box("screenShake", "touch", tx("settings.screenShake"))}
        ${box("starGuide", "star", tx("settings.starGuide"))}
        ${row(tx("settings.control"), "touch", `<div class="lang-pick">${ctlBtn("keys", tx("control.keys"))}${ctlBtn("stick", tx("control.stick"))}</div>`)}
        <p class="note control-hint">${tx("control.hint")}</p>
      </div>
      <div class="button-row">
        <button class="secondary" type="button" data-act="exportSave">${Art.icon("sparkle", 16)} ${tx("settings.copy")}</button>
        <button class="secondary" type="button" data-act="importSave">${Art.icon("check", 16)} ${tx("settings.restore")}</button>
      </div>
      <textarea id="codeBox" spellcheck="false" aria-label="${tx("settings.code")}" placeholder="LD2-"></textarea>
      <div class="button-row">
        <button class="ghost danger" type="button" data-act="resetProgress" id="resetBtn">${App.resetArmed ? tx("settings.eraseArmed") : tx("settings.erase")}</button>
      </div>
      ${message ? `<p class="small">${escapeHtml(message)}</p>` : ""}
      <div class="button-row"><button class="primary round" type="button" data-act="title" aria-label="${tx("ui.done")}">${Art.icon("check", 28)}</button></div>
    `);
  }

  // Looping animation of a chart being drawn, used in the skill table.
  function castDemo(id) {
    const pts = chartPolyline(id);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${(p.x * 100).toFixed(1)} ${(p.y * 100).toFixed(1)}`).join(" ");
    const dots = CONSTELLATIONS[id].stars.map(([x, y]) => `<circle cx="${(x * 100).toFixed(1)}" cy="${(y * 100).toFixed(1)}" r="5" fill="#ffd76a"/>`).join("");
    const draw = reduced() ? "" : `<animate attributeName="stroke-dashoffset" values="1;0;0" keyTimes="0;0.8;1" dur="3s" repeatCount="indefinite"/>`;
    return `<svg viewBox="-6 -6 112 112" width="64" height="64" aria-hidden="true">
      <path d="${d}" pathLength="1" fill="none" stroke="#75e8ff" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="1" stroke-dashoffset="${reduced() ? 0 : 1}">${draw}</path>${dots}</svg>`;
  }

  // The guide is a picture: keycaps, an animated loop, pickups, hazards, and the star rules.
  function showHow() {
    App.state = "menu";
    App.navAct = "how";
    const p = App.profile;
    const keycap = (k, wide) => `<span class="key${wide ? " wide" : ""}">${k}</span>`;
    const sec = (pic, title, body) => `<section class="g-sec"><div class="g-pic">${pic}</div><div class="g-txt"><h4>${title}</h4><p>${body}</p></div></section>`;
    const enemies = ["seeker", "orbiter", "pulse", "swarm"].map(t =>
      `<span class="cell">${Art.svgHazard(t, 40)}<small>${tx(`guide.enemy.${t}`)}</small></span>`).join("");
    const ship = SHIPS[p.selectedShip];
    showScreen(`
      <p class="note guide-intro">${tx("guide.intro")}</p>
      <div class="guide">
        ${sec(`<div class="g-row">${Art.svgShip(p.selectedShip, ship.color, 64)}</div>`, tx("guide.s.ship.t"), tx("guide.s.ship.b"))}
        ${sec(`<div class="g-row"><div class="keys"><span class="keyrow">${keycap("A")}${keycap("S")}${keycap("D")}</span>${keycap("W")}</div>${stickArt()}</div>`, tx("guide.s.move.t"), tx("guide.s.move.b"))}
        ${sec(`<svg viewBox="0 0 120 90" class="g-svg" aria-hidden="true"><path d="${LOOP_PATH}" fill="rgba(255,215,106,.12)" stroke="#ffd76a" stroke-width="2"/><circle r="4" fill="#fff"><animateMotion dur="3.2s" repeatCount="indefinite" path="${LOOP_PATH}"/></circle></svg>`, tx("guide.s.loop.t"), tx("guide.s.loop.b"))}
        ${sec(`<div class="g-row enemy-row">${enemies}</div>`, tx("guide.s.enemy.t"), tx("guide.s.enemy.b"))}
        ${sec(`<div class="keys"><span class="key wide">Space</span></div>`, tx("guide.s.dash.t"), tx("guide.s.dash.b"))}
        ${sec(`<div class="g-row">${Art.svgCore(40)}${Art.svgShard(40)}${Art.svgMend(40)}</div>`, tx("guide.s.collect.t"), tx("guide.s.collect.b"))}
        ${sec(`<div class="g-row">${Art.icon("hull", 44)}${Art.svgMend(40)}</div>`, tx("guide.s.hull.t"), tx("guide.s.hull.b"))}
        ${sec(`<div class="g-row">${Art.svgChart("taurus", "#ffd76a", 56)}<div class="keys"><span class="key">C</span></div></div>`, tx("guide.s.cast.t"), tx("guide.s.cast.b"))}
        ${sec(`<div>${Art.stars(3, 34)}</div>`, tx("guide.s.stars.t"), tx("guide.s.stars.b"))}
        ${sec(`<div class="keys"><span class="keyrow">${keycap("W")}${keycap("A")}${keycap("S")}${keycap("D")}</span><span class="keyrow">${keycap("Space", true)}${keycap("C")}${keycap("1")}${keycap("P")}</span></div>`, tx("guide.s.keys.t"), tx("guide.s.keys.b"))}
      </div>
      <section class="skill-table" aria-label="${tx("guide.skillTitle")}">
        <h3>${tx("guide.skillTitle")}</h3>
        <p class="note">${tx("guide.skillIntro")}</p>
        ${CHART_IDS.map(id => {
          const c = CONSTELLATIONS[id];
          const unlock = c.bonus ? tx("guide.unlockBonus") : c.unlock === 0 ? tx("guide.unlockStart") : `${c.unlock}★`;
          return `<div class="skill-row">
            <div class="cast-demo">${castDemo(id)}</div>
            <div><b>${chartLabel(id, "skill")}</b><small>${chartLabel(id, "name")}</small></div>
            <div class="fx-text">${chartLabel(id, "effect")}</div>
            <div class="unlock">${unlock}</div>
          </div>`;
        }).join("")}
      </section>
      <p class="note">${tx("guide.mend")}</p>
      <div class="button-row"><button class="primary round" type="button" data-act="title" aria-label="${tx("ui.done")}">${Art.icon("check", 28)}</button></div>
    `, "wide");
  }

  function showPause() {
    App.state = "paused";
    const run = App.run;
    const def = App.def;
    const title = App.kind === "sector" && def ? sectorLabel(def.index) : tx(`results.${App.kind}`);
    const objective = App.kind === "sector" && def ? objectiveText(def) : "";
    const hullPct = run ? Math.max(0, Math.ceil(run.hull / run.maxHull * 100)) : 0;
    showScreen(`
      <p class="eyebrow">${tx("pause.title")}</p>
      <h2 class="zone-title">${escapeHtml(title)}</h2>
      ${objective ? `<p class="note"><b>${tx("pause.objective")}</b> ${escapeHtml(objective)}</p>` : ""}
      <dl class="res-rows">
        <div><dt>${tx("pause.score")}</dt><dd>${run ? Math.floor(run.score).toLocaleString() : 0}</dd></div>
        <div><dt>${tx("pause.hull")}</dt><dd>${hullPct}%</dd></div>
      </dl>
      <div class="pause-actions">
        <button class="primary" type="button" data-act="resume">${Art.icon("play", 20)}<span><b>${tx("pause.resume")}</b><small>${tx("pause.resumeHint")}</small></span></button>
        <button class="secondary" type="button" data-act="restart">${Art.icon("dash", 20)}<span><b>${tx("pause.restart")}</b><small>${tx("pause.restartHint")}</small></span></button>
        <button class="secondary" type="button" data-act="quit">${Art.icon("map", 20)}<span><b>${tx("pause.quit")}</b><small>${tx("pause.quitHint")}</small></span></button>
      </div>
    `, "pause-panel");
  }

  function showRelic() {
    App.state = "relic";
    const run = App.run;
    showScreen(`
      <p class="eyebrow">${tx("relic.level", { n: run.level })}</p>
      <div class="relic-grid">${run.relicChoices.map(r => `
        <button class="relic" type="button" data-act="relic" data-id="${r.id}">
          <span class="relic-ico">${Art.icon(RELIC_ICON[r.id] || "star", 40)}</span>
          <strong>${escapeHtml(relicLabel(r.id, "name"))}</strong>
          <span>${escapeHtml(relicLabel(r.id, "desc"))}</span>
        </button>`).join("")}
      </div>
    `);
  }

  function showResults() {
    const res = App.lastResult;
    const { r, def, kind, stars: got, starGain, earned, rewards, unlocked, newTier } = res;
    const p = App.profile;
    const won = r.completed;
    const eyebrow = kind === "sector" ? sectorLabel(def.index) : kind === "daily" ? tx("results.daily") : tx("results.abyss");
    const starLine = kind === "sector"
      ? `<div class="results-stars" aria-label="${tx("results.starRules")}">${Art.stars(got, 52)}</div>
         <p class="gain">${starGain > 0 ? `+${starGain} ${Art.icon("star", 16)}` : ""}</p>`
      : "";
    const seasonPct = newTier >= CONTENT.seasonTiers ? 100 : (res.seasonXp % CONTENT.seasonXpPerTier) / CONTENT.seasonXpPerTier * 100;
    const seasonText = newTier >= CONTENT.seasonTiers
      ? tx("logbook.seasonDone")
      : tx("logbook.season", { tier: newTier, max: CONTENT.seasonTiers, xp: res.seasonXp % CONTENT.seasonXpPerTier, need: CONTENT.seasonXpPerTier });
    const achNames = unlocked.map(a => escapeHtml(achLabel(a.id, "name"))).join(", ");
    const nextIdx = kind === "sector" ? def.index + 1 : null;
    const canNext = kind === "sector" && won && nextIdx <= CONTENT.sectorCount && sectorUnlocked(nextIdx, p);
    const btn = (cls, act, data, icon, label) => `<button class="${cls}" type="button" data-act="${act}" ${data}>${Art.icon(icon, 20)}<span>${label}</span></button>`;
    const actions = kind === "sector"
      ? `${canNext ? btn("primary", "sector", `data-index="${nextIdx}"`, "dash", tx("results.next")) : ""}
         ${btn(canNext ? "secondary" : "primary", "sector", `data-index="${def.index}"`, won ? "loop" : "dash", won ? tx("results.replay") : tx("results.retry"))}
         ${btn("secondary", "map", "", "map", tx("results.starMap"))}`
      : `${btn("primary", kind, "", "dash", tx("results.again"))}
         ${btn("secondary", "title", "", "map", tx("results.menu"))}`;
    const outcome = kind === "sector" ? (won ? tx("results.cleared") : tx("results.lost")) : tx("results.over");
    const rules = kind === "sector" && def ? `
      <section class="res-section">
        <h3>${tx("results.starRules")}</h3>
        <ol class="rules">
          <li class="${got >= 1 ? "met" : ""}"><b>1★</b>${tx("results.rule1")}</li>
          <li class="${got >= 2 ? "met" : ""}"><b>2★</b>${tx("results.rule2")}</li>
          <li class="${got >= 3 ? "met" : ""}"><b>3★</b>${tx("results.rule3", { n: def.par })}</li>
        </ol>
      </section>` : "";
    showScreen(`
      <p class="sr-only">${outcome}</p>
      <p class="eyebrow">${escapeHtml(eyebrow)}</p>
      <h2 class="zone-title">${outcome}</h2>
      ${starLine}
      <section class="res-section">
        <h3>${tx("results.summary")}</h3>
        <dl class="res-rows">
          <div><dt>${tx("results.score")}</dt><dd>${r.score.toLocaleString()}</dd><small>${tx("results.scoreHint")}</small></div>
          <div><dt>${tx("results.cores")}</dt><dd>${r.cores}</dd><small>${tx("results.coresHint")}</small></div>
          <div><dt>${tx("results.captures")}</dt><dd>${r.captures}</dd><small>${tx("results.capturesHint")}</small></div>
          <div><dt>${tx("results.stardust")}</dt><dd>+${earned}</dd><small>${tx("results.stardustHint")}</small></div>
        </dl>
      </section>
      ${rules}
      <section class="res-section">
        <h3>${tx("results.season")} · ${newTier}/${CONTENT.seasonTiers}</h3>
        <div class="bar"><span style="width:${seasonPct}%"></span></div>
        <p class="season-label">${seasonText}</p>
        ${rewards.length ? `<p class="gain"><span>${tx("results.rewards")}</span> ${rewards.map(rw => rw.type === "trail" ? Art.icon("trail", 16) : Art.icon("sparkle", 16)).join(" ")}</p>` : ""}
        ${unlocked.length ? `<p class="gain"><span>${tx("results.badges")}</span> ${achNames}</p>` : ""}
      </section>
      <div class="button-row big-row results-actions">${actions}</div>
    `, `results${kind === "sector" && def ? ` zone-${def.zone}` : ""}`);
    App.state = "results";
  }

  // ---------- actions (buttons) ----------

  const Actions = {
    title: () => showStart(),
    home: () => showHome(),
    start: () => showStart(),
    play: () => showStart(),
    playDaily: () => startRun("daily", null),
    map: () => showMap(),
    zone: d => showMap(Number(d.zone)),
    sector: d => startRun("sector", sectorDef(Number(d.index))),
    abyss: () => startRun("abyss", null),
    daily: () => showDaily(),
    hangar: () => showHangar(),
    logbook: () => showLogbook(),
    how: () => showHow(),
    settings: () => showSettings(),
    none: () => {},
    control(d) {
      App.profile.settings.control = d.id;
      persist();
      showSettings();
    },
    pickControl(d) {
      App.profile.settings.control = d.id;
      App.profile.tutorial.control = true;
      persist();
      tutorShown = null;
      updateTutorial();
    },
    tutorSkip() {
      for (const st of TUT) App.profile.tutorial[st.id] = true;
      persist();
      tutorShown = null;
      updateTutorial();
    },
    lang(d) {
      App.profile.settings.lang = d.id;
      applySettings();
      persist();
      showSettings();
    },
    toggleChart(d) {
      const p = App.profile;
      if (!unlockedCharts(totalStars(p)).includes(d.id)) return;
      if (p.loadout.includes(d.id)) p.loadout = p.loadout.filter(x => x !== d.id);
      else if (p.loadout.length < LOADOUT_SIZE) p.loadout.push(d.id);
      else return toast(tx("hangar.loadoutFull"));
      persist();
      showHangar();
    },
    buyShip(d) {
      const ship = SHIPS[d.id];
      const p = App.profile;
      if (!ship || p.ships[ship.id]) return;
      if (p.stardust < ship.cost) return toast(tx("hangar.need", { n: ship.cost - p.stardust }));
      p.stardust -= ship.cost;
      p.ships[ship.id] = true;
      p.selectedShip = ship.id;
      persist();
      toast(tx("hangar.joined", { name: shipLabel(ship.id) }));
      showHangar();
    },
    pickShip(d) {
      if (!App.profile.ships[d.id]) return;
      App.profile.selectedShip = d.id;
      persist();
      showHangar();
    },
    buyTrail(d) {
      const trail = TRAILS[d.id];
      const p = App.profile;
      if (!trail || p.trails[trail.id]) return;
      if (p.stardust < trail.cost) return toast(tx("hangar.need", { n: trail.cost - p.stardust }));
      p.stardust -= trail.cost;
      p.trails[trail.id] = true;
      p.selectedTrail = trail.id;
      persist();
      showHangar();
    },
    pickTrail(d) {
      if (!App.profile.trails[d.id]) return;
      App.profile.selectedTrail = d.id;
      persist();
      showHangar();
    },
    buyUpg(d) {
      const p = App.profile;
      const u = HANGAR[d.id];
      if (!u) return;
      const level = p.hangar[d.id] || 0;
      if (level >= u.max) return;
      const cost = upgradeCost(level);
      if (p.stardust < cost) return toast(tx("hangar.need", { n: cost - p.stardust }));
      p.stardust -= cost;
      p.hangar[d.id] = level + 1;
      persist();
      showHangar();
    },
    logbookBack: () => showStart(),
    achFilter(d) {
      App.achFilter = d.id;
      showLogbook();
    },
    hangarTab(d) {
      App.hangarTab = d.id;
      showHangar();
    },
    selChart(d) {
      App.skillSel = d.id;
      showHangar();
    },
    resume: () => resume(),
    restart: () => {
      const { kind, def } = App;
      App.run = null;
      startRun(kind, def);
    },
    quit: () => {
      App.run = null;
      App.state = "menu";
      setHudVisible(false);
      showMap();
    },
    relic(d) {
      if (!App.run || !App.run.chooseRelic(d.id)) return;
      if (App.run.relicChoices) showRelic();
      else resume();
    },
    exportSave() {
      const code = exportCode(App.profile);
      const box = $("#codeBox");
      if (box) box.value = code;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(code).then(() => toast(tx("settings.copied")), () => toast(tx("settings.copyManual")));
      } else {
        toast(tx("settings.copyManual"));
      }
    },
    importSave() {
      const box = $("#codeBox");
      try {
        App.profile = importCode(box ? box.value : "");
        persist();
        applySettings();
        Audio.refresh();
        showSettings(tx("settings.restored"));
      } catch (err) {
        const msg = err.message.startsWith("err.") ? tx(err.message) : err.message;
        toast(msg, 3000);
      }
    },
    resetProgress() {
      if (!App.resetArmed) {
        App.resetArmed = true;
        showSettings();
        clearTimeout(App.resetTimer);
        App.resetTimer = setTimeout(() => { App.resetArmed = false; if (App.state === "menu" && !screenEl.classList.contains("hidden")) showSettings(); }, 4000);
        return;
      }
      App.resetArmed = false;
      const lang = App.profile.settings.lang;   // erasing progress keeps the chosen language
      App.profile = freshProfile();
      App.profile.settings.lang = lang;
      persist();
      applySettings();
      toast(tx("settings.erased"));
      showStart();
    }
  };

  // ---------- run lifecycle ----------

  function setHudVisible(on) {
    hud.classList.toggle("hidden", !on);
    runInfo.classList.toggle("hidden", !on);
    dashBtn.classList.toggle("hidden", !(on && isTouch));
    castBtn.classList.toggle("hidden", !(on && isTouch));
    slotsEl.classList.toggle("hidden", !on);
    if (!on) hintEl.classList.add("hidden");
  }

  function startRun(kind, def) {
    Audio.ensure();
    const p = App.profile;
    const rng = kind === "daily" ? mulberry32(dayKeySeed(today())) : Math.random;
    App.kind = kind;
    App.def = def;
    App.run = new Run({
      mode: kind,
      def,
      shipId: p.selectedShip,
      hangar: p.hangar,
      width: innerWidth,
      height: innerHeight,
      rng,
      abyssMod: kind === "abyss" ? abyssModForWeek(currentWeek()) : null,
      loadout: p.loadout
    });
    renderSlots();
    App.state = "playing";
    App.dashQueued = false;
    App.joy = null;
    App.countdown = 3;
    App.goT = 0;
    App.freeze = 0;
    App.stage = { half: false, final: false };
    moveHeld = 0;
    tutorShown = null;
    showIntro(kind, def);
    Fx.clear();
    hideScreen();
    setHudVisible(true);
    const hintIcon = def ? KIND_ICON[def.kind] : kind === "daily" ? "daily" : "abyss";
    hintEl.innerHTML = `${Art.icon(hintIcon, 18)}${def ? `<b>${def.kind === "survive" ? def.target + "s" : def.target}</b>` : ""}${Art.icon("loop", 18)}`;
    hintEl.classList.remove("hidden");
    App.hintUntil = performance.now() + 6000;
  }

  function resume() {
    if (!App.run) return;
    App.state = "playing";
    App.lastT = performance.now();
    hideScreen();
  }

  function pause() {
    if (App.state !== "playing") return;
    if (App.run) App.run.cancelCast();
    showPause();
  }

  // Sector and kind-specific rewards and records, applied once per finished run.
  function finishRun() {
    const run = App.run;
    const r = run.result();
    const p = App.profile;
    const kind = App.kind;
    const def = App.def;
    const day = today();
    const week = currentWeek();

    let got = 0;
    let starGain = 0;
    if (def) {
      got = starsFor(def, { completed: r.completed, hullRatio: r.hullRatio, score: r.score });
      const prev = p.sectors[def.index] || 0;
      if (got > prev) {
        starGain = got - prev;
        p.sectors[def.index] = got;
      }
    }

    const earned = stardustFor(r, p.hangar.salvage);
    p.stardust += earned;
    p.stats.stardustTotal += earned;
    p.stats.runs++;
    p.stats.cores += r.cores;
    p.stats.captures += r.captures;
    p.stats.relicPicks += r.relicPicks;
    p.stats.bestCombo = Math.max(p.stats.bestCombo, r.bestCombo);
    if (r.flawless) p.stats.flawlessRuns++;

    if (kind === "abyss") {
      p.stats.abyssBest = Math.max(p.stats.abyssBest, Math.floor(r.score));
      addBoardEntry(p.boards.abyss, r.score, day, abyssModForWeek(week).id);
    }
    if (kind === "daily") {
      addBoardEntry(p.boards.daily, r.score, day, "daily");
      p.stats.dailyBest = Math.max(p.stats.dailyBest, Math.floor(r.score));
      if (r.completed && p.daily.date !== day) {
        p.daily.date = day;
        p.stats.dailyDone++;
      }
    }

    if (p.season.key !== week) p.season = { key: week, xp: 0, tier: 0 };
    const oldTier = p.season.tier;
    p.season.xp += seasonXpFor(r);
    const newTier = seasonTierFor(p.season.xp);
    const rewards = [];
    for (let t = oldTier + 1; t <= newTier; t++) {
      const rw = seasonReward(t);
      rewards.push(rw);
      if (rw.type === "stardust") {
        p.stardust += rw.amount;
        p.stats.stardustTotal += rw.amount;
      } else {
        p.trails[rw.trail] = true;
      }
    }
    p.season.tier = newTier;
    if (newTier >= CONTENT.seasonTiers && oldTier < CONTENT.seasonTiers) p.stats.seasonsTop++;

    const unlocked = newAchievements(p);
    for (const a of unlocked) {
      p.achievements[a.id] = true;
      p.stardust += a.reward;
      p.stats.stardustTotal += a.reward;
    }

    persist();
    App.lastResult = { r, def, kind, stars: got, starGain, earned, rewards, unlocked, newTier, seasonXp: p.season.xp };
    App.run = null;
    setHudVisible(false);
    showResults();
  }

  // ---------- events from the simulation ----------

  function handleEvent(ev, run) {
    const reduced = reducedMotion();
    if (ev.type === "capture") tutorNote("loop");
    if (ev.type === "dash") tutorNote("dash");
    if (ev.type === "shard" || ev.type === "core") tutorNote("collect");
    if (ev.type === "castStart") tutorNote("cast");
    switch (ev.type) {
      case "hit":
        App.freeze = Math.max(App.freeze, 0.07);
        if (App.profile.settings.screenShake && !reduced) App.shake = 10;
        Fx.burst(ev.x, ev.y, "#ff6bca", 16, reduced);
        Audio.tone(70, 0.18, "sawtooth", 0.12);
        break;
      case "shard":
        Fx.burst(ev.x, ev.y, "#75e8ff", 4, reduced);
        Audio.tone(660, 0.04, "sine", 0.05);
        break;
      case "core":
        Fx.burst(ev.x, ev.y, "#ffd76a", 10, reduced);
        Fx.text(ev.x, ev.y - 10, tx("fx.core"), "#ffd76a");
        Audio.tone(440, 0.09, "triangle", 0.1);
        break;
      case "dash":
        Fx.burst(ev.x, ev.y, "#75e8ff", 10, reduced);
        Audio.tone(320, 0.12, "triangle", 0.1);
        break;
      case "capture":
        App.freeze = Math.max(App.freeze, 0.09);
        Fx.ring(ev.x, ev.y, 60, "#ffd76a");
        if (ev.poly) Fx.poly(ev.poly, "#ffd76a");
        if (ev.caught) ev.caught.forEach(c => Fx.burst(c.x, c.y, "#ffd76a", 8, reduced));
        if (ev.reward > 0) Fx.text(ev.x, ev.y - 24, `+${ev.reward}`, "#ffd76a");
        Audio.tone(740, 0.28, "triangle", 0.14);
        break;
      case "levelup":
        Audio.tone(520, 0.12, "triangle", 0.12);
        break;
      case "heal":
        Fx.burst(ev.x, ev.y, "#9effb0", 12, reduced);
        Fx.text(ev.x, ev.y - 12, tx("fx.heal", { n: ev.amount }), "#9effb0");
        Audio.tone(560, 0.14, "sine", 0.1);
        break;
      case "cast": {
        if (ev.ok) {
          toast(tx("cast.ok", { name: chartLabel(ev.id, "name"), skill: chartLabel(ev.id, "skill") }), 1400);
          Audio.tone(880, 0.25, "triangle", 0.14);
        } else {
          toast(ev.id ? tx("cast.fail") : tx("cast.none"), 1200);
          Audio.tone(160, 0.18, "sawtooth", 0.08);
        }
        break;
      }
      case "star":
        Fx.burst(ev.x, ev.y, "#ffd76a", 10, reduced);
        Audio.tone(600 + ev.step * 60, 0.08, "sine", 0.08);
        break;
      case "nopower":
        toast(tx("hud.noPower"), 900);
        break;
      case "skill":
        if (ev.x1 !== undefined) {
          Fx.beam(ev.x1, ev.y1, ev.x2, ev.y2, CONSTELLATIONS[ev.id] ? "#75e8ff" : "#ffffff");
          Fx.burst(ev.x2, ev.y2, "#75e8ff", 14, reduced);
        } else if (ev.r) {
          Fx.ring(ev.x, ev.y, ev.r, "#ffd76a");
          App.shake = Math.max(App.shake, 6);
        }
        if (ev.targets) ev.targets.forEach(t => Fx.burst(t.x, t.y, "#ffd76a", 10, reduced));
        Audio.tone(330, 0.2, "triangle", 0.12);
        break;
      case "explode":
        Fx.ring(ev.x, ev.y, ev.r, "#b45cff");
        Fx.burst(ev.x, ev.y, "#b45cff", 18, reduced);
        Audio.tone(120, 0.3, "sawtooth", 0.12);
        break;
      case "kill":
        Fx.burst(ev.x, ev.y, "#ffd76a", 6, reduced);
        break;
      default:
        break;
    }
  }

  // ---------- input ----------

  function readInput() {
    let x = 0;
    let y = 0;
    const k = App.keys;
    if (k.has("a") || k.has("arrowleft")) x -= 1;
    if (k.has("d") || k.has("arrowright")) x += 1;
    if (k.has("w") || k.has("arrowup")) y -= 1;
    if (k.has("s") || k.has("arrowdown")) y += 1;
    if (App.joy && controlMode() === "stick") {
      const dx = App.joy.x - App.joy.ox;
      const dy = App.joy.y - App.joy.oy;
      const len = Math.hypot(dx, dy);
      const reach = Math.min(1, len / STICK_RANGE);
      if (len > 0) { x += dx / len * reach; y += dy / len * reach; }
    }
    return { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)) };
  }

  addEventListener("keydown", e => {
    const key = e.key.toLowerCase();
    if (App.state === "playing" && [" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) e.preventDefault();
    if (App.state === "playing" && key === " " && !e.repeat) App.dashQueued = true;
    if (App.state === "playing" && key === "c" && !e.repeat) beginCastInput();
    if (App.state === "playing" && ["1", "2", "3"].includes(key)) selectSlot(Number(key) - 1);
    if (key === "escape" || key === "p") {
      if (App.state === "playing") pause();
      else if (App.state === "paused") resume();
    }
    App.keys.add(key);
  });
  addEventListener("keyup", e => {
    const key = e.key.toLowerCase();
    App.keys.delete(key);
    if (key === "c") endCastInput();
  });
  addEventListener("blur", () => { App.keys.clear(); pause(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { App.keys.clear(); pause(); }
  });

  canvas.addEventListener("pointerdown", e => {
    if (App.state !== "playing" || controlMode() !== "stick") return;
    App.joy = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* not all browsers */ }
  });
  addEventListener("pointermove", e => {
    if (App.joy && e.pointerId === App.joy.id) { App.joy.x = e.clientX; App.joy.y = e.clientY; }
  });
  const endJoy = e => { if (App.joy && e.pointerId === App.joy.id) App.joy = null; };
  addEventListener("pointerup", endJoy);
  addEventListener("pointercancel", endJoy);

  dashBtn.addEventListener("pointerdown", e => {
    e.preventDefault();
    if (App.state === "playing") App.dashQueued = true;
  });
  pauseBtn.addEventListener("click", () => pause());

  castBtn.addEventListener("pointerdown", e => { e.preventDefault(); beginCastInput(); });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
    castBtn.addEventListener(type, () => endCastInput());
  }

  // ---------- constellation casting input ----------

  function beginCastInput() {
    if (App.state !== "playing" || !App.run) return;
    const ok = App.run.beginCast(App.slot, App.profile.settings.starGuide);
    if (!ok && App.run.power < CAST_COST) toast(tx("hud.noPower"), 900);
    renderSlots();
  }

  function endCastInput() {
    if (App.run && App.run.cast) App.run.endCast();
  }

  function selectSlot(i) {
    if (!App.run || i < 0 || i >= App.run.loadout.length) return;
    App.slot = i;
  }

  // The three equipped charts as tap targets in the HUD.
  function renderSlots() {
    const loadout = App.run ? App.run.loadout : App.profile.loadout;
    slotsEl.innerHTML = loadout.map((id, i) => `
      <button class="slot" type="button" data-slot="${i}" aria-label="${chartLabel(id, "name")}">
        ${Art.svgChart(id, "#e6fcff", 30)}<b>${i + 1}</b><small>${escapeHtml(chartLabel(id, "skill"))}</small>
      </button>`).join("");
    slotsEl.querySelectorAll(".slot").forEach(el => {
      el.addEventListener("click", () => selectSlot(Number(el.dataset.slot)));
    });
  }

  // Tutorial card buttons (control choice, skip) live outside the screen, so they get their own listener.
  $("#tutor").addEventListener("click", e => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const fn = Actions[el.dataset.act];
    if (fn) fn(el.dataset);
  });
  screenEl.addEventListener("click", e => {
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const fn = Actions[el.dataset.act];
    if (fn) fn(el.dataset);
  });
  screenEl.addEventListener("input", e => {
    const el = e.target;
    if (!el.dataset.set) return;
    applyControl(el, false);
  });
  screenEl.addEventListener("change", e => {
    const el = e.target;
    if (!el.dataset.set) return;
    applyControl(el, true);
  });

  function applyControl(el, commit) {
    const key = el.dataset.set;
    const s = App.profile.settings;
    if (el.type === "checkbox") s[key] = el.checked;
    else s[key] = Number(el.value);
    applySettings();
    Audio.refresh();
    if (commit) persist();
  }

  // Every icon-only run button gets a text tag: the key on a keyboard, the word on a touch screen.
  function addKeyTags() {
    for (const el of [pauseBtn, dashBtn, castBtn]) {
      el.querySelectorAll(".btn-tag").forEach(t => t.remove());
    }
    const tag = (el, text) => {
      const t = document.createElement("em");
      t.className = "btn-tag";
      t.textContent = text;
      el.appendChild(t);
    };
    tag(pauseBtn, isTouch ? tx("tag.pause") : "Esc");
    tag(dashBtn, isTouch ? tx("tag.dash") : "Space");
    tag(castBtn, isTouch ? tx("tag.cast") : "C");
  }

  function applySettings() {
    const s = App.profile.settings;
    document.body.classList.toggle("high-contrast", s.highContrast);
    setLang(s.lang);
    applyLang();
    addKeyTags();
  }

  // ---------- canvas and loop ----------

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    canvas.style.width = `${innerWidth}px`;
    canvas.style.height = `${innerHeight}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (App.run) App.run.resize(innerWidth, innerHeight);
    App.idle = makeIdle();
    App.idle.pickups = [];
    App.idle.enemies = [];
  }

  function makeIdle() {
    return new Run({
      mode: "abyss",
      def: null,
      shipId: App.profile.selectedShip,
      hangar: App.profile.hangar,
      width: innerWidth,
      height: innerHeight,
      rng: Math.random
    });
  }

  function loopHint(run) {
    if (run.points.length < LOOP_MIN_POINTS) return false;
    const o = run.points[0];
    return Math.hypot(run.player.x - o.x, run.player.y - o.y) <= LOOP_CLOSE_DIST;
  }

  function updateHud(run) {
    const pct = Math.ceil(run.hull / run.maxHull * 100);
    document.getElementById("hullText").textContent = `${Math.max(0, pct)}%`;
    document.getElementById("scoreText").textContent = Math.floor(run.score).toLocaleString();
    let obj = "";
    if (App.kind === "sector") {
      const d = App.def;
      if (d.kind === "survive") obj = `${Math.max(0, Math.ceil(d.target - run.time))}s`;
      else obj = `${Math.floor(run.progress)}/${d.target}`;
    } else if (App.kind === "daily") {
      obj = `${Math.ceil(run.timeLeft)}s`;
    } else {
      obj = `${Math.floor(run.time)}s`;
    }
    document.getElementById("objText").textContent = obj;
    document.getElementById("modeText").textContent = App.kind === "sector" ? zoneLabel(App.def.zone) : App.kind === "daily" ? tx("hud.daily") : tx("hud.abyss");
    document.getElementById("levelText").textContent = tx("hud.level", { n: run.level });
    const f = goalFraction(run);
    if (f !== null) {
      document.getElementById("goalFill").style.width = `${f * 100}%`;
      if (!App.stage.half && f >= 0.5) { App.stage.half = true; toast(tx("stage.half"), 1600); }
      if (!App.stage.final && f >= 0.85) { App.stage.final = true; toast(tx("stage.final"), 1600); }
    }
    document.getElementById("xpBar").style.width = `${Math.min(1, run.xp / xpNeeded(run.level)) * 100}%`;
    document.getElementById("dashText").textContent = run.dashCd > 0 ? `${Math.ceil(run.dashCd * 10) / 10}s` : tx("hud.ready");
    document.getElementById("comboText").textContent = run.combo > 1 ? `x${run.combo}` : "--";
    document.getElementById("loopText").textContent = run.points.length === 0 ? tx("hud.draw") : loopHint(run) ? tx("hud.closeIt") : tx("hud.drawing");
    document.getElementById("timeText").textContent = App.kind === "abyss" ? `${Math.floor(run.time)}s` : `${Math.ceil(run.timeLeft)}s`;
    document.getElementById("powerFill").style.width = `${Math.max(0, Math.min(100, run.power))}%`;
    document.querySelectorAll("#slots .slot").forEach((el, i) => {
      el.classList.toggle("active", i === App.slot);
      el.classList.toggle("ready", run.power >= CAST_COST && run.castCooldown <= 0 && !run.cast);
    });
  }

  function drawJoystick() {
    if (!App.joy || App.state !== "playing" || controlMode() !== "stick") return;
    const j = App.joy;
    ctx.save();
    ctx.strokeStyle = "rgba(117,232,255,0.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(j.ox, j.oy, STICK_RANGE, 0, Math.PI * 2);
    ctx.stroke();
    const dx = j.x - j.ox;
    const dy = j.y - j.oy;
    const len = Math.hypot(dx, dy) || 1;
    const k = Math.min(STICK_RANGE, len);
    ctx.fillStyle = "rgba(117,232,255,0.4)";
    ctx.beginPath();
    ctx.arc(j.ox + dx / len * k, j.oy + dy / len * k, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Short card at the start of a run: where you are and what counts.
  function showIntro(kind, def) {
    const el = $("#intro");
    let title;
    let sub;
    if (kind === "sector") {
      title = zoneLabel(def.zone);
      sub = `${sectorLabel(def.index)} · ${objectiveText(def)}`;
    } else if (kind === "daily") {
      title = tx("hud.daily");
      sub = today();
    } else {
      const mod = abyssModForWeek(currentWeek());
      title = tx("hud.abyss");
      sub = modLabel(mod.id, "name");
    }
    const par = kind === "sector" ? `<em>${tx("intro.par", { n: def.par.toLocaleString() })}</em>` : "";
    el.innerHTML = `<span class="intro-zone">${escapeHtml(title)}</span><b>${escapeHtml(sub)}</b>${par}`;
    el.classList.remove("hidden");
    el.classList.remove("show");
    void el.offsetWidth;
    el.classList.add("show");
    clearTimeout(App.introTimer);
    App.introTimer = setTimeout(() => el.classList.add("hidden"), 3200);
  }

  // Fraction of a sector's objective reached, or null outside sectors.
  function goalFraction(run) {
    if (App.kind !== "sector") return null;
    const d = App.def;
    const v = d.kind === "survive" ? run.time : run.progress;
    return Math.max(0, Math.min(1, v / d.target));
  }

  // The outcome beat: a short "cleared" or "lost" moment before the results screen.
  function startOutro(run) {
    const sector = App.kind === "sector";
    const won = run.status === "won";
    const el = $("#outro");
    const text = sector ? (won ? tx("results.cleared") : tx("results.lost")) : tx("results.over");
    el.className = `outro ${won ? "won" : "lost"} ${sector && App.def ? `zone-${App.def.zone}` : ""}`;
    el.innerHTML = `<b>${escapeHtml(text)}</b>`;
    App.state = "outro";
    App.outroT = 1.4;
    if (won) {
      const c = { x: innerWidth / 2, y: innerHeight * 0.4 };
      Fx.burst(c.x, c.y, "#ffd76a", 36, reducedMotion());
      Fx.ring(c.x, c.y, 140, "#ffd76a");
      Audio.tone(660, 0.3, "triangle", 0.14);
    } else {
      Audio.tone(90, 0.4, "sawtooth", 0.12);
    }
  }

  // Countdown before a run and hit-stop after hits: the world holds still, the HUD does not.
  function stepDt(dt) {
    if (App.countdown > 0) return 0;
    const st = tutorStep();
    if (st && st.id === "control") return 0;   // the world waits for the control choice
    if (App.freeze > 0) {
      App.freeze = Math.max(0, App.freeze - dt);
      return 0;
    }
    return dt;
  }

  function updateCountdown(dt) {
    const el = $("#countdown");
    const pop = () => {
      el.classList.remove("pop");
      void el.offsetWidth;   // restart the pop animation, once per change
      el.classList.add("pop");
    };
    if (App.countdown > 0) {
      const before = Math.ceil(App.countdown);
      App.countdown = Math.max(0, App.countdown - dt);
      const n = Math.ceil(App.countdown);
      if (App.countdown <= 0) {
        App.goT = 0.6;
        el.textContent = tx("fx.go");
        el.classList.remove("hidden");
        pop();
      } else if (n !== before || el.classList.contains("hidden")) {
        el.textContent = String(n);
        el.classList.remove("hidden");
        pop();
      }
    } else if (App.goT > 0) {
      App.goT -= dt;
      if (App.goT <= 0) el.classList.add("hidden");
    }
  }

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - App.lastT) / 1000));
    App.lastT = now;
    const run = App.run;

    if (App.state === "playing" && run) {
      const v = readInput();
      if (Math.hypot(v.x, v.y) > 0.3) {
        moveHeld += dt;
        if (moveHeld >= 0.6) tutorNote("move");
      } else {
        moveHeld = 0;
      }
      run.setInput(v.x, v.y, App.dashQueued);
      App.dashQueued = false;
      run.step(stepDt(dt));
      for (const ev of run.takeEvents()) handleEvent(ev, run);
      if (run.status !== "running") {
        startOutro(run);
      } else if (run.relicChoices) {
        showRelic();
      }
    } else if (App.state === "outro") {
      App.outroT -= dt;
      if (App.outroT <= 0) {
        $("#outro").className = "outro hidden";
        finishRun();
      }
    }

    if (App.state === "playing" && run) updateCountdown(dt);
    updateTutorial();
    if (App.state === "playing" || App.state === "relic" || App.state === "paused" || App.state === "outro") Fx.update(App.state === "paused" ? 0 : dt);
    App.shake = Math.max(0, App.shake - dt * 40);
    const shake = App.shake;
    const amp = App.profile.settings.screenShake && !reducedMotion() ? shake : 0;

    const drawRun = App.run || App.idle;
    if (drawRun) {
      Renderer.draw(ctx, drawRun, {
        w: innerWidth,
        h: innerHeight,
        canvasFactory: () => document.createElement("canvas"),
        t: now / 1000,
        zone: App.run && App.kind === "sector" ? App.def.zone : 0,
        shipId: App.profile.selectedShip,
        shipColor: SHIPS[App.profile.selectedShip].color,
        trailColor: TRAILS[App.profile.selectedTrail].color,
        reduced: reducedMotion(),
        high: App.profile.settings.highContrast,
        shakeX: (Math.random() - 0.5) * amp,
        shakeY: (Math.random() - 0.5) * amp,
        loopHint: App.run ? loopHint(App.run) : false
      });
    }
    Fx.draw(ctx);
    drawJoystick();
    if (App.run && App.state === "playing") updateHud(App.run);
    if (hintEl && !hintEl.classList.contains("hidden") && now > App.hintUntil) hintEl.classList.add("hidden");
    requestAnimationFrame(frame);
  }

  // ---------- boot ----------

  addEventListener("resize", resizeCanvas);

  const loaded = load();
  App.profile = loaded.profile;
  if (loaded.source === "legacy" || loaded.source === "backup") persist();
  applySettings();
  document.querySelectorAll("[data-icon]").forEach(el => { el.innerHTML = Art.icon(el.dataset.icon, 16); });
  addKeyTags();   // after the icons: filling an icon replaces the button's contents
  resizeCanvas();
  renderSlots();
  showHome();
  if (loaded.source === "backup") toast(tx("ui.recovered"), 3000);
  if (!getStorage()) toast(tx("ui.storageBlocked"), 4000);
  App.lastT = performance.now();
  requestAnimationFrame(frame);
})();
