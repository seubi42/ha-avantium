/**
 * 24 h chart of the natural light curve.
 *
 * Layers, back to front: twilight shading (follows the real sun), faint grid,
 * sun course, colour-graded area, glowing curve (monotone cubic, no
 * overshoot), sun events, manual line, "now" marker, hover crosshair.
 */
const V = new URL(import.meta.url).search;
const { formatMinute, minuteOfDay } = await import(`./theme.js${V}`);

const W = 760;
const H = 300;
const PAD = { left: 58, right: 18, top: 44, bottom: 34 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;
const fmtK = (k) => `${Math.round(k).toLocaleString("fr-FR")} K`;

/** Monotone cubic path (Fritsch–Carlson): smooth, never overshoots flat parts. */
function monotonePath(pts) {
  const n = pts.length;
  if (n < 2) return "";
  const dx = [];
  const slope = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    slope.push((pts[i + 1][1] - pts[i][1]) / dx[i]);
  }
  const m = [slope[0]];
  for (let i = 1; i < n - 1; i++) {
    m.push(slope[i - 1] * slope[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / slope[i - 1] + (dx[i] + 2 * dx[i - 1]) / slope[i]));
  }
  m.push(slope[n - 2]);
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const h = dx[i] / 3;
    d += `C${(x0 + h).toFixed(1)},${(y0 + m[i] * h).toFixed(1)} ${(x1 - h).toFixed(1)},${(y1 - m[i + 1] * h).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

/** Darkness of the sky for a sun elevation: 0 by day, full below civil twilight. */
const nightAlpha = (elevation) => (elevation >= 0 ? 0 : elevation <= -6 ? 1 : -elevation / 6);

class AvantiumCurveChart extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  set data(data) {
    this._data = data;
    this._render();
  }

  _render() {
    const d = this._data;
    if (!d) return;
    const s = d.settings;
    const manual = s.mode === "manuel";
    const kMin = manual ? Math.min(s.min_kelvin, s.manual_kelvin) : s.min_kelvin;
    const kMax = manual ? Math.max(s.max_kelvin, s.manual_kelvin) : s.max_kelvin;
    const yLow = Math.floor((kMin - 300) / 1000) * 1000;
    const yHigh = Math.ceil((kMax + 300) / 1000) * 1000;
    const x = (minute) => PAD.left + (minute / 1440) * PLOT_W;
    const y = (k) => PAD.top + (1 - (k - yLow) / (yHigh - yLow)) * PLOT_H;
    const yElev = (e) => PAD.top + PLOT_H - ((e + 20) / 90) * PLOT_H; // sun course, -20..70 deg
    this._scale = { x, y, yLow, yHigh };

    const pts = d.curve;
    const curvePts = pts.map((p) => [x(p.minute), y(p.kelvin)]);
    const line = monotonePath(curvePts);
    const area = `${line}L${x(1440)},${PAD.top + PLOT_H}L${x(0)},${PAD.top + PLOT_H}Z`;
    const sunPts = pts.map((p) => [x(p.minute), Math.max(PAD.top, Math.min(PAD.top + PLOT_H, yElev(p.elevation)))]);
    const sun = monotonePath(sunPts);
    const kStops = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1)
      .map((p) => `<stop offset="${(p.minute / 1440).toFixed(4)}" stop-color="${p.hex}"/>`).join("");
    const nightStops = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1)
      .map((p) => `<stop offset="${(p.minute / 1440).toFixed(4)}" stop-color="#04060d" stop-opacity="${(0.42 * nightAlpha(p.elevation)).toFixed(3)}"/>`).join("");

    const yTicks = [];
    for (let k = yLow; k <= yHigh; k += 1000) yTicks.push(k);

    const events = [["sunrise", "Lever"], ["noon", "Midi solaire"], ["sunset", "Coucher"]]
      .map(([key, label]) => [minuteOfDay(d.events[key]), label])
      .filter(([m]) => m !== null);

    const now = manual ? { minute: d.real_minute, kelvin: s.manual_kelvin, hex: d.reference.hex } : d.now;
    const simulated = d.simulation.active && !manual;
    const nowLabel = `${simulated ? "Simulation · " : ""}${formatMinute(now.minute)} · ${fmtK(now.kelvin)}`;
    const nowX = x(now.minute);
    const nowY = y(now.kelvin);
    const labelW = nowLabel.length * 6.6 + 20;
    const labelX = Math.min(Math.max(nowX - labelW / 2, PAD.left), W - PAD.right - labelW);
    const labelY = nowY - 40 < PAD.top ? nowY + 16 : nowY - 40;

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; position: relative; }
        svg { width: 100%; height: auto; display: block; overflow: visible; font-family: inherit; }
        text { fill: var(--secondary-text-color); font-size: 11px; }
        .grid line { stroke: var(--primary-text-color); stroke-opacity: .06; }
        .axis text { fill-opacity: .8; }
        .sun { fill: none; stroke: var(--primary-text-color); stroke-opacity: .16; stroke-width: 1.2; }
        .event line { stroke: var(--primary-text-color); stroke-opacity: .08; }
        .event text { font-size: 11px; fill: var(--secondary-text-color); }
        .event b { font-weight: 600; }
        .pill rect { fill: var(--card-background-color); fill-opacity: .92; stroke: var(--primary-text-color); stroke-opacity: .12; }
        .pill text { fill: var(--primary-text-color); font-size: 12px; font-weight: 600; }
        .hover { pointer-events: none; opacity: 0; transition: opacity .15s; }
        .hover.on { opacity: 1; }
        .hover line { stroke: var(--primary-text-color); stroke-opacity: .35; }
        .manual { stroke-width: 2.5; stroke-dasharray: 2 6; stroke-linecap: round; }
        .real line { stroke: var(--primary-text-color); stroke-opacity: .3; stroke-dasharray: 1 4; }
        .curve-group { transition: opacity .3s; }
        .dim .curve-group { opacity: .28; }
        .legend { display: flex; gap: 18px; flex-wrap: wrap; margin-top: 6px; font-size: 12px; color: var(--secondary-text-color); }
        .legend i { display: inline-block; width: 18px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 6px; }
      </style>
      <svg class="${manual ? "dim" : ""}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbe de la lumière naturelle sur 24 heures">
        <defs>
          <linearGradient id="k" gradientUnits="userSpaceOnUse" x1="${x(0)}" x2="${x(1440)}" y1="0" y2="0">${kStops}</linearGradient>
          <linearGradient id="night" gradientUnits="userSpaceOnUse" x1="${x(0)}" x2="${x(1440)}" y1="0" y2="0">${nightStops}</linearGradient>
          <linearGradient id="fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".42"/><stop offset=".7" stop-color="#fff" stop-opacity=".08"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
          <mask id="areaMask"><rect x="0" y="${PAD.top}" width="${W}" height="${PLOT_H}" fill="url(#fade)"/></mask>
          <filter id="glow" x="-5%" y="-30%" width="110%" height="160%"><feGaussianBlur stdDeviation="5"/></filter>
          <radialGradient id="halo"><stop offset="0" stop-color="${now.hex}" stop-opacity=".55"/><stop offset="1" stop-color="${now.hex}" stop-opacity="0"/></radialGradient>
          <clipPath id="plot"><rect x="${PAD.left}" y="${PAD.top - 12}" width="${PLOT_W}" height="${PLOT_H + 12}"/></clipPath>
        </defs>

        <rect x="${PAD.left}" y="${PAD.top}" width="${PLOT_W}" height="${PLOT_H}" rx="10" fill="url(#night)"/>
        <g class="grid axis">
          ${yTicks.map((k) => `<line x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(k)}" y2="${y(k)}"/><text x="${PAD.left - 10}" y="${y(k) + 4}" text-anchor="end">${fmtK(k)}</text>`).join("")}
        </g>
        <g class="axis">${[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => `<text x="${x(h * 60)}" y="${H - 10}" text-anchor="middle">${String(h).padStart(2, "0")}h</text>`).join("")}</g>

        <path d="${sun}" class="sun" clip-path="url(#plot)"/>
        ${events.map(([m, label]) => `<g class="event"><line x1="${x(m)}" x2="${x(m)}" y1="${PAD.top - 6}" y2="${PAD.top + PLOT_H}"/><text x="${x(m)}" y="${PAD.top - 14}" text-anchor="middle">${label} <tspan style="font-weight:600;fill:var(--primary-text-color)">${formatMinute(m)}</tspan></text></g>`).join("")}

        <g class="curve-group" clip-path="url(#plot)">
          <path d="${area}" fill="url(#k)" mask="url(#areaMask)"/>
          <path d="${line}" fill="none" stroke="url(#k)" stroke-width="9" stroke-opacity=".45" filter="url(#glow)"/>
          <path d="${line}" fill="none" stroke="url(#k)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
        </g>

        ${manual ? `<line class="manual" x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(s.manual_kelvin)}" y2="${y(s.manual_kelvin)}" stroke="${d.reference.hex}"/>` : ""}
        ${simulated ? `<g class="real"><line x1="${x(d.real_minute)}" x2="${x(d.real_minute)}" y1="${PAD.top}" y2="${PAD.top + PLOT_H}"/><text x="${x(d.real_minute) + 5}" y="${PAD.top + PLOT_H - 8}">maintenant</text></g>` : ""}

        <g class="now">
          <line x1="${nowX}" x2="${nowX}" y1="${nowY}" y2="${PAD.top + PLOT_H}" stroke="${now.hex}" stroke-opacity=".5" stroke-width="1.5"/>
          <circle cx="${nowX}" cy="${nowY}" r="18" fill="url(#halo)"/>
          <circle cx="${nowX}" cy="${nowY}" r="6.5" fill="${now.hex}" stroke="var(--card-background-color)" stroke-width="3"/>
          <g class="pill"><rect x="${labelX}" y="${labelY}" width="${labelW}" height="24" rx="12"/><text x="${labelX + labelW / 2}" y="${labelY + 16}" text-anchor="middle">${nowLabel}</text></g>
        </g>

        <g class="hover">
          <line y1="${PAD.top}" y2="${PAD.top + PLOT_H}"/>
          <circle r="5" stroke="var(--card-background-color)" stroke-width="2.5"/>
          <g class="pill"><rect height="24" rx="12"/><text text-anchor="middle"></text></g>
        </g>
        <rect class="catch" x="${PAD.left}" y="${PAD.top}" width="${PLOT_W}" height="${PLOT_H}" fill="transparent"/>
      </svg>
      <div class="legend">
        <span><i style="background: linear-gradient(90deg, #ff9329, #fff4e5, #dbe7ff)"></i>Température de référence</span>
        <span><i style="background: var(--secondary-text-color); opacity: .5; height: 1.5px"></i>Course du soleil</span>
        <span><i style="background: #04060d; height: 10px; width: 14px; border-radius: 3px; border: 1px solid var(--divider-color)"></i>Nuit et crépuscule</span>
        ${manual ? `<span><i style="background: ${d.reference.hex}"></i>Valeur manuelle · ${fmtK(s.manual_kelvin)}</span>` : ""}
      </div>`;

    this._bindHover();
  }

  _bindHover() {
    const svg = this.shadowRoot.querySelector("svg");
    const hover = this.shadowRoot.querySelector(".hover");
    const catcher = this.shadowRoot.querySelector(".catch");
    const [vline, dot, pill] = [hover.querySelector("line"), hover.querySelector("circle"), hover.querySelector(".pill")];
    const move = (ev) => {
      const pt = svg.createSVGPoint();
      pt.x = ev.clientX;
      pt.y = ev.clientY;
      const local = pt.matrixTransform(svg.getScreenCTM().inverse());
      const minute = Math.max(0, Math.min(1440, ((local.x - PAD.left) / PLOT_W) * 1440));
      const curve = this._data.curve;
      const p = curve[Math.round(minute / (curve[1].minute - curve[0].minute))] ?? curve.at(-1);
      const { x, y } = this._scale;
      const px = x(p.minute);
      const py = y(p.kelvin);
      vline.setAttribute("x1", px);
      vline.setAttribute("x2", px);
      dot.setAttribute("cx", px);
      dot.setAttribute("cy", py);
      dot.setAttribute("fill", p.hex);
      const text = `${formatMinute(p.minute)} · ${fmtK(p.kelvin)}`;
      const w = text.length * 6.6 + 20;
      const lx = Math.min(Math.max(px - w / 2, PAD.left), W - PAD.right - w);
      const ly = py - 40 < PAD.top ? py + 16 : py - 40;
      const rect = pill.querySelector("rect");
      rect.setAttribute("x", lx);
      rect.setAttribute("y", ly);
      rect.setAttribute("width", w);
      const label = pill.querySelector("text");
      label.setAttribute("x", lx + w / 2);
      label.setAttribute("y", ly + 16);
      label.textContent = text;
      hover.classList.add("on");
    };
    catcher.addEventListener("pointermove", move);
    catcher.addEventListener("pointerleave", () => hover.classList.remove("on"));
  }
}

if (!customElements.get("avantium-curve-chart")) customElements.define("avantium-curve-chart", AvantiumCurveChart);
