// Lumen Drift: canvas drawing. Reads simulation state, never changes it.

const Renderer = (() => {
  let bg = null;            // cached background: deep gradient, nebula, dust lane, vignette
  let bgKey = "";
  let stars = [];
  const STAR_TINTS = ["#ffffff", "#cfefff", "#a8def2", "#ffe9b8"];

  function buildStars() {
    const rnd = mulberry32(7);
    stars = [];
    for (let i = 0; i < 180; i++) {
      stars.push({
        x: rnd(), y: rnd(),
        s: 0.4 + rnd() * 1.8,
        depth: 0.1 + rnd() * 0.9,
        a: 0.25 + rnd() * 0.6,
        tint: STAR_TINTS[Math.floor(rnd() * STAR_TINTS.length)],
        phase: rnd() * Math.PI * 2
      });
    }
  }
  buildStars();

  // Each zone of the campaign has its own nebula colours (RGB triples).
  const ZONE_PALETTES = [
    { a: "64,190,255", b: "160,80,255", c: "255,190,90", d: "255,90,170" },   // Orion Reach: cyan and violet
    { a: "80,255,190", b: "64,190,255", c: "190,255,120", d: "120,200,255" },  // Lyra Fold: emerald and sky
    { a: "255,110,160", b: "255,190,90", c: "255,140,90", d: "200,80,255" },   // Cygnus Storm: rose and gold
    { a: "70,110,255", b: "40,200,200", c: "120,90,255", d: "30,140,200" },    // Draco Deep: indigo and teal
    { a: "255,200,110", b: "200,110,255", c: "255,140,200", d: "110,220,255" } // Andromeda Gate: gold and violet
  ];

  function ensureBackground(w, h, canvasFactory, zone = 0) {
    const pal = ZONE_PALETTES[zone] || ZONE_PALETTES[0];
    const key = `${w}x${h}:${zone}`;
    if (key === bgKey && bg) return;
    bgKey = key;
    const c = canvasFactory();
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    const m = Math.max(w, h);

    const base = g.createLinearGradient(0, 0, w * 0.4, h);
    base.addColorStop(0, "#0b1d3a");
    base.addColorStop(0.55, "#071426");
    base.addColorStop(1, "#040913");
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);

    // Nebula clouds: soft, overlapping, in the game's cyan, violet and gold.
    const cloud = (x, y, r, color, alpha) => {
      const b = g.createRadialGradient(x, y, 0, x, y, r);
      b.addColorStop(0, color.replace("A", String(alpha)));
      b.addColorStop(1, color.replace("A", "0"));
      g.fillStyle = b;
      g.fillRect(0, 0, w, h);
    };
    cloud(w * 0.18, h * 0.28, m * 0.42, `rgba(${pal.a},A)`, 0.2);
    cloud(w * 0.82, h * 0.72, m * 0.46, `rgba(${pal.b},A)`, 0.2);
    cloud(w * 0.7, h * 0.18, m * 0.3, `rgba(${pal.c},A)`, 0.08);
    cloud(w * 0.35, h * 0.85, m * 0.3, `rgba(${pal.d},A)`, 0.08);

    // A faint dust lane across the sky.
    const lane = g.createLinearGradient(0, h * 0.15, w, h * 0.85);
    lane.addColorStop(0, "rgba(0,0,0,0)");
    lane.addColorStop(0.5, "rgba(170,220,255,0.05)");
    lane.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = lane;
    g.fillRect(0, 0, w, h);

    // Vignette keeps the edges calm and the centre bright.
    const vig = g.createRadialGradient(w / 2, h / 2, m * 0.3, w / 2, h / 2, m * 0.85);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(0,0,0,0.55)");
    g.fillStyle = vig;
    g.fillRect(0, 0, w, h);
    bg = c;
  }

  function fillPoly(ctx, pts) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  }

  // Trail: a wide soft glow, a bright core, and fading nodes at each sample point.
  function drawTrail(ctx, run, color, ready, reduced, t) {
    const pts = run.points;
    if (pts.length < 2) return;
    const tint = ready ? "#ffd76a" : color;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = tint;
    ctx.globalAlpha = 0.18;
    ctx.lineWidth = ready ? 16 : 10;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = ready ? 3 : 1.8;
    ctx.shadowColor = tint;
    ctx.shadowBlur = reduced ? 0 : (ready ? 18 : 8);
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Nodes: older samples dimmer.
    for (let i = 0; i < pts.length; i += 2) {
      const k = i / pts.length;
      ctx.globalAlpha = 0.25 + 0.75 * k;
      ctx.fillStyle = "#f4fcff";
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (ready) {
      const o = pts[0];
      const pulse = 24 + Math.sin(t * 6) * 3;
      ctx.strokeStyle = "rgba(255,215,106,0.9)";
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(o.x, o.y, pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // While casting: the world dims, the guide chart shows its stars, and the drawn trail glows.
  function drawCast(ctx, run, o, t) {
    const c = run.cast;
    if (!c) return;
    ctx.save();
    ctx.fillStyle = "rgba(4,10,24,0.3)";
    ctx.fillRect(0, 0, o.w, o.h);
    if (c.guide) {
      const next = c.step < c.path.length ? c.path[c.step] : -1;
      const passed = new Set(c.path.slice(0, c.step));
      ctx.strokeStyle = "rgba(255,215,106,0.35)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      c.path.forEach((idx, i) => {
        const s = c.stars[idx];
        if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      c.stars.forEach((s, idx) => {
        const isNext = idx === next;
        const isPassed = passed.has(idx);
        ctx.shadowColor = "#ffd76a";
        ctx.shadowBlur = o.reduced ? 0 : (isNext ? 18 : 6);
        ctx.fillStyle = isPassed ? "#ffd76a" : "rgba(255,255,255,0.85)";
        ctx.beginPath();
        ctx.arc(s.x, s.y, isNext ? 6 + Math.sin(t * 6) : 4.5, 0, Math.PI * 2);
        ctx.fill();
        if (isNext) {
          ctx.strokeStyle = "#ffd76a";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(s.x, s.y, GUIDE_RADIUS, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
      ctx.shadowBlur = 0;
    }
    if (c.points.length > 1) {
      ctx.strokeStyle = "#75e8ff";
      ctx.lineWidth = 2.5;
      ctx.lineJoin = "round";
      ctx.beginPath();
      c.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPickup(ctx, p, reduced, t) {
    ctx.save();
    ctx.translate(p.x, p.y);
    if (p.mend) {
      // Mend crystal: a green cross in a soft halo.
      const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 18);
      halo.addColorStop(0, "rgba(157,255,176,0.55)");
      halo.addColorStop(1, "rgba(157,255,176,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(Math.sin(p.phase) * 0.25);
      ctx.shadowColor = "#9effb0";
      ctx.shadowBlur = reduced ? 0 : 12;
      ctx.fillStyle = "#9effb0";
      ctx.fillRect(-3.5, -9, 7, 18);
      ctx.fillRect(-9, -3.5, 18, 7);
      ctx.fillStyle = "#e8fff0";
      ctx.fillRect(-1.2, -6, 2.4, 12);
      ctx.fillRect(-6, -1.2, 12, 2.4);
    } else if (p.core) {
      // Gold gem with a slow halo.
      const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 18);
      halo.addColorStop(0, "rgba(255,215,106,0.55)");
      halo.addColorStop(1, "rgba(255,215,106,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.rotate(Math.sin(p.phase) * 0.35);
      ctx.shadowColor = "#ffd76a";
      ctx.shadowBlur = reduced ? 0 : 14;
      fillPoly(ctx, [[0, -10], [9, 0], [0, 10], [-9, 0]]);
      ctx.fillStyle = "#ffd76a";
      ctx.fill();
      ctx.fillStyle = "rgba(224,169,46,0.6)";
      fillPoly(ctx, [[0, -10], [0, 10], [-9, 0]]);
      ctx.fill();
      ctx.strokeStyle = "#fff3c4";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else {
      // Cyan crystal, sparkling.
      const spark = 0.6 + 0.4 * Math.sin(t * 5 + p.phase);
      ctx.rotate(Math.sin(p.phase) * 0.2);
      ctx.shadowColor = "#75e8ff";
      ctx.shadowBlur = reduced ? 0 : 10;
      fillPoly(ctx, [[0, -8], [5, 0], [0, 8], [-5, 0]]);
      ctx.fillStyle = "#75e8ff";
      ctx.fill();
      ctx.fillStyle = "rgba(63,196,230,0.7)";
      fillPoly(ctx, [[0, -8], [0, 8], [-5, 0]]);
      ctx.fill();
      ctx.globalAlpha = spark;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(-2, -3, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawHazard(ctx, e, reduced, t) {
    const h = Art.HAZARD[e.type] || Art.HAZARD.seeker;
    const hd = e.heading || 0;
    ctx.save();
    ctx.translate(e.x, e.y);
    // Spawn-in: grow from nothing over a third of a second.
    const grow = 1 - Math.pow(1 - Math.min(1, e.age / 0.35), 3);
    ctx.scale(grow, grow);
    // Fading ghosts behind the drone, so its speed and direction read at a glance.
    if (!reduced) {
      ctx.fillStyle = h.color;
      for (let i = 1; i <= 3; i++) {
        ctx.globalAlpha = 0.2 / i;
        const back = i * h.r * 0.95;
        ctx.beginPath();
        ctx.arc(-Math.cos(hd) * back, -Math.sin(hd) * back, h.r * (1 - i * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    // Soft outer glow.
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, h.r * 2.2);
    glow.addColorStop(0, h.color + "66");
    glow.addColorStop(1, h.color + "00");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, h.r * 2.2, 0, Math.PI * 2);
    ctx.fill();

    if (e.type === "orbiter") {
      ctx.save();
      ctx.rotate(e.age * 2);
      ctx.strokeStyle = h.glow;
      ctx.globalAlpha = 0.7;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, h.r + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    if (e.type === "pulse" && !reduced) {
      const beat = 0.5 + 0.5 * Math.sin(e.age * 4 + e.phase);
      ctx.globalAlpha = 0.5 * beat;
      ctx.strokeStyle = h.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, h.r + 4 + 8 * beat, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const rot = e.type === "orbiter" ? hd : e.type === "seeker" ? e.age : 0;
    ctx.rotate(rot);
    ctx.shadowColor = h.color;
    ctx.shadowBlur = reduced ? 0 : 12;
    fillPoly(ctx, h.pts.map(([x, y]) => [x * h.r, y * h.r]));
    ctx.fillStyle = h.color;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = h.glow;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Bright core.
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
    ctx.fill();
    // Seekers carry a ring of four ticks that turns with them.
    if (e.type === "seeker" && !reduced) {
      ctx.rotate(-e.age * 2);
      ctx.fillStyle = h.glow;
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * (h.r + 5), Math.sin(a) * (h.r + 5), 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawShip(ctx, run, o, t) {
    const p = run.player;
    const shape = Art.SHIP_SHAPES[o.shipId] || Art.SHIP_SHAPES.nova;
    const speed = Math.min(1, Math.hypot(run.input.x, run.input.y));
    ctx.save();
    ctx.translate(p.x, p.y);
    // Engine flame points away from the nose; longer when thrusting.
    const flame = 6 + speed * 10 + Math.sin(t * 30) * 1.5;
    const fg = ctx.createLinearGradient(-12, 0, -12 - flame, 0);
    fg.addColorStop(0, "rgba(255,240,200,0.95)");
    fg.addColorStop(1, "rgba(255,160,80,0)");
    ctx.save();
    ctx.rotate(p.angle || 0);
    ctx.fillStyle = fg;
    fillPoly(ctx, [[-6, -3], [-12 - flame, 0], [-6, 3]]);
    ctx.fill();
    ctx.restore();

    ctx.rotate(p.angle || 0);
    if (run.invuln > 0) ctx.globalAlpha = 0.55 + 0.45 * Math.sin(run.time * 8); // slow pulse, under 3 Hz
    ctx.shadowColor = o.shipColor;
    ctx.shadowBlur = o.reduced ? 0 : 22;
    fillPoly(ctx, shape.map(([x, y]) => [x * 1.05, y * 1.05]));
    const body = ctx.createLinearGradient(-12, 0, 18, 0);
    body.addColorStop(0, "#ffffff");
    body.addColorStop(0.35, o.shipColor);
    body.addColorStop(1, o.shipColor);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = o.high ? "#fff" : "rgba(0,0,0,0.45)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.beginPath();
    ctx.arc(-3, 0, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Dash cooldown: a ring that fills as the dash recharges.
    const total = Math.max(0.8, run.dashBaseCd + run.dashCdMod);
    if (run.dashCd > 0) {
      const frac = 1 - Math.min(1, run.dashCd / total);
      ctx.save();
      ctx.strokeStyle = "rgba(117,232,255,0.22)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "#75e8ff";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
      ctx.stroke();
      ctx.restore();
    }
  }

  // o: { w, h, t, canvasFactory, shipId, shipColor, trailColor, reduced, high, shakeX, shakeY, loopHint }
  function draw(ctx, run, o) {
    const { w, h, t } = o;
    ctx.save();
    ctx.translate(o.shakeX || 0, o.shakeY || 0);
    ensureBackground(w, h, o.canvasFactory, o.zone || 0);
    ctx.drawImage(bg, 0, 0, w, h);

    // Two parallax layers: distant stars drift slowly, near stars move with the ship.
    const camX = o.reduced ? 0 : run.player.x - w / 2;
    const camY = o.reduced ? 0 : run.player.y - h / 2;
    for (const s of stars) {
      const x = (((s.x * w - camX * s.depth * 0.06) % w) + w) % w;
      const y = (((s.y * h - camY * s.depth * 0.06) % h) + h) % h;
      const twinkle = o.reduced ? 1 : 0.75 + 0.25 * Math.sin(t * 2 + s.phase);
      ctx.globalAlpha = s.a * twinkle;
      ctx.fillStyle = s.tint;
      ctx.fillRect(x, y, s.s, s.s);
    }
    ctx.globalAlpha = 1;

    for (const p of run.pickups) drawPickup(ctx, p, o.reduced, t);
    drawTrail(ctx, run, o.trailColor, o.loopHint, o.reduced, t);
    drawCast(ctx, run, o, t);
    for (const e of run.enemies) drawHazard(ctx, e, o.reduced, t);
    drawShip(ctx, run, o, t);
    ctx.restore();
  }

  return { draw };
})();

// Particles, rings, polygon flashes and floating text. Purely visual; owned by the UI loop.
const Fx = (() => {
  let particles = [];
  let rings = [];
  let texts = [];
  let polys = [];
  let beams = [];

  // A short bright line for piercing skills (charge, arrow).
  function beam(x1, y1, x2, y2, color) {
    beams.push({ x1, y1, x2, y2, life: 0.35, max: 0.35, color });
  }

  function burst(x, y, color, count = 8, reduced = false) {
    const n = reduced ? Math.min(3, count) : count;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 30 + Math.random() * 140;
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.35 + Math.random() * 0.45, max: 0.8, color });
    }
    if (particles.length > 220) particles.splice(0, particles.length - 220);
  }

  function ring(x, y, r, color) {
    rings.push({ x, y, r, life: 0.5, max: 0.5, color });
  }

  // The captured loop flashes as a translucent fill, then fades.
  function poly(points, color) {
    polys.push({ points: points.slice(), life: 0.45, max: 0.45, color });
  }

  function text(x, y, str, color) {
    texts.push({ x, y, str, life: 0.9, max: 0.9, color });
  }

  function update(dt) {
    for (const p of particles) { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; }
    particles = particles.filter(p => p.life > 0);
    for (const r of rings) r.life -= dt;
    rings = rings.filter(r => r.life > 0);
    for (const b of beams) b.life -= dt;
    beams = beams.filter(b => b.life > 0);
    for (const p of polys) p.life -= dt;
    polys = polys.filter(p => p.life > 0);
    for (const t of texts) { t.life -= dt; t.y -= 26 * dt; }
    texts = texts.filter(t => t.life > 0);
  }

  function draw(ctx) {
    for (const b of beams) {
      ctx.globalAlpha = Math.max(0, b.life / b.max);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1);
      ctx.lineTo(b.x2, b.y2);
      ctx.stroke();
      ctx.globalAlpha = Math.min(1, b.life / b.max) * 0.9;
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }
    for (const p of polys) {
      const k = Math.max(0, p.life / p.max);
      ctx.globalAlpha = 0.35 * k;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      p.points.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath();
      ctx.fill();
    }
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.max * 2));
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const r of rings) {
      const k = 1 - r.life / r.max;
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r * (0.3 + k * 0.9), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.font = "800 15px Inter, Segoe UI, system-ui, sans-serif";
    ctx.textAlign = "center";
    for (const t of texts) {
      ctx.globalAlpha = Math.max(0, Math.min(1, t.life / t.max * 1.5));
      ctx.fillStyle = t.color;
      ctx.fillText(t.str, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }

  function clear() { particles = []; rings = []; texts = []; polys = []; beams = []; }

  return { burst, ring, poly, beam, text, update, draw, clear };
})();
