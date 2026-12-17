/**
 * Avantium dashboard cards.
 *
 * Loaded automatically by the integration (no resource to add). One element
 * per block, each with two modes:
 *
 *   detaille  the full block, as in the Avantium panel
 *   compact   a minimal pill, one line, in the spirit of Bubble Card
 *
 *   custom:avantium-room-card       the room: every block (detaille) or one
 *                                    dimmer pill with power (compact)
 *   custom:avantium-power-card      on / off, Auto / Manuel, why
 *   custom:avantium-ambiance-card   Naturel, Blanc, themes
 *   custom:avantium-dimmer-card     room dimmer (zones + temperature)
 *   custom:avantium-presence-card   presence and light level
 *   custom:avantium-lights-card     the room's lamps
 *
 * Config: { area, mode, name, icon, show } (show: room card blocks).
 *
 * Every card reads one shared store of the rooms module and sends the same
 * actions as the panel: the logic stays on the server.
 */
const V = new URL(import.meta.url).search;
const { kelvinToHex, kelvinGradient, morph } = await import(`../components/theme.js${V}`);
const { esc, ModuleStore, sharedStore } = await import(`../components/shared.js${V}`);

const BLOCKS = ["power", "ambiance", "dimmer", "presence", "lights", "covers"];
const BLOCK_NAMES = { room: "Pièce", power: "Marche", ambiance: "Ambiance", dimmer: "Variateur", presence: "Présence", lights: "Lampes", covers: "Volets", air: "Qualité de l'air" };
const DEFAULT_ICONS = { room: "mdi:home-lightbulb-outline", power: "mdi:power", ambiance: "mdi:palette-outline", dimmer: "mdi:knob", presence: "mdi:motion-sensor", lights: "mdi:lightbulb-group-outline" };
const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "");
/** "12 min", "2 h 05", "à l'instant": time elapsed since or left until an ISO date. */
const span = (ms) => {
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
};
const LOOK_DEFAULTS = { forme: "pilule", fond: "plein", accent: "lumiere", densite: "confort", couleur: "#ffb547" };
const lookOf = (config, data) => {
  const house = { ...LOOK_DEFAULTS, ...(data?.appearance || {}) }; // already the user's own style if they chose one
  if (config?.apparence !== "sur_mesure") return house;
  const own = {};
  for (const k of Object.keys(LOOK_DEFAULTS)) if (config[k]) own[k] = config[k];
  return { ...house, ...own };
};
const SUB_BUTTONS = [["presence", "Présence"], ["covers", "Volets"], ["ambiance", "Ambiance"], ["auto", "Auto"], ["sleep", "Sommeil"], ["lamps", "Lampes"]];
const SUB_DEFAULT = ["presence", "covers", "ambiance"];

// ------------------------------------------------------------------ store
/** One store per HA connection, shared by the panel and every card. */
class RoomStore extends ModuleStore {
  /** Without server push: reload when an Avantium room entity changes (engine decisions). */
  signature(hass) {
    const ids = this.data.rooms.flatMap((r) => r.engine_entities || []);
    return ids.map((id) => { const s = hass.states[id]; return s ? `${s.state}|${s.attributes.brightness}|${s.attributes.current_option ?? ""}` : ""; }).join(";");
  }

  room(area) {
    return this.data?.rooms.find((r) => r.area_id === area || r.name.toLowerCase() === String(area).toLowerCase());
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
const WINDOW_OPEN_ICON = "mdi:window-open-variant";

/** Batteries: icon of a room's bubble or of one device (cells, battery, empty). */
/** Confirmed equipment unavailable for 10 min (server side): "1 injoignable". */
export const unreachText = (r) => { const n = r?.unreachable?.length || 0; return n ? `${n} injoignable${n > 1 ? "s" : ""}` : ""; };
export const UNREACH_ICON = "mdi:lan-disconnect";
export const batteryIcon = (b) => (b.level === "vide" || b.status === "vide" ? "mdi:battery-alert-variant-outline" : b.kind === "batterie" ? "mdi:battery-charging-low" : "mdi:battery-low");
/** Air quality: icon of each measure, and the room's bubble read live from the sensors. */
export const AIR_ICONS = { co2: "mdi:molecule-co2", voc: "mdi:chemical-weapon", hcho: "mdi:flask-outline", pm25: "mdi:blur", humidity: "mdi:water-percent", temperature: "mdi:thermometer" };
export const AIR_NAMES = { co2: "CO₂", voc: "COV", hcho: "Formaldéhyde", pm25: "PM2,5", humidity: "Humidité", temperature: "Température" };
const frNum = (v, digits = 0) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: digits });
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
const pctOf = (sc, v) => Math.max(0, Math.min(100, ((v - sc.min) * 100) / (sc.max - sc.min)));
/** Gauge of one reading: green, orange, red bands with a white mark at the value (9A). */
export const airGauge = (sc, value) => {
  if (!sc) return "";
  const v = Number(value);
  return `<span class="air-gauge" aria-hidden="true">${sc.bands.map(([f, to, l]) => `<i class="${l}" style="left:${pctOf(sc, f)}%;width:${Math.max(0, pctOf(sc, to) - pctOf(sc, f))}%"></i>`).join("")}${Number.isFinite(v) ? `<em style="left:${pctOf(sc, v)}%"></em>` : ""}</span>`;
};
/** Last 24 hours of a sensor, drawn over its coloured bands (the row of the air popup, unfolded). */
const airChart = (sc, points) => {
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
  return `<div class="air-chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${bands}<path d="${d}" vector-effect="non-scaling-stroke"/></svg>
    <div class="air-axis"><span>il y a 24 h</span><span>min ${frNum(minV, minV < 10 && !Number.isInteger(minV) ? 1 : 0)} · max ${frNum(maxV, maxV < 10 && !Number.isInteger(maxV) ? 1 : 0)}</span><span>maintenant</span></div></div>`;
};
/** 24 h of states of one entity, cached two minutes per entity. */
const AIR_HIST = new Map();
const airHistory = async (hass, entityId) => {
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
const ago = (iso) => {
  if (!iso) return "";
  const days = Math.floor((Date.now() - new Date(iso)) / 86_400_000);
  return days < 1 ? "aujourd'hui" : days < 2 ? "hier" : days < 60 ? `il y a ${days} jours` : `il y a ${Math.round(days / 30)} mois`;
};
const active = (r, kind) => r.equipment.filter((e) => e.source === "etiquette" && !e.excluded && e.kind === kind);

const glowOf = (r, data) => {
  const en = r.engine;
  if (!en?.on) return "";
  if (en.ambiance === "naturel") return kelvinToHex(en.kelvin || r.reference_k);
  if (en.ambiance === "blanc") return kelvinToHex(r.prefs.white_kelvin);
  return data.ambiances?.find((a) => a.id === en.ambiance)?.color || "var(--avantium-light, #ffcc80)";
};

const presenceOf = (hass, r) => {
  // The door trigger (room preferences) speaks for the sensors: the engine knows.
  if (r.engine?.presence_source === "porte") return r.engine.presence;
  const sensors = active(r, "presence");
  if (!sensors.length || r.manual_presence != null) return r.manual_presence === "planning" ? r.schedule_now?.presence ?? null : r.manual_presence ?? null;
  const states = sensors.map((e) => hass.states[e.entity_id]).filter((st) => st && st.state !== "unavailable");
  if (!states.length) return r.engine?.presence ?? null;
  return states.some((st) => st.state === "on");
};

const luxOf = (hass, r) => {
  const vals = active(r, "illuminance").map((e) => Number(hass.states[e.entity_id]?.state)).filter(Number.isFinite);
  return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
};

const lampColor = (st) => {
  const a = st?.attributes || {};
  if (st?.state !== "on") return "";
  if (a.rgb_color && a.color_mode !== "color_temp") return `rgb(${a.rgb_color.join(",")})`;
  return a.color_temp_kelvin ? kelvinToHex(a.color_temp_kelvin) : "var(--avantium-bulb, #ffd54f)";
};

// ------------------------------------------------------------------- card
class AvantiumCard extends HTMLElement {
  static block = "room";

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    // Rows that act as buttons (role="button"): Entrée or Espace too.
    this.shadowRoot.addEventListener("keydown", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches?.('[role="button"][data-act]')) { ev.preventDefault(); ev.target.click(); }
    });
    this.shadowRoot.addEventListener("change", (ev) => this._onChange(ev));
    this.shadowRoot.addEventListener("input", (ev) => this._onInput(ev));
    this.shadowRoot.addEventListener("pointerdown", (ev) => this._slideStart(ev));
  }

  get block() {
    return this.constructor.block;
  }

  setConfig(config) {
    if (!config || !config.area) throw new Error("Indiquez la pièce : area: <id de la pièce>");
    this._config = { mode: "detaille", ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = roomStore(hass);
      this._unsub = this._store.subscribe(() => this._render());
    }
    this._store.attach(hass);
    // Live states (lamps, sensors) without waiting for the store.
    const r = this._room();
    if (r) {
      const ids = [...r.equipment.filter((e) => e.source === "etiquette" && !e.excluded).map((e) => e.entity_id), ...(r.air?.sensors || []).map((x) => x.entity_id), ...(r.windows || []).map((w) => w.entity_id)];
      const sig = ids.map((id) => { const s = hass.states[id]; return s ? `${s.state}|${s.attributes.brightness}|${s.attributes.color_temp_kelvin}|${s.attributes.rgb_color}|${s.attributes.current_position}` : ""; }).join(";");
      if (sig !== this._sig) {
        this._sig = sig;
        this._render();
      }
    } else if (!this.shadowRoot.innerHTML) this._render();
  }

  connectedCallback() {
    if (this._store && !this._unsub) this._unsub = this._store.subscribe(() => this._render());
    // "depuis 12 min", countdowns: refresh the text every 30 s.
    this._tick ||= setInterval(() => { if (!this._pop) this._render(); }, 30_000);
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
    clearInterval(this._tick);
    this._tick = null;
  }

  getCardSize() {
    if (this._config?.mode === "compact") return 1;
    return { room: 8, power: 2, ambiance: 2, dimmer: 2, presence: 2, lights: 3, air: 4 }[this.block] || 2;
  }

  getGridOptions() {
    const mural = lookOf(this._config, this._store?.data).densite === "mural";
    return this._config?.mode === "compact" ? { columns: 6, rows: mural ? "auto" : 1, min_rows: 1 } : { columns: 12, min_columns: 6 };
  }

  static getConfigElement() {
    return document.createElement("avantium-card-editor");
  }

  static getStubConfig(hass) {
    const store = hass ? roomStore(hass) : null;
    const first = store?.data?.rooms.find((r) => r.managed);
    return { area: first?.area_id || "", mode: "compact" };
  }

  _room() {
    return this._store?.room(this._config?.area);
  }

  // --------------------------------------------------------------- actions
  async _act(changes) {
    try {
      this._error = null;
      await this._store.act({ area_id: this._room().area_id, ...changes });
    } catch (err) {
      this._error = err.message || String(err);
      this._render();
    }
  }

  _service(domain, service, data) {
    this._hass.callService(domain, service, data).catch((err) => { this._error = err.message; this._render(); });
  }

  _moreInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  _onClick(ev) {
    const el = ev.target.closest("[data-act]");
    if (!el || this._slid) { this._slid = false; return; }
    const r = this._room();
    if (!r?.engine) return;
    const { act, value, entity } = el.dataset;
    if (act !== "pop" && act !== "close") window.dispatchEvent(new CustomEvent("haptic", { detail: "light" }));
    switch (act) {
      case "power": this._act({ action: "power", on: !r.engine.on }); break;
      case "control": this._act({ action: "room_control", control: value }); break;
      case "auto-item":
        if (value === "lighting") this._act({ action: "room_control", control: r.engine.control === "auto" ? "manuel" : "auto" });
        else if (value === "power") this._act({ action: "auto_power", on: !r.engine.auto_power });
        else if (r.engine.covers?.auto && r.engine.covers.override_until) this._act({ action: "resume_covers" });
        else this._act({ action: "set_prefs", changes: { covers_auto: !r.engine.covers?.auto } });
        break;
      case "automations": this._act({ action: "automations", on: value === "on" }); break;
      case "toggle-auto-power": this._act({ action: "auto_power", on: !r.engine.auto_power }); break;
      case "toggle-control": this._act({ action: "room_control", control: r.engine.control === "auto" ? "manuel" : "auto" }); break;
      case "ambiance": this._close(); this._act({ action: "room_control", ambiance: value }); break;
      case "profile": this._act({ action: "room_control", profile: value }); break;
      case "sleep": this._act({ action: "sleep", on: value === "on" }); break;
      case "cover": this._act({ action: "cover", service: value, entity_id: entity || undefined }); break;
      case "resume-covers": this._act({ action: "resume_covers" }); break;
      case "covers-auto":
        if (r.engine.covers.auto && r.engine.covers.override_until) this._act({ action: "resume_covers" });
        else this._act({ action: "set_prefs", changes: { covers_auto: !r.engine.covers.auto } });
        break;
      case "toggle-profile": this._act({ action: "room_control", profile: r.engine.profile === "sommeil" ? "standard" : "sommeil" }); break;
      case "presence": this._act({ action: "set_presence", present: { on: true, off: false, planning: "planning", capteur: null }[value] }); break;
      case "pop": this._airOpen = null; this._open(value); break;
      case "air-expand": this._airExpand(value); break;
      case "batt-done": this._act({ action: "battery_replaced", id: value }); break;
      case "close": this._close(); break;
      case "lamp": this._service("light", "toggle", { entity_id: entity }); break;
      case "more-info": this._close(); this._moreInfo(entity); break;
      case "room-info": { const id = r.engine_entities?.find((x) => x.startsWith("light.")); if (id) { this._close(); this._moreInfo(id); } break; }
      default:
    }
  }

  _onChange(ev) {
    const el = ev.target;
    const { act, entity } = el.dataset;
    if (act === "white") this._act({ action: "set_prefs", changes: { white_kelvin: Number(el.value) } });
    else if (act === "lamp-k") this._service("light", "turn_on", { entity_id: entity, color_temp_kelvin: Number(el.value) });
  }

  _onInput(ev) {
    const el = ev.target;
    if (el.dataset.act === "white") {
      const out = this.shadowRoot.querySelector(".white-out");
      if (out) out.textContent = `${el.value} K`;
    }
  }

  // ---------------------------------------------------------------- popup
  _open(kind) {
    this._pop = kind;
    this._renderPop();
    const dlg = this.shadowRoot.querySelector("dialog");
    if (dlg && !dlg.open) dlg.showModal();
  }

  _close() {
    const dlg = this.shadowRoot.querySelector("dialog");
    if (dlg?.open) dlg.close();
    this._pop = null;
  }

  /**
   * Drag a level bar (Bubble style): anywhere on a `[data-slide]` element.
   * data-slide="dimmer" drives the room dimmer, "lamp" one lamp. A tap on a
   * bar (not a pill) sets the level where it lands.
   */
  _slideStart(ev) {
    const bar = ev.target.closest("[data-slide]");
    if (!bar || ev.target.closest("[data-act]")) return;
    const r = this._room();
    const rect = bar.getBoundingClientRect();
    const startX = ev.clientX;
    const fill = bar.querySelector(".fill");
    const out = bar.dataset.out ? this.shadowRoot.getElementById(bar.dataset.out) : bar.querySelector(".pill-state");
    const isPill = bar.classList.contains("pill");
    const at = (x) => Math.round(Math.max(0, Math.min(100, ((x - rect.left) / rect.width) * 100)));
    let level = null;
    this._dragging = true;
    const show = (lvl) => {
      fill.style.width = `${lvl}%`;
      if (bar.dataset.slide === "dimmer") bar.closest(".panel")?.style.setProperty("--fill", lvl);
      if (out) out.textContent = lvl ? `${lvl} %` : "Off";
    };
    const move = (e) => {
      if (Math.abs(e.clientX - startX) < 4 && level === null) return;
      level = at(e.clientX);
      show(level);
    };
    const up = (e) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      this._dragging = false;
      if (level === null && !isPill) {
        level = at(e.clientX);
        show(level);
      }
      if (level === null) return;
      this._slid = true;
      setTimeout(() => { this._slid = false; }, 50);
      if (bar.dataset.slide === "dimmer") this._act({ action: "dimmer", level, profile: r.engine.profile });
      else {
        const entity_id = bar.dataset.entity;
        this._service("light", level ? "turn_on" : "turn_off", level ? { entity_id, brightness_pct: level } : { entity_id });
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // ---------------------------------------------------------------- render
  _render() {
    if (!this._config || this._dragging) return;
    const store = this._store;
    const r = this._room();
    let body;
    const msg = (icon, text) => `<div class="msg"><span class="msg-icon"><ha-icon icon="${icon}"></ha-icon></span><span>${text}</span></div>`;
    if (!store?.data) body = store?.error ? msg("mdi:alert-circle-outline", `Avantium : ${esc(store.error)}`) : `<div class="msg skel"><span class="sk sk-dot"></span><span class="sk-lines"><span class="sk" style="width:45%"></span><span class="sk" style="width:65%;height:10px"></span></span></div>`;
    else if (!r) body = msg("mdi:home-search-outline", `Pièce « ${esc(this._config.area)} » introuvable dans Avantium.`);
    else if (!r.managed || !r.engine) body = msg("mdi:home-plus-outline", `« ${esc(r.name)} » n'est pas encore gérée par Avantium.`);
    else body = this._config.mode === "compact" ? this._compact(r) : this._detailed(r);
    const look = lookOf(this._config, store?.data);
    const glow = r && store?.data ? this._accent(r, look) : "";
    if (!this.shadowRoot.querySelector("dialog")) {
      this.shadowRoot.innerHTML = `<style>${STYLES}</style><ha-card></ha-card><dialog></dialog>`;
      const dlg = this.shadowRoot.querySelector("dialog");
      dlg.addEventListener("close", () => { this._pop = null; });
      // Phone: the popup is a bottom sheet, pulled down by its head to close.
      dlg.addEventListener("pointerdown", (e) => {
        if (!window.matchMedia("(max-width: 600px)").matches || e.target.closest("button, input, select")) return;
        if (!e.target.closest(".grabber, .sheet-head")) return;
        const sheet = dlg.querySelector(".sheet");
        const y0 = e.clientY;
        let dy = 0;
        const move = (ev) => { dy = Math.max(0, ev.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          sheet.style.transform = "";
          if (dy > 80) this._close();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
      });
    }
    const card = this.shadowRoot.querySelector("ha-card");
    card.className = `${this._config.mode === "compact" ? "compact" : ""} ${glow ? "lit" : ""} shape-${look.forme} bg-${look.fond} dens-${look.densite}`;
    card.style.setProperty("--glow", glow || "transparent");
    // Targeted update (Bubble style): only what changed is touched.
    morph(card, `${body}${this._error ? `<div class="err">${esc(this._error)}</div>` : ""}`);
    if (this._pop) this._renderPop();
  }

  _renderPop() {
    const dlg = this.shadowRoot.querySelector("dialog");
    const r = this._room();
    if (!dlg || !r?.engine) return;
    const glow = this._accent(r, lookOf(this._config, this._store.data));
    dlg.style.setProperty("--glow", glow || "transparent");
    const [icon, title, sub, body] = {
      presence: () => this._popPresence(r),
      automations: () => this._popAutomations(r),
      lamps: () => this._popLamps(r),
      ambiances: () => this._popAmbiances(r, false),
      "ambiances-all": () => this._popAmbiances(r, true),
      batteries: () => this._popBatteries(r),
      unreachable: () => this._popUnreachable(r),
      air: () => this._popAir(r),
      covers: () => [`<ha-icon icon="mdi:window-shutter"></ha-icon>`, "Volets", "", r.engine.covers ? this._coversD(r, true) : `<div class="msg">Aucun volet dans cette pièce.</div>`],
    }[this._pop]?.() || ["", "", "", ""];
    morph(dlg, `<div class="sheet" tabindex="-1" autofocus>
      <div class="grabber" aria-hidden="true"></div>
      <div class="sheet-head"><span class="sheet-icon">${icon}</span><div class="sheet-title"><b>${esc(title)}</b><span>${esc(r.name)}${sub ? ` · ${sub}` : ""}</span></div>
        <button class="round" data-act="close" aria-label="Fermer"><ha-icon icon="mdi:close"></ha-icon></button></div>
      ${body}</div>`);
  }

  /** Accent colour of a lit room: the real light, the ambiance colour, or a fixed one. */
  _accent(r, look) {
    if (!r?.engine?.on) return "";
    if (look.accent === "fixe" && /^#[0-9a-f]{6}$/i.test(look.couleur || "")) return look.couleur;
    if (look.accent === "ambiance") return this._store.data.ambiances?.find((a) => a.id === r.engine.ambiance)?.color || glowOf(r, this._store.data);
    return glowOf(r, this._store.data);
  }

  _title(r) {
    return esc(this._config.name || (this.block === "room" ? r.name : `${BLOCK_NAMES[this.block]} · ${r.name}`));
  }

  _detailed(r) {
    if (this.block !== "room") return this[`_${this.block}D`](r);
    const show = this._config.show || BLOCKS;
    const has = (b) => show.includes(b);
    const coversHere = has("covers") && r.engine.covers?.entities?.length;
    const bar = [has("presence") ? this._presenceBits(r) : "", has("power") ? this._powerBits(r, has("dimmer")) : "", this._leakChip(r), this._batteryChip(r), this._unreachChip(r), this._config.air !== false ? this._airChip(r) : ""].join("");
    const light = [has("dimmer") ? this._dimmerD(r, true) : "", has("lights") ? this._lightsD(r, true) : ""].join("");
    return `${bar ? `<div class="chipbar">${bar}</div>` : ""}
      ${has("power") ? `<div class="reason-line">${this._reason(r)}</div>` : ""}
      <div class="cols" data-key="cols"><div class="col" data-key="col-a">
      ${light ? `${this._section("mdi:lightbulb-outline", this._config.name || "Éclairage")}${light}` : ""}
      ${has("covers") && r.engine.covers ? `${this._section("mdi:window-shutter", "Volets")}${this._coversD(r, true)}` : ""}
      </div><div class="col" data-key="col-b">
      ${has("ambiance") ? `${this._section("mdi:creation-outline", "Ambiances")}${this._ambianceD(r, true)}` : ""}
      </div></div>`;
  }

  _compact(r) {
    return this[`_${this.block}C`].call(this, r);
  }

  _section(icon, label) {
    return `<div class="section"><ha-icon icon="${icon}"></ha-icon><span>${esc(label)}</span><i></i></div>`;
  }

  _reason(r) {
    const en = r.engine;
    return `<ha-icon icon="${en.control === "auto" ? "mdi:robot-outline" : "mdi:hand-back-right-outline"}"></ha-icon>${esc(en.reason || "")}`;
  }

  _subtitle(r) {
    const en = r.engine;
    const amb = this._store.data.ambiances?.find((a) => a.id === en.ambiance);
    // The temperature really applied (Naturel follows the dimmer); the tiles show the references.
    const k = en.kelvin ? ` · ${en.kelvin} K` : en.ambiance === "naturel" ? ` · ${r.reference_k} K` : en.ambiance === "blanc" ? ` · ${r.prefs.white_kelvin} K` : "";
    if (en.phase === "endormissement") return "Endormissement en cours";
    if (en.phase === "reveil") return "Réveil en cours";
    return `${en.control === "auto" ? "Auto" : "Manuel"} · ${esc(amb?.name || en.ambiance)}${k}${en.profile === "sommeil" ? " · Sommeil" : ""}`;
  }

  // ----- power: chips (detailed) or an Auto pill with its toggle (compact)
  /** With the dimmer shown, its own power button already turns the room on and off. */
  _powerBits(r, dimmerShown = false) {
    const en = r.engine;
    return `${dimmerShown ? "" : `<button class="chip ${en.on ? "lit" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="mdi:power"></ha-icon>${en.on ? "Allumé" : "Éteint"}</button>`}
      ${this._autoBadge(r)}
      ${r.bedroom ? this._sleepChip(r) : en.profile === "sommeil" ? `<button class="chip blue" data-act="toggle-profile" title="Revenir au profil Standard"><ha-icon icon="mdi:weather-night"></ha-icon>Profil Sommeil</button>` : ""}`;
  }

  /** The room's automations: switching on/off, power, shutters (those that exist). */
  _autoItems(r) {
    const en = r.engine, p = r.prefs || {};
    const mins = (s) => (s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);
    const items = [{ key: "lighting", icon: "mdi:lightbulb-auto-outline", label: "Allumage / extinction des éclairages", on: en.control === "auto",
      text: en.control === "auto" ? `Allume quand quelqu'un entre${p.lux_threshold != null ? ` (sous ${p.lux_threshold} lx)` : ""}, éteint ${p.absence_delay_s ? `après ${mins(p.absence_delay_s)} sans personne` : "dès que la pièce est vide"}` : "À la main : Avantium n'allume ni n'éteint seul" }];
    if (en.auto_power != null) {
      items.push({ key: "power", icon: "mdi:brightness-auto", label: "Puissance des éclairages", on: en.auto_power,
        text: en.auto_power ? (en.on ? `${en.level} %${en.auto_power_how ? ` · ${esc(en.auto_power_how)}` : ""}` : "Calculée au prochain allumage automatique")
          : `À la main${en.on ? ` : ${en.level} %` : ""}${en.auto_preview != null ? ` · l'auto donnerait ${en.auto_preview} %` : ""}` });
    }
    const c = en.covers;
    if (c?.entities?.length) {
      const next = c.next_event ? `${c.next_event.kind === "open" ? "ouverture" : "fermeture"} ${hhmm(c.next_event.at)}` : "";
      const paused = c.auto && !!c.override_until;
      items.push({ key: "covers", icon: "mdi:window-shutter-auto", label: "Ouverture / fermeture des volets", on: c.auto && !paused, paused,
        text: paused ? `En pause jusqu'à ${hhmm(c.override_until)}${next ? ` · puis ${next}` : ""}` : c.auto ? (next ? next.charAt(0).toUpperCase() + next.slice(1) : "Automatique") : "À la main" });
    }
    return items;
  }

  /** One badge for every automation: their icons stacked, lit when active (amber when paused). */
  _autoBadge(r) {
    const items = this._autoItems(r);
    const on = items.filter((i) => i.on).length;
    const cls = on === items.length ? "green" : on || items.some((i) => i.paused) ? "part" : "";
    const stack = items.map((i) => `<i class="${i.on ? "on" : i.paused ? "paused" : "off"}"><ha-icon icon="${i.icon}"></ha-icon></i>`).join("");
    const title = items.map((i) => `${i.label} : ${i.on ? "auto" : i.paused ? "en pause" : "à la main"}`).join("\n");
    return `<button class="chip auto-badge ${cls}" data-act="pop" data-value="automations" title="${esc(title)}"><span class="stack">${stack}</span>${on || items.some((i) => i.paused) ? "Auto" : "Manuel"}</button>`;
  }

  _popAutomations(r) {
    const rows = this._autoItems(r).map((i) => `<div class="option auto-opt">
        <span class="auto-ico ${i.key}"><ha-icon icon="${i.icon}"></ha-icon></span>
        <span><b>${i.label}</b><small>${i.text}</small></span>
        ${i.paused ? `<em class="auto-state pause">Pause</em>` : !i.on ? `<em class="auto-state">Main</em>` : ""}
        <button class="switch ${i.on || i.paused ? "on" : ""}" data-act="auto-item" data-value="${i.key}" role="switch" aria-checked="${i.on}" aria-label="${i.label}"><i></i></button>
      </div>`).join("");
    return [`<ha-icon icon="mdi:auto-mode"></ha-icon>`, "Automatismes", "Ce qu'Avantium décide seul dans cette pièce.",
      `<div class="options">${rows}</div>
      <div class="auto-all"><button class="pri" data-act="automations" data-value="on"><ha-icon icon="mdi:refresh-auto"></ha-icon>Tout en auto et réappliquer</button>
        <button data-act="automations" data-value="off"><ha-icon icon="mdi:hand-back-right-outline"></ha-icon>Tout à la main</button></div>`];
  }

  /** « Auto » pill inside a card: green = Avantium drives, grey = by hand, amber ring = pause. */
  _autoPill(act, on, pause = null) {
    if (pause) return `<button class="auto-pill pause" data-act="${act}" title="Bougé à la main : reprise à ${hhmm(pause.until)}. Touchez pour reprendre maintenant."><span class="ring" style="--left:${pause.left}"></span>Reprise ${hhmm(pause.until)}</button>`;
    return `<button class="auto-pill ${on ? "on" : ""}" data-act="${act}" title="${on ? "Automatique. Touchez pour passer à la main" : "À la main. Touchez pour revenir en automatique et réappliquer"}"><span class="dot"><ha-icon icon="mdi:alpha-a-circle"></ha-icon></span>Auto</button>`;
  }

  /** Bedrooms: Sommeil starts the natural bedtime; pressed again, leaves Sommeil. */
  _sleepChip(r) {
    const en = r.engine;
    const pct = en.transition_progress != null ? ` · ${Math.round(en.transition_progress * 100)} %` : "";
    const [cls, icon, label, title] = {
      endormissement: ["blue", "mdi:weather-night", `Endormissement${pct}`, "Coucher naturel en cours : appuyer pour l'arrêter et sortir du Sommeil"],
      sommeil: ["blue", "mdi:weather-night", en.next_wakeup ? `Sommeil · réveil ${hhmm(en.next_wakeup)}` : "Sommeil", "Appuyer pour sortir du Sommeil"],
      reveil: ["amber", "mdi:weather-sunset-up", `Réveil${pct}`, "Réveil en cours : appuyer pour se lever tout de suite"],
    }[en.phase] || ["", "mdi:weather-night", "Sommeil", "Lancer le coucher naturel"];
    return `<button class="chip ${cls}" data-act="sleep" data-value="${en.phase === "standard" || !en.phase ? "on" : "off"}" title="${title}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`;
  }

  _powerD(r) {
    return `<div class="chipbar">${this._powerBits(r)}</div><div class="reason-line">${this._reason(r)}</div>`;
  }

  _powerC(r) {
    const auto = r.engine.control === "auto";
    return `<div class="pill">
      <button class="pill-icon ${r.engine.on ? "on" : ""}" data-act="power" title="${r.engine.on ? "Éteindre" : "Allumer"}"><ha-icon icon="${esc(this._config.icon || "mdi:lightbulb-auto-outline")}"></ha-icon></button>
      <div class="pill-text" data-act="pop" data-value="automations"><b>${esc(this._config.name || "Auto")}</b><span>Éclairage${this._config.name ? "" : ` · ${esc(r.name)}`}</span></div>
      <button class="switch ${auto ? "on" : ""}" data-act="toggle-control" role="switch" aria-checked="${auto}" aria-label="Éclairage automatique"><i></i></button>
    </div>`;
  }

  // ----- ambiance: tiles (detailed) or a pill opening every ambiance (compact)
  _tiles(r) {
    // Ambiances hidden for this room are left out (the active one always stays).
    const hidden = new Set((r.ambiance_hidden || []).filter((id) => id !== r.engine.ambiance));
    const catalogue = (this._store.data.ambiances || []).filter((a) => !hidden.has(a.id));
    const byId = Object.fromEntries(catalogue.map((a) => [a.id, a]));
    // Order: the room's own (Préférences › Ordre des ambiances), else the catalogue's.
    // Fixed either way, so a tap never moves the tile under the finger.
    const custom = (r.ambiance_order || []).filter((id) => byId[id]);
    const list = [...custom.map((id) => byId[id]), ...catalogue.filter((a) => !custom.includes(a.id))];
    let picked;
    if (custom.length) {
      // Ordered room: the first five are its favourites; the active one stays visible.
      const first = list.slice(0, 5).map((a) => a.id);
      const active = r.engine.ambiance;
      if (byId[active] && !first.includes(active)) first.splice(4, 1, active);
      picked = new Set(first);
    } else {
      // Default: Naturel, Blanc and the most recent themes.
      picked = new Set(["naturel", "blanc"].filter((id) => byId[id]));
      for (const id of [r.engine.ambiance, ...(r.recent_ambiances || []), ...list.map((a) => a.id)]) {
        if (picked.size >= 5) break;
        if (byId[id]) picked.add(id);
      }
    }
    return { shown: list.filter((a) => picked.has(a.id)), rest: list.filter((a) => !picked.has(a.id)), list };
  }

  _tile(a, active, r) {
    const sub = a.id === "naturel" && r?.reference_k ? `${r.reference_k} K` : a.id === "blanc" && r?.prefs?.white_kelvin ? `${r.prefs.white_kelvin} K` : "";
    const pal = (a.palette || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
    const strip = pal.length ? `<i class="pal" style="background:linear-gradient(90deg,${pal.length > 1 ? pal.join(",") : `${pal[0]},${pal[0]}`})"></i>` : "";
    return `<button class="tile ${active ? "active" : ""}" data-act="ambiance" data-value="${esc(a.id)}" style="--c:${esc(a.color)}"><ha-icon icon="${esc(a.icon)}"></ha-icon><span>${esc(a.name)}${sub ? `<small>${sub}</small>` : ""}</span>${strip}</button>`;
  }

  _ambianceExtras(r) {
    const en = r.engine;
    const effects = Object.entries(en.effects || {});
    const lamp = (id) => r.equipment.find((e) => e.entity_id === id)?.name || id;
    return `${en.ambiance === "blanc" ? `<div class="row-slider"><span>Blanc</span><input type="range" min="1500" max="6500" step="100" value="${r.prefs.white_kelvin}" data-act="white" style="--track:${kelvinGradient(1500, 6500)}"><output class="white-out">${r.prefs.white_kelvin} K</output></div>` : ""}

      ${effects.length ? `<div class="note">${effects.map(([id, fx]) => `${esc(lamp(id))} · <b>${esc(fx)}</b>`).join(" · ")}</div>` : ""}`;
  }

  _ambianceD(r, inRoom = false) {
    const { shown, rest } = this._tiles(r);
    return `${inRoom ? "" : this._section(this._config.icon || "mdi:creation-outline", this._config.name || "Ambiances")}
      <div class="tiles">${shown.map((a) => this._tile(a, a.id === r.engine.ambiance, r)).join("")}
        ${rest.length ? `<button class="tile more" data-act="pop" data-value="ambiances"><ha-icon icon="mdi:dots-horizontal"></ha-icon><span>Autres · ${rest.length}</span></button>` : ""}</div>
      ${this._ambianceExtras(r)}`;
  }

  _ambianceC(r) {
    const amb = this._store.data.ambiances?.find((a) => a.id === r.engine.ambiance) || {};
    return `<div class="pill" style="--c:${esc(amb.color || "#888")}">
      <button class="pill-icon amb ${r.engine.on ? "on" : ""}" data-act="pop" data-value="ambiances-all" title="Changer d'ambiance"><ha-icon icon="${esc(amb.icon || DEFAULT_ICONS.ambiance)}"></ha-icon></button>
      <div class="pill-text" data-act="pop" data-value="ambiances-all"><b>${this._title(r)}</b><span>${esc(amb.name || "")}</span></div>
      <button class="pill-btn" data-act="pop" data-value="ambiances-all" aria-label="Toutes les ambiances"><ha-icon icon="mdi:chevron-right"></ha-icon></button>
    </div>`;
  }

  _popAmbiances(r, all) {
    const t = this._tiles(r);
    const list = all ? t.list : t.rest;
    const custom = (r.ambiance_order || []).length;
    return [`<ha-icon icon="mdi:creation-outline"></ha-icon>`, all ? "Ambiances" : "Autres ambiances", custom ? "Dans l'ordre choisi pour la pièce" : "Une ambiance choisie rejoint les récentes de la pièce",
      `<div class="tiles">${list.map((a) => this._tile(a, a.id === r.engine.ambiance, r)).join("")}</div>${all ? this._ambianceExtras(r) : ""}`];
  }

  // ----- dimmer: the lighting card (detailed) or a slider pill (compact)
  _dimmerD(r) {
    const en = r.engine;
    const lvl = en.on ? en.level : 0;
    const can = active(r, "light").length;
    const ghost = en.on && en.auto_power === false && en.auto_preview != null;
    return `<div class="panel soft-fill" style="--fill:${lvl}">
      <div class="panel-head">
        <button class="head-icon ${en.on ? "on" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="${esc(this._config.icon || (en.profile === "sommeil" ? "mdi:weather-night" : "mdi:lightbulb-on-outline"))}"></ha-icon></button>
        <div class="head-text" data-act="room-info"><b>${this.block === "room" ? esc(r.name) : this._title(r)}</b><span>${en.on || en.phase === "reveil" ? this._subtitle(r) : en.phase === "sommeil" ? "Sommeil" : "Éteint"}</span></div>
        <span class="big-level" id="lvl">${lvl ? `${lvl} %` : "Off"}</span>
        ${en.auto_power != null ? this._autoPill("toggle-auto-power", en.auto_power) : ""}
        <button class="round" data-act="pop" data-value="lamps" aria-label="Régler chaque lampe"><ha-icon icon="mdi:tune-variant"></ha-icon></button>
      </div>
      <div class="bar ${can ? "" : "disabled"}" ${can ? `data-slide="dimmer" data-out="lvl"` : ""}><div class="fill" style="width:${lvl}%"></div><div class="knob"></div>${ghost ? `<span class="ghost" style="left:${en.auto_preview}%"></span>` : ""}</div>
      ${en.on && en.auto_power != null ? `<div class="card-hint">${en.auto_power
        ? `<ha-icon icon="mdi:auto-fix"></ha-icon>${esc(en.auto_power_how || "Puissance automatique")}`
        : `<ha-icon icon="mdi:hand-back-right-outline"></ha-icon>À la main${en.auto_preview != null ? ` · <span class="ghost-txt">auto ${en.auto_preview} %</span>` : ""}`}</div>` : ""}
    </div>`;
  }

  _dimmerC(r, subs = null) {
    const en = r.engine;
    const lvl = en.on ? en.level : 0;
    const amb = this._store.data.ambiances?.find((a) => a.id === en.ambiance);
    const ghost = en.on && en.auto_power === false && en.auto_preview != null;
    const k = en.kelvin || (en.ambiance === "naturel" ? r.reference_k : en.ambiance === "blanc" ? r.prefs?.white_kelvin : null);
    const phase = en.phase === "endormissement" ? "Endormissement" : en.phase === "reveil" ? "Réveil" : null;
    const sub = !en.on ? (en.phase === "sommeil" ? "Sommeil" : "Éteint")
      : ghost ? `À la main · <span class="ghost-txt">auto ${en.auto_preview} %</span>`
      : [phase, amb?.name && esc(amb.name), k ? `${k} K` : null, en.control === "manuel" && !phase ? "Manuel" : null].filter(Boolean).join(" · ");
    const icon = this._config.icon || (this.block === "room" ? (r.icon || (r.bedroom ? "mdi:bed-outline" : DEFAULT_ICONS.room)) : "mdi:lightbulb-on-outline");
    const tail = subs != null ? subs
      : `${en.on && en.auto_power != null ? this._autoPill("toggle-auto-power", en.auto_power) : ""}
        <button class="pill-btn" data-act="pop" data-value="lamps" aria-label="Régler chaque lampe"><ha-icon icon="mdi:tune-variant"></ha-icon></button>`;
    return `<div class="pill dimmer-pill" data-slide="dimmer">
      <div class="fill" style="width:${lvl}%"></div>
      ${ghost ? `<span class="ghost" style="left:${en.auto_preview}%" title="Niveau que donnerait l'automatique"></span>` : ""}
      <button class="pill-icon ${en.on ? "on" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="${esc(icon)}"></ha-icon></button>
      <div class="pill-text nohit"><b>${this._title(r)}</b><span>${subs != null ? `<span class="pill-state">${lvl ? `${lvl} %` : ""}</span>${lvl ? "· " : ""}` : ""}${sub}</span></div>
      ${subs != null ? "" : `<span class="pill-level pill-state">${lvl ? `${lvl} %` : "Off"}</span>`}
      ${tail}
    </div>`;
  }

  /** Room pill: the dimmer, with Bubble-style sub-buttons (chosen in the editor). */
  _roomC(r) {
    const en = r.engine;
    const want = Array.isArray(this._config.sub_buttons) ? this._config.sub_buttons : SUB_DEFAULT;
    const amb = this._store.data.ambiances?.find((a) => a.id === en.ambiance);
    const btn = (act, value, icon, tone, label, extra = "") => `<button class="sub-btn ${tone}" data-act="${act}" ${value ? `data-value="${value}"` : ""} aria-label="${label}" title="${label}" ${extra}><ha-icon icon="${icon}"></ha-icon></button>`;
    const html = want.map((key) => {
      if (key === "presence") {
        const { p, label } = this._presenceState(r);
        return btn("pop", "presence", p ? "mdi:account" : "mdi:account-off-outline", p ? "amber" : "", `Présence : ${label}`);
      }
      if (key === "covers") {
        const c = en.covers;
        if (!c) return "";
        const pos = c.position;
        return btn("pop", "covers", pos ? "mdi:window-shutter-open" : "mdi:window-shutter", pos ? "sky" : "", `Volets${pos != null ? ` : ${pos} %` : ""}`);
      }
      if (key === "ambiance") return btn("pop", "ambiances-all", amb?.icon || DEFAULT_ICONS.ambiance, "amb", `Ambiance : ${amb?.name || ""}`, `style="--c:${esc(amb?.color || "#888")}"`);
      if (key === "auto") {
        const on = this._autoItems(r).filter((i) => i.on).length;
        return btn("pop", "automations", "mdi:auto-mode", on ? "green" : "", "Automatismes");
      }
      if (key === "sleep") return r.bedroom ? btn("sleep", en.phase === "standard" || !en.phase ? "on" : "off", "mdi:weather-night", en.phase && en.phase !== "standard" ? "blue" : "", "Sommeil") : "";
      if (key === "lamps") return btn("pop", "lamps", "mdi:tune-variant", "", "Régler chaque lampe");
      return "";
    }).join("");
    const b = r.battery_alert;
    const wet = leaksOf(this._hass, r);
    const leak = wet.length ? `<button class="sub-btn leak" data-act="more-info" data-entity="${esc(wet[0].entity_id)}" title="Fuite d'eau : ${esc(wet.map((l) => l.name).join(", "))}" aria-label="Fuite d'eau"><ha-icon icon="${LEAK_ICON}"></ha-icon></button>` : "";
    const batt = leak + (b ? btn("pop", "batteries", batteryIcon(b), `batt ${b.level}`, b.text) : "") + (r.unreachable?.length ? btn("pop", "unreachable", UNREACH_ICON, "unreach", unreachText(r)) : "");
    const a = airBubble(this._hass, r);
    const airBtn = a && this._config.air !== false
      ? `<button class="sub-btn air-pill ${a.level}" data-act="pop" data-value="air" title="${esc(a.title)}" aria-label="${esc(a.title)}"><ha-icon icon="${a.icon}"></ha-icon><span>${esc(a.value)}</span></button>` : "";
    return this._dimmerC(r, batt + airBtn + html);
  }

  // ----- water leak: a red bubble, only while a detector says wet
  _leakChip(r) {
    const wet = leaksOf(this._hass, r);
    return wet.length ? `<button class="chip leak" data-act="more-info" data-entity="${esc(wet[0].entity_id)}" title="${esc(wet.map((l) => l.name).join(", "))}"><ha-icon icon="${LEAK_ICON}"></ha-icon>Fuite d'eau</button>` : "";
  }

  // ----- batteries: a bubble that only shows when a cell or a battery needs a hand
  _batteryChip(r) {
    const b = r.battery_alert;
    return b ? `<button class="chip batt ${b.level}" data-act="pop" data-value="batteries" title="${esc(b.names.join(", "))}"><ha-icon icon="${batteryIcon(b)}"></ha-icon>${esc(b.text)}</button>` : "";
  }

  // ----- unreachable equipment: a grey bubble, only after 10 min without an answer
  _unreachChip(r) {
    const u = r.unreachable || [];
    return u.length ? `<button class="chip unreach" data-act="pop" data-value="unreachable" title="${esc(u.map((i) => i.name).join(", "))}"><ha-icon icon="${UNREACH_ICON}"></ha-icon>${esc(unreachText(r))}</button>` : "";
  }

  _popUnreachable(r) {
    const u = r.unreachable || [];
    const since = (iso) => { const d = new Date(iso); return `depuis ${d.toLocaleDateString("fr-FR") === new Date().toLocaleDateString("fr-FR") ? "" : `le ${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} `}${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`; };
    return [`<ha-icon icon="${UNREACH_ICON}"></ha-icon>`, "Appareils injoignables", u.length ? esc(unreachText(r)) : "Tout répond",
      u.length ? `<div class="options">${u.map((i) => `<button class="option" data-act="more-info" data-entity="${esc(i.entity_id)}"><ha-icon icon="${UNREACH_ICON}"></ha-icon><span><b>${esc(i.name)}</b><small>${[i.kind, since(i.since)].filter(Boolean).map(esc).join(" · ")}</small></span></button>`).join("")}</div>
        <p class="batt-hint">Ces équipements ne répondent plus depuis au moins 10 minutes : Avantium les saute sans bloquer la pièce. Vérifiez leur alimentation ou leur réseau (Wi-Fi, Zigbee). La pastille disparaît d'elle-même dès qu'ils reviennent.</p>`
        : `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:check-network-outline"></ha-icon></span>Tous les équipements de la pièce répondent.</div>`];
  }

  // ----- air quality: a discreet bubble, green while the air is fine
  _airChip(r) {
    const a = airBubble(this._hass, r);
    return a ? `<button class="chip air ${a.level}" data-act="pop" data-value="air" title="${esc(a.title)}"><ha-icon icon="${a.icon}"></ha-icon>${esc(a.value)}${a.level !== "ok" ? `<span class="air-why">${esc(a.text)}</span>` : ""}</button>` : "";
  }

  /** Rows of the room's air measures: a gauge each, a tap unfolds the last 24 h (9A). */
  _airRows(r) {
    const air = r.air || { sensors: [], summary: null };
    const sum = air.summary;
    const settings = this._store.data?.air_settings;
    return air.sensors.map((s) => {
      const issue = sum?.issues.find((i) => i.metric === s.metric);
      const st = this._hass.states[s.entity_id];
      const live = st && !["unavailable", "unknown"].includes(st.state) ? Number(st.state) : s.value;
      const sc = s.level == null ? null : airScale(s.metric, settings, s.index);
      const open = this._airOpen === s.metric;
      // The gauge says where the value stands; words only when something is wrong.
      const facts = issue ? issue.advice : s.level == null ? "Ne répond pas en ce moment" : sc ? "" : "Dans les recommandations";
      const hist = open ? AIR_HIST.get(s.entity_id) : null;
      return `<div class="option air-row ${s.level || "off"} ${open ? "open" : ""}" data-act="air-expand" data-value="${s.metric}" data-key="air-${s.metric}" role="button" tabindex="0" aria-expanded="${open}"><ha-icon icon="${AIR_ICONS[s.metric]}"></ha-icon><span class="air-main"><b>${esc(AIR_NAMES[s.metric])}</b>${sc ? airGauge(sc, live) : ""}${facts ? `<small>${esc(facts)}</small>` : ""}</span><b class="air-val">${esc(airValue(this._hass, s))}</b><ha-icon class="air-chev" icon="mdi:chevron-down"></ha-icon></div>
        ${open ? `<div class="air-more" data-key="air-more-${s.metric}">${hist ? airChart(sc || { min: 0, max: 1, bands: [] }, hist.points) : `<div class="air-chart empty">Chargement des dernières 24 h…</div>`}<button class="wide-btn small" data-act="more-info" data-entity="${esc(s.entity_id)}"><ha-icon icon="mdi:chart-line"></ha-icon>Historique complet</button></div>` : ""}`;
    }).join("");
  }

  _popAir(r) {
    const air = r.air || { sensors: [], summary: null };
    const sum = air.summary;
    return [`<ha-icon icon="mdi:air-filter"></ha-icon>`, "Qualité de l'air", sum ? esc(sum.text) : "",
      air.sensors.length ? `<div class="options">${this._airRows(r)}</div><p class="batt-hint">Touchez une mesure pour voir ses dernières 24 heures. ${this._hass.user?.is_admin ? "Les seuils se règlent dans Avantium › Général › Qualité de l'air." : ""}</p>`
        : `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:air-filter"></ha-icon></span>Aucun capteur de qualité de l'air dans cette pièce.</div>`];
  }

  // ----- air quality card (15A): temperature and humidity large, then a gauge per measure
  _airHead(r) {
    const sens = r.air?.sensors || [];
    const read = (m) => { const x = sens.find((y) => y.metric === m); return x ? airValue(this._hass, x) : ""; };
    const level = r.air?.summary?.level || "ok";
    return { level, temp: read("temperature"), hum: read("humidity"), text: r.air?.summary?.text || (sens.length ? "" : "Aucun capteur") };
  }

  _airD(r) {
    const h = this._airHead(r);
    return `<div class="air-card ${h.level}">
      <div class="air-top"><span class="air-ic"><ha-icon icon="mdi:air-filter"></ha-icon></span>
        <div class="air-t"><b>${this._config.name ? esc(this._config.name) : esc(r.name)}</b><span>${esc(h.text)}</span></div>
        ${h.temp ? `<b class="air-big">${esc(h.temp)}</b>` : ""}${h.hum ? `<span class="air-hum">${esc(h.hum)}</span>` : ""}</div>
      ${(r.air?.sensors || []).length ? `<div class="options">${this._airRows(r)}</div>` : `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:air-filter"></ha-icon></span>Aucun capteur de qualité de l'air dans cette pièce.</div>`}
    </div>`;
  }

  _airC(r) {
    const h = this._airHead(r);
    const a = airBubble(this._hass, r);
    return `<div class="pill air-pill-c ${h.level}" data-act="pop" data-value="air" role="button" tabindex="0">
      <span class="pill-icon air-ic"><ha-icon icon="${a?.icon || "mdi:air-filter"}"></ha-icon></span>
      <div class="pill-text"><b>${this._config.name ? esc(this._config.name) : esc(r.name)}</b><span>${esc(h.text)}</span></div>
      <b class="air-val">${esc(a?.value || [h.temp, h.hum].filter(Boolean).join(" "))}</b></div>`;
  }

  /** Air popup: a measure unfolds to its last 24 hours (one at a time). */
  _airExpand(metric) {
    this._airOpen = this._airOpen === metric ? null : metric;
    if (this._pop === "air") this._renderPop();
    else this._render();
    const s = this._airOpen && this._room()?.air?.sensors.find((x) => x.metric === metric);
    if (!s) return;
    const redraw = () => (this._pop === "air" ? this._renderPop() : this._render());
    airHistory(this._hass, s.entity_id).then(redraw).catch(() => {
      AIR_HIST.set(s.entity_id, { at: Date.now(), points: [] });
      redraw();
    });
  }

  _popBatteries(r) {
    const items = (r.batteries || []).filter((i) => i.alert);
    const row = (i) => {
      const todo = i.kind === "batterie" ? "à recharger" : "à changer";
      const facts = [i.level != null ? `${i.level} %` : "Niveau faible", i.ref ? esc(i.ref) : "", todo].filter(Boolean).join(" · ");
      return `<div class="option batt-row ${i.status}"><ha-icon icon="${batteryIcon(i)}"></ha-icon><span><b>${esc(i.name)}</b><small>${facts}</small></span>
        <button class="wide-btn small" data-act="batt-done" data-value="${esc(i.id)}">${i.kind === "batterie" ? "Rechargée" : "Changée"}</button></div>`;
    };
    const b = r.battery_alert;
    return [`<ha-icon icon="${b ? batteryIcon(b) : "mdi:battery-check-outline"}"></ha-icon>`, "Piles et batteries", b ? esc(b.text) : "Tout va bien",
      items.length ? `<div class="options">${items.map(row).join("")}</div><p class="batt-hint">Une fois la pile changée ou la batterie rechargée, touchez le bouton : la pastille disparaît. Elle reviendrait si l'appareil annonçait encore un niveau bas.</p>`
        : `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:battery-check-outline"></ha-icon></span>Rien à faire : toutes les piles et batteries de la pièce vont bien.</div>`];
  }

  // ----- presence: chips (detailed) or one bubble (compact), choices in a popup
  _presenceState(r) {
    const p = presenceOf(this._hass, r);
    const door = r.manual_presence == null && r.prefs?.door_trigger && (r.engine?.door_sensors || []).length;
    const src = r.manual_presence == null ? (active(r, "presence").length || door ? "capteur" : null) : r.manual_presence === "planning" ? "planning" : "manuel";
    // While the absence countdown runs, the sensor is still counted as a detection.
    const held = src === "capteur" && p === false && r.engine?.pending === "off";
    const label = src === "capteur" ? (r.engine?.presence_source === "porte" && p ? "Porte" : p || held ? "Détecté" : p === false ? "Non détecté" : "Capteur indisponible")
      : src === "planning" ? "Planning"
      : src === "manuel" ? (r.manual_presence ? "Présent" : "Pièce vide")
      : "Présence";
    return { p: held ? true : p, src, label };
  }

  /** Since when the sensors say what they say; until when the room stays lit. */
  _presenceTimes(r, p) {
    const en = r.engine;
    if (en.pending === "off" && en.pending_until) {
      const left = new Date(en.pending_until) - Date.now();
      const total = (r.prefs?.absence_delay_s || 300) * 1000;
      return { off: true, text: `Extinction dans ${span(left)}`, left: Math.max(0, Math.min(1, left / total)) };
    }
    const sensors = active(r, "presence").map((e) => this._hass.states[e.entity_id]).filter((st) => st && st.state !== "unavailable");
    const pick = sensors.filter((st) => (st.state === "on") === !!p);
    const at = Math.max(...(pick.length ? pick : sensors).map((st) => new Date(st.last_changed).getTime()), 0);
    return at && r.manual_presence == null ? { text: `depuis ${span(Date.now() - at)}` } : { text: "" };
  }

  _presenceBits(r) {
    const { p, label } = this._presenceState(r);
    const lux = luxOf(this._hass, r);
    const t = this._presenceTimes(r, p);
    return `<button class="chip ${t.off ? "amber-soft" : ""}" data-act="pop" data-value="presence"><ha-icon icon="${p ? "mdi:account" : "mdi:account-off-outline"}" class="${p ? "amber" : ""}"></ha-icon>${t.off ? esc(t.text) : `${esc(label)}${t.text ? ` <span class="since">· ${esc(t.text.replace("depuis ", ""))}</span>` : ""}`}</button>
      ${lux !== null ? `<span class="chip static"><ha-icon icon="mdi:brightness-5" class="amber"></ha-icon>${lux} lx</span>` : ""}`;
  }

  _presenceD(r) {
    return `<div class="chipbar">${this._presenceBits(r)}</div>`;
  }

  _presenceC(r) {
    const { p, label } = this._presenceState(r);
    const lux = luxOf(this._hass, r);
    const t = this._presenceTimes(r, p);
    const name = this._config.name || r.name;
    const title = t.off ? "Personne" : label.charAt(0).toUpperCase() + label.slice(1);
    return `<div class="pill" data-act="pop" data-value="presence">
      <span class="pill-icon ${p && !t.off ? "presence-on" : ""}"><ha-icon icon="${p && !t.off ? "mdi:account" : "mdi:account-off-outline"}"></ha-icon></span>
      <div class="pill-text"><b>${esc(title)}</b><span><i class="dot ${p && !t.off ? "on pulse" : ""}"></i>${esc(name)}${t.text ? ` · ${esc(t.text)}` : ""}</span></div>
      ${t.off ? `<span class="countdown" style="--left:${t.left}" title="${esc(t.text)}"></span>` : lux !== null ? `<span class="lux"><ha-icon icon="mdi:brightness-5"></ha-icon>${lux} lx</span>` : ""}
    </div>`;
  }

  _popPresence(r) {
    const { p, src, label } = this._presenceState(r);
    const sensors = [...active(r, "presence"), ...(r.prefs?.door_trigger ? active(r, "security").filter((e) => (r.engine?.door_sensors || []).includes(e.entity_id)) : [])];
    const now = r.schedule_now || {};
    const choice = (key, icon, label, sub, on) => `<button class="option ${on ? "active" : ""}" data-act="presence" data-value="${key}"><ha-icon icon="${icon}"></ha-icon><span><b>${label}</b><small>${sub}</small></span>${on ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}</button>`;
    const planSub = !r.schedule_saved ? "Planning à régler dans les Préférences de la pièce" : now.presence ? `Présence prévue${now.presence_until ? ` jusqu'à ${hhmm(now.presence_until)}` : ""}` : `Absence prévue${now.presence_until ? ` jusqu'à ${hhmm(now.presence_until)}` : ""}`;
    return [`<ha-icon icon="${p ? "mdi:account" : "mdi:account-off-outline"}"></ha-icon>`, "Présence",
      `${src === "planning" ? `Planning · ${p ? "présence prévue" : "absence prévue"}` : label}${r.engine.presence_source === "secours" ? " · capteur indisponible, planning utilisé" : ""}`,
      `<div class="options">
        ${sensors.length ? choice("capteur", "mdi:motion-sensor", "Capteur", esc(sensors.map((e) => e.name).join(", ")), src === "capteur") : ""}
        ${choice("on", "mdi:account", "Présent", "Occupé jusqu'à ce que je change", r.manual_presence === true)}
        ${choice("off", "mdi:account-off-outline", "Pièce vide", "La pièce s'éteint et reste éteinte", r.manual_presence === false)}
        ${choice("planning", "mdi:calendar-clock", "Planning", planSub, r.manual_presence === "planning")}
      </div>`];
  }

  // ----- lights: a summary row (detailed) or lamp pills (compact), each lamp in the popup
  _lightsD(r) {
    const lights = active(r, "light");
    const on = lights.filter((e) => this._hass.states[e.entity_id]?.state === "on").length;
    return `<button class="row" data-act="pop" data-value="lamps">
      <ha-icon icon="${esc(this._config.icon || "mdi:tune-variant")}"></ha-icon>
      <span class="head-text"><b>${this.block === "room" ? "Lampes" : this._title(r)}</b><span>${lights.length ? `${on} allumée${on > 1 ? "s" : ""} sur ${lights.length} · profil ${r.engine.profile === "sommeil" ? "Sommeil" : "Standard"}` : "Aucune lampe confirmée"}</span></span>
      <ha-icon icon="mdi:chevron-right"></ha-icon></button>`;
  }

  _lightsC(r) {
    return `<div class="lamp-pills">${active(r, "light").map((e) => {
      const st = this._hass.states[e.entity_id];
      const on = st?.state === "on";
      return `<button class="lamp-pill ${on ? "on" : ""}" data-act="lamp" data-entity="${esc(e.entity_id)}" style="--bulb:${lampColor(st) || "transparent"}" title="${esc(e.name)}"><ha-icon icon="mdi:lightbulb"></ha-icon>${esc(e.name)}</button>`;
    }).join("")}<button class="lamp-pill" data-act="pop" data-value="lamps" aria-label="Régler chaque lampe"><ha-icon icon="mdi:tune-variant"></ha-icon></button></div>`;
  }

  // ----- shutters: Auto volets / pause, then one row per shutter
  _coversState(r) {
    const c = r.engine.covers;
    if (!c.auto) return ["", "Automatisme désactivé"];
    // Manual pause: the chip looks off; a tap resumes the automation.
    if (c.override_until) return ["", `En pause jusqu'à ${hhmm(c.override_until)}`];
    const next = c.next_event ? `${c.next_event.kind === "open" ? "Ouverture" : "Fermeture"} vers ${hhmm(c.next_event.at)}` : "";
    return ["green", next || "Automatique"];
  }

  _coverStatus(st) {
    if (!st) return "introuvable";
    const pos = st.attributes.current_position;
    const word = { open: "Ouvert", closed: "Fermé", opening: "Ouverture…", closing: "Fermeture…", unavailable: "Indisponible" }[st.state] || st.state;
    return typeof pos === "number" && !["opening", "closing"].includes(st.state) ? (pos === 0 ? "Fermé" : pos === 100 ? "Ouvert · 100 %" : `Ouvert à ${pos} %`) : word;
  }

  _coversD(r, inRoom) {
    const c = r.engine.covers;
    // The next opening or closing is said once, in the head line (not on every shutter).
    const open = openWindows(this._hass, r);
    const rows = active(r, "cover").map((e) => {
      const st = this._hass.states[e.entity_id];
      const win = open.find((w) => w.cover === e.entity_id);
      const pos = st?.attributes.current_position;
      const fillPos = typeof pos === "number" ? pos : st?.state === "open" ? 100 : 0;
      const cls = fillPos >= 100 ? "is-open" : fillPos <= 0 ? "is-closed" : "is-partial";
      return `<div class="cover-row soft-fill cover-fill ${cls} ${st?.state === "unavailable" ? "off-line" : ""}" style="--fill:${fillPos}">
        <button class="cover-ico ${cls}" data-act="more-info" data-entity="${esc(e.entity_id)}" style="--pos:${fillPos}"><ha-icon icon="mdi:window-shutter${fillPos > 0 ? "-open" : ""}"></ha-icon></button>
        <div class="cover-text">${win ? `<b class="has-win"><ha-icon class="win-open" icon="${WINDOW_OPEN_ICON}" title="Fenêtre ouverte (${esc(win.name)})"></ha-icon><em class="nm">${esc(e.name)}</em></b>` : `<b>${esc(e.name)}</b>`}<span>${win ? `<em class="win-open-txt">Fenêtre ouverte</em> · ` : ""}${this._coverStatus(st)}</span></div>
        <div class="cover-btns">
          <button class="round" data-act="cover" data-value="open_cover" data-entity="${esc(e.entity_id)}" aria-label="Ouvrir"><ha-icon icon="mdi:arrow-up"></ha-icon></button>
          <button class="round" data-act="cover" data-value="stop_cover" data-entity="${esc(e.entity_id)}" aria-label="Arrêter"><ha-icon icon="mdi:stop"></ha-icon></button>
          <button class="round" data-act="cover" data-value="close_cover" data-entity="${esc(e.entity_id)}" aria-label="Fermer"><ha-icon icon="mdi:arrow-down"></ha-icon></button>
        </div></div>`;
    }).join("");
    const paused = c.auto && c.override_until;
    const total = (r.prefs?.covers_override_min || 120) * 60000;
    const left = paused ? Math.max(0, Math.min(1, (new Date(c.override_until) - Date.now()) / total)) : 0;
    const info = paused ? `<span class="mini"><ha-icon icon="mdi:hand-back-right-outline"></ha-icon>Bougé à la main · touchez « Reprise » pour reprendre maintenant</span>`
      : c.auto && c.next_event ? `<span class="mini"><ha-icon icon="${c.next_event.kind === "open" ? "mdi:weather-sunset-up" : "mdi:weather-sunset-down"}"></ha-icon>${c.next_event.kind === "open" ? "Ouverture" : "Fermeture"} ${hhmm(c.next_event.at)}</span>`
      : !c.auto ? `<span class="mini"><ha-icon icon="mdi:hand-back-right-outline"></ha-icon>À la main</span>` : "";
    return `${inRoom ? "" : this._section("mdi:window-shutter", this._config.name || "Volets")}
      <div class="covers-head">${info}<span class="grow"></span>${open.length ? `<span class="win-badge" title="${esc(open.map((w) => w.name).join(", "))}"><ha-icon icon="${WINDOW_OPEN_ICON}"></ha-icon>${open.length > 1 ? `${open.length} fenêtres ouvertes` : "Fenêtre ouverte"}</span>` : ""}${this._autoPill("covers-auto", c.auto, paused ? { until: c.override_until, left } : null)}</div>
      <div class="covers">${rows}</div>`;
  }

  /** "Auto volets" chip for the top bar of the room (off during a manual pause; a tap resumes). */
  _coversChips(r) {
    const c = r.engine.covers;
    const [tone] = this._coversState(r);
    const title = !c.auto ? "Activer l'automatisme des volets"
      : c.override_until ? `Volet bougé à la main : automatisme en pause jusqu'à ${hhmm(c.override_until)}. Touchez pour le reprendre maintenant.`
      : "Désactiver l'automatisme des volets";
    return `<button class="chip ${tone}" data-act="covers-auto" title="${title}"><ha-icon icon="mdi:window-shutter-auto"></ha-icon>Volets</button>`;
  }

  _coversC(r) {
    const c = r.engine.covers;
    if (!c) return `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:window-shutter-alert"></ha-icon></span><span>Aucun volet dans cette pièce.</span></div>`;
    const [tone, text] = this._coversState(r);
    const pos = c.position;
    const open = openWindows(this._hass, r);
    return `<div class="pill soft-fill cover-fill ${pos == null ? "" : pos >= 100 ? "is-open" : pos <= 0 ? "is-closed" : "is-partial"}" style="--fill:${pos ?? 0}">
      <button class="pill-icon ${tone ? "on" : ""}" data-act="covers-auto" title="Auto volets"><ha-icon icon="mdi:window-shutter-auto"></ha-icon></button>
      <div class="pill-text">${open.length ? `<b class="has-win"><ha-icon class="win-open" icon="${WINDOW_OPEN_ICON}" title="${esc(open.map((w) => w.name).join(", "))} : ouverte"></ha-icon><em class="nm">${this._title(r)}</em></b>` : `<b>${this._title(r)}</b>`}<span>${pos != null ? `${pos} % · ` : ""}${esc(text)}</span></div>
      <button class="pill-btn" data-act="cover" data-value="open_cover" aria-label="Ouvrir"><ha-icon icon="mdi:arrow-up"></ha-icon></button>
      <button class="pill-btn" data-act="cover" data-value="close_cover" aria-label="Fermer"><ha-icon icon="mdi:arrow-down"></ha-icon></button>
    </div>`;
  }

  _popLamps(r) {
    const en = r.engine;
    const lamps = active(r, "light").map((e, i) => {
      const st = this._hass.states[e.entity_id];
      const a = st?.attributes || {};
      const on = st?.state === "on";
      const modes = a.supported_color_modes || [];
      const pct = on ? Math.round(((a.brightness ?? 255) / 255) * 100) : 0;
      const dims = modes.some((m) => m !== "onoff");
      const status = !st ? "introuvable" : st.state === "unavailable" ? "indisponible" : on ? (dims ? `${pct} %` : "On") : "Off";
      return `<div class="lamp ${on ? "on" : ""} ${!st || st.state === "unavailable" ? "off-line" : ""}" style="--bulb:${lampColor(st) || "transparent"}">
        <div class="lamp-head"><button class="bulb" data-act="lamp" data-entity="${esc(e.entity_id)}" aria-label="Allumer ou éteindre ${esc(e.name)}"><ha-icon icon="mdi:lightbulb"></ha-icon></button>
          <button class="lamp-name" data-act="more-info" data-entity="${esc(e.entity_id)}"><b>${esc(e.name)}</b>${a.effect ? `<span>${esc(a.effect)}</span>` : a.color_temp_kelvin && on ? `<span>${a.color_temp_kelvin} K</span>` : ""}</button>
          <span class="lamp-level" id="lamp${i}">${status}</span></div>
        ${dims ? `<div class="bar thin" data-slide="lamp" data-entity="${esc(e.entity_id)}" data-out="lamp${i}"><div class="fill lampfill" style="width:${pct}%"></div><div class="knob"></div></div>` : ""}
        ${modes.includes("color_temp") ? `<input type="range" min="${a.min_color_temp_kelvin || 2000}" max="${a.max_color_temp_kelvin || 6500}" step="50" value="${a.color_temp_kelvin || 3000}" data-act="lamp-k" data-entity="${esc(e.entity_id)}" style="--track:${kelvinGradient(a.min_color_temp_kelvin || 2000, a.max_color_temp_kelvin || 6500)}" aria-label="Température de ${esc(e.name)}">` : ""}
      </div>`;
    }).join("");
    return [`<ha-icon icon="mdi:tune-variant"></ha-icon>`, "Lampes", "Régler une lampe passe la pièce en Manuel",
      `<div class="seg">${[["standard", "Standard", "mdi:white-balance-sunny"], ["sommeil", "Sommeil", "mdi:weather-night"]].map(([k, l, i]) => `<button data-act="profile" data-value="${k}" class="${en.profile === k ? "active" : ""}"><ha-icon icon="${i}"></ha-icon>${l}</button>`).join("")}</div>
      <div class="lamps">${lamps || `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:lightbulb-question-outline"></ha-icon></span><span>Pas encore de lampe : un administrateur les confirme dans la Configuration de la pièce.</span></div>`}</div>
      ${en.control === "manuel" ? `<button class="wide-btn" data-act="control" data-value="auto"><ha-icon icon="mdi:robot-outline"></ha-icon>Revenir en Auto</button>` : ""}`];
  }
}

const define = (name, block, title, description) => {
  const cls = class extends AvantiumCard {
    static block = block;
  };
  if (!customElements.get(name)) customElements.define(name, cls);
  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === name)) {
    window.customCards.push({ type: name, name: `Avantium · ${title}`, description, preview: false, documentationURL: "https://github.com/seubi42/ha-avantium" });
  }
};

define("avantium-room-card", "room", "Pièce", "Toute la pièce (détaillé) ou une pilule variateur avec marche (compact).");
define("avantium-power-card", "power", "Marche", "Allumer, éteindre, Auto ou Manuel, et pourquoi.");
define("avantium-ambiance-card", "ambiance", "Ambiance", "Naturel, Blanc et les ambiances Avantium.");
define("avantium-dimmer-card", "dimmer", "Variateur", "Le variateur de la pièce : puissance par lampe et température.");
define("avantium-presence-card", "presence", "Présence", "Présence, luminosité, et choix manuel ou planning sans capteur.");
define("avantium-lights-card", "lights", "Lampes", "Les lampes de la pièce, une par une.");
define("avantium-covers-card", "covers", "Volets", "Auto volets, pause manuelle et commandes de chaque volet.");
define("avantium-air-card", "air", "Qualité de l'air", "Température et humidité en grand, puis une jauge par mesure (CO₂, COV…) ; touchez-en une pour ses dernières 24 h.");

/** Styles of the visual editors of every Avantium card (light DOM, scoped by .ae). */
export const EDITOR_STYLES = `
      .ae { display: flex; flex-direction: column; gap: 14px; font-size: 14px; }
      .ae select option { background-color: var(--card-background-color, #1c1f26); color: var(--primary-text-color, #e8eaed); }
      .ae label { display: flex; flex-direction: column; gap: 6px; color: var(--secondary-text-color); }
      .ae select, .ae input[type=text] { font: inherit; color: var(--primary-text-color); background: var(--secondary-background-color, #222); border: 1px solid var(--divider-color); border-radius: 8px; padding: 10px; }
      .ae .row { display: flex; gap: 12px; } .ae .row > * { flex: 1; }
      .ae .checks { display: flex; flex-wrap: wrap; gap: 14px; color: var(--primary-text-color); }
      .ae .checks label { flex-direction: row; align-items: center; color: var(--primary-text-color); }
      .ae .hint { font-size: 12px; color: var(--secondary-text-color); }
      .ae details { border-radius: 12px; background: var(--secondary-background-color, rgba(127,127,127,.08)); padding: 4px 12px; }
      .ae summary { cursor: pointer; padding: 8px 0; font-weight: 500; color: var(--primary-text-color); display: flex; align-items: center; gap: 8px; }
      .ae summary ha-icon { --mdc-icon-size: 18px; color: var(--avantium-amber, #ffb547); }
      .ae .look { display: flex; flex-direction: column; gap: 12px; padding: 6px 0 12px; }
      .ae .field { display: flex; flex-direction: column; gap: 6px; color: var(--secondary-text-color); font-size: 13px; }
      .ae .seg { display: flex; padding: 3px; gap: 3px; border-radius: 12px; background: rgba(127,127,127,.14); }
      .ae .seg button { all: unset; cursor: pointer; flex: 1; text-align: center; padding: 7px 6px; border-radius: 9px; font-size: 13px; color: var(--secondary-text-color); }
      .ae .seg button.on { background: rgba(127,127,127,.28); color: var(--primary-text-color); font-weight: 500; }
      .ae .seg button:focus-visible { outline: 2px solid var(--avantium-amber, #ffb547); }
      .ae input[type=color] { width: 48px; height: 32px; border: none; background: none; padding: 0; }
      .ae .sw { display: flex; flex-direction: row; align-items: center; gap: 12px; cursor: pointer; padding: 10px 12px; border-radius: 12px; background: var(--secondary-background-color, rgba(127,127,127,.08)); color: var(--primary-text-color); }
      .ae .sw > span { flex: 1; display: flex; flex-direction: column; gap: 2px; }
      .ae .sw b { font-weight: 500; font-size: 14px; }
      .ae .sw small, .ae .field small, .ae label > small { font-size: 12px; color: var(--secondary-text-color); line-height: 1.35; }
      .ae .sw input { appearance: none; -webkit-appearance: none; flex: none; width: 38px; height: 22px; margin: 0; border-radius: 11px; background: rgba(127,127,127,.35); position: relative; cursor: pointer; transition: background .15s; }
      .ae .sw input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .15s; }
      .ae .sw input:checked { background: var(--avantium-amber, #ffb547); }
      .ae .sw input:checked::after { transform: translateX(16px); }
      .ae .sw input:focus-visible { outline: 2px solid var(--avantium-amber, #ffb547); outline-offset: 2px; }
      .ae .sw.off { opacity: .45; pointer-events: none; }
      .ae .group { display: flex; flex-direction: column; gap: 8px; }
      .ae .gtitle { display: flex; align-items: center; gap: 8px; font-weight: 500; color: var(--primary-text-color); }
      .ae .gtitle ha-icon { --mdc-icon-size: 18px; color: var(--avantium-amber, #ffb547); }
`;

/** YAML of a card, for "Copier pour un tableau". */
export const cardYaml = (type, config) => [`type: custom:${type}`, ...Object.entries(config).map(([k, v]) => (Array.isArray(v) ? `${k}:\n${v.map((x) => `  - ${x}`).join("\n")}` : `${k}: ${v}`))].join("\n");

// ----------------------------------------------------------------- editor
class AvantiumCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = roomStore(hass);
      this._store.subscribe(() => this._render());
    }
    this._store.attach(hass);
    if (!this.innerHTML) this._render();
  }

  _type() {
    return String(this._config?.type || "").replace("custom:", "");
  }

  _render() {
    if (!this._config) return;
    const rooms = this._store?.data?.rooms.filter((r) => r.managed) || [];
    const isRoom = this._type() === "avantium-room-card";
    const show = this._config.show || BLOCKS;
    const subs = Array.isArray(this._config.sub_buttons) ? this._config.sub_buttons : SUB_DEFAULT;
    const custom = this._config.apparence === "sur_mesure";
    const look = lookOf(this._config, this._store?.data);
    const seg = (key, options, value) => `<div class="seg" role="radiogroup">${options.map(([v, label, hint]) => `<button type="button" data-seg="${key}" data-v="${v}" class="${value === v ? "on" : ""}" title="${esc(hint || "")}">${esc(label)}</button>`).join("")}</div>`;
    this.innerHTML = `<style>${EDITOR_STYLES}</style>
    <div class="ae">
      <label>Pièce<select data-k="area">${rooms.length ? "" : `<option value="${this._config.area || ""}">${this._config.area || "Chargement…"}</option>`}${rooms.map((r) => `<option value="${esc(r.area_id)}" ${r.area_id === this._config.area ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select><small>La pièce Avantium que pilote la carte.</small></label>
      <label>Mode<select data-k="mode"><option value="compact" ${this._config.mode === "compact" ? "selected" : ""}>Compact : une pilule minimaliste</option><option value="detaille" ${this._config.mode !== "compact" ? "selected" : ""}>Détaillé : comme dans le panneau Avantium</option></select><small>Compact : une pilule variateur avec ses sous-boutons. Détaillé : les blocs choisis ci-dessous, comme dans le panneau.</small></label>
      <div class="row"><label>Nom (facultatif)<input type="text" data-k="name" value="${esc(this._config.name || "")}" placeholder="Nom de la pièce"></label>
      <label>Icône (facultatif)<input type="text" data-k="icon" value="${esc(this._config.icon || "")}" placeholder="mdi:…"></label></div>
      <div class="hint">Nom et icône remplacent ceux de la pièce sur cette carte seulement ; vides, la carte reprend ceux de la pièce.</div>
      ${isRoom ? `<div><div class="hint">Blocs affichés en mode détaillé</div><div class="checks">${BLOCKS.map((b) => `<label><input type="checkbox" data-show="${b}" ${show.includes(b) ? "checked" : ""}>${BLOCK_NAMES[b]}</label>`).join("")}</div></div>
      <div><div class="hint">Sous-boutons de la pilule (mode compact)</div><div class="checks">${SUB_BUTTONS.map(([b, label]) => `<label><input type="checkbox" data-subbtn="${b}" ${subs.includes(b) ? "checked" : ""}>${label}</label>`).join("")}</div></div>` : ""}
      <details ${custom ? "open" : ""}><summary><ha-icon icon="mdi:palette-swatch-outline"></ha-icon>Apparence · ${custom ? "sur mesure" : "comme la maison"}</summary>
        <div class="look">
          ${seg("apparence", [["maison", "Maison", "Suit Avantium › Général › Apparence"], ["sur_mesure", "Sur mesure", "Réglée pour cette carte seulement"]], custom ? "sur_mesure" : "maison")}
          ${custom ? `${Object.entries(APPEARANCE).map(([key, options]) => `<div class="field">${{ forme: "Forme", fond: "Fond", accent: "Couleur d'accent", densite: "Densité" }[key]}${seg(key, options, look[key])}</div>`).join("")}
          ${look.accent === "fixe" ? `<label class="field">Couleur<input type="color" data-k="couleur" value="${esc(look.couleur)}"></label>` : ""}` : `<div class="hint">Forme ${look.forme}, fond ${look.fond}, accent ${look.accent}, densité ${look.densite}. Se règle pour toutes les cartes dans Avantium › Général › Apparence.</div>`}
        </div></details>
    </div>`;
    this.querySelectorAll("[data-k]").forEach((el) => el.addEventListener("change", () => this._set(el.dataset.k, el.value.trim())));
    this.querySelectorAll("[data-show]").forEach((el) => el.addEventListener("change", () => {
      const next = BLOCKS.filter((b) => this.querySelector(`[data-show=${b}]`).checked);
      this._set("show", next.length === BLOCKS.length ? "" : next);
    }));
    this.querySelectorAll("[data-subbtn]").forEach((el) => el.addEventListener("change", () => {
      const next = SUB_BUTTONS.map(([b]) => b).filter((b) => this.querySelector(`[data-subbtn=${b}]`).checked);
      this._set("sub_buttons", next.join() === SUB_DEFAULT.join() ? "" : next);
    }));
    this.querySelectorAll("[data-seg]").forEach((el) => el.addEventListener("click", () => {
      const { seg: key, v } = el.dataset;
      if (key !== "apparence") return this._set(key, v);
      if (v === "maison") {
        const config = { ...this._config };
        for (const k of ["apparence", ...Object.keys(LOOK_DEFAULTS)]) delete config[k];
        this._config = config;
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
        this._render();
      } else {
        // Sur mesure starts from the house values.
        const house = lookOf({}, this._store?.data);
        this._config = { ...this._config, apparence: "sur_mesure", ...house };
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: this._config }, bubbles: true, composed: true }));
        this._render();
      }
    }));
  }

  _set(key, value) {
    const config = { ...this._config };
    if (value === "" || value == null) delete config[key];
    else config[key] = value;
    this._config = config;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
    if (["accent", "forme", "fond", "densite"].includes(key)) this._render();
  }
}
if (!customElements.get("avantium-card-editor")) customElements.define("avantium-card-editor", AvantiumCardEditor);

// ----------------------------------------------------------------- styles
const STYLES = `
  select option, select optgroup { background-color: var(--card-background-color, #1c1f26); color: var(--primary-text-color, #e8eaed); }
  select option:checked { background-color: var(--primary-color, #03a9f4); color: #fff; }
  select option:disabled { color: var(--secondary-text-color, #9aa0a6); }
  :host { display: block; --av-panel: var(--avantium-surface, var(--ha-card-background, var(--card-background-color, #222326))); --av-soft: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); --av-soft2: color-mix(in srgb, var(--primary-text-color, #fff) 13%, transparent); --av-green: var(--avantium-auto, #2f7d5b); --av-blue: var(--avantium-sleep, #1f6fbf); --av-violet: var(--avantium-ambiance, #8b6cff); --av-amber: var(--avantium-amber, #ffb547); }
  ha-card { display: flex; flex-direction: column; gap: 10px; background: none; border: none; box-shadow: none; padding: 0; color: var(--primary-text-color); container-type: inline-size; }
  /* Detailed room card: one column, two from 820 px wide (what you adjust on the left, the ambiances on the right). */
  .cols { display: flex; flex-direction: column; gap: 10px; }
  .col { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .col:not(:has(*)) { display: none; }
  @container (min-width: 820px) {
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px 22px; align-items: start; }
  }
  ha-icon { --mdc-icon-size: 20px; flex: none; }
  ha-icon.amber { color: var(--av-amber); }
  .msg { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 22px; background: var(--av-panel); color: var(--secondary-text-color); font-size: 13px; }
  .msg-icon { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--av-amber) 14%, transparent); color: var(--av-amber); }
  .sheet .msg { background: var(--av-soft); }
  .msg.skel .sk-dot { width: 40px; height: 40px; border-radius: 50%; flex: none; }
  .msg.skel .sk-lines { flex: 1; display: flex; flex-direction: column; gap: 8px; }
  .msg.skel .sk-lines .sk { height: 12px; }
  .sk { display: block; border-radius: 8px; background: linear-gradient(90deg, var(--av-soft) 0, var(--av-soft2) 40%, var(--av-soft) 80%); background-size: 300% 100%; animation: av-sk 1.6s infinite linear; }
  @keyframes av-sk { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  @media (prefers-reduced-motion: reduce) { .sk { animation: none; } }
  .err { font-size: 12px; color: var(--avantium-danger, var(--error-color, #ef5350)); padding: 0 6px; }
  button { all: unset; cursor: pointer; box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  button:focus-visible { outline: 2px solid var(--av-violet); outline-offset: 2px; }
  /* section title with a rule */
  .section { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 15px; font-weight: 600; }
  .section ha-icon { --mdc-icon-size: 17px; }
  .section i { flex: 1; height: 1px; background: var(--divider-color, #2c2d31); }
  /* chips (pills of the top bar) */
  .chipbar { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
  .chip { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 12px; border-radius: 18px; background: var(--av-panel); font-size: 13px; font-weight: 500; transition: background .25s; }
  .chip:disabled { opacity: .55; cursor: default; }
  .chip ha-icon { --mdc-icon-size: 17px; }
  .chip.static { cursor: default; padding: 0 12px; }
  .chip.green { background: var(--av-green); color: #fff; }
  .chip.part { background: color-mix(in srgb, var(--av-green) 22%, var(--av-panel)); color: color-mix(in srgb, var(--av-green) 45%, #fff); }
  .auto-badge { padding-left: 8px; }
  .stack { display: flex; }
  .stack i { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; margin-left: -7px; border: 2px solid var(--av-panel); background: var(--av-soft2); color: var(--secondary-text-color); opacity: .75; }
  .stack i:first-child { margin-left: 0; }
  .stack i ha-icon { --mdc-icon-size: 14px; }
  .chip.green .stack i { border-color: var(--av-green); background: color-mix(in srgb, #fff 18%, var(--av-green)); color: #fff; opacity: 1; }
  .chip.part .stack i { border-color: color-mix(in srgb, var(--av-green) 22%, var(--av-panel)); }
  .chip.part .stack i.on { background: color-mix(in srgb, var(--av-green) 70%, var(--av-panel)); color: #fff; opacity: 1; }
  .stack i.paused { background: color-mix(in srgb, var(--av-amber) 35%, var(--av-panel)); color: var(--av-amber); opacity: 1; }
  .auto-pill { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px 0 5px; border-radius: 15px; font-size: 12px; font-weight: 600; flex: none;
    background: var(--av-soft); color: var(--secondary-text-color); transition: background .25s; }
  .auto-pill .dot { width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft2); }
  .auto-pill .dot ha-icon { --mdc-icon-size: 16px; }
  .auto-pill.on { background: color-mix(in srgb, var(--av-green) 22%, transparent); color: color-mix(in srgb, var(--av-green) 45%, #fff); }
  .auto-pill.on .dot { background: var(--av-green); color: #fff; }
  .auto-pill.pause { background: color-mix(in srgb, var(--av-amber) 16%, transparent); color: var(--av-amber); padding-left: 6px; }
  .auto-pill .ring { width: 18px; height: 18px; border-radius: 50%; background: conic-gradient(var(--av-amber) calc(var(--left) * 360deg), var(--av-soft2) 0); display: grid; place-items: center; }
  .auto-pill .ring::after { content: ""; width: 12px; height: 12px; border-radius: 50%; background: var(--av-panel); }
  .card-hint { display: flex; align-items: center; gap: 6px; margin-top: -4px; font-size: 12px; color: var(--secondary-text-color); }
  .card-hint ha-icon { --mdc-icon-size: 15px; }
  .ghost-txt { color: color-mix(in srgb, var(--av-green) 45%, #fff); font-weight: 600; }
  .bar .ghost { position: absolute; top: 3px; bottom: 3px; width: 0; border-left: 2px dashed color-mix(in srgb, var(--av-green) 60%, #fff); pointer-events: none; }
  .covers-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .covers-head .grow { flex: 1; }
  .win-badge { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px 0 8px; border-radius: 13px; font-size: 12px; font-weight: 600; color: var(--avantium-danger-text, #ff8a80); background: color-mix(in srgb, var(--avantium-danger, #ef5350) 18%, transparent); animation: av-batt-in .4s ease; }
  .win-badge ha-icon { --mdc-icon-size: 15px; }
  b.has-win { display: flex; align-items: center; gap: 6px; min-width: 0; }
  b.has-win .nm { font-style: normal; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  ha-icon.win-open { --mdc-icon-size: 16px; flex: none; display: flex; color: var(--avantium-danger, #ef5350); }
  .win-open-txt { font-style: normal; color: var(--avantium-danger-text, #ff8a80); font-weight: 600; }
  .covers-head .mini { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--secondary-text-color); }
  .covers-head .mini ha-icon { --mdc-icon-size: 15px; }
  .auto-opt .auto-ico { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--av-amber) 18%, transparent); color: var(--av-amber); }
  .auto-opt .auto-ico.covers { background: color-mix(in srgb, var(--avantium-covers-open, #4fc3f7) 18%, transparent); color: var(--avantium-covers-open, #4fc3f7); }
  .auto-opt small { display: block; color: var(--secondary-text-color); font-size: 12.5px; }
  .auto-state { font-style: normal; font-size: 12px; font-weight: 600; color: var(--secondary-text-color); }
  .auto-state.pause { color: var(--av-amber); }
  .auto-all { display: flex; gap: 8px; margin-top: 12px; }
  .auto-all button { all: unset; cursor: pointer; flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 11px; border-radius: 14px; background: var(--av-soft); font-size: 13px; font-weight: 600; }
  .auto-all button.pri { background: color-mix(in srgb, var(--av-green) 25%, transparent); color: color-mix(in srgb, var(--av-green) 45%, #fff); }
  .auto-all ha-icon { --mdc-icon-size: 18px; }
  .auto-opt .switch.on { background: var(--av-green); }
  .auto-opt:has(.auto-state.pause) .switch.on { background: var(--av-amber); }
  .chip.blue { background: var(--av-blue); color: #fff; }
  .chip.amber { background: var(--avantium-wake, #b7791f); color: #fff; }
  .chip.lit { background: color-mix(in srgb, var(--glow) 35%, var(--av-panel)); }
  .reason-line { display: flex; align-items: center; justify-content: center; gap: 6px; font-size: 12px; color: var(--secondary-text-color); }
  .reason-line ha-icon { --mdc-icon-size: 14px; }
  /* panels */
  .covers { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
  .cover-row { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 18px; background: var(--av-panel); }
  .cover-row.off-line { opacity: .5; }
  /* soft fill (Bubble idea, toned down): the level tints the block, fading out at its edge */
  :is(.panel, .pill, .cover-row).soft-fill { --tint: color-mix(in srgb, var(--glow, #ffcc80) 13%, transparent); background: linear-gradient(90deg, var(--tint) 0, var(--tint) max(0%, calc(var(--fill, 0) * 1% - 12%)), transparent calc(var(--fill, 0) * 1%)) , var(--av-panel); }
  ha-card:not(.lit) .panel.soft-fill { --tint: transparent; }
  /* Shutters, one code everywhere: open = sky blue, closed = slate, partial = blue on the open part only. */
  .soft-fill.cover-fill { --tint: color-mix(in srgb, var(--avantium-covers-open, #4fc3f7) 20%, transparent); }
  .cover-ico { width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: var(--avantium-covers-muted, #8a93a3);
    background: linear-gradient(0deg, var(--avantium-covers-open, #4fc3f7) 0, var(--avantium-covers-open, #4fc3f7) calc(var(--pos, 0) * 1%), var(--avantium-covers-closed, #3a414e) calc(var(--pos, 0) * 1%)); }
  .cover-ico.is-open { color: #0b2a38; }
  .cover-ico.is-partial { color: #fff; }
  .cover-ico.is-partial ha-icon { filter: drop-shadow(0 0 2px #0008); }
  .cover-row.is-closed .cover-text span, .pill.is-closed .pill-text span { color: var(--avantium-covers-muted, #8a93a3); }
  .cover-row.is-open .cover-text span, .cover-row.is-partial .cover-text span, .pill.is-open .pill-text span, .pill.is-partial .pill-text span { color: var(--avantium-covers-open, #4fc3f7); }
  .cover-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .cover-text span { font-size: 12px; color: var(--secondary-text-color); }
  .cover-btns { display: flex; gap: 6px; }
  .panel { display: flex; flex-direction: column; gap: 14px; padding: 16px; border-radius: 22px; background: var(--av-panel); }
  .panel-head { display: flex; align-items: center; gap: 12px; }
  .head-icon { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; color: var(--secondary-text-color); background: var(--av-soft); transition: all .3s; }
  .head-icon.on { color: var(--glow); background: color-mix(in srgb, var(--glow) 18%, transparent); }
  .head-text { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; cursor: pointer; }
  .head-text b { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .head-text span { font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .big-level { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--secondary-text-color); }
  ha-card.lit .big-level { color: color-mix(in srgb, var(--glow) 80%, #fff); }
  .round { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); }
  .row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 22px; background: var(--av-panel); }
  .row > ha-icon { color: var(--secondary-text-color); }
  /* level bars (drag or tap) */
  .bar { position: relative; height: 28px; border-radius: 14px; background: var(--av-soft); cursor: ew-resize; touch-action: pan-y; user-select: none; overflow: hidden; }
  .bar.thin { height: 22px; border-radius: 11px; }
  .bar.disabled { opacity: .4; cursor: default; }
  .bar .fill { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: color-mix(in srgb, var(--glow, #ffcc80) 38%, transparent); transition: width .2s; }
  ha-card:not(.lit) .bar .fill { background: transparent; }
  .bar .lampfill { background: color-mix(in srgb, var(--bulb, #ffcc80) 38%, transparent); }
  .bar .fill { min-width: 28px; }
  .bar.thin .fill { min-width: 22px; }
  .bar .fill::after { content: ""; position: absolute; right: 2px; top: 2px; width: 24px; height: 24px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.4); }
  .bar.thin .fill::after { width: 18px; height: 18px; }
  .bar .knob { display: none; }
  /* ambiance tiles */
  .tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .tile { height: 84px; border-radius: 20px; background: var(--av-panel); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; font-size: 13px; font-weight: 500; text-align: center; padding: 0 6px; transition: background .25s; }
  .tile ha-icon { --mdc-icon-size: 26px; color: var(--c); }
  .tile span { display: flex; flex-direction: column; align-items: center; line-height: 1.25; }
  .tile small { font-size: 11px; font-weight: 400; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .tile.active { background: color-mix(in srgb, var(--av-violet) 32%, var(--av-panel)); font-weight: 600; }
  .tile.more { background: color-mix(in srgb, var(--av-panel) 60%, transparent); color: var(--secondary-text-color); }
  .tile.more ha-icon { color: var(--secondary-text-color); }
  .note { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--secondary-text-color); padding: 0 6px; }
  .note b { color: var(--primary-text-color); font-weight: 500; }
  .sw { width: 12px; height: 12px; border-radius: 50%; }
  .row-slider { display: flex; align-items: center; gap: 12px; font-size: 13px; padding: 10px 16px; border-radius: 22px; background: var(--av-panel); }
  .row-slider input { flex: 1; }
  output { font-variant-numeric: tabular-nums; color: var(--secondary-text-color); font-size: 13px; min-width: 56px; text-align: right; }
  input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 10px; border-radius: 5px; background: var(--track, var(--av-soft)); outline: none; margin: 6px 0; }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.5); cursor: grab; }
  input[type=range]::-moz-range-thumb { width: 18px; height: 18px; border: none; border-radius: 50%; background: #fff; cursor: grab; }
  /* compact bubbles */
  .pill { position: relative; display: flex; align-items: center; gap: 10px; height: 56px; padding: 0 8px 0 6px; border-radius: 28px; background: var(--av-panel); overflow: hidden; box-sizing: border-box; cursor: pointer; }
  .pill[data-slide] { cursor: ew-resize; touch-action: pan-y; user-select: none; }
  .pill .fill { position: absolute; inset: 0 auto 0 0; background: linear-gradient(90deg, color-mix(in srgb, var(--glow, #ffcc80) 20%, transparent) 0, color-mix(in srgb, var(--glow, #ffcc80) 16%, transparent) calc(100% - 40px), transparent 100%); transition: width .2s; pointer-events: none; }
  ha-card:not(.lit) .pill .fill { background: transparent; }
  .pill-icon { position: relative; flex: none; width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); transition: all .3s; }
  .pill-icon.on { background: color-mix(in srgb, var(--glow) 30%, transparent); color: color-mix(in srgb, var(--glow) 85%, #fff); }
  .pill-icon.amb { color: var(--c); }
  .pill-icon.amb.on { background: color-mix(in srgb, var(--c) 28%, transparent); }
  .pill-icon.presence-on { color: var(--av-amber); background: color-mix(in srgb, var(--av-amber) 18%, transparent); }
  .pill-text { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
  .pill-text.nohit { pointer-events: none; }
  .pill-text b { font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pill-text span { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 5px; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--disabled-text-color, #6b6c74); flex: none; }
  .dot.on { background: var(--avantium-presence, #34c38f); }
  .pill-btn { position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); }
  .switch { position: relative; flex: none; width: 40px; height: 24px; margin-right: 8px; border-radius: 12px; background: var(--av-soft2); transition: background .25s; }
  .switch i { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .25s; }
  .switch.on { background: var(--av-violet); }
  .switch.on i { left: 19px; }
  .lamp-pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .lamp-pill { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 14px 0 10px; border-radius: 20px; font-size: 13px; background: var(--av-panel); color: var(--secondary-text-color); transition: all .25s; }
  .lamp-pill.on { color: var(--primary-text-color); background: color-mix(in srgb, var(--bulb) 18%, var(--av-panel)); }
  .lamp-pill.on ha-icon { color: var(--bulb); }
  /* popup */
  dialog { border: none; padding: 0; background: transparent; color: var(--primary-text-color); width: min(440px, calc(100vw - 24px)); max-height: calc(100vh - 48px); font-family: var(--paper-font-body1_-_font-family, inherit); }
  dialog::backdrop { background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
  .sheet:focus { outline: none; }
  .sheet { display: flex; flex-direction: column; gap: 14px; padding: 18px; border-radius: 28px; background: var(--card-background-color, #1c1d20); box-sizing: border-box; }
  .sheet-head { display: flex; align-items: center; gap: 12px; }
  .grabber { display: none; width: 40px; height: 5px; border-radius: 3px; margin: -6px auto 0; background: var(--av-soft2); }
  @media (max-width: 600px) {
    dialog { width: 100vw; max-width: 100vw; margin: auto 0 0; max-height: 90vh; }
    .sheet { border-radius: 28px 28px 0 0; max-height: 90vh; overflow-y: auto; padding-bottom: calc(18px + env(safe-area-inset-bottom, 0px)); animation: av-up .25s ease-out; transition: transform .15s; touch-action: pan-y; }
    .grabber { display: block; }
    .sheet-head { touch-action: none; }
  }
  @keyframes av-up { from { transform: translateY(40px); opacity: .6; } to { transform: none; opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .sheet { animation: none; } }
  .sheet-icon { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); }
  .sheet-icon ha-icon { --mdc-icon-size: 24px; }
  .sheet-title { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .sheet-title b { font-size: 17px; font-weight: 600; }
  .sheet-title span { font-size: 13px; color: var(--secondary-text-color); }
  .sheet .tiles .tile { background: var(--av-soft); }
  .sheet .tiles .tile.active { background: color-mix(in srgb, var(--av-violet) 35%, transparent); }
  .sheet .row-slider { background: var(--av-soft); }
  .options { display: flex; flex-direction: column; gap: 6px; }
  .option { display: flex; align-items: center; gap: 12px; padding: 13px 14px; border-radius: 18px; background: var(--av-soft); }
  .option > span { flex: 1; display: flex; flex-direction: column; line-height: 1.3; }
  .option b { font-size: 15px; font-weight: 600; }
  .option small { font-size: 12px; color: var(--secondary-text-color); }
  .option.active { background: color-mix(in srgb, var(--av-violet) 35%, transparent); }
  .seg { display: flex; padding: 3px; gap: 3px; border-radius: 14px; background: var(--av-soft); }
  .seg button { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px 12px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); }
  .seg button.active { background: var(--av-soft2); color: var(--primary-text-color); }
  .seg ha-icon { --mdc-icon-size: 16px; }
  .lamps { display: flex; flex-direction: column; gap: 8px; overflow-y: auto; }
  .lamp { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: 18px; background: var(--av-soft); }
  .lamp.off-line { opacity: .5; }
  .lamp-head { display: flex; align-items: center; gap: 10px; }
  .lamp-name { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; }
  .lamp-name b { font-size: 14px; font-weight: 600; }
  .lamp-name span { font-size: 12px; color: var(--secondary-text-color); }
  .lamp-level { font-size: 14px; font-weight: 600; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .lamp.on .lamp-level { color: color-mix(in srgb, var(--bulb) 80%, #fff); }
  .bulb { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; color: var(--secondary-text-color); background: var(--av-soft); transition: all .3s; }
  .lamp.on .bulb { color: var(--bulb); background: color-mix(in srgb, var(--bulb) 20%, transparent); }
  .wide-btn { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 12px; border-radius: 16px; background: var(--av-soft); font-size: 14px; font-weight: 600; }
  /* ---- v0.35: premium cards ---- */
  /* dimmer pill: sharp edge, big level, auto ghost (dashed) */
  .pill .fill { background: color-mix(in srgb, var(--glow, #ffcc80) 24%, transparent); box-shadow: inset -2px 0 0 color-mix(in srgb, var(--glow, #ffcc80) 65%, #fff); transition: width .45s cubic-bezier(.2, .8, .2, 1); min-width: 0; }
  ha-card:not(.lit) .pill .fill, .pill .fill[style*="width:0%"] { box-shadow: none; }
  .pill-level { position: relative; flex: none; margin: 0 2px; font-size: 19px; font-weight: 500; font-variant-numeric: tabular-nums; color: var(--secondary-text-color); pointer-events: none; }
  ha-card.lit .pill-level { color: color-mix(in srgb, var(--glow) 75%, #fff); }
  .pill .ghost { position: absolute; top: 7px; bottom: 7px; width: 0; border-left: 2px dashed color-mix(in srgb, var(--av-green) 60%, #fff); pointer-events: none; }
  .pill .auto-pill { position: relative; }
  .pill-text .pill-state { display: inline; }
  /* room pill sub-buttons */
  .sub-btn { position: relative; flex: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); }
  .sub-btn ha-icon { --mdc-icon-size: 18px; }
  .sub-btn.amber { color: var(--av-amber); background: color-mix(in srgb, var(--av-amber) 16%, transparent); }
  .sub-btn.sky { color: var(--avantium-covers-open, #4fc3f7); background: color-mix(in srgb, var(--avantium-covers-open, #4fc3f7) 16%, transparent); }
  .sub-btn.amb { color: var(--c); }
  .sub-btn.green { color: color-mix(in srgb, var(--av-green) 45%, #fff); background: color-mix(in srgb, var(--av-green) 24%, transparent); }
  .sub-btn.blue { color: #fff; background: var(--av-blue); }
  .sub-btn.batt, .chip.batt { color: var(--avantium-battery, #ffb547); background: color-mix(in srgb, var(--avantium-battery, #ffb547) 16%, transparent); }
  .sub-btn.batt.vide, .chip.batt.vide { color: var(--avantium-battery-empty, #ff6b6b); background: color-mix(in srgb, var(--avantium-battery-empty, #ff6b6b) 16%, transparent); }
  .chip.batt { animation: av-batt-in .4s ease; }
  .sub-btn.unreach, .chip.unreach { color: var(--avantium-unreachable, #b0b3bb); background: color-mix(in srgb, var(--avantium-unreachable, #b0b3bb) 14%, transparent); }
  .sub-btn.leak, .chip.leak { color: var(--avantium-danger-text, #ff8a80); background: color-mix(in srgb, var(--avantium-danger, #ef5350) 22%, transparent); animation: av-batt-in .4s ease; }
  /* Air quality: green while fine, orange or red when a measure is out of its recommendations. */
  .chip.air, .sub-btn.air-pill { color: var(--avantium-air-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 14%, transparent); font-variant-numeric: tabular-nums; }
  .chip.air.warn, .sub-btn.air-pill.warn { color: var(--avantium-air-warn, #ffb547); background: color-mix(in srgb, var(--avantium-air-warn, #ffb547) 16%, transparent); }
  .chip.air.alert, .sub-btn.air-pill.alert { color: var(--avantium-air-alert, #ff6b6b); background: color-mix(in srgb, var(--avantium-air-alert, #ff6b6b) 16%, transparent); }
  .chip.air .air-why { font-weight: 400; opacity: .85; }
  .sub-btn.air-pill { width: auto; min-width: 36px; padding: 0 10px 0 8px; border-radius: 18px; display: inline-flex; align-items: center; gap: 3px; font-size: 12px; font-weight: 600; white-space: nowrap; }
  .sub-btn.air-pill ha-icon { --mdc-icon-size: 16px; }
  .air-row { cursor: pointer; }
  .air-row > ha-icon { color: var(--avantium-air-ok, #66bb6a); }
  .air-row.warn > ha-icon, .air-row.warn .air-val { color: var(--avantium-air-warn, #ffb547); }
  .air-row.alert > ha-icon, .air-row.alert .air-val { color: var(--avantium-air-alert, #ff6b6b); }
  .air-row.off { opacity: .6; }
  .air-val { font-size: 15px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .air-card { display: flex; flex-direction: column; gap: 10px; }
  .air-top { display: flex; align-items: center; gap: 12px; }
  .air-ic { flex: none; width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; color: var(--avantium-air-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 16%, transparent); --mdc-icon-size: 22px; }
  .warn .air-ic { color: var(--avantium-air-warn, #ffb547); background: color-mix(in srgb, var(--avantium-air-warn, #ffb547) 16%, transparent); }
  .alert .air-ic { color: var(--avantium-air-alert, #ff6b6b); background: color-mix(in srgb, var(--avantium-air-alert, #ff6b6b) 16%, transparent); }
  .air-t { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .air-t b { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .air-t span { font-size: 12.5px; color: var(--secondary-text-color); }
  .air-big { font-size: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .air-hum { font-size: 14px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .air-pill-c { cursor: pointer; }
  .air-pill-c .pill-icon { color: var(--avantium-air-ok, #66bb6a); }
  .air-pill-c.warn .pill-icon, .air-pill-c.warn .air-val { color: var(--avantium-air-warn, #ffb547); }
  .air-pill-c.alert .pill-icon, .air-pill-c.alert .air-val { color: var(--avantium-air-alert, #ff6b6b); }
  .air-pill-c .air-val { padding-right: 10px; }
  .air-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .air-gauge { position: relative; display: block; height: 6px; border-radius: 3px; overflow: visible; background: var(--av-soft); }
  .air-gauge i { position: absolute; top: 0; bottom: 0; }
  .air-gauge i:first-child { border-radius: 3px 0 0 3px; }
  .air-gauge i:last-of-type { border-radius: 0 3px 3px 0; }
  .air-gauge i.ok, .air-chart rect.ok { background: var(--avantium-air-ok, #66bb6a); fill: var(--avantium-air-ok, #66bb6a); }
  .air-gauge i.warn, .air-chart rect.warn { background: var(--avantium-air-warn, #ffb547); fill: var(--avantium-air-warn, #ffb547); }
  .air-gauge i.alert, .air-chart rect.alert { background: var(--avantium-air-alert, #ff6b6b); fill: var(--avantium-air-alert, #ff6b6b); }
  .air-gauge i { opacity: .55; }
  .air-gauge em { position: absolute; top: 50%; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 3px var(--card-background-color, #1c1d20), 0 1px 3px rgba(0, 0, 0, .5); }
  .air-chev { flex: none; color: var(--secondary-text-color); --mdc-icon-size: 18px; transition: transform .2s; }
  .air-row.open .air-chev { transform: rotate(180deg); }
  .air-row.open { border-radius: 18px 18px 6px 6px; }
  .air-more { margin-top: -6px; padding: 10px 14px 12px; border-radius: 6px 6px 18px 18px; background: var(--av-soft); display: flex; flex-direction: column; gap: 10px; }
  .air-chart svg { display: block; width: 100%; height: 90px; border-radius: 10px; overflow: hidden; }
  .air-chart rect { opacity: .14; }
  .air-chart path { fill: none; stroke: var(--primary-text-color); stroke-width: 2; stroke-linejoin: round; }
  .air-chart.empty { font-size: 12.5px; color: var(--secondary-text-color); padding: 18px 0; text-align: center; }
  .air-axis { display: flex; justify-content: space-between; gap: 8px; margin-top: 4px; font-size: 11px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  @keyframes av-batt-in { from { opacity: 0; transform: scale(.9); } }
  .batt-row > ha-icon { color: var(--avantium-battery, #ffb547); }
  .batt-row.vide > ha-icon { color: var(--avantium-battery-empty, #ff6b6b); }
  .wide-btn.small { flex: none; padding: 8px 14px; font-size: 13px; background: var(--av-soft2); }
  .batt-hint { margin: 10px 4px 0; font-size: 12px; color: var(--secondary-text-color); line-height: 1.4; }
  /* presence: since when, countdown before switching off */
  .dot.pulse { animation: av-pulse 1.8s infinite; }
  @keyframes av-pulse { 0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--avantium-presence, #34c38f) 60%, transparent); } 60% { box-shadow: 0 0 0 6px transparent; } }
  .pill .lux { position: relative; flex: none; display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 11px; margin-right: 4px; border-radius: 16px; background: var(--av-soft); font-size: 12px; font-variant-numeric: tabular-nums; }
  .pill .lux ha-icon { --mdc-icon-size: 15px; color: var(--av-amber); }
  .countdown { position: relative; flex: none; width: 30px; height: 30px; margin-right: 6px; border-radius: 50%; display: grid; place-items: center; background: conic-gradient(var(--av-amber) calc(var(--left) * 360deg), var(--av-soft2) 0); }
  .countdown::after { content: ""; width: 22px; height: 22px; border-radius: 50%; background: var(--av-panel); }
  .chip .since { color: var(--secondary-text-color); font-weight: 400; }
  .chip.amber-soft { background: color-mix(in srgb, var(--av-amber) 16%, var(--av-panel)); color: var(--av-amber); }
  /* ambiance tiles: the active one takes its colour, each shows its palette */
  .tile { position: relative; overflow: hidden; }
  .tile .pal { position: absolute; left: 0; right: 0; bottom: 0; height: 5px; opacity: .9; }
  .tile.active, .sheet .tiles .tile.active { background: color-mix(in srgb, var(--c) 24%, var(--av-panel)); box-shadow: inset 0 0 18px -8px var(--c); }
  /* touch feedback (sober), off when the device asks for less motion */
  :is(.pill-icon, .head-icon, .sub-btn, .tile, .chip, .round, .pill-btn, .auto-pill, .lamp-pill, .option, .bulb, .wide-btn) { transition: transform .12s, background .3s, color .3s, box-shadow .45s; }
  :is(.pill-icon, .head-icon, .sub-btn, .tile, .chip:not(.static), .round, .pill-btn, .auto-pill, .lamp-pill, .option, .bulb, .wide-btn):active { transform: scale(.94); }
  ha-card.lit :is(.pill-icon.on, .head-icon.on) { box-shadow: 0 0 22px -6px var(--glow); }
  @media (prefers-reduced-motion: reduce) {
    ha-card *, ha-card *::after { transition: none !important; animation: none !important; }
    :is(.pill-icon, .head-icon, .sub-btn, .tile, .chip, .round, .pill-btn, .auto-pill, .lamp-pill, .option, .bulb, .wide-btn):active { transform: none; }
  }
  /* Apparence: forme */
  ha-card.shape-doux :is(.pill, .panel, .row, .row-slider, .cover-row, .msg, .tile) { border-radius: 16px; }
  ha-card.shape-doux :is(.pill-icon, .head-icon, .pill-btn, .round, .sub-btn, .chip, .lamp-pill, .auto-pill) { border-radius: 12px; }
  ha-card.shape-doux .bar { border-radius: 10px; }
  ha-card.shape-net :is(.pill, .panel, .row, .row-slider, .cover-row, .msg, .tile) { border-radius: 8px; }
  ha-card.shape-net :is(.pill-icon, .head-icon, .pill-btn, .round, .sub-btn, .chip, .lamp-pill, .auto-pill, .bar) { border-radius: 6px; }
  ha-card.shape-net .bar .fill::after { border-radius: 4px; }
  /* Apparence: fond */
  ha-card.bg-verre { --av-panel: color-mix(in srgb, var(--avantium-surface, var(--ha-card-background, var(--card-background-color, #222326))) 50%, transparent); }
  ha-card.bg-verre :is(.pill, .panel, .row, .row-slider, .cover-row, .msg, .tile, .chip) { -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
  ha-card.bg-teinte.lit { --av-panel: color-mix(in srgb, var(--glow) 15%, var(--avantium-surface, var(--ha-card-background, var(--card-background-color, #222326)))); }
  /* Apparence: densité */
  ha-card.dens-compact .pill { height: 44px; gap: 8px; border-radius: 22px; }
  ha-card.dens-compact .pill-icon { width: 34px; height: 34px; }
  ha-card.dens-compact :is(.pill-btn, .sub-btn) { width: 30px; height: 30px; }
  ha-card.dens-compact .pill-level { font-size: 16px; }
  ha-card.dens-compact .auto-pill { height: 26px; }
  ha-card.dens-compact .tile { height: 66px; }
  ha-card.dens-compact .panel { padding: 12px; gap: 10px; }
  ha-card.dens-mural .pill { height: 72px; gap: 14px; padding: 0 12px 0 8px; border-radius: 36px; }
  ha-card.dens-mural .pill-icon { width: 58px; height: 58px; }
  ha-card.dens-mural .pill-icon ha-icon { --mdc-icon-size: 28px; }
  ha-card.dens-mural :is(.pill-btn, .sub-btn) { width: 46px; height: 46px; }
  ha-card.dens-mural :is(.pill-btn, .sub-btn) ha-icon { --mdc-icon-size: 22px; }
  ha-card.dens-mural .pill-text b { font-size: 17px; }
  ha-card.dens-mural .pill-text span { font-size: 14px; }
  ha-card.dens-mural .pill-level { font-size: 26px; }
  ha-card.dens-mural .auto-pill { height: 38px; font-size: 14px; border-radius: 19px; }
  ha-card.dens-mural .tile { height: 104px; font-size: 15px; }
  ha-card.dens-mural .tile ha-icon { --mdc-icon-size: 32px; }
  ha-card.dens-mural .bar { height: 40px; border-radius: 20px; }
  ha-card.dens-mural .bar .fill { min-width: 40px; }
  ha-card.dens-mural .bar .fill::after { width: 36px; height: 36px; }
  ha-card.dens-mural .panel { padding: 20px; gap: 18px; }
  ha-card.dens-mural .chip { height: 44px; padding: 0 16px; font-size: 15px; border-radius: 22px; }
  ha-card.dens-mural :is(.head-icon, .round) { width: 50px; height: 50px; }
  ha-card.dens-mural .big-level { font-size: 26px; }
  ha-card.shape-doux:is(.dens-mural, .dens-compact) .pill { border-radius: 16px; }
  ha-card.shape-net:is(.dens-mural, .dens-compact) .pill { border-radius: 8px; }
`;

// ------------------------------------------------- Général › Apparence
/**
 * Style of the dashboard cards, with a live preview. Two levels: the house
 * style (admins, everyone follows it) and each user's own style (personal,
 * open to every user). A card set "Sur mesure" in its editor keeps its own.
 */
class AvantiumAppearanceSettings extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    this.shadowRoot.addEventListener("change", (ev) => {
      if (ev.target.dataset.color != null) this._save({ couleur: ev.target.value });
    });
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = roomStore(hass);
      this._store.subscribe(() => this._render());
    }
    this._store.attach(hass);
    this.shadowRoot.querySelectorAll(".preview > *").forEach((c) => { c.hass = hass; });
    if (!this.shadowRoot.innerHTML) this._render();
  }

  /** "me" (personal style) or "house"; users who are not admins only get "me". */
  get _scopeNow() {
    return this._hass?.user?.is_admin && (this._scope || this.getAttribute("scope")) === "house" ? "house" : "me";
  }

  async _save(changes) {
    this._error = "";
    try {
      await this._store.act({ action: this._scopeNow === "house" ? "set_appearance" : "set_my_appearance", changes });
    } catch (err) {
      this._error = err.message || String(err);
      this._render();
    }
  }

  _onClick(ev) {
    const scope = ev.target.closest("button[data-scope]");
    if (scope) {
      this._scope = scope.dataset.scope;
      this._render();
      return;
    }
    const mine = ev.target.closest("button[data-mine]");
    if (mine) {
      // "Style Maison" drops the personal style; "Mon style" starts one from the house style.
      const act = mine.dataset.mine === "1" ? { action: "set_my_appearance", changes: {} } : { action: "reset_my_appearance" };
      this._store.act(act).catch((err) => { this._error = err.message; this._render(); });
      return;
    }
    const b = ev.target.closest("button[data-k], button[data-reset]");
    if (!b) return;
    if (b.dataset.reset != null) {
      this._store.act({ action: "reset_appearance" }).catch((err) => { this._error = err.message; this._render(); });
      return;
    }
    this._save({ [b.dataset.k]: b.dataset.v });
  }

  _render() {
    const data = this._store?.data;
    const admin = !!this._hass?.user?.is_admin;
    const scope = this._scopeNow;
    const house = { ...LOOK_DEFAULTS, ...(data?.appearance_house || data?.appearance || {}) };
    const own = data?.my_appearance ? { ...LOOK_DEFAULTS, ...data.my_appearance } : null;
    const look = scope === "house" ? house : own || house;
    const following = scope === "me" && !own;
    const who = esc(this._hass?.user?.name || "vous");
    const others = data?.appearance_users || 0;
    const room = data?.rooms.find((r) => r.managed && r.engine?.on) || data?.rooms.find((r) => r.managed);
    const LABELS = { forme: ["mdi:shape-outline", "Forme"], fond: ["mdi:layers-outline", "Fond"], accent: ["mdi:palette-outline", "Couleur d'accent"], densite: ["mdi:arrow-expand-vertical", "Densité"] };
    const rows = Object.entries(APPEARANCE).map(([key, options]) => {
      const cur = options.find(([v]) => v === look[key]) || options[0];
      return `<div class="opt">
        <div class="opt-head"><ha-icon icon="${LABELS[key][0]}"></ha-icon><b>${LABELS[key][1]}</b></div>
        <div class="seg ${following ? "dim" : ""}" role="radiogroup" aria-label="${LABELS[key][1]}">${options.map(([v, label]) => `<button data-k="${key}" data-v="${v}" role="radio" aria-checked="${v === look[key]}" class="${v === look[key] ? "on" : ""}">${esc(label)}</button>`).join("")}</div>
        <span class="hint">${esc(cur[2])}</span>
        ${key === "accent" && look.accent === "fixe" ? `<label class="color">Couleur <input type="color" data-color value="${esc(look.couleur)}"></label>` : ""}
      </div>`;
    }).join("");
    morph(this.shadowRoot, `<style>
      :host { display: block; }
      .wrap { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; }
      @media (max-width: 860px) { .wrap { grid-template-columns: minmax(0, 1fr); } }
      .lead { margin: -6px 0 16px; font-size: 13px; color: var(--secondary-text-color); }
      .opts { display: flex; flex-direction: column; gap: 10px; }
      .opt { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-radius: 22px; background: var(--avantium-surface, var(--card-background-color, #1c1d20)); }
      .opt-head { display: flex; align-items: center; gap: 10px; font-size: 15px; }
      .opt-head ha-icon { --mdc-icon-size: 20px; color: var(--avantium-amber, #ffb547); }
      .seg { display: flex; padding: 3px; gap: 3px; border-radius: 14px; background: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); }
      .seg button { all: unset; cursor: pointer; flex: 1; text-align: center; padding: 8px 6px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); transition: background .2s, color .2s; }
      .seg button.on { background: color-mix(in srgb, var(--avantium-amber, #ffb547) 22%, transparent); color: var(--avantium-amber, #ffb547); font-weight: 600; }
      .seg button:focus-visible { outline: 2px solid var(--avantium-amber, #ffb547); outline-offset: 2px; }
      .seg.dim button.on { background: color-mix(in srgb, var(--primary-text-color, #fff) 14%, transparent); color: var(--primary-text-color); }
      .scope { display: flex; gap: 6px; margin: 0 0 12px; }
      .scope button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 16px; border-radius: 18px; font-size: 14px; color: var(--secondary-text-color); background: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); }
      .scope button ha-icon { --mdc-icon-size: 18px; }
      .scope button.on { color: var(--avantium-amber, #ffb547); background: color-mix(in srgb, var(--avantium-amber, #ffb547) 18%, transparent); font-weight: 500; }
      .scope button:focus-visible, .mine button:focus-visible { outline: 2px solid var(--avantium-amber, #ffb547); outline-offset: 2px; }
      .banner { display: flex; gap: 12px; align-items: flex-start; padding: 14px 16px; margin: 0 0 14px; border-radius: 22px; background: color-mix(in srgb, var(--avantium-amber, #ffb547) 10%, var(--avantium-surface, var(--card-background-color, #1c1d20))); font-size: 13px; line-height: 1.45; color: var(--secondary-text-color); }
      .banner > ha-icon { flex: none; --mdc-icon-size: 22px; color: var(--avantium-amber, #ffb547); margin-top: 1px; }
      .banner b { color: var(--primary-text-color); font-weight: 600; }
      .banner .txt { flex: 1; display: flex; flex-direction: column; gap: 4px; }
      .mine { display: flex; padding: 3px; gap: 3px; border-radius: 14px; background: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); margin-top: 8px; max-width: 360px; }
      .mine button { all: unset; cursor: pointer; flex: 1; text-align: center; padding: 8px 6px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); }
      .mine button.on { background: color-mix(in srgb, var(--avantium-amber, #ffb547) 22%, transparent); color: var(--avantium-amber, #ffb547); font-weight: 600; }
      .hint { font-size: 12.5px; color: var(--secondary-text-color); }
      .color { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--secondary-text-color); }
      .color input { width: 48px; height: 32px; border: none; background: none; padding: 0; cursor: pointer; }
      .side { position: sticky; top: 12px; display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: 26px; background: radial-gradient(360px 220px at 80% 0, rgba(255, 138, 101, .18), transparent 70%), radial-gradient(300px 200px at 0 100%, rgba(79, 195, 247, .14), transparent 70%), color-mix(in srgb, var(--primary-text-color, #fff) 4%, transparent); }
      .side-head { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--secondary-text-color); }
      .side-head span { flex: 1; }
      .preview { display: flex; flex-direction: column; gap: 10px; }
      .reset { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 14px; font-size: 12px; color: var(--secondary-text-color); background: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); }
      .reset ha-icon { --mdc-icon-size: 15px; }
      .note { font-size: 12.5px; color: var(--secondary-text-color); }
      .err { color: var(--avantium-danger, #ef5350); font-size: 13px; }
    </style>
    ${admin ? `<div class="scope" role="tablist" aria-label="Pour qui">
      <button data-scope="me" role="tab" aria-selected="${scope === "me"}" class="${scope === "me" ? "on" : ""}"><ha-icon icon="mdi:account-outline"></ha-icon>Pour moi</button>
      <button data-scope="house" role="tab" aria-selected="${scope === "house"}" class="${scope === "house" ? "on" : ""}"><ha-icon icon="mdi:home-outline"></ha-icon>Toute la maison</button>
    </div>` : ""}
    ${scope === "me" ? `<div class="banner"><ha-icon icon="mdi:account-lock-outline"></ha-icon><div class="txt">
      <span><b>Réglages personnels.</b> Ce style ne s'applique qu'à vous (${who}), sur tous vos appareils. Les autres utilisateurs ne le voient pas et gardent le leur.</span>
      <span>Sans style personnel, vos cartes suivent le style Maison${admin ? " (« Toute la maison »)" : ", choisi par un administrateur"}.</span>
      <div class="mine" role="radiogroup" aria-label="Mon apparence">
        <button data-mine="0" role="radio" aria-checked="${following}" class="${following ? "on" : ""}">Suivre le style Maison</button>
        <button data-mine="1" role="radio" aria-checked="${!following}" class="${following ? "" : "on"}">Mon style</button>
      </div>
      ${following ? `<span>Touchez un réglage ci-dessous pour créer votre style à partir du style Maison.</span>` : ""}
    </div></div>` : `<div class="banner"><ha-icon icon="mdi:home-outline"></ha-icon><div class="txt">
      <span><b>Style Maison, pour tous les utilisateurs.</b> Les cartes Avantium le suivent chez chaque utilisateur qui n'a pas choisi son propre style${others ? ` (${others} utilisateur${others > 1 ? "s ont" : " a"} le sien)` : ""}.</span>
      <span>Une carte réglée « Sur mesure » dans son éditeur (section Apparence) garde toujours son propre style.</span>
    </div></div>`}
    <div class="wrap">
      <div class="opts">${rows}${this._error ? `<div class="err">${esc(this._error)}</div>` : ""}</div>
      <div class="side">
        <div class="side-head"><ha-icon icon="mdi:eye-outline"></ha-icon><span>Aperçu${room ? ` · ${esc(room.name)}` : ""}</span>${scope === "house" ? `<button class="reset" data-reset><ha-icon icon="mdi:restore"></ha-icon>Par défaut</button>` : ""}</div>
        <div class="preview" data-keep></div>
        <span class="note">Les cartes de l'aperçu sont réelles : elles pilotent vraiment la pièce.</span>
      </div>
    </div>`);
    // The preview shows the style being edited (house or personal), whatever this user's own is.
    const shown = { apparence: "sur_mesure", ...look };
    const preview = this.shadowRoot.querySelector(".preview");
    if (preview._area && preview._area === room?.area_id) {
      preview.querySelectorAll(":scope > *").forEach((card) => card.setConfig({ ...card._base, ...shown }));
    } else if (room && this._hass) {
      preview.replaceChildren();
      preview._area = room.area_id;
      for (const [tag, config] of [["avantium-room-card", { area: room.area_id, mode: "compact" }], ["avantium-dimmer-card", { area: room.area_id, mode: "compact" }], ["avantium-ambiance-card", { area: room.area_id, mode: "detaille" }]]) {
        const card = document.createElement(tag);
        card._base = config;
        card.setConfig({ ...config, ...shown });
        card.hass = this._hass;
        preview.appendChild(card);
      }
    }
  }
}
if (!customElements.get("avantium-appearance-settings")) customElements.define("avantium-appearance-settings", AvantiumAppearanceSettings);
