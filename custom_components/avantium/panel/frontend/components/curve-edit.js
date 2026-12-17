/**
 * <avantium-curve-edit> : a curve of points [x, %] that the user shapes.
 *
 *   kind     "time" (x = minutes of the day, wraps at midnight) or "lux" (x = lux, √ scale)
 *   points   [[x, %], ...] (2 to 12)
 *   marker   current x (now, or the room's lux): a dot on the curve with its value
 *   threshold (lux) the switch-on threshold: above it the room stays off
 *
 * Drag a point to move it, drag the line between two points to raise or
 * lower that whole segment, click the empty chart (or the line, without
 * moving) to add a point, double-click
 * (or right-click) a point to remove it. Fires "curve-change" {points} when a
 * gesture ends, and "curve-drag" {active} around a drag (the parent must not
 * redraw meanwhile).
 */
const W = 600, H = 220, L = 38, R = 14, T = 14, B = 26;
const PW = W - L - R, PH = H - T - B;
const MAX_POINTS = 12, MIN_POINTS = 2;

const KINDS = {
  time: {
    max: 1440, snap: 15,
    toX: (v) => L + (v / 1440) * PW,
    fromX: (px) => ((px - L) / PW) * 1440,
    ticks: [0, 360, 720, 1080, 1440],
    tick: (v) => `${String(Math.floor(v / 60)).padStart(2, "0")}h`,
    label: (v) => `${String(Math.floor(v / 60) % 24).padStart(2, "0")}:${String(Math.round(v % 60)).padStart(2, "0")}`,
  },
  lux: {
    max: 1000, snap: 1,
    toX: (v) => L + Math.sqrt(Math.max(0, v) / 1000) * PW,
    fromX: (px) => Math.pow(Math.max(0, Math.min(1, (px - L) / PW)), 2) * 1000,
    ticks: [0, 10, 50, 100, 250, 500, 1000],
    tick: (v) => `${v}`,
    label: (v) => `${Math.round(v)} lx`,
  },
};
const toY = (p) => T + (1 - p / 100) * PH;
const fromY = (py) => Math.round(Math.max(1, Math.min(100, (1 - (py - T) / PH) * 100)));

function valueAt(points, x, wrap) {
  let pts = [...points].sort((a, b) => a[0] - b[0]);
  if (wrap) pts = [[pts[pts.length - 1][0] - wrap, pts[pts.length - 1][1]], ...pts, [pts[0][0] + wrap, pts[0][1]]];
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    if (x <= x1) return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return pts[pts.length - 1][1];
}

class AvantiumCurveEdit extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._drag = null;
  }

  static get observedAttributes() {
    return ["kind", "points", "threshold", "marker", "marker-label"];
  }

  /** The page updates this element in place: follow its new attributes. */
  attributeChangedCallback(_name, old, value) {
    if (old === value || !this.isConnected || this._drag) return;
    this._read();
    this._render();
  }

  _read() {
    this._kind = KINDS[this.getAttribute("kind")] ? this.getAttribute("kind") : "time";
    try { this._points = JSON.parse(this.getAttribute("points") || "[]"); } catch { this._points = []; }
    this._points.sort((a, b) => a[0] - b[0]);
  }

  connectedCallback() {
    this._read();
    this._render();
    if (this._wired) return;
    this._wired = true;
    // On the host: the SVG is redrawn on every move.
    this.addEventListener("pointerdown", (ev) => this._down(ev));
    this.addEventListener("pointermove", (ev) => this._move(ev));
    this.addEventListener("pointerup", (ev) => this._up(ev));
    this.addEventListener("pointercancel", (ev) => this._up(ev));
    this.addEventListener("dblclick", (ev) => this._remove(ev));
    this.addEventListener("contextmenu", (ev) => { if (this._index(ev) != null) { ev.preventDefault(); this._remove(ev); } });
  }

  _index(ev) {
    const i = ev.composedPath()[0]?.dataset?.i;
    return i == null ? null : Number(i);
  }

  /** Segment under the pointer: [i, j] indexes of its two points (j = 0 for the one over midnight). */
  _segment(ev) {
    const s = ev.composedPath()[0]?.dataset?.s;
    if (s == null) return null;
    const i = Number(s);
    return [i, (i + 1) % this._points.length];
  }

  get points() { return this._points.map((p) => [...p]); }

  _svgPoint(ev) {
    const svg = this.shadowRoot.querySelector("svg");
    const box = svg.getBoundingClientRect();
    return [((ev.clientX - box.left) / box.width) * W, ((ev.clientY - box.top) / box.height) * H];
  }

  _clampX(i, x) {
    const k = KINDS[this._kind];
    const lo = i > 0 ? this._points[i - 1][0] + k.snap : 0;
    const hi = i < this._points.length - 1 ? this._points[i + 1][0] - k.snap : k.max;
    return Math.max(lo, Math.min(hi, Math.round(x / k.snap) * k.snap));
  }

  _down(ev) {
    if (ev.button !== 0) return;
    const k = KINDS[this._kind];
    let i = this._index(ev);
    const seg = i == null ? this._segment(ev) : null;
    if (seg) {
      // The line between two points: dragged up or down as a whole, or a click adds a point.
      const [, py] = this._svgPoint(ev);
      this._drag = { seg, id: ev.pointerId, startY: py, orig: seg.map((n) => this._points[n][1]), moved: false, down: ev };
      this._changed = false;
      this.setPointerCapture?.(ev.pointerId);
      this.dispatchEvent(new CustomEvent("curve-drag", { detail: { active: true }, bubbles: true, composed: true }));
      ev.preventDefault();
      return;
    }
    if (i == null) {
      const [px, py] = this._svgPoint(ev);
      if (px < L - 4 || px > W - R + 4 || py < T - 4 || py > H - B + 4) return;
      if (this._points.length >= MAX_POINTS) return;
      const x = Math.round(Math.max(0, Math.min(k.max, k.fromX(px))) / k.snap) * k.snap;
      if (this._points.some((p) => p[0] === x)) return;
      this._points.push([x, fromY(py)]);
      this._points.sort((a, b) => a[0] - b[0]);
      i = this._points.findIndex((p) => p[0] === x);
      this._changed = true;
    } else {
      this._changed = false;
    }
    this._drag = { i, id: ev.pointerId };
    this.setPointerCapture?.(ev.pointerId);
    this.dispatchEvent(new CustomEvent("curve-drag", { detail: { active: true }, bubbles: true, composed: true }));
    this._render();
    ev.preventDefault();
  }

  _move(ev) {
    if (!this._drag || ev.pointerId !== this._drag.id) return;
    const k = KINDS[this._kind];
    const [px, py] = this._svgPoint(ev);
    if (this._drag.seg) {
      const d = this._drag;
      if (!d.moved && Math.abs(py - d.startY) < 4) return;
      d.moved = true;
      // Same shift for both ends, kept inside 1–100 % without changing the slope.
      let delta = Math.round(((d.startY - py) / PH) * 100);
      delta = Math.max(1 - Math.min(...d.orig), Math.min(100 - Math.max(...d.orig), delta));
      d.seg.forEach((n, j) => { this._points[n][1] = d.orig[j] + delta; });
      this._changed = true;
      this._render();
      return;
    }
    const i = this._drag.i;
    this._points[i] = [this._clampX(i, k.fromX(px)), fromY(py)];
    this._changed = true;
    this._render();
  }

  _up(ev) {
    if (!this._drag || ev.pointerId !== this._drag.id) return;
    const seg = this._drag.seg && !this._drag.moved ? this._drag.down : null;
    this._drag = null;
    if (seg) {
      // A simple click on the line: add a point there, as on the empty chart.
      this.dispatchEvent(new CustomEvent("curve-drag", { detail: { active: false }, bubbles: true, composed: true }));
      this._addAt(seg);
      return;
    }
    this._render();
    this.dispatchEvent(new CustomEvent("curve-drag", { detail: { active: false }, bubbles: true, composed: true }));
    if (this._changed) this._emit();
  }

  _addAt(ev) {
    const k = KINDS[this._kind];
    const [px, py] = this._svgPoint(ev);
    if (this._points.length >= MAX_POINTS) return;
    const x = Math.round(Math.max(0, Math.min(k.max, k.fromX(px))) / k.snap) * k.snap;
    if (this._points.some((p) => p[0] === x)) return;
    this._points.push([x, fromY(py)]);
    this._points.sort((a, b) => a[0] - b[0]);
    this._render();
    this._emit();
  }

  _remove(ev) {
    const i = this._index(ev);
    if (i == null || this._points.length <= MIN_POINTS) return;
    this._points.splice(Number(i), 1);
    this._render();
    this._emit();
  }

  _emit() {
    this.dispatchEvent(new CustomEvent("curve-change", { detail: { points: this.points }, bubbles: true, composed: true }));
  }

  _render() {
    const k = KINDS[this._kind];
    const wrap = this._kind === "time" ? 1440 : 0;
    const pts = this._points;
    // The line: sampled so the wrap around midnight and the √ lux scale stay exact.
    const steps = 120, line = [];
    for (let s = 0; s <= steps; s++) {
      const x = this._kind === "lux" ? Math.pow(s / steps, 2) * k.max : (s / steps) * k.max;
      line.push(`${k.toX(x).toFixed(1)},${toY(valueAt(pts, x, wrap)).toFixed(1)}`);
    }
    const area = `${L},${toY(0)} ${line.join(" ")} ${W - R},${toY(0)}`;
    const grid = [0, 25, 50, 75, 100].map((p) => `<line x1="${L}" x2="${W - R}" y1="${toY(p)}" y2="${toY(p)}" class="grid"/><text x="${L - 6}" y="${toY(p) + 4}" class="axis" text-anchor="end">${p}</text>`).join("");
    const ticks = k.ticks.map((v) => `<text x="${k.toX(v)}" y="${H - 8}" class="axis" text-anchor="middle">${k.tick(v)}</text><line x1="${k.toX(v)}" x2="${k.toX(v)}" y1="${T}" y2="${H - B}" class="grid faint"/>`).join("");
    let extra = "";
    const thr = Number(this.getAttribute("threshold"));
    if (this._kind === "lux" && this.hasAttribute("threshold") && thr < k.max) {
      const tx = k.toX(thr);
      extra += `<rect x="${tx}" y="${T}" width="${W - R - tx}" height="${PH}" class="off-zone"/>
        <line x1="${tx}" x2="${tx}" y1="${T}" y2="${H - B}" class="thr"/>
        <text x="${Math.min(tx + 6, W - R - 120)}" y="${T + 12}" class="thr-label">Assez clair : pas d'allumage</text>`;
    }
    const mAttr = this.getAttribute("marker");
    if (mAttr !== null && mAttr !== "" && !Number.isNaN(Number(mAttr)) && pts.length) {
      const mx = Math.max(0, Math.min(k.max, Number(mAttr)));
      const v = Math.round(valueAt(pts, mx, wrap));
      const x = k.toX(mx), y = toY(v);
      const text = `${this.getAttribute("marker-label") || k.label(Number(mAttr))} · ${v} %`;
      const anchor = x > W - 140 ? "end" : "start";
      extra += `<line x1="${x}" x2="${x}" y1="${T}" y2="${H - B}" class="now"/>
        <circle cx="${x}" cy="${y}" r="6" class="now-dot"/>
        <text x="${anchor === "end" ? x - 10 : x + 10}" y="${Math.max(T + 12, y - 10)}" class="now-label" text-anchor="${anchor}">${text}</text>`;
    }
    // Hit area of each segment (between two points, and over midnight for the time curve).
    const segPath = (x0, x1) => {
      const out = [];
      for (let s = 0; s <= 24; s++) {
        const t = s / 24;
        const x = this._kind === "lux" ? Math.pow(Math.sqrt(x0) + (Math.sqrt(x1) - Math.sqrt(x0)) * t, 2) : x0 + (x1 - x0) * t;
        out.push(`${k.toX(x).toFixed(1)},${toY(valueAt(pts, x, wrap)).toFixed(1)}`);
      }
      return out.join(" ");
    };
    const dragSeg = this._drag?.seg?.[0];
    const segs = pts.length < 2 ? "" : pts.map((p, i) => {
      const last = i === pts.length - 1;
      if (last && !wrap) return "";
      const pieces = last ? [[p[0], k.max], [0, pts[0][0]]] : [[p[0], pts[i + 1][0]]];
      return pieces.map(([a, b]) => `<polyline points="${segPath(a, b)}" class="seg ${dragSeg === i ? "active" : ""}" data-s="${i}"><title>Glisser pour monter ou baisser ce segment</title></polyline>`).join("");
    }).join("");
    const dots = pts.map(([x, p], i) => {
      const active = this._drag?.i === i;
      return `<circle cx="${k.toX(x)}" cy="${toY(p)}" r="${active ? 9 : 7}" class="pt ${active ? "active" : ""}" data-i="${i}"><title>${k.label(x)} · ${p} %</title></circle>
        ${active ? `<text x="${k.toX(x)}" y="${toY(p) - 14}" class="drag-label" text-anchor="middle">${k.label(x)} · ${p} %</text>` : ""}`;
    }).join("");
    this.shadowRoot.innerHTML = `<style>
      :host { display: block; max-width: 720px; margin: 4px 0; }
      svg { width: 100%; height: auto; display: block; touch-action: none; user-select: none; cursor: crosshair; }
      .grid { stroke: rgba(255,255,255,.07); stroke-width: 1; }
      .grid.faint { stroke: rgba(255,255,255,.04); }
      .axis { fill: var(--secondary-text-color, #9aa0a6); font-size: 11px; }
      .area { fill: url(#cg); }
      .line { fill: none; stroke: var(--avantium-accent, #ffb74d); stroke-width: 2.5; stroke-linejoin: round; }
      .seg { fill: none; stroke: transparent; stroke-width: 16; cursor: ns-resize; pointer-events: stroke; stroke-linecap: round; }
      .seg:hover, .seg.active { stroke: color-mix(in srgb, var(--avantium-accent, #ffb74d) 22%, transparent); }
      .pt { fill: #1c1f26; stroke: var(--avantium-accent, #ffb74d); stroke-width: 3; cursor: grab; }
      .pt.active { cursor: grabbing; fill: var(--avantium-accent, #ffb74d); }
      .drag-label, .now-label { font-size: 12px; font-weight: 600; fill: var(--primary-text-color, #e8eaed); paint-order: stroke; stroke: #1c1f26; stroke-width: 4px; }
      .now { stroke: var(--avantium-now, #4fc3f7); stroke-width: 1.5; stroke-dasharray: 4 4; }
      .now-dot { fill: var(--avantium-now, #4fc3f7); stroke: #1c1f26; stroke-width: 2; pointer-events: none; }
      .off-zone { fill: rgba(255,255,255,.035); }
      .thr { stroke: rgba(255,255,255,.35); stroke-width: 1.5; stroke-dasharray: 2 4; }
      .thr-label { font-size: 11px; fill: var(--secondary-text-color, #9aa0a6); }
    </style>
    <svg viewBox="0 0 ${W} ${H}">
      <defs><linearGradient id="cg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color: var(--avantium-accent, #ffb74d); stop-opacity: .28"/><stop offset="1" style="stop-color: var(--avantium-accent, #ffb74d); stop-opacity: 0"/></linearGradient></defs>
      ${grid}${ticks}${extra}
      <polygon points="${area}" class="area" pointer-events="none"/>
      <polyline points="${line.join(" ")}" class="line" pointer-events="none"/>
      ${segs}${dots}
    </svg>`;
  }
}

if (!customElements.get("avantium-curve-edit")) customElements.define("avantium-curve-edit", AvantiumCurveEdit);
