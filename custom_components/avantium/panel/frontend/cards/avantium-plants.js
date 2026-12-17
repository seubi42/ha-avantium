/**
 * Mode Végétaux: plants in pots, each with its soil sensor.
 *
 *   plantsStore(hass)              the "plants" module, loaded once for the page
 *   potSvg(...)                    a pot on the plan: a leaf in a ring that fills
 *                                  with the soil moisture, coloured by status (3A)
 *   <avantium-plant-sheet plant>   a plant's sheet: gauge, 7 days, air, battery,
 *                                  waterings, and its settings for admins (6A, 7C)
 *   custom:avantium-plants-card    the plants of the house (or of a room), the
 *                                  thirsty ones first; a tap opens the sheet (10C)
 *
 * Values (moisture, air) are read live in hass.states; the server tells the
 * store when a status changes or a watering is noticed.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, paintRanges, helpText } = await import(`../components/theme.js${V}`);

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (v, d = 0) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: d });

export const PLANT_COLORS = { ok: "#7bd88f", thirst: "#ffb547", dry: "#ef5350", wet: "#4fc3f7", watered: "#7bd88f", unknown: "#8b95a5" };
/** Colour of a status, themable with --avantium-plant-<status>. */
export const plantColor = (s) => `var(--avantium-plant-${s in PLANT_COLORS ? s : "unknown"}, ${PLANT_COLORS[s] || PLANT_COLORS.unknown})`;
export const PLANT_ACCENT = "var(--avantium-plant-accent, #7bd88f)";
export const STATUS_TEXT = { ok: "Tout va bien", thirst: "Soif", dry: "Sec", wet: "Trop d'eau", watered: "Vient d'être arrosée", unknown: "Pas de mesure" };
const SPROUT = "M2,22V20C2,20 7,18 12,18C17,18 22,20 22,20V22H2M11.3,9.1C10.1,5.2 4,6.1 4,6.1C4,6.1 4.2,13.9 9.9,12.7C9.5,9.8 8,9 8,9C10.8,9 11,12.4 11,12.4V17C11.3,17 11.7,17 12,17C12.3,17 12.7,17 13,17V12.8C13,12.8 13,8.9 16,7.9C16,7.9 14,10.9 14,12.9C21,13.6 21,4 21,4C21,4 12.1,3 11.3,9.1Z";

/** Soil moisture of a plant, live (null when unknown). */
export const moistureOf = (hass, pl) => {
  const st = pl?.sensor ? hass?.states?.[pl.sensor] : null;
  const v = st ? Number.parseFloat(st.state) : NaN;
  return Number.isFinite(v) ? v : (typeof pl?.moisture === "number" ? pl.moisture : null);
};

/** Status from the live value (same rules as the server, without hysteresis). */
export const statusOf = (hass, pl) => {
  const m = moistureOf(hass, pl);
  if (m == null || !pl?.thresholds) return pl?.status || "unknown";
  const t = pl.thresholds;
  // The server's status wins near a threshold (it keeps a 2-point margin).
  // After a watering, soaked soil is expected for a while (14A): « Vient d'être arrosée ».
  const resting = pl.rest_until && Date.now() < Date.parse(pl.rest_until);
  if (Math.abs(m - t.thirst) <= 2 || Math.abs(m - t.dry) <= 2 || Math.abs(m - t.wet) <= 2) return pl.status === "watered" && !resting ? "wet" : pl.status === "wet" && resting ? "watered" : pl.status;
  if (m <= t.dry) return "dry";
  if (m <= t.thirst) return "thirst";
  if (m >= t.wet) return resting ? "watered" : "wet";
  return "ok";
};

export const needsWater = (s) => s === "thirst" || s === "dry";

/** "il y a 3 j", "aujourd'hui à 18:40". */
export const agoText = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  const hm = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  if (days <= 0) return `aujourd'hui à ${hm}`;
  if (days === 1) return `hier à ${hm}`;
  if (days < 7) return `${d.toLocaleDateString("fr-FR", { weekday: "long" })} à ${hm}`;
  return `il y a ${days} jours`;
};

// ------------------------------------------------------------------ store
class PlantsStore {
  constructor() {
    this.data = null;
    this.subs = new Set();
  }

  attach(hass) {
    this.hass = hass;
    if (!this.listening && typeof hass?.connection?.subscribeMessage === "function") {
      this.listening = true;
      hass.connection.subscribeMessage(() => this.reloadSoon(), { type: "avantium/module/subscribe", module: "plants" }).catch(() => {});
    }
    if (!this.data && !this.loading && !this.failed) this.load();
  }

  reloadSoon() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.load(); }, 150);
  }

  async load() {
    if (!this.hass || this.loading) return;
    this.loading = true;
    try {
      this.data = await this.hass.callWS({ type: "avantium/module/get", module: "plants" });
      this.error = null;
    } catch (err) {
      this.error = err.message || String(err);
      this.failed = err?.code === "unknown_module";
    }
    this.loading = false;
    this.subs.forEach((f) => f());
  }

  subscribe(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  plant(id) {
    return this.data?.plants?.find((p) => p.id === id) || null;
  }

  async act(changes) {
    this.data = await this.hass.callWS({ type: "avantium/module/update", module: "plants", changes });
    this.subs.forEach((f) => f());
    return this.data;
  }
}
window.__avantiumPlants ||= new Map();
export const plantsStore = (hass) => {
  const key = hass.connection || "default";
  if (!window.__avantiumPlants.has(key)) window.__avantiumPlants.set(key, new PlantsStore());
  const store = window.__avantiumPlants.get(key);
  store.attach(hass);
  return store;
};

/** Plants that need water right now (live values). */
export const thirstyCount = (hass, data) => (data?.plants || []).filter((p) => needsWater(statusOf(hass, p))).length;

// ------------------------------------------------------------------ on the plan
/**
 * A pot (3A): dark disc, a ring filled with the moisture, a sprout in the
 * status colour; name and % below when `names`. `r`: radius in plan units.
 */
export const potSvg = (pl, hass, r, { names = true, selected = false, manage = false } = {}) => {
  const s = statusOf(hass, pl);
  const m = moistureOf(hass, pl);
  const c = plantColor(s);
  const L = 2 * Math.PI * r;
  const fill = m == null ? 0 : Math.max(3, Math.min(100, m));
  const icon = r * 1.15;
  const fs = r * 0.62;
  // 13A: one pill under the ring, « Name · 83 % », readable over a room name.
  const text = `${pl.name} · ${m == null ? "–" : `${num(m)} %`}`;
  const pw = text.length * fs * 0.56 + fs * 1.4, ph = fs * 1.7, py = r + 6;
  const label = names
    ? `<rect x="${(-pw / 2).toFixed(1)}" y="${py.toFixed(1)}" width="${pw.toFixed(1)}" height="${ph.toFixed(1)}" rx="${(ph / 2).toFixed(1)}" fill="#14161b" fill-opacity=".92"/>
       <text x="0" y="${(py + ph / 2).toFixed(1)}" dominant-baseline="central" font-size="${fs}" text-anchor="middle" font-weight="600"><tspan style="fill:var(--primary-text-color, #e6e6e9)">${esc(pl.name)}</tspan><tspan style="fill:${c}"> · ${m == null ? "–" : `${num(m)} %`}</tspan></text>`
    : "";
  return `<g class="pot ${manage ? "movable" : ""} ${needsWater(s) ? "thirsty" : ""}" data-plant="${esc(pl.id)}" transform="translate(${pl.x} ${pl.y})">
    <title>${esc(pl.name)} · ${esc(STATUS_TEXT[s])}${m == null ? "" : ` · ${num(m)} %`}</title>
    <circle r="${r * 1.9}" fill="transparent"/>
    ${selected ? `<circle r="${r + 9}" fill="none" style="stroke:${PLANT_ACCENT}" stroke-width="2" stroke-dasharray="5 4"/>` : ""}
    <circle class="halo" r="${r + 5}" style="fill:${c};fill-opacity:.14"/>
    <circle r="${r + 4}" fill="#0f1013"/>
    <circle r="${r}" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="${r * 0.2}"/>
    <circle r="${r}" fill="none" style="stroke:${c}" stroke-width="${r * 0.2}" stroke-linecap="round" stroke-dasharray="${((L * fill) / 100).toFixed(1)} 999" transform="rotate(-90)"/>
    <circle r="${r * 0.68}" style="fill:${c};fill-opacity:.2"/>
    <path d="${SPROUT}" transform="translate(${-icon / 2} ${-icon / 2}) scale(${icon / 24})" style="fill:${c}"/>
    ${label}</g>`;
};

/** Pot radius for a plan: readable on a phone, never huge. */
export const potRadius = (plan) => Math.max(9, Math.min(22, (plan?.width || 1000) / 62));

// ------------------------------------------------------------------ the sheet
const SHEET_STYLES = `
  :host { display: block; --av-accent: ${PLANT_ACCENT}; --av-on-accent: #08150c; --av-fill: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 50%, transparent); }
  .sheet { display: flex; flex-direction: column; gap: 14px; }
  .head { display: flex; align-items: center; gap: 12px; }
  .ic { flex: none; width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--c) 20%, transparent); color: var(--c); --mdc-icon-size: 24px; }
  .t { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .t b { font-size: 17px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .t span { font-size: 12.5px; color: var(--secondary-text-color); }
  .pill { flex: none; display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border-radius: 14px; font-size: 12.5px; font-weight: 600; background: color-mix(in srgb, var(--c) 18%, transparent); color: var(--c); }
  .main { display: flex; align-items: center; gap: 14px; }
  .gauge { flex: none; width: 104px; height: 104px; border-radius: 50%; display: grid; place-items: center; }
  .gauge span { width: 82px; height: 82px; border-radius: 50%; background: var(--card-background-color, #1c1d20); display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.1; }
  .gauge b { font-size: 24px; font-weight: 600; }
  .gauge em { font-style: normal; font-size: 11px; color: var(--secondary-text-color); }
  .chart { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .chart svg { width: 100%; height: 64px; display: block; }
  .chart .legend { font-size: 11.5px; color: var(--secondary-text-color); display: flex; justify-content: space-between; gap: 6px; }
  .advice { font-size: 13.5px; padding: 10px 12px; border-radius: 14px; background: color-mix(in srgb, var(--c) 10%, transparent); }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(90px, 1fr)); gap: 6px; }
  .stats span { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 9px 4px; border-radius: 14px; background: var(--av-soft); font-size: 11.5px; color: var(--secondary-text-color); text-align: center; --mdc-icon-size: 16px; }
  .stats b { font-size: 15px; color: var(--primary-text-color); font-weight: 600; }
  .water { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--secondary-text-color); --mdc-icon-size: 18px; }
  .water ha-icon { color: var(--avantium-plant-wet, #4fc3f7); }
  details.set { border-radius: 18px; background: var(--av-soft); }
  details.set > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 12px 14px; font-weight: 500; --mdc-icon-size: 18px; }
  details.set > summary::-webkit-details-marker { display: none; }
  details.set > summary .chev { margin-left: auto; transition: transform .2s; color: var(--secondary-text-color); }
  details.set[open] > summary .chev { transform: rotate(180deg); }
  .set-body { display: flex; flex-direction: column; gap: 14px; padding: 0 14px 14px; }
  label.f { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; color: var(--secondary-text-color); }
  input[type=text], select { font: inherit; font-size: 15px; color: var(--primary-text-color); background: var(--card-background-color, #1c1d20); border: none; border-radius: 12px; padding: 10px 12px; color-scheme: dark light; min-height: 44px; box-sizing: border-box; }
  .profiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
  .profiles button { all: unset; cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; background: var(--card-background-color, #1c1d20); font-size: 13px; line-height: 1.25; --mdc-icon-size: 20px; }
  .profiles button ha-icon { color: ${PLANT_ACCENT}; }
  .profiles button small { display: block; color: var(--secondary-text-color); font-size: 11px; }
  .profiles button.on { background: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 16%, transparent); box-shadow: inset 0 0 0 2px ${PLANT_ACCENT}; }
  .profiles button:focus-visible, .seg button:focus-visible { outline: 2px solid ${PLANT_ACCENT}; outline-offset: 2px; }
  .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .row .grow { flex: 1; }
  .seg { display: inline-flex; gap: 3px; padding: 3px; border-radius: 999px; background: var(--card-background-color, #1c1d20); }
  .seg button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 12px; border-radius: 16px; font-size: 12.5px; color: var(--secondary-text-color); --mdc-icon-size: 15px; }
  .seg button.on { background: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 20%, transparent); color: ${PLANT_ACCENT}; font-weight: 600; }
  .scale { position: relative; height: 14px; border-radius: 7px; overflow: hidden; display: flex; }
  .scale i { display: block; height: 100%; }
  .scale-lbl { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--secondary-text-color); }
  .srow .sh { display: flex; justify-content: space-between; font-size: 13px; }
  .srow .sh i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; background: var(--c); }
  .srow .sh .val { font-variant-numeric: tabular-nums; color: var(--secondary-text-color); }
  .help { font-size: 12.5px; color: var(--secondary-text-color); line-height: 1.45; }
  .inherit input[type=range] { opacity: .45; }
  .foot { display: flex; gap: 8px; flex-wrap: wrap; }
  .msg { padding: 18px; text-align: center; color: var(--secondary-text-color); }
`;

const SLIDERS = [
  ["thirst", "Soif", "thirst", "Sous ce niveau, la plante a soif : le pot passe en ambre et compte dans les plantes à arroser."],
  ["dry", "Sec", "dry", "Bien plus bas, la terre est sèche : pot rouge, et une notification si elle est activée."],
  ["wet", "Trop d'eau", "wet", "Au-dessus, la terre est détrempée : le pot passe en bleu. Pensez à vider la soucoupe."],
  ["cold", "Froid", "unknown", "Sous cette température de l'air autour du pot, la fiche signale qu'elle a froid."],
];

/** The ideal band, the thresholds and the last 7 days of a plant (6A). */
const chartSvg = (points, t, waterings) => {
  const W = 300, H = 64;
  const y = (v) => H - 4 - (Math.max(0, Math.min(100, v)) / 100) * (H - 8);
  const now = Date.now(), from = now - 7 * 86_400_000;
  const x = (ts) => ((ts - from) / (now - from)) * W;
  const band = `<rect x="0" y="${y(t.wet)}" width="${W}" height="${Math.max(0, y(t.thirst) - y(t.wet))}" style="fill:${plantColor("ok")};fill-opacity:.15"/>`;
  const line = `<line x1="0" x2="${W}" y1="${y(t.thirst)}" y2="${y(t.thirst)}" style="stroke:${plantColor("thirst")}" stroke-dasharray="4 4" stroke-width="1.2"/>`;
  const drops = (waterings || []).map((w) => new Date(w).getTime()).filter((ts) => ts >= from).map((ts) => `<circle cx="${x(ts).toFixed(1)}" cy="6" r="3.5" style="fill:${plantColor("wet")}"><title>Arrosée ${esc(agoText(new Date(ts).toISOString()))}</title></circle>`).join("");
  if (!points?.length) return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${band}${line}${drops}</svg>`;
  const path = points.map(([ts, v], i) => `${i ? "L" : "M"}${x(ts).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${band}${line}<path d="${path}" fill="none" style="stroke:${PLANT_ACCENT}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>${drops}</svg>`;
};

class AvantiumPlantSheet extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._draft = {};
    this.shadowRoot.addEventListener("click", (ev) => this._click(ev));
    this.shadowRoot.addEventListener("input", (ev) => this._input(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._change(ev));
    this.shadowRoot.addEventListener("toggle", (ev) => { if (ev.target.matches?.("details.set")) this._open = ev.target.open; }, true);
  }

  static get observedAttributes() { return ["plant"]; }

  attributeChangedCallback() {
    this._history = null;
    this._render(true);
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = plantsStore(hass);
      this._unsub = this._store.subscribe(() => this._render());
    }
    this._store.attach(hass);
    this._render();
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
    this._store = null;
  }

  get _plant() {
    return this._store?.plant(this.getAttribute("plant"));
  }

  async _loadHistory(pl) {
    if (!pl?.sensor || this._historyFor === pl.sensor) return;
    this._historyFor = pl.sensor;
    try {
      const end = new Date(), start = new Date(end - 7 * 86_400_000);
      const res = await this._hass.callWS({ type: "history/history_during_period", start_time: start.toISOString(), end_time: end.toISOString(), entity_ids: [pl.sensor], minimal_response: true, no_attributes: true });
      const rows = res?.[pl.sensor] || [];
      this._history = rows.map((r) => [((r.lu ?? r.lc) || 0) * 1000 || new Date(r.last_updated || r.last_changed).getTime(), Number.parseFloat(r.s ?? r.state)]).filter(([ts, v]) => ts && Number.isFinite(v));
    } catch (err) {
      this._history = [];
    }
    this._render(true);
  }

  async _act(changes) {
    try {
      this._error = "";
      await this._store.act(changes);
    } catch (err) {
      this._error = err.message || String(err);
      this._render(true);
    }
  }

  _click(ev) {
    const el = ev.target.closest("[data-do]");
    if (!el) return;
    const pl = this._plant;
    if (!pl) return;
    const d = el.dataset.do;
    if (d === "profile") this._act({ action: "update_plant", id: pl.id, changes: { profile: el.dataset.id } });
    if (d === "custom") this._act({ action: "update_plant", id: pl.id, changes: { custom: el.dataset.on === "1" ? true : null } });
    if (d === "place") this.dispatchEvent(new CustomEvent("avantium-plant-place", { detail: { id: pl.id }, bubbles: true, composed: true }));
    if (d === "remove") {
      if (!this._confirm) { this._confirm = true; this._render(true); return; }
      this._confirm = false;
      this._act({ action: "remove_plant", id: pl.id }).then(() => this.dispatchEvent(new CustomEvent("avantium-plant-removed", { bubbles: true, composed: true })));
    }
    if (d === "cancel") { this._confirm = false; this._render(true); }
  }

  _input(ev) {
    const el = ev.target;
    if (el.type !== "range") return;
    this._dragging = true;
    this._draft[el.dataset.key] = Number(el.value);
    el.closest(".srow").querySelector(".val").textContent = `${num(el.value, 1)} ${el.dataset.key === "cold" ? "°C" : "%"}`;
  }

  _change(ev) {
    const el = ev.target;
    const pl = this._plant;
    if (!pl) return;
    if (el.type === "range") {
      this._dragging = false;
      const value = Number(el.value);
      this._draft = {};
      this._act({ action: "update_plant", id: pl.id, changes: { custom: { [el.dataset.key]: value } } });
    }
    if (el.name === "name" && el.value.trim() && el.value.trim() !== pl.name) this._act({ action: "update_plant", id: pl.id, changes: { name: el.value.trim() } });
    if (el.name === "sensor") this._act({ action: "update_plant", id: pl.id, changes: { sensor: el.value || null } });
  }

  _settings(pl, d) {
    const admin = this._hass?.user?.is_admin;
    if (!admin) return "";
    const custom = !!pl.custom;
    const t = { ...pl.thresholds, ...this._draft };
    const sensors = (d.sensors || []).filter((s) => !s.used || s.entity_id === pl.sensor);
    const scale = (() => {
      const w = (a, b) => Math.max(0, b - a);
      return `<div class="scale"><i style="width:${t.dry}%;background:${plantColor("dry")};opacity:.55"></i><i style="width:${w(t.dry, t.thirst)}%;background:${plantColor("thirst")};opacity:.55"></i><i style="width:${w(t.thirst, t.wet)}%;background:${plantColor("ok")};opacity:.45"></i><i style="flex:1;background:${plantColor("wet")};opacity:.45"></i></div>
        <div class="scale-lbl"><span>0 %</span><span>soif ${num(t.thirst)} %</span><span>trop ${num(t.wet)} %</span><span>100 %</span></div>`;
    })();
    const sliders = SLIDERS.map(([key, title, tone, help]) => {
      const [lo, hi, step] = d.ranges[key];
      return `<div class="srow" style="--c:${plantColor(tone)}"><div class="sh"><span><i></i>${title}</span><span class="val">${num(t[key], 1)} ${key === "cold" ? "°C" : "%"}</span></div>
        <input type="range" min="${lo}" max="${hi}" step="${step}" value="${t[key]}" data-key="${key}" aria-label="${title}">
        <div class="help">${esc(help)}</div></div>`;
    }).join("");
    return `<details class="set" ${this._open ? "open" : ""}><summary><ha-icon icon="mdi:tune-variant"></ha-icon>Réglages de la plante<ha-icon class="chev" icon="mdi:chevron-down"></ha-icon></summary>
      <div class="set-body">
        <label class="f">Nom<input type="text" name="name" value="${esc(pl.name)}" maxlength="40" autocomplete="off"></label>
        <label class="f">Capteur d'humidité du sol<select name="sensor"><option value="">Aucun pour l'instant</option>${sensors.map((s) => `<option value="${esc(s.entity_id)}" ${s.entity_id === pl.sensor ? "selected" : ""}>${esc(s.name)}${s.area_name ? ` · ${esc(s.area_name)}` : ""}</option>`).join("")}</select></label>
        <div class="f"><span class="help">Genre de plante : il donne les seuils, sans chiffre à inventer.</span>
          <div class="profiles">${Object.entries(d.profiles).map(([id, pr]) => `<button data-do="profile" data-id="${esc(id)}" class="${pl.profile === id ? "on" : ""}" aria-pressed="${pl.profile === id}"><ha-icon icon="${esc(pr.icon)}"></ha-icon><span>${esc(pr.name)}<small>soif sous ${num(pr.thirst)} %</small></span></button>`).join("")}</div></div>
        <div class="row"><span class="grow help">Seuils de cette plante</span>
          <span class="seg" role="radiogroup" aria-label="Seuils"><button role="radio" aria-checked="${!custom}" data-do="custom" data-on="0" class="${custom ? "" : "on"}"><ha-icon icon="${esc(d.profiles[pl.profile]?.icon || "mdi:sprout")}"></ha-icon>Profil</button><button role="radio" aria-checked="${custom}" data-do="custom" data-on="1" class="${custom ? "on" : ""}"><ha-icon icon="mdi:pencil-outline"></ha-icon>Sur mesure</button></span></div>
        ${scale}
        <div class="${custom ? "" : "inherit"}">${custom ? "" : `<div class="help" style="margin-bottom:6px">Les seuils suivent le profil « ${esc(d.profiles[pl.profile]?.name || "")} ». Toucher un réglage passe la plante en sur mesure.</div>`}${sliders}</div>
        <div class="foot">
          ${this.hasAttribute("place") ? `<button class="btn" data-do="place"><ha-icon icon="mdi:cursor-move"></ha-icon>${pl.x == null ? "Placer sur le plan" : "Déplacer sur le plan"}</button>` : ""}
          <span style="flex:1"></span>
          ${this._confirm ? `<button class="btn ghost" data-do="cancel">Garder</button><button class="btn danger" data-do="remove"><ha-icon icon="mdi:delete-outline"></ha-icon>Retirer vraiment</button>` : `<button class="btn danger" data-do="remove"><ha-icon icon="mdi:delete-outline"></ha-icon>Retirer la plante</button>`}
        </div>
        ${this._error ? `<div class="error">${esc(this._error)}</div>` : ""}
      </div></details>`;
  }

  _render(force = false) {
    if (!this._hass || !this._store) return;
    const d = this._store.data;
    const pl = this._plant;
    if (!d || !pl) {
      this.shadowRoot.innerHTML = `<style>${cardStyles}${SHEET_STYLES}</style><div class="msg">${d ? "Cette plante n'existe plus." : esc(this._store.error || "Chargement…")}</div>`;
      return;
    }
    if (this._dragging) return;
    const active = this.shadowRoot.activeElement;
    if (!force && active && (active.tagName === "INPUT" || active.tagName === "SELECT")) return;
    const st = pl.sensor ? this._hass.states : {};
    const sig = JSON.stringify([pl, d.profiles, st[pl.sensor]?.state, ...Object.values(pl.entities || {}).map((e) => st[e]?.state), this._history?.length, this._confirm, this._error]);
    if (!force && sig === this._sig) return;
    this._sig = sig;
    this._loadHistory(pl);
    const s = statusOf(this._hass, pl);
    const m = moistureOf(this._hass, pl);
    const c = plantColor(s);
    const prof = d.profiles[pl.profile];
    const stat = (key, icon, label, unit, digits = 1) => {
      const e = pl.entities?.[key];
      const v = e ? Number.parseFloat(this._hass.states[e]?.state) : NaN;
      return e ? `<span><ha-icon icon="${icon}"></ha-icon><b>${Number.isFinite(v) ? `${num(v, digits)}${unit}` : "–"}</b>${label}</span>` : "";
    };
    const stats = [stat("temperature", "mdi:thermometer", "air", " °C"), stat("humidity", "mdi:water-percent", "humidité de l'air", " %", 0), stat("battery", "mdi:battery-outline", "pile", " %", 0)].join("");
    const deg = ((m ?? 0) / 100) * 360;
    this.shadowRoot.innerHTML = `<style>${cardStyles}${SHEET_STYLES}</style>
      <div class="sheet" style="--c:${c}">
        <div class="head"><span class="ic"><ha-icon icon="${esc(prof?.icon || "mdi:sprout")}"></ha-icon></span>
          <div class="t"><b>${esc(pl.name)}</b><span>${[pl.area_name, pl.custom ? "Sur mesure" : prof?.name].filter(Boolean).map(esc).join(" · ")}</span></div>
          <span class="pill">${esc(STATUS_TEXT[s])}</span></div>
        <div class="main">
          <div class="gauge" style="background:conic-gradient(${c} ${deg.toFixed(1)}deg, var(--av-soft2) 0)"><span><b>${m == null ? "–" : `${num(m)} %`}</b><em>terre</em></span></div>
          <div class="chart">${chartSvg(this._history, pl.thresholds, pl.waterings)}
            <div class="legend"><span>7 jours</span><span>zone idéale ${num(pl.thresholds.thirst)}–${num(pl.thresholds.wet)} %</span></div></div>
        </div>
        <div class="advice">${esc(pl.sensor ? pl.advice : "Pas de capteur : choisissez-le dans les réglages de la plante.")}</div>
        ${stats ? `<div class="stats">${stats}</div>` : ""}
        <div class="water"><ha-icon icon="mdi:water-check-outline"></ha-icon>${pl.last_watered ? `Arrosée ${esc(agoText(pl.last_watered))}` : "Aucun arrosage noté pour l'instant : Avantium le repère seul, quand l'humidité remonte d'un coup."}</div>
        ${this._settings(pl, d)}
      </div>`;
    paintRanges(this.shadowRoot);
  }
}
if (!customElements.get("avantium-plant-sheet")) customElements.define("avantium-plant-sheet", AvantiumPlantSheet);

// ------------------------------------------------------------------ dialog
export const DIALOG_STYLES = `
  dialog.plant-dlg { border: none; padding: 0; background: transparent; color: var(--primary-text-color); width: min(520px, calc(100vw - 24px)); max-height: calc(100vh - 32px); }
  dialog.plant-dlg::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
  .plant-pop { background: var(--card-background-color, #1c1f26); border-radius: 26px; padding: 16px; position: relative; }
  .plant-pop .x { all: unset; cursor: pointer; position: absolute; top: 14px; right: 14px; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.06); z-index: 1; --mdc-icon-size: 18px; }
  .plant-pop .x:focus-visible { outline: 2px solid ${PLANT_ACCENT}; }
  .plant-pop avantium-plant-sheet { margin-right: 40px; }
`;

/** Open a plant's sheet in a modal dialog inside `root` (a shadow root with DIALOG_STYLES). */
export const openPlantDialog = (root, hass, id, { place = false } = {}) => {
  root.querySelector("dialog.plant-dlg")?.remove();
  const dlg = document.createElement("dialog");
  dlg.className = "plant-dlg";
  dlg.innerHTML = `<div class="plant-pop"><button class="x" aria-label="Fermer"><ha-icon icon="mdi:close"></ha-icon></button><avantium-plant-sheet plant="${esc(id)}" ${place ? "place" : ""}></avantium-plant-sheet></div>`;
  const sheet = dlg.querySelector("avantium-plant-sheet");
  sheet.hass = hass;
  dlg.querySelector(".x").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (ev) => { if (ev.target === dlg) dlg.close(); });
  dlg.addEventListener("close", () => dlg.remove());
  // Removing or moving the plant closes its sheet.
  dlg.addEventListener("avantium-plant-removed", () => dlg.close());
  dlg.addEventListener("avantium-plant-place", () => dlg.close());
  root.appendChild(dlg);
  dlg.showModal();
  return dlg;
};

// ------------------------------------------------------------------ pills
export const PILL_STYLES = `
  .plist { display: flex; flex-direction: column; gap: 8px; }
  .ppill { all: unset; box-sizing: border-box; cursor: pointer; position: relative; display: flex; align-items: center; gap: 12px; min-height: 58px; padding: 6px 14px 6px 7px; border-radius: 29px; background: var(--av-soft, rgba(255,255,255,.06)); overflow: hidden; width: 100%; }
  .ppill > * { position: relative; }
  .ppill > .fill { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: color-mix(in srgb, var(--c) 20%, transparent); transition: width .6s ease; }
  .ppill .pic { flex: none; width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--c) 24%, transparent); color: var(--c); --mdc-icon-size: 22px; }
  .ppill .pt { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
  .ppill .pt b { font-size: 14.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ppill .pt span { font-size: 12px; color: var(--secondary-text-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ppill .pv { flex: none; font-size: 15px; font-weight: 600; color: var(--c); font-variant-numeric: tabular-nums; }
  .ppill:focus-visible { outline: 2px solid ${PLANT_ACCENT}; outline-offset: 2px; }
  .ppill:hover > .fill { filter: brightness(1.15); }
`;

/** A plant as a pill filled to its moisture (6B look, for lists). */
export const plantPill = (hass, pl, profiles, { room = true } = {}) => {
  const s = statusOf(hass, pl);
  const m = moistureOf(hass, pl);
  const prof = profiles?.[pl.profile];
  const sub = [STATUS_TEXT[s], room ? pl.area_name : null, pl.last_watered ? `arrosée ${agoText(pl.last_watered)}` : null].filter(Boolean).join(" · ");
  return `<button class="ppill" data-plant="${esc(pl.id)}" style="--c:${plantColor(s)}" aria-label="${esc(pl.name)}, ${esc(STATUS_TEXT[s])}">
    <i class="fill" style="width:${m == null ? 0 : Math.max(8, Math.min(100, m))}%"></i>
    <span class="pic"><ha-icon icon="${esc(prof?.icon || "mdi:sprout")}"></ha-icon></span>
    <span class="pt"><b>${esc(pl.name)}</b><span>${esc(sub)}</span></span>
    <span class="pv">${m == null ? "–" : `${num(m)} %`}</span></button>`;
};

// ------------------------------------------------------------------ card
class AvantiumPlantsCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => {
      const b = ev.target.closest(".ppill[data-plant]");
      if (b) openPlantDialog(this.shadowRoot, this._hass, b.dataset.plant);
    });
  }

  setConfig(config) {
    this._config = { title: "Plantes", ...config };
    this._sig = null;
    this._render();
  }

  static async getConfigElement() {
    await import(`./avantium-editors.js${new URL(import.meta.url).search}`);
    return document.createElement("avantium-plants-card-editor");
  }

  static getStubConfig() { return { title: "Plantes" }; }

  getCardSize() { return 3 + (this._store?.data?.plants?.length || 0); }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = plantsStore(hass);
      this._store.subscribe(() => this._render());
    }
    this._store.attach(hass);
    this._render();
    const sheet = this.shadowRoot.querySelector("dialog avantium-plant-sheet");
    if (sheet) sheet.hass = hass;
  }

  _render() {
    if (!this._config || !this._hass) return;
    const d = this._store?.data;
    let plants = d?.plants || [];
    if (this._config.area) plants = plants.filter((p) => p.area_id === this._config.area);
    const states = this._hass.states;
    const sig = JSON.stringify([plants.map((p) => [p.id, p.name, p.status, p.area_name, p.last_watered, p.profile, states[p.sensor]?.state]), this._config, this._store?.error]);
    if (sig === this._sig && this.shadowRoot.querySelector("ha-card")) return;
    this._sig = sig;
    plants = [...plants].sort((a, b) => {
      const order = { dry: 0, thirst: 1, wet: 2, unknown: 3, watered: 4, ok: 4 };
      return order[statusOf(this._hass, a)] - order[statusOf(this._hass, b)] || a.name.localeCompare(b.name, "fr");
    });
    const thirsty = plants.filter((p) => needsWater(statusOf(this._hass, p))).length;
    const compact = this._config.mode === "compact";
    const head = `<div class="hd"><span class="lf"><ha-icon icon="mdi:sprout"></ha-icon></span><b>${esc(this._config.title)}</b><span class="grow"></span>
      <span class="sum ${thirsty ? "warn" : ""}">${thirsty ? `<ha-icon icon="mdi:water-alert-outline"></ha-icon>${thirsty} ${thirsty > 1 ? "ont" : "a"} soif` : plants.length ? `<ha-icon icon="mdi:check"></ha-icon>Tout va bien` : ""}</span></div>`;
    let body;
    if (!d) body = `<div class="msg">${esc(this._store?.error || "Chargement…")}</div>`;
    else if (!plants.length) body = `<div class="msg">Aucune plante pour l'instant. Ajoutez-les dans le panneau Avantium, mode Végétaux (bouton feuille).</div>`;
    else body = `<div class="plist">${(compact ? plants.filter((p) => needsWater(statusOf(this._hass, p))) : plants).map((p) => plantPill(this._hass, p, d.profiles, { room: !this._config.area })).join("") || `<div class="msg">Aucune plante n'a soif.</div>`}</div>`;
    const keep = this.shadowRoot.querySelector("dialog.plant-dlg");
    if (!this._root) {
      this.shadowRoot.innerHTML = `<style>${cardStyles}${PILL_STYLES}${DIALOG_STYLES}${CARD_STYLES}</style><ha-card></ha-card>`;
      this._root = this.shadowRoot.querySelector("ha-card");
    }
    this._root.innerHTML = head + body;
    if (keep && !keep.isConnected) this.shadowRoot.appendChild(keep);
  }
}

const CARD_STYLES = `
  :host { display: block; }
  ha-card { border: none; border-radius: 22px; padding: 14px; display: flex; flex-direction: column; gap: 12px; background: var(--ha-card-background, var(--card-background-color)); }
  .hd { display: flex; align-items: center; gap: 10px; }
  .hd b { font-size: 16px; font-weight: 600; }
  .hd .grow { flex: 1; }
  .lf { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 18%, transparent); color: ${PLANT_ACCENT}; --mdc-icon-size: 20px; }
  .sum { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 11px; border-radius: 14px; font-size: 12.5px; font-weight: 600; background: color-mix(in srgb, var(--avantium-plant-ok, #7bd88f) 16%, transparent); color: ${plantColor("ok")}; --mdc-icon-size: 15px; }
  .sum:empty { display: none; }
  .sum.warn { background: color-mix(in srgb, var(--avantium-plant-thirst, #ffb547) 18%, transparent); color: ${plantColor("thirst")}; }
  .msg { padding: 16px 8px; text-align: center; color: var(--secondary-text-color); font-size: 13px; }
`;

if (!customElements.get("avantium-plants-card")) customElements.define("avantium-plants-card", AvantiumPlantsCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "avantium-plants-card")) {
  window.customCards.push({ type: "avantium-plants-card", name: "Avantium · Plantes", description: "Vos plantes et l'humidité de leur terre, celles qui ont soif en premier.", preview: false, documentationURL: "https://github.com/seubi42/ha-avantium" });
}

export { helpText };
