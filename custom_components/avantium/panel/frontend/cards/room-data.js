/** Room cards: shared store of the rooms module and helpers (air, batteries, leaks…). */
const V = new URL(import.meta.url).search;
const { kelvinToHex, kelvinGradient, morph } = await import(`../components/theme.js${V}`);
const { esc, ModuleStore, sharedStore } = await import(`../components/shared.js${V}`);

export const BLOCKS = ["power", "ambiance", "dimmer", "presence", "lights", "covers"];
export const BLOCK_NAMES = { room: "Pièce", power: "Marche", ambiance: "Ambiance", dimmer: "Variateur", presence: "Présence", lights: "Lampes", covers: "Volets", air: "Qualité de l'air" };
export const DEFAULT_ICONS = { room: "mdi:home-lightbulb-outline", power: "mdi:power", ambiance: "mdi:palette-outline", dimmer: "mdi:knob", presence: "mdi:motion-sensor", lights: "mdi:lightbulb-group-outline" };
export const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "");
/** "12 min", "2 h 05", "à l'instant": time elapsed since or left until an ISO date. */
export const span = (ms) => {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return "moins d'une minute";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, "0")}` : ""}`;
};
/** Card look: the user's own style, else the house style (Général › Apparence), unless the card is "Sur mesure". */
export const APPEARANCE = {
  forme: [["pilule", "Pilule", "Tout en arrondi, l'esprit Bubble Card"], ["doux", "Doux", "Coins arrondis à 16 px"], ["net", "Net", "Coins à 8 px, plus technique"]],
  fond: [["plein", "Plein", "La surface des cartes du thème Home Assistant"], ["verre", "Verre", "Translucide : l'image de fond du tableau transparaît"], ["teinte", "Teinté", "Toute la carte prend la couleur de la lumière"]],
  accent: [["lumiere", "Lumière réelle", "La couleur envoyée aux lampes"], ["ambiance", "Ambiance", "La couleur de l'ambiance choisie"], ["fixe", "Fixe", "Une couleur choisie"]],
  densite: [["confort", "Confort", "56 px, la taille par défaut"], ["compact", "Compact", "44 px, plus de cartes à l'écran"], ["mural", "Mural", "72 px, pour une tablette au mur"]],
  boutons: [["capsule", "Capsule", "Monter, arrêter, descendre réunis dans une seule capsule"], ["ronds", "Ronds", "Trois boutons ronds séparés"]],
  volets: [["auto", "Auto", "Une seule carte groupée dès 2 volets ou moustiquaires dans la pièce"], ["groupes", "Groupés", "Toujours une seule carte, une ligne par appareil"], ["separes", "Séparés", "Une carte par volet, les moustiquaires à part"]],
};
/** Icon and name of each appearance setting (Général › Apparence and the card editor). */
export const LOOK_LABELS = { forme: ["mdi:shape-outline", "Forme"], fond: ["mdi:layers-outline", "Fond"], accent: ["mdi:palette-outline", "Couleur d'accent"], densite: ["mdi:arrow-expand-vertical", "Densité"], boutons: ["mdi:gesture-tap-button", "Boutons des volets"], volets: ["mdi:view-agenda-outline", "Volets d'une pièce"] };
export const LOOK_DEFAULTS = { forme: "pilule", fond: "plein", accent: "lumiere", densite: "confort", couleur: "#ffb547", boutons: "capsule", volets: "auto" };
export const lookOf = (config, data) => {
  const house = { ...LOOK_DEFAULTS, ...(data?.appearance || {}) }; // already the user's own style if they chose one
  if (config?.apparence !== "sur_mesure") return house;
  const own = {};
  for (const k of Object.keys(LOOK_DEFAULTS)) if (config[k]) own[k] = config[k];
  return { ...house, ...own };
};
export const SUB_BUTTONS = [["presence", "Présence"], ["covers", "Volets"], ["ambiance", "Ambiance"], ["auto", "Auto"], ["sleep", "Sommeil"], ["lamps", "Lampes"]];
export const SUB_DEFAULT = ["presence", "covers", "ambiance"];

// ------------------------------------------------------------------ store
/** One store per HA connection, shared by the panel and every card. */
export class RoomStore extends ModuleStore {
  /** Without server push: reload when an Avantium room entity changes (engine decisions). */
  signature(hass) {
    const ids = this.data.rooms.flatMap((r) => r.engine_entities || []);
    return ids.map((id) => { const s = hass.states[id]; return s ? `${s.state}|${s.attributes.brightness}|${s.attributes.current_option ?? ""}` : ""; }).join(";");
  }

  room(area) {
    const r = this.data?.rooms.find((x) => x.area_id === area || x.name.toLowerCase() === String(area).toLowerCase());
    return r ? this.live(r) : r;
  }

  /** The room with its on/off and level read from its HA light (light.<pièce>_eclairage).
   *  HA pushes that state at once, the snapshot only follows the "changed" push:
   *  reading it here makes the cards move as fast as HA's own more-info. */
  live(r) {
    const id = r.engine && r.engine_entities?.find((x) => x.startsWith("light."));
    const st = id && this.hass?.states?.[id];
    if (!st || (st.state !== "on" && st.state !== "off")) return r;
    const on = st.state === "on";
    const level = on && st.attributes.brightness != null ? Math.round((st.attributes.brightness * 100) / 255) : r.engine.level;
    if (on === !!r.engine.on && level === r.engine.level) return r;
    this._live ||= new WeakMap();
    const key = `${on}|${level}`;
    const hit = this._live.get(r);
    if (hit?.key === key) return hit.room;
    const room = { ...r, engine: { ...r.engine, on, level } };
    this._live.set(r, { key, room });
    return room;
  }
}

export const roomStore = (hass) => {
  const store = sharedStore(hass, "rooms", RoomStore);
  store.hass = hass;
  return store;
};

// ---------------------------------------------------------------- helpers
/** Water leak detectors of a room that say wet right now (live states). */
export const leaksOf = (hass, r) => (r?.leaks || []).filter((l) => (hass?.states?.[l.entity_id]?.state ?? (l.wet ? "on" : "off")) === "on");
export const LEAK_ICON = "mdi:water-alert";

/** Window contacts of a room open right now (live states); `cover` = its shutter when set on the plan. */
export const openWindows = (hass, r) => (r?.windows || []).filter((w) => (hass?.states?.[w.entity_id]?.state ?? (w.open ? "on" : "off")) === "on");
export const WINDOW_OPEN_ICON = "mdi:window-open-variant";

/** Batteries: icon of a room's bubble or of one device (cells, battery, empty). */
/** Confirmed equipment unavailable for 10 min (server side): "1 injoignable". */
export const unreachText = (r) => { const n = r?.unreachable?.length || 0; return n ? `${n} injoignable${n > 1 ? "s" : ""}` : ""; };
export const UNREACH_ICON = "mdi:lan-disconnect";
export const batteryIcon = (b) => (b.level === "vide" || b.status === "vide" ? "mdi:battery-alert-variant-outline" : b.kind === "batterie" ? "mdi:battery-charging-low" : "mdi:battery-low");
/** Air quality: icon of each measure, and the room's bubble read live from the sensors. */
export const AIR_ICONS = { co2: "mdi:molecule-co2", voc: "mdi:chemical-weapon", hcho: "mdi:flask-outline", pm25: "mdi:blur", humidity: "mdi:water-percent", temperature: "mdi:thermometer" };
export const AIR_NAMES = { co2: "CO₂", voc: "COV", hcho: "Formaldéhyde", pm25: "PM2,5", humidity: "Humidité", temperature: "Température" };
export const frNum = (v, digits = 0) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: digits });
/** One air reading as shown on a bubble: "52 %", "19,3°", "1 250 ppm". */
export const airValue = (hass, s) => {
  const st = hass?.states?.[s.entity_id];
  const raw = st && !["unavailable", "unknown"].includes(st.state) ? Number(st.state) : s.value;
  if (raw == null || !Number.isFinite(Number(raw))) return "—";
  const unit = st?.attributes?.unit_of_measurement || s.unit || "";
  if (s.metric === "humidity") return `${frNum(raw)} %`;
  if (s.metric === "temperature") return `${frNum(raw, 1)}°`;
  if (s.metric === "voc" && s.index) return frNum(raw);
  return `${frNum(raw, Number(raw) < 10 && !Number.isInteger(Number(raw)) ? 1 : 0)}${unit ? ` ${unit}` : ""}`;
};
/** Coloured scale of a measure, from the house thresholds: { min, max, bands: [[from, to, level]] }. */
export const airScale = (metric, settings, index = false) => {
  const t = settings?.thresholds;
  if (!t) return null;
  if (metric === "humidity" || metric === "temperature") {
    const [min, max] = metric === "humidity" ? [10, 90] : [10, 32];
    const k = (x) => t[`${metric}_${x}`];
    return { min, max, bands: [[min, k("low_alert"), "alert"], [k("low_alert"), k("low_warn"), "warn"], [k("low_warn"), k("high_warn"), "ok"], [k("high_warn"), k("high_alert"), "warn"], [k("high_alert"), max, "alert"]] };
  }
  const [warn, alert] = metric === "voc" && index ? settings.voc_index || [150, 250] : [t[`${metric}_warn`], t[`${metric}_alert`]];
  if (warn == null || alert == null) return null;
  const max = Math.round(alert * 1.6);
  return { min: 0, max, bands: [[0, warn, "ok"], [warn, alert, "warn"], [alert, max, "alert"]] };
};
export const pctOf = (sc, v) => Math.max(0, Math.min(100, ((v - sc.min) * 100) / (sc.max - sc.min)));
/** Gauge of one reading: green, orange, red bands with a white mark at the value (9A). */
export const airGauge = (sc, value) => {
  if (!sc) return "";
  const v = Number(value);
  return `<span class="air-gauge" aria-hidden="true">${sc.bands.map(([f, to, l]) => `<i class="${l}" style="left:${pctOf(sc, f)}%;width:${Math.max(0, pctOf(sc, to) - pctOf(sc, f))}%"></i>`).join("")}${Number.isFinite(v) ? `<em style="left:${pctOf(sc, v)}%"></em>` : ""}</span>`;
};
/** Last 24 hours of a sensor, drawn over its coloured bands (the row of the air popup, unfolded). */
export const airChart = (sc, points, fmt = {}) => {
  if (!points?.length) return `<div class="air-chart empty">Pas encore d'historique sur 24 h.</div>`;
  const W = 300, H = 90;
  const t1 = Date.now(), t0 = t1 - 86_400_000;
  const vals = points.map((p) => p[1]);
  const lo = Math.min(sc.min, ...vals), hi = Math.max(sc.max, ...vals);
  const y = (v) => H - ((v - lo) * H) / (hi - lo || 1);
  const x = (t) => ((Math.max(t0, t) - t0) * W) / (t1 - t0);
  const bands = sc.bands.map(([f, to, l]) => `<rect class="${l}" x="0" width="${W}" y="${y(Math.min(to, hi))}" height="${Math.max(0, y(Math.max(f, lo)) - y(Math.min(to, hi)))}"/>`).join("");
  let d = "";
  points.forEach(([t, v], i) => { d += `${i ? "L" : "M"}${x(t).toFixed(1)} ${y(v).toFixed(1)}`; if (points[i + 1]) d += `L${x(points[i + 1][0]).toFixed(1)} ${y(v).toFixed(1)}`; });
  d += `L${W} ${y(vals[vals.length - 1]).toFixed(1)}`;
  const minV = Math.min(...vals), maxV = Math.max(...vals);
  // Under the finger or the mouse: a cursor with the time and the value (filled by airChartHover).
  const pts = JSON.stringify(points.map(([t, v]) => [Math.round((Math.max(t0, t) - t0) / 1000), v]));
  const data = `data-pts="${pts}" data-t0="${t0}" data-t1="${t1}" data-lo="${lo}" data-hi="${hi}" data-suffix="${(fmt.suffix || "").replace(/"/g, "")}" data-digits="${fmt.digits ?? 1}"`;
  return `<div class="air-chart"><div class="air-plot" ${data}><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${bands}<path d="${d}" vector-effect="non-scaling-stroke"/></svg><div class="air-hover" data-keep></div></div>
    <div class="air-axis"><span>il y a 24 h</span><span>min ${frNum(minV, minV < 10 && !Number.isInteger(minV) ? 1 : 0)} · max ${frNum(maxV, maxV < 10 && !Number.isInteger(maxV) ? 1 : 0)}</span><span>maintenant</span></div></div>`;
};
/** How a reading is written on the chart cursor: "24,5°", "52 %", "830 ppm". */
export const airFmt = (hass, s) => {
  if (s.metric === "temperature") return { suffix: "°", digits: 1 };
  if (s.metric === "humidity") return { suffix: " %", digits: 0 };
  const unit = hass?.states?.[s.entity_id]?.attributes?.unit_of_measurement || s.unit || "";
  return { suffix: s.metric === "voc" && s.index ? "" : unit ? ` ${unit}` : "", digits: 1 };
};
/** Mouse or finger over a 24 h chart: a vertical line, a dot on the curve and a bubble "14:32 · 24,5°". */
export const airChartHover = (ev) => {
  const plot = ev.target?.closest?.(".air-plot");
  if (ev.type === "pointerout" || ev.type === "pointercancel") {
    // A finger lifted keeps the reading on screen; the mouse leaving hides it.
    const from = ev.target?.closest?.(".air-plot");
    if (from && ev.pointerType !== "touch" && !from.contains(ev.relatedTarget)) from.querySelector(".air-hover").replaceChildren();
    return;
  }
  if (!plot) return;
  let pts;
  try { pts = JSON.parse(plot.dataset.pts || "[]"); } catch { return; }
  if (!pts.length) return;
  const box = plot.getBoundingClientRect();
  const fx = Math.max(0, Math.min(1, (ev.clientX - box.left) / (box.width || 1)));
  const t0 = Number(plot.dataset.t0), t1 = Number(plot.dataset.t1);
  const t = t0 + fx * (t1 - t0);
  const rel = (t - t0) / 1000;
  // The value in force at that moment (a sensor holds its last state).
  let v = pts[0][1];
  for (const [s, val] of pts) { if (s > rel) break; v = val; }
  const lo = Number(plot.dataset.lo), hi = Number(plot.dataset.hi);
  const fy = 1 - (v - lo) / (hi - lo || 1);
  const digits = Number(plot.dataset.digits);
  const val = `${frNum(v, Number.isInteger(v) && plot.dataset.suffix !== "°" ? 0 : digits)}${plot.dataset.suffix || ""}`;
  const d = new Date(t);
  const today = d.toDateString() === new Date().toDateString();
  const when = `${today ? "" : "hier "}${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
  const hover = plot.querySelector(".air-hover");
  if (!hover.firstChild) hover.innerHTML = `<i class="air-line"></i><i class="air-dot"></i><span class="air-tip"><b></b><small></small></span>`;
  const [line, dot, tip] = hover.children;
  line.style.left = dot.style.left = `${fx * 100}%`;
  dot.style.top = `${Math.max(0, Math.min(1, fy)) * 100}%`;
  tip.querySelector("b").textContent = val;
  tip.querySelector("small").textContent = when;
  // The bubble stays inside the chart: pinned left near the start, right near the end.
  tip.style.left = `${fx * 100}%`;
  tip.style.transform = `translateX(${fx < 0.15 ? "0" : fx > 0.85 ? "-100%" : "-50%"})`;
  tip.style.top = fy < 0.45 ? "auto" : "4px";
  tip.style.bottom = fy < 0.45 ? "4px" : "auto";
};
/** 24 h of states of one entity, cached two minutes per entity. */
export const AIR_HIST = new Map();
export const airHistory = async (hass, entityId) => {
  const hit = AIR_HIST.get(entityId);
  if (hit && Date.now() - hit.at < 120_000) return hit.points;
  const start = new Date(Date.now() - 86_400_000).toISOString();
  const res = await hass.callWS({ type: "history/history_during_period", start_time: start, entity_ids: [entityId], minimal_response: true, no_attributes: true, significant_changes_only: false });
  const points = (res?.[entityId] || []).map((e) => [((e.lu ?? e.lc) ? (e.lu ?? e.lc) * 1000 : Date.parse(e.last_updated || e.last_changed)), Number(e.s ?? e.state)]).filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
  AIR_HIST.set(entityId, { at: Date.now(), points });
  return points;
};
/** The room's air bubble, or null (no sensor, or nothing to show while fine). */
export const airBubble = (hass, r) => {
  const sum = r?.air?.summary;
  if (!sum?.metric) return null;
  const s = r.air.sensors.find((x) => x.metric === sum.metric);
  const t = r.air.sensors.find((x) => x.metric === "temperature"), h = r.air.sensors.find((x) => x.metric === "humidity");
  const climate = sum.metric === "climate" && t && h;
  if (!s && !climate) return null;
  const lines = r.air.sensors.map((x) => `${AIR_NAMES[x.metric]} : ${airValue(hass, x)}`);
  const advice = sum.issues.map((i) => i.advice);
  // Temperature and humidity side by side: « 21° 47% ».
  const short = (x) => { const v = Number(hass?.states?.[x.entity_id]?.state ?? x.value); return Number.isFinite(v) ? Math.round(v) : "—"; };
  const value = climate ? `${short(t)}° ${short(h)}%` : airValue(hass, s);
  return { level: sum.level, metric: sum.metric, icon: climate ? "mdi:home-thermometer-outline" : AIR_ICONS[sum.metric], value, text: sum.text,
    title: [sum.level === "ok" ? "Qualité de l'air : dans les recommandations" : sum.text, ...lines, ...advice].join("\n") };
};
export const ago = (iso) => {
  if (!iso) return "";
  const days = Math.floor((Date.now() - new Date(iso)) / 86_400_000);
  return days < 1 ? "aujourd'hui" : days < 2 ? "hier" : days < 60 ? `il y a ${days} jours` : `il y a ${Math.round(days / 30)} mois`;
};
export const active = (r, kind) => r.equipment.filter((e) => e.source === "etiquette" && !e.excluded && e.kind === kind);

export const glowOf = (r, data) => {
  const en = r.engine;
  if (!en?.on) return "";
  if (en.ambiance === "naturel") return kelvinToHex(en.kelvin || r.reference_k);
  if (en.ambiance === "blanc") return kelvinToHex(r.prefs.white_kelvin);
  return data.ambiances?.find((a) => a.id === en.ambiance)?.color || "var(--avantium-light, #ffcc80)";
};

export const presenceOf = (hass, r) => {
  // The door trigger (room preferences) speaks for the sensors: the engine knows.
  if (r.engine?.presence_source === "porte") return r.engine.presence;
  const sensors = active(r, "presence");
  if (!sensors.length || r.manual_presence != null) return r.manual_presence === "planning" ? r.schedule_now?.presence ?? null : r.manual_presence ?? null;
  const states = sensors.map((e) => hass.states[e.entity_id]).filter((st) => st && st.state !== "unavailable");
  if (!states.length) return r.engine?.presence ?? null;
  return states.some((st) => st.state === "on");
};

export const luxOf = (hass, r) => {
  const vals = active(r, "illuminance").map((e) => Number(hass.states[e.entity_id]?.state)).filter(Number.isFinite);
  return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
};

export const lampColor = (st) => {
  const a = st?.attributes || {};
  if (st?.state !== "on") return "";
  if (a.rgb_color && a.color_mode !== "color_temp") return `rgb(${a.rgb_color.join(",")})`;
  return a.color_temp_kelvin ? kelvinToHex(a.color_temp_kelvin) : "var(--avantium-bulb, #ffd54f)";
};

// ------------------------------------------------------------------- card
