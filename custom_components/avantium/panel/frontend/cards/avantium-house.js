/**
 * Modes Maison: Présent, Absent, Vacances.
 *
 *   <avantium-house-bar>         the pills and a status line; with `compact`
 *                                  (panel header): one pill, a tap opens a menu
 *   custom:avantium-maison-card  the same on a dashboard:
 *                                  detaille  pills, status, openings left open
 *                                  compact   one pill; a tap shows the pills
 *
 * Everything goes through the "house" module of the integration; the same mode
 * is select.avantium_mode_maison and the avantium.set_mode_maison action.
 */
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "");
const dayText = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  const days = Math.round((new Date(d.toDateString()) - new Date(today.toDateString())) / 86400000);
  if (days === 0) return `aujourd'hui ${hhmm(iso)}`;
  if (days === 1) return `demain ${hhmm(iso)}`;
  return `${d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" })} ${hhmm(iso)}`;
};
const sinceText = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? `depuis ${hhmm(iso)}` : `depuis le ${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}`;
};
export const MODE_COLORS = { present: "var(--avantium-ok, #66bb6a)", absent: "var(--avantium-away, #90a4ae)", vacances: "var(--avantium-vacation, #4fc3f7)" };
const FALLBACK_MODES = [
  { id: "present", label: "Présent", icon: "mdi:home-account" },
  { id: "absent", label: "Absent", icon: "mdi:home-export-outline" },
  { id: "vacances", label: "Vacances", icon: "mdi:island" },
];

// ------------------------------------------------------------------ store
class HouseStore {
  constructor() {
    this.data = null;
    this.subs = new Set();
  }

  attach(hass) {
    this.hass = hass;
    if (!this.listening && typeof hass?.connection?.subscribeMessage === "function") {
      this.listening = true;
      hass.connection.subscribeMessage(() => this.load(), { type: "avantium/module/subscribe", module: "house" }).catch(() => {});
    }
    // The select entity moves with the mode: a cheap way to notice changes made elsewhere.
    const st = hass.states["select.avantium_mode_maison"];
    const sig = st ? `${st.state}|${st.last_changed}` : "";
    if ((!this.data && !this.loading) || sig !== this.sig) this.load();
    this.sig = sig;
  }

  async load() {
    if (!this.hass || this.loading) return;
    this.loading = true;
    try {
      this.data = await this.hass.callWS({ type: "avantium/module/get", module: "house" });
      this.error = null;
    } catch (err) {
      this.error = err.message || String(err);
    }
    this.loading = false;
    this.subs.forEach((f) => f());
  }

  subscribe(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  async act(changes) {
    this.data = await this.hass.callWS({ type: "avantium/module/update", module: "house", changes });
    this.subs.forEach((f) => f());
    return this.data;
  }
}
window.__avantiumHouse ||= new Map();
export const houseStore = (hass) => {
  const key = hass.connection || "default";
  if (!window.__avantiumHouse.has(key)) window.__avantiumHouse.set(key, new HouseStore());
  const store = window.__avantiumHouse.get(key);
  store.attach(hass);
  return store;
};

/** One sentence on the house: mode, since when, what it does. */
export const houseStatus = (d) => {
  if (!d) return "";
  if (d.mode === "present") {
    const home = d.persons?.home || [];
    const leave = d.leave_at ? ` · plus personne : Absent à ${hhmm(d.leave_at)}` : "";
    return `${d.label}${home.length ? ` · ${home.join(", ")} à la maison` : ""}${leave}`;
  }
  const since = sinceText(d.since);
  if (d.mode === "absent") return `Absent ${since} · la détection n'allume rien`;
  const sim = d.simulation_names?.length ? ` · simulation : ${d.simulation_names.join(", ")}` : "";
  return `Vacances jusqu'à ${dayText(d.until)}${sim}`;
};

const STYLE = `
  .bar { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .pills { display: inline-flex; gap: 3px; padding: 3px; border-radius: 22px; background: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); align-self: flex-start; max-width: 100%; }
  .pills button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border-radius: 17px; font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; transition: background .2s, color .2s; --mdc-icon-size: 18px; }
  .pills button:hover { color: var(--primary-text-color); }
  .pills button.active { background: color-mix(in srgb, var(--mode) 22%, transparent); color: var(--mode); font-weight: 600; }
  .pills button:focus-visible { outline: 2px solid var(--mode, var(--primary-color)); outline-offset: 1px; }
  :host([icons]) .pills button { padding: 0 10px; }
  :host([icons]) .pills button span { display: none; }
  :host([icons]) .pills button.active span { display: inline; }
  .status { font-size: 12px; color: var(--secondary-text-color); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .status .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--mode); flex: none; }
  .alerts { display: flex; flex-wrap: wrap; gap: 6px; }
  .alert { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border-radius: 14px; font-size: 12px; background: color-mix(in srgb, var(--avantium-danger, #ef5350) 18%, transparent); color: var(--avantium-danger-text, #ef9a9a); --mdc-icon-size: 16px; }
  .vac { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 16px; background: color-mix(in srgb, var(--avantium-vacation, #4fc3f7) 10%, transparent); font-size: 13px; }
  .vac input { font: inherit; color: var(--primary-text-color); background: color-mix(in srgb, var(--primary-text-color, #fff) 8%, transparent); border: none; border-radius: 10px; padding: 6px 10px; color-scheme: dark light; }
  .vac .go, .vac .no { all: unset; cursor: pointer; height: 32px; padding: 0 14px; border-radius: 16px; font-weight: 600; display: inline-flex; align-items: center; }
  .vac .go { background: var(--avantium-vacation, #4fc3f7); color: #06202b; }
  .vac .no { color: var(--secondary-text-color); font-weight: 500; }
  .err { color: var(--avantium-danger, #ef5350); font-size: 12px; }
  /* compact: one pill in the panel header, the rest in a menu */
  :host([compact]) { position: relative; display: inline-block; }
  .one { all: unset; cursor: pointer; position: relative; display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 10px 0 12px; border-radius: 18px; font-size: 13px; font-weight: 600; white-space: nowrap; background: color-mix(in srgb, var(--mode) 20%, transparent); color: var(--mode); --mdc-icon-size: 18px; transition: background .2s; }
  .one:hover { background: color-mix(in srgb, var(--mode) 28%, transparent); }
  .one:focus-visible { outline: 2px solid var(--mode); outline-offset: 2px; }
  .one .chev { --mdc-icon-size: 16px; opacity: .8; transition: transform .2s; }
  .one[aria-expanded="true"] .chev { transform: rotate(180deg); }
  .one sup { position: absolute; top: -3px; right: -3px; min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; border-radius: 9px; background: var(--avantium-danger, #ef5350); color: #fff; font-size: 11px; font-weight: 700; display: grid; place-items: center; line-height: 1; }
  .menu { position: absolute; right: 0; top: calc(100% + 8px); z-index: 30; width: min(320px, calc(100vw - 24px)); padding: 8px; box-sizing: border-box; border-radius: 22px; background: var(--card-background-color, #1c1d20); box-shadow: 0 12px 36px rgba(0, 0, 0, .5); display: flex; flex-direction: column; gap: 4px; }
  .menu .status { padding: 6px 10px 8px; }
  .menu .opt { all: unset; cursor: pointer; display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 12px; border-radius: 14px; font-size: 14px; color: var(--primary-text-color); --mdc-icon-size: 20px; }
  .menu .opt ha-icon { color: var(--mode); }
  .menu .opt:hover { background: color-mix(in srgb, var(--primary-text-color, #fff) 6%, transparent); }
  .menu .opt.active { background: color-mix(in srgb, var(--mode) 18%, transparent); color: var(--mode); font-weight: 600; }
  .menu .opt .grow { flex: 1; }
  .menu .opt:focus-visible { outline: 2px solid var(--mode); outline-offset: -2px; }
  .menu .alerts { padding: 4px 4px 0; }
  .menu .vac { margin-top: 4px; }
`;

/** The pills, the status line, the openings left open, the Vacances form. */
class AvantiumHouseBar extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => this._click(ev));
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = houseStore(hass);
      this._unsub = this._store.subscribe(() => this._render());
      this._render();
    } else this._store.attach(hass);
  }

  connectedCallback() {
    if (this._store && !this._unsub) this._unsub = this._store.subscribe(() => this._render());
    // compact: a tap outside or Échap closes the menu.
    this._outside = (ev) => {
      if (this._menu && !ev.composedPath().includes(this)) { this._menu = false; this._vac = false; this._render(); }
    };
    this._esc = (ev) => {
      if (this._menu && ev.key === "Escape") { this._menu = false; this._vac = false; this._render(); this.shadowRoot.querySelector(".one")?.focus(); }
    };
    document.addEventListener("pointerdown", this._outside, true);
    document.addEventListener("keydown", this._esc);
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
    document.removeEventListener("pointerdown", this._outside, true);
    document.removeEventListener("keydown", this._esc);
  }

  _defaultReturn() {
    const d = new Date(Date.now() + 7 * 86400000);
    const pad = (n) => String(n).padStart(2, "0");
    return [`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, "18:00"];
  }

  async _click(ev) {
    if (ev.target.closest(".one")) {
      this._menu = !this._menu;
      if (!this._menu) this._vac = false;
      this._render();
      return;
    }
    const btn = ev.target.closest("[data-mode], [data-vac]");
    if (!btn || !this._store) return;
    try {
      this._error = "";
      if (btn.dataset.mode === "vacances") {
        this._vac = !this._vac;
        this._render();
        return;
      }
      if (btn.dataset.mode) {
        this._vac = false;
        this._menu = false;
        await this._store.act({ action: "set_mode", mode: btn.dataset.mode });
        this._render();
      } else if (btn.dataset.vac === "go") {
        const day = this.shadowRoot.querySelector("#vday").value;
        const time = this.shadowRoot.querySelector("#vtime").value || "18:00";
        await this._store.act({ action: "set_mode", mode: "vacances", until: `${day}T${time}` });
        this._vac = false;
        this._menu = false;
        this._render();
      } else if (btn.dataset.vac === "no") {
        this._vac = false;
        this._render();
      }
    } catch (err) {
      this._error = err.message || String(err);
      this._render();
    }
  }

  _render() {
    const d = this._store?.data;
    const modes = d?.modes || FALLBACK_MODES;
    const mode = d?.mode || "present";
    const [day, time] = d?.until ? [d.until.slice(0, 10), d.until.slice(11, 16)] : this._defaultReturn();
    const alerts = d?.alerts || [];
    if (this.hasAttribute("compact")) return this._renderCompact(d, modes, mode, day, time, alerts);
    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
      <div class="bar" style="--mode:${MODE_COLORS[mode]}">
        <div class="pills" role="radiogroup" aria-label="Mode Maison">${modes.map((m) => `<button role="radio" aria-checked="${m.id === mode}" data-mode="${m.id}" class="${m.id === mode ? "active" : ""}" style="--mode:${MODE_COLORS[m.id]}" title="${esc(m.label)}"><ha-icon icon="${m.icon}"></ha-icon><span>${esc(m.label)}</span></button>`).join("")}</div>
        ${this.hasAttribute("no-status") || !d ? "" : `<div class="status"><span class="dot"></span>${esc(houseStatus(d))}</div>`}
        ${alerts.length ? `<div class="alerts">${alerts.map((o) => `<span class="alert"><ha-icon icon="${o.kind === "lock" ? "mdi:lock-open-variant-outline" : "mdi:window-open-variant"}"></ha-icon>${esc(o.name)} · ${esc(o.room)}</span>`).join("")}</div>` : ""}
        ${this._vac ? `<div class="vac"><ha-icon icon="mdi:island"></ha-icon><span>Retour le</span><input id="vday" type="date" value="${day}"><input id="vtime" type="time" value="${time}"><button class="go" data-vac="go">${mode === "vacances" ? "Changer la date" : "Partir en vacances"}</button><button class="no" data-vac="no">Annuler</button></div>` : ""}
        ${this._error ? `<div class="err">${esc(this._error)}</div>` : ""}
      </div>`;
  }
}
AvantiumHouseBar.prototype._renderCompact = function (d, modes, mode, day, time, alerts) {
  const cur = modes.find((m) => m.id === mode) || modes[0];
  const status = d ? houseStatus(d) : "";
  this.shadowRoot.innerHTML = `<style>${STYLE}</style>
    <button class="one" style="--mode:${MODE_COLORS[mode]}" aria-haspopup="true" aria-expanded="${!!this._menu}" title="${esc(status || "Mode Maison")}"><ha-icon icon="${cur.icon}"></ha-icon><span>${esc(cur.label)}</span><ha-icon class="chev" icon="mdi:chevron-down"></ha-icon>${alerts.length ? `<sup>${alerts.length}</sup>` : ""}</button>
    ${this._menu ? `<div class="menu" role="menu" aria-label="Mode Maison" style="--mode:${MODE_COLORS[mode]}">
      ${status ? `<div class="status"><span class="dot"></span>${esc(status)}</div>` : ""}
      ${modes.map((m) => `<button class="opt ${m.id === mode ? "active" : ""}" role="menuitemradio" aria-checked="${m.id === mode}" data-mode="${m.id}" style="--mode:${MODE_COLORS[m.id]}"><ha-icon icon="${m.icon}"></ha-icon><span class="grow">${esc(m.label)}${m.id === "vacances" ? "…" : ""}</span>${m.id === mode ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}</button>`).join("")}
      ${alerts.length ? `<div class="alerts">${alerts.map((o) => `<span class="alert"><ha-icon icon="${o.kind === "lock" ? "mdi:lock-open-variant-outline" : "mdi:window-open-variant"}"></ha-icon>${esc(o.name)} · ${esc(o.room)}</span>`).join("")}</div>` : ""}
      ${this._vac ? `<div class="vac"><ha-icon icon="mdi:island"></ha-icon><span>Retour le</span><input id="vday" type="date" value="${day}"><input id="vtime" type="time" value="${time}"><button class="go" data-vac="go">${mode === "vacances" ? "Changer la date" : "Partir en vacances"}</button><button class="no" data-vac="no">Annuler</button></div>` : ""}
      ${this._error ? `<div class="err">${esc(this._error)}</div>` : ""}
    </div>` : ""}`;
};
if (!customElements.get("avantium-house-bar")) customElements.define("avantium-house-bar", AvantiumHouseBar);

// ------------------------------------------------------------------- card
class AvantiumMaisonCard extends HTMLElement {
  setConfig(config) {
    this._config = { mode: "detaille", ...config };
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._built = false;
    if (this._hass) this.hass = this._hass;
  }

  static async getConfigElement() {
    await import(`./avantium-editors.js${new URL(import.meta.url).search}`);
    return document.createElement("avantium-maison-card-editor");
  }

  static getStubConfig() {
    return { mode: "detaille" };
  }

  getCardSize() {
    return this._config?.mode === "compact" ? 1 : 2;
  }

  getGridOptions() {
    return this._config?.mode === "compact" ? { columns: 6, rows: 1, min_rows: 1 } : { columns: 12, min_columns: 6 };
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    if (!this._store) {
      this._store = houseStore(hass);
      this._unsub = this._store.subscribe(() => this._render());
    } else this._store.attach(hass);
    if (!this._built) this._render();
    const bar = this.shadowRoot.querySelector("avantium-house-bar");
    if (bar) bar.hass = hass;
  }

  connectedCallback() {
    if (this._store && !this._unsub) this._unsub = this._store.subscribe(() => this._render());
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;
    const d = this._store?.data;
    const compact = this._config.mode === "compact";
    const mode = d?.mode || "present";
    const info = (d?.modes || FALLBACK_MODES).find((m) => m.id === mode) || FALLBACK_MODES[0];
    const name = this._config.name || "Maison";
    if (compact && !this._open) {
      this._built = true;
      const alerts = d?.alerts?.length || 0;
      this.shadowRoot.innerHTML = `<style>
          :host { display: block; }
          .pill { all: unset; box-sizing: border-box; cursor: pointer; display: flex; align-items: center; gap: 10px; width: 100%; height: 56px; padding: 0 8px; border-radius: 28px; background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); }
          .ic { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--mode) 22%, transparent); color: var(--mode); --mdc-icon-size: 22px; flex: none; }
          .txt { display: flex; flex-direction: column; min-width: 0; }
          .txt b { font-size: 14px; font-weight: 600; }
          .txt span { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .warn { margin-left: auto; margin-right: 8px; color: var(--avantium-danger, #ef5350); --mdc-icon-size: 20px; }
        </style>
        <button class="pill" style="--mode:${MODE_COLORS[mode]}" aria-label="${esc(name)} : ${esc(info.label)}. Changer le mode">
          <span class="ic"><ha-icon icon="${info.icon}"></ha-icon></span>
          <span class="txt"><b>${esc(name)} · ${esc(info.label)}</b><span>${esc(d ? houseStatus(d) : "")}</span></span>
          ${alerts ? `<ha-icon class="warn" icon="mdi:alert-circle-outline" title="${alerts} ouverture(s) restée(s) ouverte(s)"></ha-icon>` : ""}
        </button>`;
      this.shadowRoot.querySelector(".pill").addEventListener("click", () => { this._open = true; this._render(); });
      return;
    }
    if (this._built && this.shadowRoot.querySelector("avantium-house-bar") && (!compact || this._open) === this._wasOpen) return;
    this._wasOpen = !compact || this._open;
    this._built = true;
    this.shadowRoot.innerHTML = `<style>
        :host { display: block; }
        ha-card { padding: 14px 16px; border-radius: var(--ha-card-border-radius, 24px); border: none; box-shadow: none; }
        .head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; font-weight: 600; font-size: 15px; }
        .head ha-icon { color: var(--secondary-text-color); --mdc-icon-size: 20px; }
        .head button { all: unset; cursor: pointer; margin-left: auto; color: var(--secondary-text-color); --mdc-icon-size: 20px; }
      </style>
      <ha-card>
        <div class="head"><ha-icon icon="mdi:home-outline"></ha-icon>${esc(name)}${compact ? `<button aria-label="Fermer"><ha-icon icon="mdi:close"></ha-icon></button>` : ""}</div>
        <avantium-house-bar ${this._config.icons ? "icons" : ""}></avantium-house-bar>
      </ha-card>`;
    const bar = this.shadowRoot.querySelector("avantium-house-bar");
    bar.hass = this._hass;
    this.shadowRoot.querySelector(".head button")?.addEventListener("click", () => { this._open = false; this._render(); });
  }
}
if (!customElements.get("avantium-maison-card")) customElements.define("avantium-maison-card", AvantiumMaisonCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "avantium-maison-card")) {
  window.customCards.push({ type: "avantium-maison-card", name: "Avantium · Maison", description: "Mode Maison : Présent, Absent, Vacances (détaillé ou pilule compacte).", preview: false, documentationURL: "https://github.com/seubi42/ha-avantium" });
}
