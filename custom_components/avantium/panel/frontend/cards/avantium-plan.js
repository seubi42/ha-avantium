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
 * levels (true), banner (true; "alerts": leaks and openings only), manage (false: admins add and move pots),
 * layer ("vegetaux": the mode Végétaux, pots instead of lights) }; visual
 * editor in avantium-editors.js. The plan itself is kept by Avantium (plan module), never in
 * the card's YAML.
 *
 * `planSvg()` is shared with the panel's editor.
 */
const V = new URL(import.meta.url).search;
const { kelvinToHex } = await import(`../components/theme.js${V}`);
const { roomStore, airBubble, leaksOf } = await import(`./avantium-cards.js${V}`);
const { plantsStore, potSvg, potRadius, openPlantDialog, DIALOG_STYLES, statusOf, needsWater, PLANT_ACCENT, plantColor, STATUS_TEXT } = await import(`./avantium-plants.js${V}`);
const { houseStore } = await import(`./avantium-house.js${V}`);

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

/** The state pill under a room's name, only when out of the ordinary (Naturel in Auto). */
export const roomBadge = (r, data) => {
  const en = r?.engine;
  if (!en) return null;
  if (en.phase === "reveil") return { text: "Réveil", color: "var(--avantium-wake-text, #ffb74d)" };
  if (en.phase === "endormissement") return { text: "Coucher", color: "var(--avantium-bedtime, #64b5f6)" };
  if (en.asleep || en.profile === "sommeil") return { text: "Sommeil", color: "var(--avantium-night, #9fa8da)" };
  if (en.ambiance && en.ambiance !== "naturel") {
    const a = data?.ambiances?.find((x) => x.id === en.ambiance);
    return { text: a?.name || en.ambiance, color: a?.color || "var(--avantium-ambiance, #8b6cff)" };
  }
  if (en.control === "manuel") return { text: "À la main", color: "var(--avantium-manual, #64b5f6)" };
  return null;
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

/** Window left open (contact sensor): a small red icon (mdi:window-open-variant). */
const WINDOW_OPEN_PATH = "M21 20V2H3V20H1V23H23V20M19 4V11H17V4M5 4H7V11H5M5 20V13H7V20M9 20V4H15V20M17 20V13H19V20Z";
const openIcon = (cx, cy, size) => `<g class="win-open" pointer-events="none"><title>Fenêtre ouverte</title><path d="${WINDOW_OPEN_PATH}" transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 24})" fill="var(--avantium-danger, #ef5350)"/></g>`;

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
  const { hass, rooms = {}, data, names = true, levels = true, areaNames = {}, selected = null, editing = false, hilite = null, veg = false, labelMin = 0 } = ctx;
  // Mode Végétaux: the house goes quiet (no light, presence, badges), only the pots have colour.
  const calm = editing || veg;
  const defs = [];
  const outlines = [];
  const lamps = plan.lights || [];
  const roomEls = plan.rooms.map((room) => {
    const r = rooms[room.area_id];
    const glow = !calm && roomGlow(r, data);
    const pts = room.points.map((p) => p.join(",")).join(" ");
    const [cx, cy] = centroid(room.points);
    const label = room.name || areaNames[room.area_id] || r?.name || room.area_id || "Pièce";
    const fill = veg ? COLORS.floorDim : r || editing ? COLORS.floor : COLORS.floorDim;
    // The glow layer of a managed room is always drawn (transparent when off):
    // the card then only changes styles, and the light fades in and out (12A).
    let light = "";
    if (r && !calm) {
      const g = glow || { color: r._lastGlow || COLORS.light, level: 0 };
      const on = glow ? 1 : 0;
      const id = `g_${room.id.replace(/[^\w-]/g, "")}`;
      const reach = Math.max(...room.points.map(([x, y]) => Math.hypot(x - cx, y - cy)));
      const strength = 0.18 + 0.5 * (g.level / 100);
      defs.push(`<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${reach}" gradientUnits="userSpaceOnUse">
        <stop offset="0" style="stop-color:${g.color};stop-opacity:${strength.toFixed(2)}"/><stop offset="1" style="stop-color:${g.color};stop-opacity:${(strength * 0.35).toFixed(2)}"/></radialGradient>`);
      // Lamps drawn in this room: the light comes from them instead of the centre.
      const here = lamps.filter((l) => inside([l.x, l.y], room.points));
      if (!here.length) {
        light = `<polygon class="glow" points="${pts}" fill="url(#${id})" style="opacity:${on}" pointer-events="none"/>`;
      } else {
        const clip = `c_${id}`;
        defs.push(`<clipPath id="${clip}"><polygon points="${pts}"/></clipPath>`);
        light = `<polygon class="glow" points="${pts}" style="fill:${g.color};fill-opacity:${(0.05 + 0.06 * (g.level / 100)).toFixed(3)};opacity:${on}" pointer-events="none"/>`;
        here.forEach((l, i) => {
          const lg = l.entity ? lampGlow(hass?.states?.[l.entity]) : glow;
          const shown = lg || { color: g.color, level: 0 };
          const s = 0.2 + 0.55 * (shown.level / 100);
          const gid = `${id}_l${i}`;
          defs.push(`<radialGradient id="${gid}" cx="${l.x}" cy="${l.y}" r="${reach * 1.15}" gradientUnits="userSpaceOnUse">
            <stop offset="0" style="stop-color:${shown.color};stop-opacity:${s.toFixed(2)}"/><stop offset=".45" style="stop-color:${shown.color};stop-opacity:${(s * 0.35).toFixed(2)}"/><stop offset="1" style="stop-color:${shown.color};stop-opacity:0"/></radialGradient>`);
          light += `<circle class="glow" cx="${l.x}" cy="${l.y}" r="${reach * 1.15}" fill="url(#${gid})" clip-path="url(#${clip})" style="opacity:${lg && glow ? 1 : 0}" pointer-events="none"/>`;
        });
      }
      if (glow) r._lastGlow = glow.color;
    }
    const sel = selected?.kind === "room" && selected.id === room.id;
    // Label size: fits the room's width (small rooms keep a readable name).
    const xs = room.points.map(([x]) => x);
    const roomW = Math.max(...xs) - Math.min(...xs);
    let size = Math.max(8, Math.min(18, plan.width / 70, (roomW * 0.85) / Math.max(4, label.length * 0.72)));
    // 12A: on a small screen, names keep a readable size on screen (labelMin, in
    // plan units); a name that would not fit its room waits for a zoom.
    let showName = names;
    if (labelMin && size < labelMin) {
      if (label.length * 0.72 * labelMin <= roomW * 0.95) size = labelMin;
      else showName = false;
    }
    // Green figure when a presence sensor of the room detects someone (manual presence ignored).
    const detected = !calm && sensorsOf(r).some((id) => hass?.states?.[id]?.state === "on");
    const ps = size * 1.5;
    const person = r && !calm ? `<g class="person" transform="translate(${cx - ps / 2} ${cy - size * 1.15 - ps}) scale(${ps / 24})" style="opacity:${detected ? 1 : 0}" pointer-events="none"><title>Présence détectée</title>
      <circle cx="12" cy="12" r="12" fill="#66bb6a" fill-opacity=".22"/><path fill="#66bb6a" d="M12 4.5a2.6 2.6 0 1 1 0 5.2a2.6 2.6 0 0 1 0-5.2ZM12 11c2.9 0 5.2 1.4 5.2 3.2V17H6.8v-2.8C6.8 12.4 9.1 11 12 11Z"/></g>` : "";
    // Battery glyph after the name, only when a cell or a battery needs a hand.
    const ba = !calm && names ? r?.battery_alert : null;
    let batt = "";
    if (ba) {
      const bs = size * 0.95;
      const bx = cx + (label.length * size * 0.72 + label.length) / 2 + size * 0.35;
      const bc = ba.level === "vide" ? "var(--avantium-battery-empty, #ff6b6b)" : "var(--avantium-battery, #ffb547)";
      batt = `<g class="batt" transform="translate(${bx} ${cy - bs * 0.78})" pointer-events="none"><title>${esc(ba.text)}</title>
        <rect x="0" y="${bs * 0.12}" width="${bs * 0.86}" height="${bs * 0.5}" rx="${bs * 0.1}" style="fill:none;stroke:${bc};stroke-width:${bs * 0.09}"/>
        <rect x="${bs * 0.88}" y="${bs * 0.27}" width="${bs * 0.1}" height="${bs * 0.2}" rx="${bs * 0.03}" style="fill:${bc}"/>
        <rect x="${bs * 0.12}" y="${bs * 0.24}" width="${bs * 0.16}" height="${bs * 0.26}" rx="${bs * 0.04}" style="fill:${bc}"/></g>`;
    }
    // Air quality, discreet: a small pill beside the presence figure (humidity in green while fine).
    const aq = !calm && names && r ? airBubble(hass, r) : null;
    let airPill = "";
    if (aq) {
      const fs = Math.max(size * 0.62, labelMin * 0.85);
      const w = aq.value.length * fs * 0.62 + fs * 1.1;
      const ax = cx + ps * 0.62;
      const ay = cy - size * 1.15 - ps / 2 - fs * 0.85;
      const ac = aq.level === "alert" ? "var(--avantium-air-alert, #ff6b6b)" : aq.level === "warn" ? "var(--avantium-air-warn, #ffb547)" : "var(--avantium-air-ok, #66bb6a)";
      if (ax + w <= Math.max(...xs) - 2) {
        airPill = `<g class="air" pointer-events="none"><title>${esc(aq.title)}</title><rect x="${ax}" y="${ay}" width="${w}" height="${fs * 1.7}" rx="${fs * 0.85}" style="fill:${ac};fill-opacity:.18"/>
          <text x="${ax + w / 2}" y="${ay + fs * 0.85}" dominant-baseline="central" font-size="${fs}" text-anchor="middle" style="fill:${ac}" font-weight="600">${esc(aq.value)}</text></g>`;
      }
    }
    // State pill under the name, only when out of the ordinary (10A).
    const st = !calm && r ? roomBadge(r, data) : null;
    let badge = "";
    if (st && names) {
      const fs = size * 0.72;
      const w = st.text.length * fs * 0.6 + fs * 1.4;
      const by = cy + size * (levels && glow ? 2.2 : 0.9);
      if (w <= roomW * 0.96) {
        badge = `<g class="badge" pointer-events="none"><rect x="${cx - w / 2}" y="${by}" width="${w}" height="${fs * 1.7}" rx="${fs * 0.85}" style="fill:${st.color};fill-opacity:.2"/>
          <text x="${cx}" y="${by + fs * 0.85}" dominant-baseline="central" font-size="${fs}" text-anchor="middle" style="fill:${st.color}" font-weight="600">${esc(st.text)}</text></g>`;
      }
    }
    const alert = !calm && hilite?.rooms?.[room.area_id];
    // Outlines go above the walls (drawn later), or the walls would hide them.
    if (alert) outlines.push(`<polygon class="hilite ${alert}" points="${pts}" fill="none" stroke-width="${WALL + 3}" stroke-linejoin="round" pointer-events="none"/>`);
    return `<g class="room ${r ? "managed" : ""}" data-room="${esc(room.id)}" data-area="${esc(room.area_id)}">
      <polygon class="floor" points="${pts}" fill="${fill}" ${sel ? `stroke="${COLORS.selection}" stroke-width="3" stroke-dasharray="8 6"` : ""}/>${light}
      ${person}${batt}${airPill}${showName ? `<text class="name" x="${cx}" y="${cy}" font-size="${size}" text-anchor="middle" style="fill:${glow ? COLORS.litText : COLORS.text}${veg ? ";opacity:.3" : ""}" letter-spacing="1" pointer-events="none">${esc(label.toUpperCase())}</text>` : ""}
      ${levels && r && !calm ? `<text class="level" x="${cx}" y="${cy + size * 1.4}" font-size="${size * 0.85}" text-anchor="middle" style="fill:${glow ? glow.color : "transparent"};opacity:${glow ? 1 : 0}" pointer-events="none">${glow ? Math.round(glow.level) : 0} %</text>` : ""}
      ${badge}
    </g>`;
  });
  const walls = plan.walls.map((w) => {
    const sel = selected?.kind === "wall" && selected.id === w.id;
    // 13A: in the mode Végétaux the house is really quiet, only the pots have colour.
    return `<line data-wall="${esc(w.id)}" x1="${w.x1}" y1="${w.y1}" x2="${w.x2}" y2="${w.y2}" stroke="${sel ? COLORS.selection : veg ? "#3a3f49" : COLORS.wall}" stroke-width="${WALL}" stroke-linecap="round"/>`;
  });
  const openings = plan.openings.map((o) => {
    const [x1, y1, x2, y2] = openingEnds(o);
    const st = o.entity ? hass?.states?.[o.entity] : null;
    const sel = selected?.kind === "opening" && selected.id === o.id;
    const cut = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${COLORS.floorDim}" stroke-width="${WALL + 1}"/>`;
    const alarm = !calm && o.entity && hilite?.openings?.includes(o.entity)
      ? `<line class="alarm" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--avantium-danger, #ef5350)" stroke-width="${WALL + 8}" stroke-linecap="round" stroke-opacity=".55" pointer-events="none"/>` : "";
    const hit = `${alarm}<line data-opening="${esc(o.id)}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${sel ? "#90caf966" : "transparent"}" stroke-width="${WALL + 12}"/>`;
    if (o.type === "window") {
      const open = !veg && o.entity?.startsWith("cover.") ? coverOpen(st) : null;
      const end = open == null ? 1 : open / 100;
      const mx = x1 + (x2 - x1) * end, my = y1 + (y2 - y1) * end;
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      // Labels go on the room side (towards the centre of the drawing).
      let nx = -uy, ny = ux;
      const xs = plan.walls.flatMap((w) => [w.x1, w.x2]), ys = plan.walls.flatMap((w) => [w.y1, w.y2]);
      const mxc = (Math.min(...xs) + Math.max(...xs)) / 2, myc = (Math.min(...ys) + Math.max(...ys)) / 2;
      if ((mxc - o.x) * nx + (myc - o.y) * ny < 0) { nx = -nx; ny = -ny; }
      if (o.label_flip) { nx = -nx; ny = -ny; }
      const fs = Math.max(11, plan.width / 80);
      // Distance from the wall to the label's edge, not its centre: a label is
      // wider than tall, so a fixed offset looked far on horizontal windows.
      const spot = (halfW, halfH) => {
        const dist = WALL / 2 + 3 + Math.abs(nx) * halfW + Math.abs(ny) * halfH + (Number(o.label_gap) || 0);
        return [o.x + nx * dist, o.y + ny * dist];
      };
      // Window open (contact sensor): a discreet red icon, right after the % when there is one.
      const ws = o.sensor ? hass?.states?.[o.sensor] : null;
      const winOpen = !calm && ws?.state === "on";
      const icon = fs * 1.05;
      if (open == null) {
        // No shutter (or unknown): plain glass.
        const [ix, iy] = spot(icon / 2, icon / 2);
        return `<g class="opening">${cut}<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${winOpen ? "var(--avantium-danger, #ef5350)" : "#6f7f99"}" stroke-width="${WALL - 2}"/>${winOpen ? openIcon(ix, iy, icon) : ""}${hit}</g>`;
      }
      // Closed part: a slatted apron (dark bar crossed by short slats); open part: thick sky blue.
      const slats = [];
      const gap = 7;
      for (let d = len * end + gap / 2; d < len; d += gap) {
        const sx = x1 + ux * d, sy = y1 + uy * d;
        slats.push(`<line x1="${sx - uy * (WALL / 2 + 1)}" y1="${sy + ux * (WALL / 2 + 1)}" x2="${sx + uy * (WALL / 2 + 1)}" y2="${sy - ux * (WALL / 2 + 1)}" stroke="${COLORS.slat}" stroke-width="1.6"/>`);
      }
      const partial = open > 0 && open < 100;
      const txt = `${Math.round(open)} %`;
      const showPct = partial && (!editing || sel);
      const textW = txt.length * fs * 0.6, gapW = fs * 0.3;
      // The % and the icon make one line, centred as a whole on the room side.
      const lineW = (showPct ? textW : 0) + (winOpen ? (showPct ? gapW : 0) + icon : 0);
      const [lx, ly] = spot(lineW / 2, Math.max(fs * 0.42, winOpen ? icon / 2 : 0));
      const left = lx - lineW / 2;
      const label = (showPct ? `<text x="${left + textW / 2}" y="${ly}" dominant-baseline="central" font-size="${fs}" text-anchor="middle" fill="${COLORS.open}" font-weight="600" pointer-events="none">${txt}</text>` : "")
        + (winOpen ? openIcon(left + lineW - icon / 2, ly, icon) : "");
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
      const sx1 = x1 + px, sy1 = y1 + py, sx2 = x2 + px, sy2 = y2 + py;
      const gx1 = x1 + px + ux * o.length * side, gy1 = y1 + py + uy * o.length * side;
      const gx2 = x2 + px + ux * o.length * side, gy2 = y2 + py + uy * o.length * side;
      // Both lines always exist (styles only change): the leaf slides with a transition.
      return `<g class="opening">${cut}
        <line class="door-arc" x1="${gx1}" y1="${gy1}" x2="${gx2}" y2="${gy2}" stroke="${color}" stroke-width="1.2" stroke-dasharray="4 4" style="opacity:${isOpen ? 0 : 1}"/>
        <line class="door-leaf" x1="${sx1}" y1="${sy1}" x2="${sx2}" y2="${sy2}" stroke="${color}" stroke-width="3" stroke-linecap="round" style="transform:translate(${ux * shift}px, ${uy * shift}px)"/>
        ${hit}</g>`;
    }
    const nx = -Math.sin(rad(o.angle)) * o.length * side, ny = Math.cos(rad(o.angle)) * o.length * side;
    const leaf = Math.min(o.length, 120) / o.length; // long doors (garage) keep a short swing
    const lx = x1 + nx * leaf, ly = y1 + ny * leaf;
    if (o.length > 150) {
      return `<g class="opening">${cut}<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2" stroke-dasharray="10 8"/>${hit}</g>`;
    }
    // The leaf is drawn open, then turned about its hinge: flat in the gap
    // when the contact says closed, swung (with a CSS transition) when open.
    // Without a contact the drawing stays open, as on a paper plan.
    const shut = o.entity && !editing ? !isOpen : false;
    const turn = shut ? -90 * side : 0;
    return `<g class="opening">${cut}
      <path class="door-arc" d="M ${lx} ${ly} A ${o.length} ${o.length} 0 0 ${side > 0 ? 0 : 1} ${x2} ${y2}" fill="none" stroke="${color}" stroke-width="1.2" stroke-dasharray="4 4" style="opacity:${shut ? 0 : 1}"/>
      <line class="door-leaf" x1="${x1}" y1="${y1}" x2="${lx}" y2="${ly}" stroke="${color}" stroke-width="${shut ? 3 : 2}" stroke-linecap="round" style="transform-origin:${x1}px ${y1}px;transform:rotate(${turn}deg)"/>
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
    <defs>${defs.join("")}</defs>${roomEls.join("")}${walls.join("")}${openings.join("")}${veg ? "" : lampEls.join("")}<g class="outlines">${outlines.join("")}</g>${ctx.overlay || ""}</svg>`;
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
/** Update `old` in place to look like `neu` (attributes and children, by position):
 * elements that stay keep their CSS transitions, so lights fade instead of jumping. */
const morph = (old, neu) => {
  if (old.nodeType !== neu.nodeType || old.nodeName !== neu.nodeName) {
    old.replaceWith(neu.cloneNode(true));
    return;
  }
  if (old.nodeType === Node.TEXT_NODE) {
    if (old.textContent !== neu.textContent) old.textContent = neu.textContent;
    return;
  }
  if (old.nodeType !== Node.ELEMENT_NODE) return;
  for (const { name } of [...old.attributes]) if (!neu.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of [...neu.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  const a = [...old.childNodes], b = [...neu.childNodes];
  b.forEach((child, i) => (a[i] ? morph(a[i], child) : old.appendChild(child.cloneNode(true))));
  a.slice(b.length).forEach((child) => child.remove());
};
const LONG_PRESS_MS = 500;
const EMPTY_ALERT_MS = 30 * 60_000;
const MAX_ZOOM = 6;

class AvantiumPlanCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._zoom = { k: 1, x: 0, y: 0 }; // zoom factor and offset of the view, in plan units
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    this.shadowRoot.addEventListener("pointerdown", (ev) => this._onDown(ev));
    this.shadowRoot.addEventListener("pointermove", (ev) => this._onMove(ev));
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) this.shadowRoot.addEventListener(type, (ev) => this._onUp(ev));
    this.shadowRoot.addEventListener("contextmenu", (ev) => { if (ev.target.closest?.("svg.plan")) ev.preventDefault(); });
    this.shadowRoot.addEventListener("wheel", (ev) => this._onWheel(ev), { passive: false });
    // A plant sheet opened from the plan asks to move its pot.
    this.shadowRoot.addEventListener("avantium-plant-place", (ev) => { ev.stopPropagation(); this.startPlacing(ev.detail.id); });
    this.shadowRoot.addEventListener("submit", (ev) => this._addSubmit(ev));
  }

  setConfig(config) {
    this._config = { names: true, levels: true, banner: true, ...config };
    this._veg = this._config.layer === "vegetaux";
    this._sig = null;
    this._render();
  }

  static async getConfigElement() {
    await import(`./avantium-editors.js${new URL(import.meta.url).search}`);
    return document.createElement("avantium-plan-card-editor");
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
    if (this._veg) {
      if (!this._plants) {
        this._plants = plantsStore(hass);
        this._plants.subscribe(() => this._render());
      } else this._plants.attach(hass);
    } else if (this._config?.banner !== false) {
      if (!this._house) {
        this._house = houseStore(hass);
        this._house.subscribe(() => this._render());
      } else this._house.attach(hass);
    }
    loadPlan(hass).catch((err) => { this._error = err.message; this._render(); });
    this._render();
    const pop = this.shadowRoot.querySelector("dialog avantium-room-card");
    if (pop) pop.hass = hass;
    const sheet = this.shadowRoot.querySelector("dialog avantium-plant-sheet");
    if (sheet) sheet.hass = hass;
  }

  connectedCallback() {
    // "Empty for 30 min" alerts appear without any state change.
    this._tick ||= setInterval(() => this._render(), 60_000);
    // Pots are sized for the screen: redraw when the card's width changes.
    if (!this._resize) {
      this._resize = new ResizeObserver(() => {
        const w = this.clientWidth;
        if (w === this._lastWidth) return; // names and pots are sized for the screen
        this._lastWidth = w;
        this._sig = null;
        this._render();
      });
      this._resize.observe(this);
    }
  }

  disconnectedCallback() {
    clearInterval(this._tick);
    this._tick = null;
    this._resize?.disconnect();
    this._resize = null;
  }

  /** Re-draw only when something shown changed (hass updates are frequent). */
  _signature() {
    const plan = this._floorPlan();
    if (!plan) return `none|${this._error || ""}`;
    const states = this._hass?.states || {};
    const ents = plan.openings.map((o) => `${o.entity ? `${states[o.entity]?.state}:${states[o.entity]?.attributes?.current_position ?? ""}` : ""}${o.sensor ? `/${states[o.sensor]?.state}` : ""}`).join(",");
    const lamps = (plan.lights || []).map((l) => {
      const st = l.entity ? states[l.entity] : null;
      return st ? `${st.state}:${st.attributes.brightness}:${st.attributes.rgb_color}:${st.attributes.color_temp_kelvin}` : "";
    }).join(",");
    const rooms = (this._store?.data?.rooms || []).map((r) => `${r.area_id}:${sensorsOf(r).map((id) => this._hass?.states?.[id]?.state).join("/")}:${r.engine?.on}:${r.engine?.level}:${r.engine?.kelvin}:${r.engine?.ambiance}:${r.engine?.control}:${r.engine?.phase}:${r.engine?.presence}:${r.battery_alert?.count || 0}${r.battery_alert?.level || ""}:${leaksOf(this._hass, r).length}:${r.air?.summary?.level || ""}${(r.air?.sensors || []).map((x) => this._hass?.states?.[x.entity_id]?.state).join("/")}`).join(",");
    const h = this._house?.data;
    const house = h ? `${h.mode}|${(h.openings || []).map((o) => o.entity_id).join(",")}|${(h.alerts || []).length}` : "";
    const z = this._zoom;
    const veg = this._veg ? `${JSON.stringify((this._plants?.data?.plants || []).map((pl) => [pl.id, pl.name, pl.floor, pl.x, pl.y, pl.status, pl.profile, pl.thresholds, this._hass?.states?.[pl.sensor]?.state]))}|${(this._plants?.data?.candidates || []).length}|${JSON.stringify(this._placing || null)}|${this._plants?.error || ""}` : "";
    return `${veg}|${planState.at}|${this._floor}|${ents}|${lamps}|${rooms}|${house}|${this._focus || ""}|${z.k},${z.x},${z.y}|${Math.floor(Date.now() / 60_000)}|${JSON.stringify(this._config)}`;
  }

  /** The floor shown: the card's own, the tab picked, or the first. */
  _floorPlan() {
    const floors = planState.data?.plan?.floors || [];
    const want = this._config?.floor || this._floor;
    return floors.find((f) => f.id === want) || floors.find((f) => f.name === want) || floors[0] || null;
  }

  /** What the banner counts, and the alerts (11C). */
  _summary(plan) {
    const rooms = (this._store?.data?.rooms || []).filter((r) => r.managed);
    const onPlan = new Set((plan?.rooms || []).map((r) => r.area_id));
    const here = rooms.filter((r) => onPlan.has(r.area_id));
    const lit = here.filter((r) => r.engine?.on);
    const busy = here.filter((r) => r.engine?.presence === true);
    const now = Date.now();
    const empty = lit.filter((r) => r.engine?.presence === false && r.engine?.empty_since && now - new Date(r.engine.empty_since) > EMPTY_ALERT_MS);
    const h = this._house?.data;
    const openings = (h?.openings || []).filter((o) => onPlan.has(o.area_id));
    const alerts = (h?.alerts || []).filter((o) => onPlan.has(o.area_id));
    const leaks = here.filter((r) => leaksOf(this._hass, r).length);
    return { lit, busy, empty, openings, alerts, leaks, away: h && h.mode !== "present" };
  }

  _banner(sum) {
    if (this._config.banner === false) return "";
    // "alerts": the panel already has its house summary (lit, occupied, Tout
    // éteindre): the plan only keeps what needs looking at.
    const alertsOnly = this._config.banner === "alerts";
    if (alertsOnly && !sum.leaks.length && !sum.openings.length) return "";
    const pill = (key, icon, n, one, many, alert) => `<button class="sum ${alert ? alert : ""} ${this._focus === key ? "focus" : ""}" data-act="focus" data-key="${key}" ${n ? "" : "disabled"} title="Entourer les pièces concernées"><ha-icon icon="${icon}"></ha-icon>${n} ${n > 1 ? many : one}</button>`;
    if (alertsOnly) return `<div class="banner">
      ${sum.leaks.length ? pill("leak", "mdi:water-alert", sum.leaks.length, "fuite d'eau", "fuites d'eau", "alarm") : ""}
      ${sum.openings.length ? pill("open", "mdi:window-open-variant", sum.openings.length, "ouverture", "ouvertures", sum.alerts.length ? "alarm" : "") : ""}
    </div>`;
    return `<div class="banner">
      ${pill("lit", "mdi:lightbulb-on-outline", sum.lit.length, "allumée", "allumées", sum.empty.length ? "warn" : "")}
      ${pill("busy", "mdi:account-outline", sum.busy.length, "occupée", "occupées", "")}
      ${sum.leaks.length ? pill("leak", "mdi:water-alert", sum.leaks.length, "fuite d'eau", "fuites d'eau", "alarm") : ""}
      ${sum.openings.length ? pill("open", "mdi:window-open-variant", sum.openings.length, "ouverture", "ouvertures", sum.alerts.length ? "alarm" : "") : ""}
      <span class="grow"></span>
      ${sum.lit.length ? `<button class="all-off" data-act="all-off"><ha-icon icon="mdi:power"></ha-icon>Tout éteindre</button>` : ""}
    </div>`;
  }

  /** Rooms outlined on the plan: the banner pill tapped, and the alerts. */
  _hilite(sum) {
    const rooms = {};
    sum.empty.forEach((r) => { rooms[r.area_id] = "warn"; });
    sum.alerts.forEach((o) => { rooms[o.area_id] = "alarm"; });
    sum.leaks.forEach((r) => { rooms[r.area_id] = "alarm"; }); // a leak always shows
    if (this._focus === "lit") sum.lit.forEach((r) => { rooms[r.area_id] ||= "focus"; });
    if (this._focus === "busy") sum.busy.forEach((r) => { rooms[r.area_id] ||= "focus"; });
    if (this._focus === "open") sum.openings.forEach((o) => { rooms[o.area_id] ||= sum.away ? "alarm" : "focus"; });
    return { rooms, openings: sum.alerts.map((o) => o.entity_id) };
  }

  _viewBox(plan) {
    const [x0, y0, w, h] = planBox(plan);
    const z = this._zoom;
    const vw = w / z.k, vh = h / z.k;
    // Keep the view inside the drawing.
    z.x = Math.max(0, Math.min(w - vw, z.x));
    z.y = Math.max(0, Math.min(h - vh, z.y));
    return [x0 + z.x, y0 + z.y, vw, vh];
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
    const drawn = plan && (plan.rooms.length || plan.walls.length);
    const sum = drawn && !this._veg ? this._summary(plan) : null;
    let body;
    if (!plan) body = `<div class="msg">${esc(this._error || "Chargement du plan…")}</div>`;
    else if (!drawn) body = `<div class="msg">Aucun plan pour l'instant. Dessinez-le dans le panneau Avantium, onglet Plan.</div>`;
    else if (this._veg) {
      // Pots stay readable on a phone: at least ~13 px on screen.
      const vb = this._viewBox(plan);
      const shown = (this._root?.querySelector(".wrap")?.clientWidth || 700) - 24;
      const r = Math.min(Math.max(potRadius(plan), 13 / (shown / vb[2])), potRadius(plan) * 2.2);
      const pots = this._floorPlants(plan).map((pl) => potSvg(pl, this._hass, r, { names: this._config.names !== false, manage: this._manage() })).join("");
      body = planSvg({ ...plan }, { hass: this._hass, rooms, data: this._store?.data, names: this._config.names !== false, areaNames, veg: true, labelMin: 11 / (shown / vb[2]), overlay: `<g class="pots">${pots}</g>` })
        .replace(/viewBox="[^"]*"/, `viewBox="${this._viewBox(plan).join(" ")}"`);
    } else {
      // 12A: names at least ~12 px on screen, whatever the scale of the plan.
      const vb = this._viewBox(plan);
      const shown = (this._root?.querySelector(".wrap")?.clientWidth || 700) - 24;
      body = planSvg({ ...plan }, { hass: this._hass, rooms, data: this._store?.data, names: this._config.names !== false, levels: this._config.levels !== false, areaNames, hilite: this._hilite(sum), labelMin: 12 / (shown / vb[2]) })
        .replace(/viewBox="[^"]*"/, `viewBox="${this._viewBox(plan).join(" ")}"`);
    }
    // The card is redrawn inside its own root, never the popup: moving an open
    // modal dialog in the DOM closes it (it would fall back under the plan).
    if (this._drag?.moved) return; // a pot follows the finger: no redraw under it
    if (!this._root) {
      this.shadowRoot.innerHTML = `<style>${STYLES}${DIALOG_STYLES}</style><div class="root"><ha-card><div class="top"></div><div class="wrap"></div></ha-card></div>`;
      this._root = this.shadowRoot.querySelector(".root");
    }
    const top = this._root.querySelector(".top");
    top.innerHTML = `${this._config.title || tabs ? `<div class="head">${this._config.title ? `<div class="title">${esc(this._config.title)}</div>` : ""}${tabs}</div>` : ""}${sum ? this._banner(sum) : ""}${this._veg && drawn ? this._vegBanner(plan) : ""}`;
    const wrap = this._root.querySelector(".wrap");
    wrap.classList.toggle("veg", !!this._veg);
    wrap.classList.toggle("placing", !!this._placing);
    const zoomed = this._zoom.k > 1.01;
    wrap.classList.toggle("zoomed", zoomed);
    const reset = zoomed ? `<button class="recentre" data-act="recentre" aria-label="Recadrer le plan"><ha-icon icon="mdi:fit-to-screen-outline"></ha-icon></button>` : "";
    const svg = wrap.querySelector("svg.plan");
    const tpl = document.createElement("template");
    tpl.innerHTML = body;
    const neu = tpl.content.querySelector("svg.plan");
    if (svg && neu && this._drawnFloor === plan?.id) morph(svg, neu);
    else wrap.innerHTML = body;
    this._drawnFloor = plan?.id;
    wrap.querySelector(".recentre")?.remove();
    if (reset) wrap.insertAdjacentHTML("beforeend", reset);
  }

  // ------------------------------------------------- tap, long press (9A)
  _roomAt(ev) {
    const g = ev.target.closest?.(".room.managed[data-area]");
    return g?.dataset.area || null;
  }

  _onDown(ev) {
    if (ev.button > 0) return;
    const wrap = this._root?.querySelector(".wrap");
    if (!wrap || !ev.target.closest?.("svg.plan")) return;
    this._pointers ||= new Map();
    this._pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this._pointers.size === 2) {
      // Pinch: no long press.
      this._cancelPress();
      const [a, b] = [...this._pointers.values()];
      this._pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), k: this._zoom.k, x: this._zoom.x, y: this._zoom.y, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      return;
    }
    const pot = this._veg && this._manage() ? ev.target.closest?.(".pot[data-plant]") : null;
    if (pot) {
      // Drag a pot to move it (admins, in the panel).
      this._drag = { id: pot.dataset.plant, el: pot, x: ev.clientX, y: ev.clientY, moved: false, pt: null };
      return;
    }
    this._pan = this._zoom.k > 1.01 ? { x: ev.clientX, y: ev.clientY, zx: this._zoom.x, zy: this._zoom.y, moved: false } : null;
    if (this._veg) return; // no long press on rooms in the mode Végétaux
    const area = this._roomAt(ev);
    if (!area) return;
    this._press = { area, x: ev.clientX, y: ev.clientY, done: false };
    const rect = wrap.getBoundingClientRect();
    const ring = document.createElement("div");
    ring.className = "ring";
    ring.style.left = `${ev.clientX - rect.left}px`;
    ring.style.top = `${ev.clientY - rect.top}px`;
    ring.innerHTML = `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="20"/></svg>`;
    wrap.appendChild(ring);
    this._press.ring = ring;
    requestAnimationFrame(() => ring.classList.add("run"));
    this._press.timer = setTimeout(() => this._longPress(), LONG_PRESS_MS);
  }

  _onMove(ev) {
    if (!this._pointers?.has(ev.pointerId)) return;
    this._pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this._press && Math.hypot(ev.clientX - this._press.x, ev.clientY - this._press.y) > 10) this._cancelPress();
    if (this._drag) {
      if (!this._drag.moved && Math.hypot(ev.clientX - this._drag.x, ev.clientY - this._drag.y) < 6) return;
      this._drag.moved = true;
      const [x, y] = this._planPoint(ev);
      this._drag.pt = [x, y];
      this._drag.el.setAttribute("transform", `translate(${x} ${y})`);
      this._drag.el.classList.add("dragging");
      return;
    }
    const plan = this._floorPlan();
    if (!plan) return;
    const svg = this._root.querySelector("svg.plan");
    const rect = svg.getBoundingClientRect();
    const [, , w] = planBox(plan);
    if (this._pinch && this._pointers.size === 2) {
      const [a, b] = [...this._pointers.values()];
      const k = Math.max(1, Math.min(MAX_ZOOM, this._pinch.k * (Math.hypot(a.x - b.x, a.y - b.y) / (this._pinch.dist || 1))));
      this._zoomAt(k, this._pinch.cx, this._pinch.cy, rect, w, this._pinch);
      return;
    }
    if (this._pan) {
      const unit = w / this._zoom.k / rect.width;
      const dx = ev.clientX - this._pan.x, dy = ev.clientY - this._pan.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) this._pan.moved = true;
      this._zoom.x = this._pan.zx - dx * unit;
      this._zoom.y = this._pan.zy - dy * unit;
      this._render();
    }
  }

  _onUp(ev) {
    this._pointers?.delete(ev.pointerId);
    if (this._drag && ev.type !== "pointerleave") {
      const drag = this._drag;
      this._drag = null;
      if (drag.moved && drag.pt) {
        this._skipClick = true;
        const plan = this._floorPlan();
        this._plants.act({ action: "update_plant", id: drag.id, changes: { floor: plan?.id, x: drag.pt[0], y: drag.pt[1] } })
          .catch((err) => { this._error = err.message; this._sig = null; this._render(); });
      }
    }
    if ((this._pointers?.size || 0) < 2) this._pinch = null;
    if (this._pan?.moved) this._skipClick = true;
    if (!this._pointers?.size) this._pan = null;
    if (this._press && !this._press.done) this._cancelPress();
  }

  _cancelPress() {
    if (!this._press) return;
    clearTimeout(this._press.timer);
    this._press.ring?.remove();
    this._press = null;
  }

  async _longPress() {
    const press = this._press;
    if (!press) return;
    press.done = true;
    press.ring?.classList.add("done");
    setTimeout(() => press.ring?.remove(), 350);
    this._press = null;
    this._skipClick = true;
    navigator.vibrate?.(25);
    const r = this._store?.room(press.area);
    if (!r?.engine) return;
    try {
      await this._store.act({ action: "power", area_id: press.area, on: !r.engine.on });
    } catch (err) {
      this._error = err.message;
    }
  }

  // ------------------------------------------------------- zoom (13A)
  _zoomAt(k, clientX, clientY, rect, w, base = null) {
    const from = base || { k: this._zoom.k, x: this._zoom.x, y: this._zoom.y };
    const unitFrom = w / from.k / rect.width;
    const px = from.x + (clientX - rect.left) * unitFrom; // plan point under the fingers
    const py = from.y + (clientY - rect.top) * unitFrom;
    const unitTo = w / k / rect.width;
    this._zoom = { k, x: px - (clientX - rect.left) * unitTo, y: py - (clientY - rect.top) * unitTo };
    this._render();
  }

  _onWheel(ev) {
    if (!ev.ctrlKey || !ev.target.closest?.("svg.plan")) return; // trackpad pinch / Ctrl + wheel
    ev.preventDefault();
    const plan = this._floorPlan();
    if (!plan) return;
    const rect = this._root.querySelector("svg.plan").getBoundingClientRect();
    const k = Math.max(1, Math.min(MAX_ZOOM, this._zoom.k * Math.exp(-ev.deltaY / 200)));
    this._zoomAt(k, ev.clientX, ev.clientY, rect, planBox(plan)[2]);
  }

  _onDouble(ev) {
    const plan = this._floorPlan();
    if (!plan) return;
    const rect = this._root.querySelector("svg.plan").getBoundingClientRect();
    const k = this._zoom.k >= MAX_ZOOM / 2 ? 1 : Math.min(MAX_ZOOM, this._zoom.k * 2);
    this._zoomAt(k, ev.clientX, ev.clientY, rect, planBox(plan)[2]);
  }

  _onClick(ev) {
    const act = ev.target.closest("[data-act]");
    if (act) {
      const dlg = this.shadowRoot.querySelector("dialog");
      if (act.dataset.act === "close") dlg?.close();
      if (act.dataset.act === "floor") { this._floor = act.dataset.floor; this._zoom = { k: 1, x: 0, y: 0 }; this._render(); }
      if (act.dataset.act === "recentre") { this._zoom = { k: 1, x: 0, y: 0 }; this._render(); }
      if (act.dataset.act === "focus") { this._focus = this._focus === act.dataset.key ? null : act.dataset.key; this._render(); }
      if (act.dataset.act === "veg-add") this.startPlacing(null);
      if (act.dataset.act === "veg-place") this.startPlacing(act.dataset.id);
      if (act.dataset.act === "veg-cancel") { this._placing = null; this._render(); }
      if (act.dataset.act === "add-cancel") dlg?.close();
      if (act.dataset.act === "add-sensor") this._pickSensor(act);
      if (act.dataset.act === "add-profile") this._pickProfile(act);
      if (act.dataset.act === "all-off") {
        this._house?.act({ action: "all_off" }).catch((err) => { this._error = err.message; });
      }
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
    if (this._skipClick) {
      // The click that ends a long press or a drag does not open the popup.
      this._skipClick = false;
      return;
    }
    if (!ev.target.closest?.("svg.plan")) return;
    if (this._veg && this._placing) {
      this._place(this._planPoint(ev));
      return;
    }
    const pot = this._veg ? ev.target.closest(".pot[data-plant]") : null;
    if (pot) {
      openPlantDialog(this.shadowRoot, this._hass, pot.dataset.plant, { place: this._manage() });
      return;
    }
    // A second tap soon after the first zooms in (13A); a single tap opens the room.
    if (this._tapTimer) {
      clearTimeout(this._tapTimer);
      this._tapTimer = null;
      this._onDouble(ev);
      return;
    }
    const area = this._veg ? null : ev.target.closest("[data-area]")?.dataset.area;
    this._tapTimer = setTimeout(() => {
      this._tapTimer = null;
      if (area) this._openRoom(area);
    }, 260);
  }

  // ------------------------------------------------- mode Végétaux
  /** Admins move and add pots: only in the panel (config `manage`), never on a dashboard. */
  _manage() {
    return !!(this._config?.manage && this._hass?.user?.is_admin);
  }

  _floorPlants(plan) {
    return (this._plants?.data?.plants || []).filter((pl) => pl.x != null && pl.floor === plan?.id);
  }

  /** Point of the plan under the pointer, in plan units. */
  _planPoint(ev) {
    const svg = this._root.querySelector("svg.plan");
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return [Math.round(p.x), Math.round(p.y)];
  }

  /** Next tap on the plan places this plant (null: a new plant). */
  startPlacing(id) {
    if (!this._manage()) return;
    this.shadowRoot.querySelector("dialog")?.close();
    this._placing = { id };
    this._sig = null;
    this._render();
    this._root?.querySelector(".hint")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  async _place([x, y]) {
    const placing = this._placing;
    this._placing = null;
    const plan = this._floorPlan();
    if (placing.id) {
      try {
        await this._plants.act({ action: "update_plant", id: placing.id, changes: { floor: plan?.id, x, y } });
      } catch (err) {
        this._error = err.message;
      }
      this._sig = null;
      this._render();
      return;
    }
    this._render();
    this._openAdd(plan?.id, x, y);
  }

  _vegBanner(plan) {
    const d = this._plants?.data;
    if (!d) return `<div class="banner"><span class="sum">${esc(this._plants?.error || "Chargement des plantes…")}</span></div>`;
    const plants = d.plants || [];
    const live = plants.map((pl) => statusOf(this._hass, pl));
    const thirsty = live.filter(needsWater).length;
    const dry = live.filter((s) => s === "dry").length;
    const wet = live.filter((s) => s === "wet").length;
    const manage = this._manage();
    const floorIds = new Set((planState.data?.plan?.floors || []).map((f) => f.id));
    const unplaced = plants.filter((pl) => pl.x == null || !floorIds.has(pl.floor));
    const chip = (cls, icon, text) => `<span class="sum vchip ${cls}"><ha-icon icon="${icon}"></ha-icon>${text}</span>`;
    let chips = "";
    if (!plants.length) chips = `<span class="vtext">${manage ? "Aucune plante pour l'instant : ajoutez la première." : "Aucune plante pour l'instant."}</span>`;
    else {
      if (thirsty) chips += chip(dry ? "dry" : "thirst", "mdi:water-alert-outline", `${thirsty} ${thirsty > 1 ? "ont" : "a"} soif`);
      if (wet) chips += chip("wet", "mdi:water", `${wet} trop d'eau`);
      if (!thirsty && !wet) chips += chip("ok", "mdi:check", plants.length > 1 ? "Toutes vont bien" : "Elle va bien");
    }
    const news = manage ? (d.candidates || []).length : 0;
    const placing = this._placing;
    const name = placing?.id ? plants.find((pl) => pl.id === placing.id)?.name : null;
    return `<div class="banner">${chips}${news ? `<button class="sum vchip new" data-act="veg-add" title="Des capteurs de sol ne sont dans aucun pot"><ha-icon icon="mdi:magnify"></ha-icon>${news} capteur${news > 1 ? "s" : ""} à placer</button>` : ""}
      <span class="grow"></span>${manage && !placing ? `<button class="all-off add" data-act="veg-add"><ha-icon icon="mdi:plus"></ha-icon>Ajouter une plante</button>` : ""}</div>
      ${placing ? `<div class="hint"><ha-icon icon="mdi:gesture-tap"></ha-icon><span>Touchez le plan à l'endroit ${name ? `du pot « ${esc(name)} »` : "du nouveau pot"}.</span><button class="sum" data-act="veg-cancel">Annuler</button></div>` : ""}
      ${manage && !placing && unplaced.length ? `<div class="banner unplaced"><span class="vtext">À placer :</span>${unplaced.map((pl) => `<button class="sum vchip" data-act="veg-place" data-id="${esc(pl.id)}"><ha-icon icon="mdi:map-marker-plus-outline"></ha-icon>${esc(pl.name)}</button>`).join("")}</div>` : ""}`;
  }

  /** The new plant's dialog: which sensor, its name, its kind (5C, 7C). */
  _openAdd(floor, x, y) {
    const d = this._plants?.data;
    if (!d) return;
    this.shadowRoot.querySelector("dialog")?.remove();
    const cands = d.candidates || [];
    this._add = { floor, x, y, sensor: cands[0]?.entity_id || "", profile: "verte" };
    const dlg = document.createElement("dialog");
    dlg.className = "plant-dlg";
    dlg.innerHTML = `<form class="plant-pop add" method="dialog">
      <div class="add-head"><span class="lf"><ha-icon icon="mdi:sprout"></ha-icon></span><b>Nouvelle plante</b></div>
      <div class="add-sec"><span class="lbl">Son capteur d'humidité du sol</span>
        <div class="cands">${cands.map((c, i) => `<button type="button" class="cand ${i ? "" : "on"}" data-act="add-sensor" data-id="${esc(c.entity_id)}" data-name="${esc(c.name)}"><span class="chk"><ha-icon icon="mdi:check"></ha-icon></span><span class="ct"><b>${esc(c.name)}</b><small>${esc(c.area_name || "Sans pièce")} · ${esc(this._hass.states[c.entity_id]?.state ?? "–")} %</small></span></button>`).join("")}
          <button type="button" class="cand ${cands.length ? "" : "on"}" data-act="add-sensor" data-id="" data-name=""><span class="chk"><ha-icon icon="mdi:check"></ha-icon></span><span class="ct"><b>Pas de capteur pour l'instant</b><small>À choisir plus tard dans ses réglages</small></span></button></div>
        ${cands.length ? "" : `<span class="note">Aucun capteur libre : appairez un capteur d'humidité du sol (Zigbee2MQTT, ZHA…), il apparaîtra ici.</span>`}</div>
      <label class="add-sec"><span class="lbl">Son nom</span><input type="text" name="name" maxlength="40" placeholder="${esc(cands[0] ? `Ex. Monstera (sinon « ${cands[0].name} »)` : "Ex. Monstera, ficus du salon…")}" autocomplete="off"></label>
      <div class="add-sec"><span class="lbl">Genre de plante</span>
        <div class="profs">${Object.entries(d.profiles).map(([id, pr]) => `<button type="button" class="prof ${id === "verte" ? "on" : ""}" data-act="add-profile" data-id="${esc(id)}"><ha-icon icon="${esc(pr.icon)}"></ha-icon><span>${esc(pr.name)}<small>${esc(pr.hint || "")}</small></span></button>`).join("")}</div></div>
      <div class="add-foot"><button type="button" class="sum" data-act="add-cancel">Annuler</button><span class="grow"></span><button type="submit" class="all-off add"><ha-icon icon="mdi:check"></ha-icon>Ajouter</button></div>
      <div class="add-err"></div></form>`;
    dlg.addEventListener("click", (ev) => { if (ev.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => dlg.remove());
    this.shadowRoot.appendChild(dlg);
    dlg.showModal();
  }

  _pickSensor(btn) {
    const form = btn.closest("form");
    form.querySelectorAll(".cand").forEach((b) => b.classList.toggle("on", b === btn));
    // Left empty, the plant takes the sensor's name.
    form.querySelector("input[name=name]").placeholder = btn.dataset.name ? `Ex. Monstera (sinon « ${btn.dataset.name} »)` : "Ex. Monstera, ficus du salon…";
    this._add.sensor = btn.dataset.id;
  }

  _pickProfile(btn) {
    btn.closest("form").querySelectorAll(".prof").forEach((b) => b.classList.toggle("on", b === btn));
    this._add.profile = btn.dataset.id;
  }

  async _addSubmit(ev) {
    const form = ev.target.closest("form.add");
    if (!form) return;
    ev.preventDefault();
    const a = this._add;
    try {
      await this._plants.act({ action: "add_plant", sensor: a.sensor || null, name: form.querySelector("input[name=name]").value.trim(), profile: a.profile, floor: a.floor, x: a.x, y: a.y });
      form.closest("dialog").close();
    } catch (err) {
      form.querySelector(".add-err").textContent = err.message || String(err);
    }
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
      <div class="pop-body">${r?.managed ? "" : `<div class="msg">Cette pièce n'est pas gérée par Avantium.</div>`}</div>
      ${r?.managed ? `<div class="pop-tip">Astuce : un appui long sur une pièce du plan l'allume ou l'éteint.</div>` : ""}</div>`;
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
  .wrap { padding: 12px; position: relative; touch-action: pan-x pan-y; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
  .wrap.zoomed { touch-action: none; }
  svg.plan { width: 100%; height: auto; max-height: var(--avantium-plan-max-height, none); display: block; font-family: var(--paper-font-body1_-_font-family, inherit); }
  .room.managed { cursor: pointer; }
  .room.managed:hover polygon.floor { fill: #252a34; }
  /* 12A: the light follows the lamps' own fade (about 1 s); presence fades in. */
  .glow, .person, .level { transition: opacity 1s ease, fill 1s ease, fill-opacity 1s ease; }
  stop { transition: stop-color 1s ease, stop-opacity 1s ease; }
  .name { transition: fill 1s ease; }
  .door-leaf { transform-box: view-box; transition: transform .7s cubic-bezier(.3,.7,.3,1), stroke .4s, stroke-width .4s; }
  .door-arc { transition: opacity .5s ease, stroke .4s; }
  .badge, .batt, .air { animation: av-in .4s ease; }
  .hilite { stroke-opacity: .85; }
  .hilite.warn { stroke: var(--avantium-warning, #ffb74d); }
  .hilite.alarm { stroke: var(--avantium-danger, #ef5350); }
  .hilite.focus { stroke: var(--avantium-selection, #90caf9); stroke-dasharray: 10 6; }
  .alarm { animation: av-blink 1.6s ease-in-out infinite; }
  @keyframes av-in { from { opacity: 0; } to { opacity: 1; } }
  @keyframes av-blink { 50% { stroke-opacity: .15; } }
  @media (prefers-reduced-motion: reduce) { .glow, .person, .level, stop, .name, .door-leaf, .door-arc { transition: none; } .alarm, .badge, .batt, .air, .pot, .pot .halo { animation: none; } }
  /* 11C: the banner above the plan. */
  .banner { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 12px 14px 0; }
  .banner .grow { flex: 1; }
  .sum, .all-off { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: 16px; font-size: 13px; background: rgba(255,255,255,.06); color: var(--primary-text-color); --mdc-icon-size: 17px; transition: background .2s, color .2s; }
  .sum[disabled] { opacity: .45; cursor: default; }
  .sum.focus { background: color-mix(in srgb, var(--avantium-selection, #90caf9) 18%, transparent); color: var(--avantium-selection, #90caf9); }
  .sum.warn { background: color-mix(in srgb, var(--avantium-warning, #ffb74d) 18%, transparent); color: var(--avantium-warning-text, #ffcc80); }
  .sum.alarm { background: color-mix(in srgb, var(--avantium-danger, #ef5350) 20%, transparent); color: var(--avantium-danger-text, #ef9a9a); }
  .all-off { background: color-mix(in srgb, var(--avantium-accent, #ffb74d) 16%, transparent); color: var(--avantium-accent, #ffb74d); font-weight: 600; }
  .sum:focus-visible, .all-off:focus-visible { outline: 2px solid var(--avantium-selection, #90caf9); }
  /* 9A: the ring that fills under the finger. */
  .ring { position: absolute; width: 56px; height: 56px; margin: -28px 0 0 -28px; pointer-events: none; }
  .ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
  .ring circle { fill: rgba(255,255,255,.08); stroke: var(--avantium-accent, #ffb74d); stroke-width: 4; stroke-linecap: round; stroke-dasharray: 126; stroke-dashoffset: 126; }
  .ring.run circle { transition: stroke-dashoffset ${LONG_PRESS_MS}ms linear; stroke-dashoffset: 0; }
  .ring.done { transform: scale(1.25); opacity: 0; transition: transform .3s, opacity .3s; }
  /* 13A: back to the whole plan. */
  .recentre { all: unset; cursor: pointer; position: absolute; right: 18px; bottom: 18px; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: rgba(20,22,28,.8); color: #fff; --mdc-icon-size: 20px; }
  /* Mode Végétaux */
  .veg .room.managed { cursor: default; }
  .veg .room.managed:hover polygon.floor { fill: ${COLORS.floorDim}; }
  .veg.placing svg.plan { cursor: crosshair; }
  .pot { cursor: pointer; animation: av-in .4s ease; }
  .pot.movable { cursor: grab; }
  .pot.dragging { cursor: grabbing; opacity: .85; }
  .pot.thirsty .halo { animation: av-pulse 2.4s ease-in-out infinite; transform-box: fill-box; transform-origin: center; }
  @keyframes av-pulse { 50% { fill-opacity: .32; } }
  .vchip.ok { background: color-mix(in srgb, var(--avantium-plant-ok, #7bd88f) 16%, transparent); color: ${plantColor("ok")}; }
  .vchip.thirst { background: color-mix(in srgb, var(--avantium-plant-thirst, #ffb547) 18%, transparent); color: ${plantColor("thirst")}; }
  .vchip.dry { background: color-mix(in srgb, var(--avantium-plant-dry, #ef5350) 20%, transparent); color: var(--avantium-danger-text, #ef9a9a); }
  .vchip.wet { background: color-mix(in srgb, var(--avantium-plant-wet, #4fc3f7) 16%, transparent); color: ${plantColor("wet")}; }
  .vchip.new { cursor: pointer; }
  .vtext { font-size: 13px; color: var(--secondary-text-color); }
  .banner.unplaced { padding-top: 8px; }
  .all-off.add { background: ${PLANT_ACCENT}; color: #08150c; }
  .hint { display: flex; align-items: center; gap: 10px; margin: 10px 14px 0; padding: 10px 12px; border-radius: 16px; background: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 12%, transparent); font-size: 13px; --mdc-icon-size: 20px; }
  .hint ha-icon { color: ${PLANT_ACCENT}; }
  .hint span { flex: 1; }
  form.add { display: flex; flex-direction: column; gap: 16px; }
  .add-head { display: flex; align-items: center; gap: 10px; }
  .add-head b { font-size: 18px; font-weight: 600; }
  .lf { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 18%, transparent); color: ${PLANT_ACCENT}; --mdc-icon-size: 20px; }
  .add-sec { display: flex; flex-direction: column; gap: 8px; }
  .lbl { font-size: 12.5px; color: var(--secondary-text-color); }
  .note { font-size: 12px; color: var(--secondary-text-color); }
  .cands, .profs { display: flex; flex-direction: column; gap: 6px; }
  .profs { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); }
  .cand, .prof { all: unset; cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; background: rgba(255,255,255,.05); font-size: 13px; line-height: 1.25; --mdc-icon-size: 18px; }
  .cand small, .prof small { display: block; font-size: 11px; color: var(--secondary-text-color); }
  .cand .ct { flex: 1; }
  .chk { flex: none; width: 22px; height: 22px; border-radius: 7px; background: rgba(255,255,255,.12); display: grid; place-items: center; color: transparent; --mdc-icon-size: 15px; }
  .cand.on .chk { background: ${PLANT_ACCENT}; color: #08150c; }
  .cand.on, .prof.on { box-shadow: inset 0 0 0 2px ${PLANT_ACCENT}; background: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 10%, transparent); }
  .prof ha-icon { color: ${PLANT_ACCENT}; --mdc-icon-size: 20px; }
  .cand:focus-visible, .prof:focus-visible { outline: 2px solid ${PLANT_ACCENT}; outline-offset: 2px; }
  form.add input[type=text] { font: inherit; font-size: 16px; color: var(--primary-text-color); background: rgba(255,255,255,.06); border: none; border-radius: 12px; padding: 10px 12px; min-height: 44px; box-sizing: border-box; }
  .add-foot { display: flex; align-items: center; gap: 8px; }
  .add-err { color: var(--avantium-danger-text, #ef9a9a); font-size: 13px; min-height: 1em; }
  .pop-tip { padding: 10px 8px 2px; font-size: 12px; color: var(--secondary-text-color); }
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
