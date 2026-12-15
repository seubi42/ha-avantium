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
const { kelvinToHex, kelvinGradient } = await import(`../components/theme.js${V}`);

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const BLOCKS = ["power", "ambiance", "dimmer", "presence", "lights"];
const BLOCK_NAMES = { room: "Pièce", power: "Marche", ambiance: "Ambiance", dimmer: "Variateur", presence: "Présence", lights: "Lampes" };
const DEFAULT_ICONS = { room: "mdi:home-lightbulb-outline", power: "mdi:power", ambiance: "mdi:palette-outline", dimmer: "mdi:knob", presence: "mdi:motion-sensor", lights: "mdi:lightbulb-group-outline" };
const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "");

// ------------------------------------------------------------------ store
/** One store per HA connection, shared by the panel and every card. */
class RoomStore {
  constructor() {
    this.data = null;
    this.subs = new Set();
    this.sig = "";
    this.at = 0;
  }

  attach(hass) {
    this.hass = hass;
    if (!this.data && !this.loading) {
      this.load();
      return;
    }
    if (!this.data) return;
    // Reload when an Avantium room entity changes (engine decisions), or every 30 s.
    const ids = this.data.rooms.flatMap((r) => r.engine_entities || []);
    const sig = ids.map((id) => { const s = hass.states[id]; return s ? `${s.state}|${s.attributes.brightness}|${s.attributes.current_option ?? ""}` : ""; }).join(";");
    if ((sig !== this.sig || Date.now() - this.at > 30_000) && !this.loading && !this.timer) {
      this.timer = setTimeout(() => { this.timer = null; this.load(); }, sig !== this.sig ? 400 : 0);
    }
    this.sig = sig;
  }

  async load() {
    if (!this.hass) return;
    this.loading = true;
    try {
      this.set(await this.hass.callWS({ type: "avantium/module/get", module: "rooms" }));
      this.error = null;
    } catch (err) {
      this.error = err.message || String(err);
      this.subs.forEach((f) => f());
    }
    this.loading = false;
  }

  set(data) {
    if (!data || data === this.data) return;
    this.data = data;
    this.at = Date.now();
    this.subs.forEach((f) => f());
  }

  subscribe(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  room(area) {
    return this.data?.rooms.find((r) => r.area_id === area || r.name.toLowerCase() === String(area).toLowerCase());
  }

  async act(changes) {
    const data = await this.hass.callWS({ type: "avantium/module/update", module: "rooms", changes });
    this.set(data);
    return data;
  }
}

window.__avantiumStores ||= new Map();
export const roomStore = (hass) => {
  const key = hass.connection || "default";
  if (!window.__avantiumStores.has(key)) window.__avantiumStores.set(key, new RoomStore());
  const store = window.__avantiumStores.get(key);
  store.hass = hass;
  return store;
};

// ---------------------------------------------------------------- helpers
const active = (r, kind) => r.equipment.filter((e) => e.source === "etiquette" && !e.excluded && e.kind === kind);

const glowOf = (r, data) => {
  const en = r.engine;
  if (!en?.on) return "";
  if (en.ambiance === "naturel") return kelvinToHex(r.reference_k);
  if (en.ambiance === "blanc") return kelvinToHex(r.prefs.white_kelvin);
  return data.ambiances?.find((a) => a.id === en.ambiance)?.color || "#ffcc80";
};

const presenceOf = (hass, r) => {
  const sensors = active(r, "presence");
  if (!sensors.length) return r.manual_presence === "planning" ? r.schedule_now?.presence ?? null : r.manual_presence ?? null;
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
  return a.color_temp_kelvin ? kelvinToHex(a.color_temp_kelvin) : "#ffd54f";
};

// ------------------------------------------------------------------- card
class AvantiumCard extends HTMLElement {
  static block = "room";

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._expanded = false;
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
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
      const ids = r.equipment.filter((e) => e.source === "etiquette" && !e.excluded).map((e) => e.entity_id);
      const sig = ids.map((id) => { const s = hass.states[id]; return s ? `${s.state}|${s.attributes.brightness}|${s.attributes.color_temp_kelvin}|${s.attributes.rgb_color}` : ""; }).join(";");
      if (sig !== this._sig) {
        this._sig = sig;
        this._render();
      }
    } else if (!this.shadowRoot.innerHTML) this._render();
  }

  connectedCallback() {
    if (this._store && !this._unsub) this._unsub = this._store.subscribe(() => this._render());
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
  }

  getCardSize() {
    if (this._config?.mode === "compact") return 1;
    return { room: 8, power: 2, ambiance: 2, dimmer: 2, presence: 2, lights: 3 }[this.block] || 2;
  }

  getGridOptions() {
    return this._config?.mode === "compact" ? { columns: 6, rows: 1, min_rows: 1 } : { columns: 12, min_columns: 6 };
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
    const { act, value, entity } = el.dataset;
    switch (act) {
      case "power": this._act({ action: "power", on: !r.engine.on }); break;
      case "control": this._act({ action: "room_control", control: value }); break;
      case "toggle-control": this._act({ action: "room_control", control: r.engine.control === "auto" ? "manuel" : "auto" }); break;
      case "ambiance": this._expanded = false; this._act({ action: "room_control", ambiance: value }); break;
      case "profile": this._act({ action: "room_control", profile: value }); break;
      case "presence": this._act({ action: "set_presence", present: value === "planning" ? "planning" : value === "on" }); break;
      case "expand": this._expanded = !this._expanded; this._render(); break;
      case "lamp": this._service("light", "toggle", { entity_id: entity }); break;
      case "more-info": this._moreInfo(entity); break;
      case "room-info": { const id = r.engine_entities?.find((x) => x.startsWith("light.")); if (id) this._moreInfo(id); break; }
      default:
    }
  }

  _onChange(ev) {
    const el = ev.target;
    const { act, entity } = el.dataset;
    if (act === "dimmer") this._act({ action: "dimmer", level: Number(el.value), profile: this._room().engine.profile });
    else if (act === "white") this._act({ action: "set_prefs", changes: { white_kelvin: Number(el.value) } });
    else if (act === "lamp-bri") {
      const pct = Number(el.value);
      this._service("light", pct ? "turn_on" : "turn_off", pct ? { entity_id: entity, brightness_pct: pct } : { entity_id: entity });
    } else if (act === "lamp-k") this._service("light", "turn_on", { entity_id: entity, color_temp_kelvin: Number(el.value) });
  }

  _onInput(ev) {
    const el = ev.target;
    if (el.dataset.act === "dimmer") {
      const out = this.shadowRoot.querySelector(".level");
      if (out) out.textContent = `${el.value} %`;
    } else if (el.dataset.act === "white") {
      const out = this.shadowRoot.querySelector(".white-out");
      if (out) out.textContent = `${el.value} K`;
    }
  }

  /** Compact dimmer: drag anywhere on the pill (Bubble style). */
  _slideStart(ev) {
    const pill = ev.target.closest(".pill.slider");
    if (!pill || ev.target.closest("[data-act]")) return;
    const r = this._room();
    const rect = pill.getBoundingClientRect();
    const startX = ev.clientX;
    const fill = pill.querySelector(".fill");
    const label = pill.querySelector(".pill-state");
    let level = null;
    const move = (e) => {
      if (Math.abs(e.clientX - startX) < 4 && level === null) return;
      level = Math.round(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)));
      fill.style.width = `${level}%`;
      if (label) label.textContent = level ? `${level} %` : "Éteint";
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (level !== null) {
        this._slid = true;
        setTimeout(() => { this._slid = false; }, 50);
        this._act({ action: "dimmer", level, profile: r.engine.profile });
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // ---------------------------------------------------------------- render
  _render() {
    if (!this._config) return;
    const store = this._store;
    const r = this._room();
    let body;
    if (!store?.data) body = `<div class="msg">${store?.error ? `Avantium : ${esc(store.error)}` : "Chargement…"}</div>`;
    else if (!r) body = `<div class="msg">Pièce « ${esc(this._config.area)} » introuvable dans Avantium.</div>`;
    else if (!r.managed || !r.engine) body = `<div class="msg">« ${esc(r.name)} » n'est pas encore gérée par Avantium.</div>`;
    else body = this._config.mode === "compact" ? this._compact(r) : this._detailed(r);
    const glow = r && store?.data ? glowOf(r, store.data) : "";
    this.shadowRoot.innerHTML = `<style>${STYLES}</style>
      <ha-card class="${this._config.mode === "compact" ? "compact" : ""} ${glow ? "lit" : ""}" style="--glow:${glow || "transparent"}">
        ${body}${this._error ? `<div class="err">${esc(this._error)}</div>` : ""}
      </ha-card>`;
  }

  _title(r) {
    return esc(this._config.name || (this.block === "room" ? r.name : `${BLOCK_NAMES[this.block]} · ${r.name}`));
  }

  _detailed(r) {
    if (this.block !== "room") return this[`_${this.block}D`](r);
    const show = this._config.show || BLOCKS;
    return `<div class="room-head"><span class="room-icon"><ha-icon icon="${esc(this._config.icon || (r.bedroom ? "mdi:bed-outline" : DEFAULT_ICONS.room))}"></ha-icon></span><h2>${this._title(r)}</h2></div>
      ${BLOCKS.filter((b) => show.includes(b)).map((b) => `<section class="block">${this[`_${b}D`](r, true)}</section>`).join("")}`;
  }

  _compact(r) {
    const fn = this[`_${this.block}C`];
    return fn.call(this, r);
  }

  // ----- power
  _powerD(r) {
    const en = r.engine;
    const amb = this._store.data.ambiances?.find((a) => a.id === en.ambiance);
    return `<div class="power-row">
      <button class="power ${en.on ? "on" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="mdi:power"></ha-icon></button>
      <div class="power-state"><div class="big">${en.on ? `Allumé <span class="muted">· ${en.level} %</span>` : "Éteint"}${amb ? `<span class="pill-amb" style="--c:${esc(amb.color)}"><ha-icon icon="${esc(amb.icon)}"></ha-icon>${esc(amb.name)}</span>` : ""}</div>
        <div class="reason"><ha-icon icon="${en.control === "auto" ? "mdi:robot-outline" : "mdi:hand-back-right-outline"}"></ha-icon>${esc(en.reason)}</div></div>
      <div class="seg">${[["auto", "Auto", "mdi:robot-outline"], ["manuel", "Manuel", "mdi:hand-back-right-outline"]].map(([k, l, i]) => `<button data-act="control" data-value="${k}" class="${en.control === k ? "active" : ""}"><ha-icon icon="${i}"></ha-icon>${l}</button>`).join("")}</div>
    </div>`;
  }

  _powerC(r) {
    const en = r.engine;
    return `<div class="pill">
      <button class="pill-icon ${en.on ? "on" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="${esc(this._config.icon || "mdi:power")}"></ha-icon></button>
      <div class="pill-text" data-act="room-info"><b>${this._title(r)}</b><span>${en.on ? `Allumé · ${en.level} %` : "Éteint"}</span></div>
      <button class="pill-btn ${en.control === "auto" ? "active" : ""}" data-act="toggle-control" title="${en.control === "auto" ? "Automatique : passer en manuel" : "Manuel : passer en automatique"}"><ha-icon icon="${en.control === "auto" ? "mdi:robot-outline" : "mdi:hand-back-right-outline"}"></ha-icon></button>
    </div>`;
  }

  // ----- ambiance
  _chips(r) {
    const en = r.engine;
    return `<div class="chips">${(this._store.data.ambiances || []).map((a) => `<button class="chip ${a.id === en.ambiance ? "active" : ""}" data-act="ambiance" data-value="${esc(a.id)}" style="--c:${esc(a.color)}"><span class="dot"><ha-icon icon="${esc(a.icon)}"></ha-icon></span>${esc(a.name)}</button>`).join("")}</div>`;
  }

  _ambianceD(r, inRoom = false) {
    const en = r.engine;
    const effects = Object.entries(en.effects || {});
    const lamp = (id) => r.equipment.find((e) => e.entity_id === id)?.name || id;
    return `${inRoom ? "" : `<div class="head"><ha-icon icon="${esc(this._config.icon || DEFAULT_ICONS.ambiance)}"></ha-icon><h3>${this._title(r)}</h3></div>`}
      ${this._chips(r)}
      ${en.ambiance === "blanc" ? `<div class="row-slider"><span>Blanc</span><input type="range" min="1500" max="6500" step="100" value="${r.prefs.white_kelvin}" data-act="white" style="--track:${kelvinGradient(1500, 6500)}"><output class="white-out">${r.prefs.white_kelvin} K</output></div>` : ""}
      ${en.ambiance === "naturel" ? `<div class="note"><i class="sw" style="background:${kelvinToHex(r.reference_k)}"></i>Lumière naturelle : ${r.reference_k} K en ce moment</div>` : ""}
      ${effects.length ? `<div class="note">${effects.map(([id, fx]) => `${esc(lamp(id))} · <b>${esc(fx)}</b>`).join(" · ")}</div>` : ""}`;
  }

  _ambianceC(r) {
    const amb = this._store.data.ambiances?.find((a) => a.id === r.engine.ambiance) || {};
    return `<div class="pill" style="--c:${esc(amb.color || "#888")}">
      <button class="pill-icon amb ${r.engine.on ? "on" : ""}" data-act="expand" title="Changer d'ambiance"><ha-icon icon="${esc(amb.icon || DEFAULT_ICONS.ambiance)}"></ha-icon></button>
      <div class="pill-text" data-act="expand"><b>${this._title(r)}</b><span>${esc(amb.name || "")}</span></div>
      <button class="pill-btn" data-act="expand"><ha-icon icon="${this._expanded ? "mdi:chevron-up" : "mdi:chevron-down"}"></ha-icon></button>
    </div>${this._expanded ? `<div class="drawer">${this._chips(r)}</div>` : ""}`;
  }

  // ----- dimmer
  _dimmerD(r, inRoom = false) {
    const en = r.engine;
    const lvl = en.on ? en.level : 0;
    return `<div class="head">${inRoom ? "" : `<ha-icon icon="${esc(this._config.icon || DEFAULT_ICONS.dimmer)}"></ha-icon><h3>${this._title(r)}</h3>`}<span class="level">${lvl ? `${lvl} %` : "Éteint"}</span>
        <div class="seg small">${[["standard", "Standard", "mdi:white-balance-sunny"], ["sommeil", "Sommeil", "mdi:weather-night"]].map(([k, l, i]) => `<button data-act="profile" data-value="${k}" class="${en.profile === k ? "active" : ""}"><ha-icon icon="${i}"></ha-icon>${l}</button>`).join("")}</div></div>
      <input class="dimmer" type="range" min="0" max="100" step="1" value="${lvl}" data-act="dimmer" ${active(r, "light").length ? "" : "disabled"}>`;
  }

  _dimmerC(r) {
    const en = r.engine;
    const lvl = en.on ? en.level : 0;
    const amb = this._store.data.ambiances?.find((a) => a.id === en.ambiance);
    return `<div class="pill slider">
      <div class="fill" style="width:${lvl}%"></div>
      <button class="pill-icon ${en.on ? "on" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="${esc(this._config.icon || (this.block === "room" ? (r.bedroom ? "mdi:bed-outline" : DEFAULT_ICONS.room) : "mdi:lightbulb-on-outline"))}"></ha-icon></button>
      <div class="pill-text"><b>${this._title(r)}</b><span><span class="pill-state">${lvl ? `${lvl} %` : "Éteint"}</span>${this.block === "room" && amb ? ` · ${esc(amb.name)}` : ""}${en.control === "manuel" ? " · Manuel" : ""}</span></div>
      ${this.block === "room" ? `<button class="pill-btn" data-act="room-info" title="Détails"><ha-icon icon="mdi:dots-horizontal"></ha-icon></button>` : ""}
    </div>`;
  }

  _roomC(r) {
    return this._dimmerC(r);
  }

  // ----- presence
  _presenceD(r, inRoom = false) {
    const p = presenceOf(this._hass, r);
    const lux = luxOf(this._hass, r);
    const sensors = active(r, "presence");
    return `<div class="head">${inRoom ? "" : `<ha-icon icon="${esc(this._config.icon || DEFAULT_ICONS.presence)}"></ha-icon><h3>${this._title(r)}</h3>`}
        <span class="presence ${p ? "on" : p === false ? "off" : ""}"><i></i>${p ? "Quelqu'un est là" : p === false ? "Personne" : "Inconnue"}</span>
        ${lux !== null ? `<span class="muted lux"><ha-icon icon="mdi:brightness-5"></ha-icon>${lux} lx</span>` : ""}</div>
      ${sensors.length ? `<div class="note">${sensors.map((e) => esc(e.name)).join(", ")}${r.engine.presence_source === "secours" ? " · capteur indisponible, planning utilisé" : ""}</div>`
        : `<div class="seg wide">${[["on", "Je suis là", "mdi:account"], ["off", "Pièce vide", "mdi:account-off-outline"], ["planning", "Planning", "mdi:calendar-clock"]].map(([k, l, i]) => `<button data-act="presence" data-value="${k}" class="${(k === "planning" ? r.manual_presence === "planning" : r.manual_presence === (k === "on")) ? "active" : ""}"><ha-icon icon="${i}"></ha-icon>${l}</button>`).join("")}</div>
          ${r.manual_presence === "planning" && r.schedule_now?.presence_until ? `<div class="note">Selon le planning jusqu'à ${hhmm(r.schedule_now.presence_until)}</div>` : ""}`}`;
  }

  _presenceC(r) {
    const p = presenceOf(this._hass, r);
    const lux = luxOf(this._hass, r);
    const manual = !active(r, "presence").length;
    const next = { true: "off", false: "planning", planning: "on", null: "on", undefined: "on" }[String(r.manual_presence)];
    return `<div class="pill">
      <span class="pill-icon ${p ? "on presence-on" : ""}"><ha-icon icon="${p ? "mdi:account" : "mdi:account-off-outline"}"></ha-icon></span>
      <div class="pill-text"><b>${this._title(r)}</b><span>${p ? "Occupée" : p === false ? "Vide" : "Inconnue"}${r.manual_presence === "planning" && manual ? " · planning" : ""}${lux !== null ? ` · ${lux} lx` : ""}</span></div>
      ${manual ? `<button class="pill-btn" data-act="presence" data-value="${next}" title="Je suis là → Pièce vide → Planning"><ha-icon icon="${r.manual_presence === "planning" ? "mdi:calendar-clock" : "mdi:swap-horizontal"}"></ha-icon></button>` : ""}
    </div>`;
  }

  // ----- lights
  _lightsD(r, inRoom = false) {
    const lights = active(r, "light");
    return `${inRoom ? "" : `<div class="head"><ha-icon icon="${esc(this._config.icon || DEFAULT_ICONS.lights)}"></ha-icon><h3>${this._title(r)}</h3></div>`}
      <div class="lamps">${lights.map((e) => {
        const st = this._hass.states[e.entity_id];
        const a = st?.attributes || {};
        const on = st?.state === "on";
        const modes = a.supported_color_modes || [];
        const pct = on ? Math.round(((a.brightness ?? 255) / 255) * 100) : 0;
        return `<div class="lamp ${on ? "on" : ""} ${!st || st.state === "unavailable" ? "off-line" : ""}" style="--bulb:${lampColor(st) || "transparent"}">
          <div class="lamp-head"><button class="bulb" data-act="lamp" data-entity="${esc(e.entity_id)}"><ha-icon icon="mdi:lightbulb"></ha-icon></button>
            <div class="lamp-name" data-act="more-info" data-entity="${esc(e.entity_id)}"><b>${esc(e.name)}</b><span>${!st ? "introuvable" : st.state === "unavailable" ? "indisponible" : on ? `${pct} %${a.effect ? ` · ${esc(a.effect)}` : a.color_temp_kelvin ? ` · ${a.color_temp_kelvin} K` : ""}` : "éteinte"}</span></div></div>
          ${modes.some((m) => m !== "onoff") ? `<input type="range" class="bri" min="0" max="100" value="${pct}" data-act="lamp-bri" data-entity="${esc(e.entity_id)}">` : ""}
          ${modes.includes("color_temp") ? `<input type="range" min="${a.min_color_temp_kelvin || 2000}" max="${a.max_color_temp_kelvin || 6500}" step="50" value="${a.color_temp_kelvin || 3000}" data-act="lamp-k" data-entity="${esc(e.entity_id)}" style="--track:${kelvinGradient(a.min_color_temp_kelvin || 2000, a.max_color_temp_kelvin || 6500)}">` : ""}
        </div>`;
      }).join("") || `<div class="msg">Aucune lampe confirmée.</div>`}</div>`;
  }

  _lightsC(r) {
    return `<div class="lamp-pills">${active(r, "light").map((e) => {
      const st = this._hass.states[e.entity_id];
      const on = st?.state === "on";
      return `<button class="lamp-pill ${on ? "on" : ""}" data-act="lamp" data-entity="${esc(e.entity_id)}" style="--bulb:${lampColor(st) || "transparent"}" title="${esc(e.name)}"><ha-icon icon="mdi:lightbulb"></ha-icon>${esc(e.name)}</button>`;
    }).join("")}</div>`;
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
define("avantium-ambiance-card", "ambiance", "Ambiance", "Naturel, Blanc et les thèmes Avantium.");
define("avantium-dimmer-card", "dimmer", "Variateur", "Le variateur de la pièce : puissance par lampe et température.");
define("avantium-presence-card", "presence", "Présence", "Présence, luminosité, et choix manuel ou planning sans capteur.");
define("avantium-lights-card", "lights", "Lampes", "Les lampes de la pièce, une par une.");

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
    this.innerHTML = `<style>
      .ae { display: flex; flex-direction: column; gap: 14px; font-size: 14px; }
      .ae label { display: flex; flex-direction: column; gap: 6px; color: var(--secondary-text-color); }
      .ae select, .ae input[type=text] { font: inherit; color: var(--primary-text-color); background: var(--secondary-background-color, #222); border: 1px solid var(--divider-color); border-radius: 8px; padding: 10px; }
      .ae .row { display: flex; gap: 12px; } .ae .row > * { flex: 1; }
      .ae .checks { display: flex; flex-wrap: wrap; gap: 14px; color: var(--primary-text-color); }
      .ae .checks label { flex-direction: row; align-items: center; color: var(--primary-text-color); }
      .ae .hint { font-size: 12px; color: var(--secondary-text-color); }
    </style>
    <div class="ae">
      <label>Pièce<select data-k="area">${rooms.length ? "" : `<option value="${this._config.area || ""}">${this._config.area || "Chargement…"}</option>`}${rooms.map((r) => `<option value="${esc(r.area_id)}" ${r.area_id === this._config.area ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></label>
      <label>Mode<select data-k="mode"><option value="compact" ${this._config.mode === "compact" ? "selected" : ""}>Compact : une pilule minimaliste</option><option value="detaille" ${this._config.mode !== "compact" ? "selected" : ""}>Détaillé : comme dans le panneau Avantium</option></select></label>
      <div class="row"><label>Nom (facultatif)<input type="text" data-k="name" value="${esc(this._config.name || "")}" placeholder="Nom de la pièce"></label>
      <label>Icône (facultatif)<input type="text" data-k="icon" value="${esc(this._config.icon || "")}" placeholder="mdi:…"></label></div>
      ${isRoom ? `<div><div class="hint">Blocs affichés en mode détaillé</div><div class="checks">${BLOCKS.map((b) => `<label><input type="checkbox" data-show="${b}" ${show.includes(b) ? "checked" : ""}>${BLOCK_NAMES[b]}</label>`).join("")}</div></div>` : ""}
    </div>`;
    this.querySelectorAll("[data-k]").forEach((el) => el.addEventListener("change", () => this._set(el.dataset.k, el.value.trim())));
    this.querySelectorAll("[data-show]").forEach((el) => el.addEventListener("change", () => {
      const next = BLOCKS.filter((b) => this.querySelector(`[data-show=${b}]`).checked);
      this._set("show", next.length === BLOCKS.length ? "" : next);
    }));
  }

  _set(key, value) {
    const config = { ...this._config };
    if (value === "" || value == null) delete config[key];
    else config[key] = value;
    this._config = config;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
  }
}
if (!customElements.get("avantium-card-editor")) customElements.define("avantium-card-editor", AvantiumCardEditor);

// ----------------------------------------------------------------- styles
const STYLES = `
  :host { display: block; }
  ha-card { display: block; position: relative; overflow: hidden; padding: 16px; border-radius: var(--ha-card-border-radius, 16px); background: var(--ha-card-background, var(--card-background-color)); border: 1px solid var(--divider-color); box-sizing: border-box; color: var(--primary-text-color); transition: box-shadow .4s, border-color .4s; }
  ha-card.lit:not(.compact) { border-color: color-mix(in srgb, var(--glow) 45%, var(--divider-color)); box-shadow: 0 0 36px -16px var(--glow); }
  ha-card.compact { padding: 0; background: transparent; border: none; box-shadow: none; overflow: visible; }
  ha-icon { --mdc-icon-size: 20px; }
  .msg { padding: 8px; color: var(--secondary-text-color); font-size: 13px; }
  .err { font-size: 12px; color: var(--error-color, #ef5350); margin-top: 8px; }
  .muted { color: var(--secondary-text-color); }
  button { all: unset; cursor: pointer; box-sizing: border-box; }
  .room-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
  .room-head h2 { margin: 0; font-size: 18px; font-weight: 500; }
  .room-icon { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: color-mix(in srgb, var(--glow, #888) 22%, var(--secondary-background-color)); color: var(--primary-text-color); }
  .block { padding: 14px 0 4px; border-top: 1px solid var(--divider-color); margin-top: 10px; }
  .block:first-of-type { border-top: none; margin-top: 0; }
  .head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
  .head h3 { margin: 0; font-size: 15px; font-weight: 500; flex: 1; }
  .head > ha-icon { color: var(--secondary-text-color); }
  .level { font-size: 22px; font-weight: 300; font-variant-numeric: tabular-nums; flex: 1; }
  .head h3 + .level { flex: none; }
  .note { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--secondary-text-color); margin-top: 8px; }
  .note b { color: var(--primary-text-color); font-weight: 500; }
  .sw { width: 12px; height: 12px; border-radius: 50%; }
  /* segmented */
  .seg { display: inline-flex; padding: 3px; gap: 3px; border-radius: 12px; background: var(--secondary-background-color); margin-left: auto; }
  .seg button { display: flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 9px; font-size: 13px; color: var(--secondary-text-color); }
  .seg button.active { background: var(--card-background-color); color: var(--primary-text-color); box-shadow: 0 1px 4px rgba(0,0,0,.3); }
  .seg ha-icon { --mdc-icon-size: 16px; }
  .seg.small button { padding: 4px 10px; font-size: 12px; }
  .seg.wide { display: flex; margin: 0; }
  .seg.wide button { flex: 1; justify-content: center; }
  /* power */
  .power-row { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
  .power { width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; background: var(--secondary-background-color); color: var(--secondary-text-color); border: 1px solid var(--divider-color); transition: all .25s; }
  .power ha-icon { --mdc-icon-size: 26px; }
  .power.on { background: var(--glow); color: #1a1a1a; border-color: transparent; box-shadow: 0 0 22px -4px var(--glow); }
  .power-state { flex: 1; min-width: 180px; display: flex; flex-direction: column; gap: 4px; }
  .big { font-size: 22px; font-weight: 300; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .big .muted { font-size: 18px; }
  .reason { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--secondary-text-color); }
  .reason ha-icon { --mdc-icon-size: 15px; }
  .pill-amb { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 500; padding: 3px 10px 3px 7px; border-radius: 999px; background: color-mix(in srgb, var(--c) 18%, transparent); color: var(--c); }
  .pill-amb ha-icon { --mdc-icon-size: 14px; }
  /* ambiance chips */
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { display: inline-flex; align-items: center; gap: 8px; padding: 5px 13px 5px 5px; border-radius: 999px; border: 1px solid var(--divider-color); font-size: 13px; background: var(--secondary-background-color); transition: all .2s; }
  .chip .dot { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--c) 25%, transparent); color: var(--c); }
  .chip .dot ha-icon { --mdc-icon-size: 15px; }
  .chip.active { border-color: var(--c); background: color-mix(in srgb, var(--c) 14%, var(--card-background-color)); box-shadow: 0 0 16px -6px var(--c); }
  .chip.active .dot { background: var(--c); color: #1a1a1a; }
  .row-slider { display: flex; align-items: center; gap: 12px; margin-top: 12px; font-size: 13px; }
  .row-slider input { flex: 1; }
  output { font-variant-numeric: tabular-nums; color: var(--secondary-text-color); font-size: 13px; min-width: 56px; text-align: right; }
  /* sliders */
  input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 10px; border-radius: 5px; background: var(--track, var(--secondary-background-color)); outline: none; margin: 6px 0; }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 22px; height: 22px; border-radius: 50%; background: #fff; border: 3px solid var(--card-background-color); box-shadow: 0 1px 6px rgba(0,0,0,.5); cursor: grab; }
  input[type=range]::-moz-range-thumb { width: 18px; height: 18px; border-radius: 50%; background: #fff; border: 3px solid var(--card-background-color); cursor: grab; }
  input.dimmer { height: 14px; border-radius: 7px; background: linear-gradient(90deg, #22252c, color-mix(in srgb, var(--glow, #ffcc80) 85%, #fff)); }
  input.dimmer[disabled] { opacity: .4; }
  input.bri { background: linear-gradient(90deg, #2a2d35, #fff3c4); }
  /* presence */
  .presence { display: inline-flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 300; flex: 1; }
  .presence i { width: 10px; height: 10px; border-radius: 50%; background: var(--disabled-text-color, #666); }
  .presence.on i { background: #66bb6a; box-shadow: 0 0 10px #66bb6a; }
  .presence.on { color: #81c784; }
  .lux { display: inline-flex; align-items: center; gap: 4px; font-size: 13px; }
  .lux ha-icon { --mdc-icon-size: 16px; }
  /* lamps */
  .lamps { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
  .lamp { border: 1px solid var(--divider-color); border-radius: 14px; padding: 12px 14px; transition: border-color .3s; }
  .lamp.on { border-color: color-mix(in srgb, var(--bulb) 45%, var(--divider-color)); }
  .lamp.off-line { opacity: .5; }
  .lamp-head { display: flex; align-items: center; gap: 12px; margin-bottom: 4px; }
  .lamp-name { flex: 1; min-width: 0; display: flex; flex-direction: column; cursor: pointer; }
  .lamp-name b { font-weight: 500; font-size: 14px; }
  .lamp-name span { font-size: 12px; color: var(--secondary-text-color); }
  .bulb { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: var(--secondary-background-color); color: var(--secondary-text-color); flex: none; transition: all .3s; }
  .lamp.on .bulb { background: color-mix(in srgb, var(--bulb) 22%, transparent); color: var(--bulb); box-shadow: 0 0 16px -4px var(--bulb); }
  /* compact pills (Bubble-like) */
  .pill { position: relative; display: flex; align-items: center; gap: 10px; height: 56px; padding: 0 8px 0 6px; border-radius: 28px; background: var(--ha-card-background, var(--card-background-color)); border: 1px solid var(--divider-color); overflow: hidden; box-sizing: border-box; transition: border-color .3s, box-shadow .3s; }
  ha-card.lit .pill { border-color: color-mix(in srgb, var(--glow) 40%, var(--divider-color)); box-shadow: 0 0 24px -14px var(--glow); }
  .pill.slider { cursor: ew-resize; touch-action: pan-y; user-select: none; }
  .fill { position: absolute; inset: 0 auto 0 0; background: color-mix(in srgb, var(--glow, #ffcc80) 28%, transparent); border-right: 2px solid color-mix(in srgb, var(--glow, #ffcc80) 60%, transparent); transition: width .2s; pointer-events: none; }
  ha-card:not(.lit) .fill { background: transparent; border: none; }
  .pill-icon { position: relative; flex: none; width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--secondary-background-color); color: var(--secondary-text-color); transition: all .3s; }
  .pill-icon.on { background: var(--glow); color: #1a1a1a; box-shadow: 0 0 16px -4px var(--glow); }
  .pill-icon.amb { background: color-mix(in srgb, var(--c) 25%, transparent); color: var(--c); }
  .pill-icon.amb.on { background: var(--c); color: #1a1a1a; }
  .pill-icon.presence-on { background: #66bb6a; box-shadow: 0 0 14px -4px #66bb6a; }
  .pill-text { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.25; cursor: pointer; }
  .pill-text b { font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pill-text span { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pill.slider .pill-text { pointer-events: none; }
  .pill-btn { position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; color: var(--secondary-text-color); background: var(--secondary-background-color); }
  .pill-btn.active { color: var(--primary-color); }
  .drawer { margin-top: 8px; padding: 10px; border-radius: 20px; background: var(--ha-card-background, var(--card-background-color)); border: 1px solid var(--divider-color); }
  .lamp-pills { display: flex; flex-wrap: wrap; gap: 8px; }
  .lamp-pill { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 14px 0 10px; border-radius: 20px; font-size: 13px; background: var(--ha-card-background, var(--card-background-color)); border: 1px solid var(--divider-color); color: var(--secondary-text-color); transition: all .25s; }
  .lamp-pill.on { color: var(--primary-text-color); border-color: color-mix(in srgb, var(--bulb) 50%, var(--divider-color)); box-shadow: 0 0 14px -6px var(--bulb); }
  .lamp-pill.on ha-icon { color: var(--bulb); }
`;
