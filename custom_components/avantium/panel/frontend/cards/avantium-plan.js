/**
 * Avantium house plan.
 *
 *   custom:avantium-plan-card   the plan drawn in the panel (Plan tab): rooms
 *                               light up with their real colour and level,
 *                               windows show their shutter (open, closed, %),
 *                               doors their contact. Indicators only: a tap on
 *                               a room opens its Avantium card in a popup.
 *
 * Config: { title, floor (id; default: tabs when several floors), names (true),
 * levels (true) }. The plan itself is kept by Avantium (plan module), never in
 * the card's YAML.
 *
 * `planSvg()` is shared with the panel's editor.
 */
const V = new URL(import.meta.url).search;
const { kelvinToHex } = await import(`../components/theme.js${V}`);
const { roomStore } = await import(`./avantium-cards.js${V}`);

/** Presence sensors of a room (active, confirmed by the user or the label). */
function sensorsOf(r) {
  return (r?.equipment || []).filter((e) => e.role === "presence" && e.source === "etiquette" && !e.excluded).map((e) => e.entity_id);
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const rad = (deg) => (deg * Math.PI) / 180;
const WALL = 7;
// SVG attributes cannot read CSS variables: the --avantium-* tokens (set by a HA
// theme on the page) are read once per drawing, with these values as defaults.
const PLAN_DEFAULTS = { wall: "#8b95a5", floor: "#1d2129", floorDim: "#191c23", text: "#8b95a5", open: "#4fc3f7", closed: "#3a414e", slat: "#7a8496", door: "#5c6575", doorOpen: "#ffb74d", light: "#ffcc80", selection: "#90caf9", litText: "#e8eaed" };
const PLAN_TOKENS = { wall: "plan-wall", floor: "plan-floor", floorDim: "plan-floor-dim", text: "plan-text", open: "covers-open", closed: "covers-closed", slat: "plan-slat", door: "plan-door", doorOpen: "accent", light: "light", selection: "selection", litText: "plan-text-lit" };
const COLORS = { ...PLAN_DEFAULTS };
const readPlanTokens = () => {
  const cs = getComputedStyle(document.documentElement);
  for (const [key, name] of Object.entries(PLAN_TOKENS)) COLORS[key] = cs.getPropertyValue(`--avantium-${name}`).trim() || PLAN_DEFAULTS[key];
};
readPlanTokens();

/** Both ends of an opening (centre, angle, length). */
export const openingEnds = (o) => {
  const dx = (Math.cos(rad(o.angle)) * o.length) / 2;
  const dy = (Math.sin(rad(o.angle)) * o.length) / 2;
  return [o.x - dx, o.y - dy, o.x + dx, o.y + dy];
};

const centroid = (pts) => {
  // Area-weighted centre: the label sits inside L-shaped rooms too.
  let a = 0, cx = 0, cy = 0;
  pts.forEach(([x1, y1], i) => {
    const [x2, y2] = pts[(i + 1) % pts.length];
    const f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  });
  if (Math.abs(a) < 1e-6) return pts[0];
  return [cx / (3 * a), cy / (3 * a)];
};

/** Colour and strength of a lit room (same rules as the room cards). */
export const roomGlow = (r, data) => {
  const en = r?.engine;
  if (!en?.on) return null;
  let color = COLORS.light;
  if (en.ambiance === "naturel") color = kelvinToHex(en.kelvin || r.reference_k);
  else if (en.ambiance === "blanc") color = kelvinToHex(r.prefs?.white_kelvin);
  else color = data?.ambiances?.find((a) => a.id === en.ambiance)?.color || color;
  return { color, level: Math.max(0, Math.min(100, en.level || 0)) };
};

/** Is a point inside a polygon (ray casting). */
const inside = ([px, py], pts) => {
  let ok = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi) ok = !ok;
  }
  return ok;
};

/** Colour and level (0–100) of a real lamp, null when it is off. */
const lampGlow = (st) => {
  if (!st || st.state !== "on") return null;
  const a = st.attributes;
  let color = COLORS.light;
  if (a.color_mode === "color_temp" && a.color_temp_kelvin) color = kelvinToHex(a.color_temp_kelvin);
  else if (Array.isArray(a.rgb_color)) color = `rgb(${a.rgb_color.join(",")})`;
  else if (a.color_temp_kelvin) color = kelvinToHex(a.color_temp_kelvin);
  const level = typeof a.brightness === "number" ? (a.brightness / 255) * 100 : 100;
  return { color, level };
};

/** Shutter opening of a window, 0–100 (null: no shutter or unknown). */
const coverOpen = (st) => {
  if (!st || st.state === "unavailable" || st.state === "unknown") return null;
  const pos = st.attributes.current_position;
  if (typeof pos === "number") return pos;
  return st.state === "closed" ? 0 : 100;
};

/**
 * SVG of a plan. ctx: { hass, rooms (area_id → room data), data (store data),
 * names, levels, areaNames, selected, editing }.
 */
export const planSvg = (plan, ctx = {}) => {
  readPlanTokens();
  const { hass, rooms = {}, data, names = true, levels = true, areaNames = {}, selected = null, editing = false } = ctx;
  const defs = [];
  const lamps = plan.lights || [];
  const roomEls = plan.rooms.map((room) => {
    const r = rooms[room.area_id];
    const glow = !editing && roomGlow(r, data);
    const pts = room.points.map((p) => p.join(",")).join(" ");
    const [cx, cy] = centroid(room.points);
    const label = room.name || areaNames[room.area_id] || r?.name || room.area_id || "Pièce";
    let fill = r || editing ? COLORS.floor : COLORS.floorDim;
    let light = "";
    if (glow) {
      const id = `g_${room.id.replace(/[^\w-]/g, "")}`;
      const strength = 0.18 + 0.5 * (glow.level / 100);
      defs.push(`<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${Math.max(...room.points.map(([x, y]) => Math.hypot(x - cx, y - cy)))}" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="${glow.color}" stop-opacity="${strength.toFixed(2)}"/><stop offset="1" stop-color="${glow.color}" stop-opacity="${(strength * 0.35).toFixed(2)}"/></radialGradient>`);
      light = `<polygon points="${pts}" fill="url(#${id})" pointer-events="none"/>`;
      // Lamps drawn in this room: the light comes from them instead of the centre.
      const here = lamps.filter((l) => inside([l.x, l.y], room.points));
      if (here.length) {
        const clip = `c_${id}`;
        const reach = Math.max(...room.points.map(([x, y]) => Math.hypot(x - cx, y - cy))) * 1.15;
        defs.push(`<clipPath id="${clip}"><polygon points="${pts}"/></clipPath>`);
        light = `<polygon points="${pts}" fill="${glow.color}" fill-opacity="${(0.05 + 0.06 * (glow.level / 100)).toFixed(3)}" pointer-events="none"/>`;
        here.forEach((l, i) => {
          const lg = l.entity ? lampGlow(hass?.states?.[l.entity]) : glow;
          if (!lg) return;
          const s = 0.2 + 0.55 * (lg.level / 100);
          const gid = `${id}_l${i}`;
          defs.push(`<radialGradient id="${gid}" cx="${l.x}" cy="${l.y}" r="${reach}" gradientUnits="userSpaceOnUse">
            <stop offset="0" stop-color="${lg.color}" stop-opacity="${s.toFixed(2)}"/><stop offset=".45" stop-color="${lg.color}" stop-opacity="${(s * 0.35).toFixed(2)}"/><stop offset="1" stop-color="${lg.color}" stop-opacity="0"/></radialGradient>`);
          light += `<circle cx="${l.x}" cy="${l.y}" r="${reach}" fill="url(#${gid})" clip-path="url(#${clip})" pointer-events="none"/>`;
        });
      }
    }
    const sel = selected?.kind === "room" && selected.id === room.id;
    // Label size: fits the room's width (small rooms keep a readable name).
    const xs = room.points.map(([x]) => x);
    const roomW = Math.max(...xs) - Math.min(...xs);
    const size = Math.max(8, Math.min(18, plan.width / 70, (roomW * 0.85) / Math.max(4, label.length * 0.72)));
    // Green figure when a presence sensor of the room detects someone (manual presence ignored).
    const detected = !editing && sensorsOf(r).some((id) => hass?.states?.[id]?.state === "on");
    const ps = size * 1.5;
    const person = detected ? `<g class="person" transform="translate(${cx - ps / 2} ${cy - size * 1.15 - ps}) scale(${ps / 24})" pointer-events="none"><title>Présence détectée</title>
      <circle cx="12" cy="12" r="12" fill="#66bb6a" fill-opacity=".22"/><path fill="#66bb6a" d="M12 4.5a2.6 2.6 0 1 1 0 5.2a2.6 2.6 0 0 1 0-5.2ZM12 11c2.9 0 5.2 1.4 5.2 3.2V17H6.8v-2.8C6.8 12.4 9.1 11 12 11Z"/></g>` : "";
    return `<g class="room ${r ? "managed" : ""}" data-room="${esc(room.id)}" data-area="${esc(room.area_id)}">
      <polygon points="${pts}" fill="${fill}" ${sel ? `stroke="${COLORS.selection}" stroke-width="3" stroke-dasharray="8 6"` : ""}/>${light}
      ${person}${names ? `<text x="${cx}" y="${cy}" font-size="${size}" text-anchor="middle" fill="${glow ? COLORS.litText : COLORS.text}" letter-spacing="1" pointer-events="none">${esc(label.toUpperCase())}</text>` : ""}
      ${levels && glow ? `<text x="${cx}" y="${cy + size * 1.4}" font-size="${size * 0.85}" text-anchor="middle" fill="${glow.color}" pointer-events="none">${Math.round(glow.level)} %</text>` : ""}
    </g>`;
  });
  const walls = plan.walls.map((w) => {
    const sel = selected?.kind === "wall" && selected.id === w.id;
    return `<line data-wall="${esc(w.id)}" x1="${w.x1}" y1="${w.y1}" x2="${w.x2}" y2="${w.y2}" stroke="${sel ? COLORS.selection : COLORS.wall}" stroke-width="${WALL}" stroke-linecap="round"/>`;
  });
  const openings = plan.openings.map((o) => {
    const [x1, y1, x2, y2] = openingEnds(o);
    const st = o.entity ? hass?.states?.[o.entity] : null;
    const sel = selected?.kind === "opening" && selected.id === o.id;
    const cut = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${COLORS.floorDim}" stroke-width="${WALL + 1}"/>`;
    const hit = `<line data-opening="${esc(o.id)}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${sel ? "#90caf966" : "transparent"}" stroke-width="${WALL + 12}"/>`;
    if (o.type === "window") {
      const open = o.entity?.startsWith("cover.") ? coverOpen(st) : null;
      const end = open == null ? 1 : open / 100;
      const mx = x1 + (x2 - x1) * end, my = y1 + (y2 - y1) * end;
      if (open == null) {
        // No shutter (or unknown): plain glass.
        return `<g class="opening">${cut}<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#6f7f99" stroke-width="${WALL - 2}"/>${hit}</g>`;
      }
      // Closed part: a slatted apron (dark bar crossed by short slats); open part: thick sky blue.
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      const slats = [];
      const gap = 7;
      for (let d = len * end + gap / 2; d < len; d += gap) {
        const sx = x1 + ux * d, sy = y1 + uy * d;
        slats.push(`<line x1="${sx - uy * (WALL / 2 + 1)}" y1="${sy + ux * (WALL / 2 + 1)}" x2="${sx + uy * (WALL / 2 + 1)}" y2="${sy - ux * (WALL / 2 + 1)}" stroke="${COLORS.slat}" stroke-width="1.6"/>`);
      }
      const partial = open > 0 && open < 100;
      // The % goes on the room side (towards the centre of the drawing).
      let nx = -uy, ny = ux;
      const xs = plan.walls.flatMap((w) => [w.x1, w.x2]), ys = plan.walls.flatMap((w) => [w.y1, w.y2]);
      const mxc = (Math.min(...xs) + Math.max(...xs)) / 2, myc = (Math.min(...ys) + Math.max(...ys)) / 2;
      if ((mxc - o.x) * nx + (myc - o.y) * ny < 0) { nx = -nx; ny = -ny; }
      if (o.label_flip) { nx = -nx; ny = -ny; }
      const fs = Math.max(11, plan.width / 80);
      const txt = `${Math.round(open)} %`;
      // Distance from the wall to the text's edge, not its centre: the text is
      // wider than tall, so a fixed offset looked far on horizontal windows.
      const halfW = txt.length * fs * 0.3, halfH = fs * 0.42;
      const dist = WALL / 2 + 3 + Math.abs(nx) * halfW + Math.abs(ny) * halfH + (Number(o.label_gap) || 0);
      const label = partial && (!editing || sel) ? `<text x="${o.x + nx * dist}" y="${o.y + ny * dist}" dominant-baseline="central" font-size="${fs}" text-anchor="middle" fill="${COLORS.open}" font-weight="600" pointer-events="none">${txt}</text>` : "";
      return `<g class="opening">${cut}
        ${end < 1 ? `<line x1="${mx}" y1="${my}" x2="${x2}" y2="${y2}" stroke="${COLORS.closed}" stroke-width="${WALL + 1}"/>${slats.join("")}` : ""}
        ${open ? `<line x1="${x1}" y1="${y1}" x2="${mx}" y2="${my}" stroke="${COLORS.open}" stroke-width="${WALL + 2}" stroke-linecap="butt"/>` : ""}
        ${label}${hit}</g>`;
    }
    // Door: a gap and a thin swing; amber when its contact says open.
    const isOpen = st && st.state === "on";
    const color = isOpen ? COLORS.doorOpen : COLORS.door;
    const side = o.flip ? -1 : 1;
    if (o.door === "open") return `<g class="opening">${cut}${hit}</g>`; // a plain passage
    if (o.door === "sliding") {
      // The leaf runs along the wall, just off it, and slides its own width
      // towards one end (flip: the other end) when the contact says open.
      const ux = (x2 - x1) / o.length, uy = (y2 - y1) / o.length;
      const off = WALL / 2 + 2, px = -uy * off, py = ux * off;
      const shift = isOpen ? o.length * side : 0;
      const sx1 = x1 + px + ux * shift, sy1 = y1 + py + uy * shift, sx2 = x2 + px + ux * shift, sy2 = y2 + py + uy * shift;
      const gx1 = x1 + px + ux * o.length * side, gy1 = y1 + py + uy * o.length * side;
      const gx2 = x2 + px + ux * o.length * side, gy2 = y2 + py + uy * o.length * side;
      return `<g class="opening">${cut}
        ${isOpen ? "" : `<line x1="${gx1}" y1="${gy1}" x2="${gx2}" y2="${gy2}" stroke="${color}" stroke-width="1.2" stroke-dasharray="4 4"/>`}
        <line x1="${sx1}" y1="${sy1}" x2="${sx2}" y2="${sy2}" stroke="${color}" stroke-width="3" stroke-linecap="round"/>
        ${hit}</g>`;
    }
    const nx = -Math.sin(rad(o.angle)) * o.length * side, ny = Math.cos(rad(o.angle)) * o.length * side;
    const leaf = Math.min(o.length, 120) / o.length; // long doors (garage) keep a short swing
    const lx = x1 + nx * leaf, ly = y1 + ny * leaf;
    return `<g class="opening">${cut}
      ${o.length > 150 ? `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2" stroke-dasharray="10 8"/>`
        : `<line x1="${x1}" y1="${y1}" x2="${lx}" y2="${ly}" stroke="${color}" stroke-width="2"/>
           <path d="M ${lx} ${ly} A ${o.length} ${o.length} 0 0 ${side > 0 ? 0 : 1} ${x2} ${y2}" fill="none" stroke="${color}" stroke-width="1.2" stroke-dasharray="4 4"/>`}
      ${hit}</g>`;
  });
  // Lamp markers: indicators only (the room stays the thing you tap).
  const lampEls = lamps.map((l) => {
    const home = l.entity || editing ? null : plan.rooms.find((room) => room.points.length > 2 && inside([l.x, l.y], room.points));
    const lg = l.entity ? lampGlow(hass?.states?.[l.entity]) : home ? roomGlow(rooms[home.area_id], data) : null;
    const sel = selected?.kind === "light" && selected.id === l.id;
    const r = Math.max(5, plan.width / 160);
    return `<g class="lamp" ${editing ? `data-light="${esc(l.id)}"` : `pointer-events="none"`}>
      ${editing ? `<circle cx="${l.x}" cy="${l.y}" r="${r * 2.4}" fill="${sel ? "#90caf966" : "transparent"}"/>` : ""}
      <circle cx="${l.x}" cy="${l.y}" r="${r}" fill="${lg ? lg.color : editing ? "#6f7f99" : "#3a414e"}" stroke="${lg ? "#fff8" : "#0006"}" stroke-width="1.5"/></g>`;
  });
  return `<svg class="plan" viewBox="0 0 ${plan.width} ${plan.height}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
    <defs>${defs.join("")}</defs>${roomEls.join("")}${walls.join("")}${openings.join("")}${lampEls.join("")}</svg>`;
};

/** Bounding box of the drawing, for a card without empty margins. */
export const planBox = (plan, pad = 20) => {
  const xs = [], ys = [];
  plan.walls.forEach((w) => { xs.push(w.x1, w.x2); ys.push(w.y1, w.y2); });
  plan.rooms.forEach((r) => r.points.forEach(([x, y]) => { xs.push(x); ys.push(y); }));
  if (!xs.length) return [0, 0, plan.width, plan.height];
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  return [x0, y0, Math.max(...xs) + pad - x0, Math.max(...ys) + pad - y0];
};

// ------------------------------------------------------------------ plan store
window.__avantiumPlan ||= { data: null, at: 0, loading: null, subs: new Set() };
export const planState = window.__avantiumPlan;

export const loadPlan = async (hass, force = false) => {
  const s = planState;
  if (!force && s.data && Date.now() - s.at < 60_000) return s.data;
  if (s.loading) return s.loading;
  s.loading = hass.callWS({ type: "avantium/module/get", module: "plan" }).then((d) => {
    s.data = d;
    s.at = Date.now();
    s.subs.forEach((f) => f());
    return d;
  }).finally(() => { s.loading = null; });
  return s.loading;
};

export const setPlanData = (d) => {
  planState.data = d;
  planState.at = Date.now();
  planState.subs.forEach((f) => f());
};

// ------------------------------------------------------------------- card
class AvantiumPlanCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
  }

  setConfig(config) {
    this._config = { names: true, levels: true, ...config };
    this._sig = null;
    this._render();
  }

  static getStubConfig() {
    return {};
  }

  getCardSize() {
    return 8;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto" };
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = roomStore(hass);
      this._store.subscribe(() => this._render());
      planState.subs.add(() => this._render());
    }
    this._store.attach(hass);
    loadPlan(hass).catch((err) => { this._error = err.message; this._render(); });
    this._render();
    const pop = this.shadowRoot.querySelector("dialog avantium-room-card");
    if (pop) pop.hass = hass;
  }

  /** Re-draw only when something shown changed (hass updates are frequent). */
  _signature() {
    const plan = this._floorPlan();
    if (!plan) return `none|${this._error || ""}`;
    const states = this._hass?.states || {};
    const ents = plan.openings.map((o) => (o.entity ? `${states[o.entity]?.state}:${states[o.entity]?.attributes?.current_position ?? ""}` : "")).join(",");
    const lamps = (plan.lights || []).map((l) => {
      const st = l.entity ? states[l.entity] : null;
      return st ? `${st.state}:${st.attributes.brightness}:${st.attributes.rgb_color}:${st.attributes.color_temp_kelvin}` : "";
    }).join(",");
    const rooms = (this._store?.data?.rooms || []).map((r) => `${r.area_id}:${sensorsOf(r).map((id) => this._hass?.states?.[id]?.state).join("/")}:${r.engine?.on}:${r.engine?.level}:${r.engine?.kelvin}:${r.engine?.ambiance}`).join(",");
    return `${planState.at}|${this._floor}|${ents}|${lamps}|${rooms}|${JSON.stringify(this._config)}`;
  }

  /** The floor shown: the card's own, the tab picked, or the first. */
  _floorPlan() {
    const floors = planState.data?.plan?.floors || [];
    const want = this._config?.floor || this._floor;
    return floors.find((f) => f.id === want) || floors.find((f) => f.name === want) || floors[0] || null;
  }

  _render() {
    if (!this._config) return;
    const sig = this._signature();
    if (sig === this._sig && this.shadowRoot.querySelector("ha-card")) return;
    this._sig = sig;
    const d = planState.data;
    const plan = this._floorPlan();
    const floors = d?.plan?.floors || [];
    const tabs = !this._config.floor && floors.length > 1
      ? `<div class="floors">${floors.map((f) => `<button data-act="floor" data-floor="${esc(f.id)}" class="${f.id === plan?.id ? "active" : ""}">${esc(f.name)}</button>`).join("")}</div>` : "";
    const rooms = Object.fromEntries((this._store?.data?.rooms || []).filter((r) => r.managed).map((r) => [r.area_id, r]));
    const areaNames = Object.fromEntries((d?.areas || []).map((a) => [a.area_id, a.name]));
    let body;
    if (!plan) body = `<div class="msg">${esc(this._error || "Chargement du plan…")}</div>`;
    else if (!plan.rooms.length && !plan.walls.length) body = `<div class="msg">Aucun plan pour l'instant. Dessinez-le dans le panneau Avantium, onglet Plan.</div>`;
    else {
      const box = planBox(plan);
      body = planSvg({ ...plan }, { hass: this._hass, rooms, data: this._store?.data, names: this._config.names !== false, levels: this._config.levels !== false, areaNames })
        .replace(/viewBox="[^"]*"/, `viewBox="${box.join(" ")}"`);
    }
    // The card is redrawn inside its own root, never the popup: moving an open
    // modal dialog in the DOM closes it (it would fall back under the plan).
    if (!this._root) {
      this.shadowRoot.innerHTML = `<style>${STYLES}</style><div class="root"></div>`;
      this._root = this.shadowRoot.querySelector(".root");
    }
    this._root.innerHTML = `<ha-card>${this._config.title || tabs ? `<div class="head">${this._config.title ? `<div class="title">${esc(this._config.title)}</div>` : ""}${tabs}</div>` : ""}<div class="wrap">${body}</div></ha-card>`;
  }

  _onClick(ev) {
    const act = ev.target.closest("[data-act]");
    if (act) {
      const dlg = this.shadowRoot.querySelector("dialog");
      if (act.dataset.act === "close") dlg?.close();
      if (act.dataset.act === "floor") { this._floor = act.dataset.floor; this._render(); }
      if (act.dataset.act === "open-room") {
        dlg?.close();
        // Inside the Avantium panel, the panel opens the room itself.
        const ev2 = new CustomEvent("avantium-open-room", { detail: { area: act.dataset.area }, bubbles: true, composed: true, cancelable: true });
        if (!this.dispatchEvent(ev2)) return;
        history.pushState(null, "", `/avantium/pieces/${encodeURIComponent(act.dataset.area)}`);
        window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
      }
      return;
    }
    const g = ev.target.closest("[data-area]");
    if (!g || !g.dataset.area) return;
    this._openRoom(g.dataset.area);
  }

  _openRoom(area) {
    const r = this._store?.room(area);
    const name = r?.name || planState.data?.areas?.find((a) => a.area_id === area)?.name || area;
    this.shadowRoot.querySelector("dialog")?.remove();
    const dlg = document.createElement("dialog");
    dlg.innerHTML = `<div class="pop">
      <div class="pop-head"><b>${esc(name)}</b><span class="grow"></span>
        <button class="btn" data-act="open-room" data-area="${esc(area)}"><ha-icon icon="mdi:open-in-new"></ha-icon>Ouvrir la pièce</button>
        <button class="round" data-act="close" aria-label="Fermer"><ha-icon icon="mdi:close"></ha-icon></button></div>
      <div class="pop-body">${r?.managed ? "" : `<div class="msg">Cette pièce n'est pas gérée par Avantium.</div>`}</div></div>`;
    if (r?.managed) {
      const card = document.createElement("avantium-room-card");
      card.setConfig({ area, mode: "detaille" });
      card.hass = this._hass;
      dlg.querySelector(".pop-body").appendChild(card);
    }
    dlg.addEventListener("click", (ev) => { if (ev.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => dlg.remove());
    this.shadowRoot.appendChild(dlg);
    dlg.showModal();
  }
}

const STYLES = `
  :host { display: block; }
  ha-card { border: none; border-radius: 22px; overflow: hidden; background: var(--ha-card-background, var(--card-background-color)); }
  .head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 14px 16px 0; }
  .title { font-size: 18px; font-weight: 500; padding-left: 4px; }
  .floors { display: inline-flex; gap: 4px; background: rgba(255,255,255,.04); border-radius: 999px; padding: 4px; margin-left: auto; }
  .floors button { all: unset; cursor: pointer; padding: 6px 14px; border-radius: 999px; font-size: 13px; color: var(--secondary-text-color); }
  .floors button.active { background: color-mix(in srgb, var(--avantium-selection, #90caf9) 16%, transparent); color: var(--avantium-selection, #90caf9); }
  .wrap { padding: 12px; }
  svg.plan { width: 100%; height: auto; max-height: var(--avantium-plan-max-height, none); display: block; font-family: var(--paper-font-body1_-_font-family, inherit); }
  .room.managed { cursor: pointer; }
  .room.managed:hover polygon:first-child { fill: #252a34; }
  .msg { padding: 24px; text-align: center; color: var(--secondary-text-color); }
  dialog { border: none; padding: 0; background: transparent; color: var(--primary-text-color); width: min(520px, calc(100vw - 24px)); max-height: calc(100vh - 48px); }
  dialog::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
  .pop { background: var(--card-background-color, #1c1f26); border-radius: 24px; padding: 14px; }
  .pop-head { display: flex; align-items: center; gap: 8px; padding: 4px 6px 12px; }
  .pop-head b { font-size: 18px; font-weight: 500; }
  .grow { flex: 1; }
  .btn { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 999px; background: rgba(255,255,255,.06); font-size: 13px; }
  .btn ha-icon { --mdc-icon-size: 16px; }
  .round { all: unset; cursor: pointer; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.06); }
  .round ha-icon { --mdc-icon-size: 18px; }
`;

if (!customElements.get("avantium-plan-card")) customElements.define("avantium-plan-card", AvantiumPlanCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "avantium-plan-card")) {
  window.customCards.push({ type: "avantium-plan-card", name: "Avantium · Plan", description: "Plan de la maison : pièces allumées, volets et portes, popup de la pièce.", preview: false, documentationURL: "https://github.com/seubi42/ha-avantium" });
}
