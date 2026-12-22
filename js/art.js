// Lumen Drift: shared art definitions. Used by the canvas (render.js) and by menu SVGs,
// so the game and its interface draw the same ships, hazards and pickups.

const Art = (() => {
  // Ship silhouettes in local space: nose points along +x. Same points for canvas and SVG.
  const SHIP_SHAPES = {
    nova:   [[18, 0], [-10, -9], [-4, 0], [-10, 9]],
    vesper: [[24, 0], [-4, -5], [-12, -2], [-12, 2], [-4, 5]],
    atlas:  [[12, 0], [4, -12], [-8, -13], [-13, -6], [-13, 6], [-8, 13], [4, 12]],
    quasar: [[18, 0], [2, -4], [-8, -17], [-12, -9], [-6, 0], [-12, 9], [-8, 17], [2, 4]]
  };

  // Hazards: outline shape, number of sides/points, and a signature feature for colour-blind play.
  const HAZARD = {
    seeker:  { color: "#ff5da8", glow: "#ff9bc8", r: 12, pts: [[1, 0], [0, 1], [-1, 0], [0, -1]] },
    orbiter: { color: "#ffb35d", glow: "#ffd9a6", r: 12, pts: [[1, 0], [-0.5, 0.87], [-0.5, -0.87]] },
    pulse:   { color: "#b45cff", glow: "#d9b0ff", r: 16, pts: [0, 1, 2, 3, 4, 5].map(i => [Math.cos(i * 1.047), Math.sin(i * 1.047)]) },
    swarm:   { color: "#ffd1ea", glow: "#ffffff", r: 7,  pts: [[0.8, 0.8], [-0.8, 0.8], [-0.8, -0.8], [0.8, -0.8]] }
  };

  let uid = 0;
  const nextId = () => `a${++uid}`;

  const pts = (list, scale) => list.map(([x, y]) => `${(x * scale).toFixed(2)},${(y * scale).toFixed(2)}`).join(" ");

  // Glowing SVG wrapper: a soft blur behind a crisp shape.
  function glowFilter(id, color) {
    return `<defs><filter id="${id}" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      <radialGradient id="${id}g"><stop offset="0" stop-color="${color}" stop-opacity=".55"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>`;
  }

  function svgShip(shipId, color, size = 96) {
    const id = nextId();
    const shape = SHIP_SHAPES[shipId] || SHIP_SHAPES.nova;
    return `<svg viewBox="-30 -30 60 60" width="${size}" height="${size}" aria-hidden="true">
      ${glowFilter(id, color)}
      <circle cx="0" cy="0" r="28" fill="url(#${id}g)"/>
      <polygon points="${pts(shape, 1.25)}" fill="${color}" stroke="rgba(0,0,0,.45)" stroke-width="1" filter="url(#${id})"/>
      <circle cx="-3" cy="0" r="2.6" fill="#fff" opacity=".85"/>
    </svg>`;
  }

  function svgHazard(type, size = 56) {
    const id = nextId();
    const h = HAZARD[type] || HAZARD.seeker;
    const shape = h.pts.map(([x, y]) => [x * 13, y * 13]);
    const ring = type === "orbiter" ? `<circle r="20" fill="none" stroke="${h.glow}" stroke-width="1.2" stroke-dasharray="3 4" opacity=".7"/>` : "";
    const halo = type === "pulse" ? `<circle r="22" fill="none" stroke="${h.color}" stroke-width="1.5" opacity=".45"/>` : "";
    return `<svg viewBox="-30 -30 60 60" width="${size}" height="${size}" aria-hidden="true">
      ${glowFilter(id, h.color)}
      <circle r="28" fill="url(#${id}g)"/>${ring}${halo}
      <polygon points="${pts(shape, 1)}" fill="${h.color}" stroke="${h.glow}" stroke-width="1.5" filter="url(#${id})"/>
      <circle r="3" fill="#fff" opacity=".8"/>
    </svg>`;
  }

  function svgShard(size = 40) {
    return `<svg viewBox="-12 -12 24 24" width="${size}" height="${size}" aria-hidden="true">
      <polygon points="0,-10 6,0 0,10 -6,0" fill="#75e8ff" stroke="#e6fcff" stroke-width="1"/>
      <polygon points="0,-10 0,10 -6,0" fill="#3fc4e6" opacity=".7"/></svg>`;
  }

  function svgCore(size = 40) {
    return `<svg viewBox="-14 -14 28 28" width="${size}" height="${size}" aria-hidden="true">
      <circle r="12" fill="#ffd76a" opacity=".18"/>
      <polygon points="0,-9 9,0 0,9 -9,0" fill="#ffd76a" stroke="#fff3c4" stroke-width="1.2"/>
      <polygon points="0,-9 0,9 -9,0" fill="#e0a92e" opacity=".55"/></svg>`;
  }

  // 4-point sparkle, used for stardust.
  const SPARKLE = "M12 2 L14 10 L22 12 L14 14 L12 22 L10 14 L2 12 L10 10 Z";

  // Stroke icons on a 24-unit grid.
  // Icon set v3: angular, chamfered outlines with one solid accent per icon, drawn on a 24 px grid.
  const ICONS = {
    clock: `<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M12 7v5l3 2"/>`,
    gem: `<path d="M7 4h10l4 5-9 11L3 9z"/><path d="M3 9h18M9 4l3 5 3-5"/>`,
    loop: `<path d="M4 15 8 5h8l4 10-8 4z"/><circle cx="4" cy="15" r="1.6" fill="currentColor"/><circle cx="8" cy="5" r="1.6" fill="currentColor"/><circle cx="16" cy="5" r="1.6" fill="currentColor"/>`,
    crystal: `<path d="M12 2l6 9-6 11-6-11z"/><path d="M6 11h12"/>`,
    hull: `<path d="M12 2l8 3v7l-8 10-8-10V5z"/><path d="M12 8v6M9 11h6"/>`,
    star: `<path d="M12 2l2 8 8 2-8 2-2 8-2-8-8-2 8-2z"/>`,
    sparkle: `<path d="${SPARKLE}"/>`,
    dash: `<path d="M2 12h13"/><path d="M11 5l7 7-7 7"/><path d="M20 5v14"/>`,
    pause: `<rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/>`,
    touch: `<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>`,
    map: `<path d="M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2z"/><path d="M9 3v16M15 5v16"/>`,
    hangar: `<path d="M12 2l7 19-7-4-7 4z"/><path d="M12 9v5"/>`,
    log: `<path d="M5 3h11l3 3v15H5z"/><path d="M9 9h6M9 13h6M9 17h4"/>`,
    settings: `<path d="M3 6h7M14 6h7M3 12h3M10 12h11M3 18h10M17 18h4"/><circle cx="12" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="15" cy="18" r="2"/>`,
    lock: `<path d="M6 11h12l1 10H5z"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>`,
    check: `<path d="M5 12.5l4.5 4.5L19 7.5"/>`,
    trail: `<path d="M3 17l5-10 5 8 4-5 4 7"/><circle cx="3" cy="17" r="1.8" fill="currentColor"/>`,
    abyss: `<path d="M12 12a2 2 0 1 0 2-2 4 4 0 1 0-6 4 6 6 0 1 0 9-5"/>`,
    daily: `<path d="M3 6h18v15H3z"/><path d="M3 10h18M8 3v4M16 3v4"/>`,
    sector: `<path d="M12 2l9 5v10l-9 5-9-5V7z"/><circle cx="12" cy="12" r="3"/>`,
    relicIon: `<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>`,
    relicPlating: `<path d="M12 2l8 3v7l-8 10-8-10V5z"/><path d="M12 8v8"/>`,
    relicCoil: `<path d="M3 8l4-4 4 4 4-4 4 4M3 16l4-4 4 4 4-4 4 4"/>`,
    relicNet: `<rect x="4" y="4" width="16" height="16"/><path d="M4 12h16M12 4v16"/>`,
    relicBloom: `<path d="M12 4l4 4-4 4-4-4z"/><path d="M8 12l-4 4 4 4 4-4zM16 12l4 4-4 4-4-4z"/>`,
    relicOverdrive: `<path d="M5 6l7 6-7 6M13 6l7 6-7 6"/>`,
    bolt: `<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>`,
    play: `<path d="M6 4l14 8-14 8z"/>`,
    home: `<path d="M3 11L12 3l9 8v10h-6v-6H9v6H3z"/>`
  };

  function icon(name, size = 22, cls = "") {
    const body = ICONS[name] || ICONS.star;
    return `<svg class="ico ${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  // Filled star rating: `n` lit stars out of 3.
  function stars(n, size = 26) {
    const one = lit => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path d="${ICONS.star.match(/d="([^"]+)"/)[1]}" fill="${lit ? "#ffd76a" : "rgba(255,255,255,.08)"}" stroke="${lit ? "#fff3c4" : "#3c5566"}" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
    return `<span class="stars-row">${[0, 1, 2].map(i => one(i < n)).join("")}</span>`;
  }

  // The title logo: a glowing ship drawing a loop of constellation dots.
  function logo() {
    const id = nextId();
    const loop = "M40 150 C60 40 220 30 250 110 C270 170 180 200 130 160 C100 135 120 95 150 110";
    const dots = [[40, 150], [96, 74], [190, 60], [250, 110], [204, 186], [130, 160], [150, 110]];
    return `<svg class="logo" viewBox="0 0 300 220" width="300" height="220" aria-hidden="true">
      ${glowFilter(id, "#75e8ff")}
      <path d="${loop}" fill="none" stroke="#75e8ff" stroke-width="2.2" stroke-linecap="round" filter="url(#${id})" opacity=".9"/>
      ${dots.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i === 0 ? 4 : 2.6}" fill="${i === 0 ? "#ffd76a" : "#e6fcff"}"/>`).join("")}
      <g transform="translate(262 120) rotate(35)"><polygon points="${pts(SHIP_SHAPES.nova, 1.5)}" fill="#83edff" stroke="#fff" stroke-width=".8" filter="url(#${id})"/></g>
    </svg>`;
  }

  // A constellation's star chart as a small line drawing.
  function svgChart(id, color, size = 64) {
    const c = CONSTELLATIONS[id];
    if (!c) return "";
    const d = chartPolyline(id).map((p, i) => `${i ? "L" : "M"}${(p.x * 100).toFixed(1)} ${(p.y * 100).toFixed(1)}`).join(" ");
    const halo = c.stars.map(([x, y]) => `<circle cx="${(x * 100).toFixed(1)}" cy="${(y * 100).toFixed(1)}" r="11" fill="${color}" opacity=".16"/>`).join("");
    const dots = c.stars.map(([x, y]) => `<circle cx="${(x * 100).toFixed(1)}" cy="${(y * 100).toFixed(1)}" r="4.5" fill="${color}"/><circle cx="${(x * 100).toFixed(1)}" cy="${(y * 100).toFixed(1)}" r="1.8" fill="#fff" opacity=".9"/>`).join("");
    const frame = `<circle cx="50" cy="50" r="58" fill="none" stroke="${color}" stroke-width="1" stroke-dasharray="2 5" opacity=".25"/>`;
    return `<svg viewBox="-6 -6 112 112" width="${size}" height="${size}" aria-hidden="true">${frame}<path d="${d}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" opacity=".85"/>${halo}${dots}</svg>`;
  }

  // Mend crystal icon for the guide: a green cross with a halo.
  function svgMend(size = 44) {
    return `<svg viewBox="-14 -14 28 28" width="${size}" height="${size}" aria-hidden="true">
      <circle r="13" fill="#9effb0" opacity=".16"/>
      <path d="M-3.5 -9 H3.5 V-3.5 H9 V3.5 H3.5 V9 H-3.5 V3.5 H-9 V-3.5 H-3.5 Z" fill="#9effb0" stroke="#e8fff0" stroke-width=".8" stroke-linejoin="round"/>
    </svg>`;
  }

  return { SHIP_SHAPES, HAZARD, svgShip, svgHazard, svgShard, svgCore, svgMend, svgChart, icon, stars, logo, SPARKLE };
})();
