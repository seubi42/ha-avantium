/**
 * "Historique" sub-tab of a room (every user): why the light did that.
 *
 * One line per decision of the room's engine, newest first, grouped by day.
 * Under each line, what the engine saw at that moment: who acted (automatic,
 * by hand, a physical control), presence and its source, lux against the
 * threshold, and the light it gave (level, ambiance, temperature).
 *
 * Read-only. Kept 48 hours by the server, also across restarts. Refreshed
 * every 5 seconds while visible.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, kelvinToHex, emptyState, morph } = await import(`../components/theme.js${V}`);

const FALLBACK_MS = 120_000; // safety net: a new journal line comes with the rooms push
const { esc, watchModule } = await import(`../components/shared.js${V}`);
const hm = (iso) => (iso ? iso.split("T")[1].slice(0, 5) : "—");
const day = (iso) => (iso ? iso.split("T")[0] : "");

// Kind of line -> [icon, colour, filter group].
const KINDS = {
  start: ["mdi:restart", "var(--secondary-text-color)", "modes"],
  power: ["mdi:lightbulb-on-outline", "var(--avantium-light, #ffcc80)", "light"],
  decision: ["mdi:head-lightbulb-outline", "var(--av-accent)", "light"],
  presence: ["mdi:motion-sensor", "var(--avantium-ok-text, #81c784)", "light"],
  mode: ["mdi:tune-variant", "var(--avantium-ok-text, #81c784)", "modes"],
  phase: ["mdi:weather-night", "var(--avantium-night, #9fa8da)", "modes"],
  covers: ["mdi:window-shutter", "var(--avantium-covers, #64b5f6)", "covers"],
  commande: ["mdi:gesture-tap-button", "var(--avantium-command, #ce93d8)", "light"],
  maison: ["mdi:home-switch-outline", "var(--avantium-vacation, #4fc3f7)", "modes"],
};
const FILTERS = [["all", "Tout"], ["light", "Lumière"], ["modes", "Modes"], ["covers", "Volets"]];
const WHO = {
  auto: ["mdi:robot-outline", "Automatique"],
  user: ["mdi:hand-back-right-outline", "À la main"],
  geste: ["mdi:gesture-tap-button", "Commande murale"],
  maison: ["mdi:home-switch-outline", "Mode Maison"],
  simulation: ["mdi:island", "Simulation de présence"],
};
const SOURCES = { capteur: "capteur", porte: "capteur de porte", manuel: "réglée à la main", planning: "planning", secours: "planning, capteur indisponible" };

// The room page redraws its content (and this element) when the room changes:
// the filter and the last journal read are kept per room for the session.
const KEPT = new Map();

class AvantiumRoomHistory extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._filter = "all";
    this._timer = null;
    this.shadowRoot.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-filter]");
      if (!btn) return;
      this._filter = btn.dataset.filter;
      KEPT.set(this._area, { ...KEPT.get(this._area), filter: this._filter });
      this._render();
    });
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._load();
    if (!this._watching && this.isConnected) this._watch();
  }

  _watch() {
    this._watching = true;
    watchModule(this._hass, "rooms", () => {
      clearTimeout(this._soonTimer);
      this._soonTimer = setTimeout(() => { if (!document.hidden) this._load(); }, 300);
    }).then((unsub) => {
      if (this._watching) this._unwatch = unsub;
      else unsub?.();
    });
  }

  connectedCallback() {
    this._area = this.getAttribute("area");
    const kept = KEPT.get(this._area);
    if (kept) {
      this._filter = kept.filter || "all";
      this._data ||= kept.data;
    }
    this._render();
    this._timer = setInterval(() => { if (!document.hidden) this._load(); }, FALLBACK_MS);
    if (this._hass && !this._watching) this._watch();
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    this._timer = null;
    clearTimeout(this._soonTimer);
    this._watching = false;
    this._unwatch?.();
    this._unwatch = null;
  }

  async _load() {
    if (!this._hass || !this._area) return;
    try {
      this._data = await this._hass.callWS({ type: "avantium/room/history", area_id: this._area });
      KEPT.set(this._area, { ...KEPT.get(this._area), data: this._data });
      this._error = null;
    } catch (err) {
      this._error = err?.message || String(err);
    }
    this._render();
  }

  _render() {
    const scroll = this.shadowRoot.querySelector(".list")?.scrollTop;
    const d = this._data;
    let body;
    if (!d && this._error) body = emptyState("mdi:alert-circle-outline", "Historique indisponible", esc(this._error));
    else if (!d) body = `<div class="loading">Chargement…</div>`;
    else {
      const entries = d.entries.filter((e) => this._filter === "all" || (KINDS[e.kind] || KINDS.decision)[2] === this._filter);
      body = `
        <div class="bar">
          <div class="filters" role="tablist">${FILTERS.map(([key, label]) =>
            `<button role="tab" data-filter="${key}" class="${this._filter === key ? "active" : ""}" aria-selected="${this._filter === key}">${label}</button>`).join("")}</div>
          <span class="note"><ha-icon icon="mdi:history"></ha-icon>${d.keep_hours} dernières heures</span>
        </div>
        ${entries.length ? `<div class="list">${this._groups(entries, d.now)}</div>`
          : emptyState("mdi:timeline-clock-outline", "Rien à raconter pour l'instant", this._filter === "all"
            ? "Chaque fois que la pièce s'allume, s'éteint ou change de mode, Avantium note ici ce qu'il a vu et pourquoi il a agi."
            : "Aucun événement de ce type sur la période.")}
        <p class="hint">Chaque ligne dit ce qu'Avantium a fait, puis ce qu'il voyait à ce moment : qui a agi, la présence, la luminosité et la lumière donnée. Gardé ${d.keep_hours} h, même après un redémarrage.</p>`;
    }
    morph(this.shadowRoot, `<style>${cardStyles}${STYLES}</style>${body}${this._error && d ? `<div class="error">${esc(this._error)}</div>` : ""}`);
    const list = this.shadowRoot.querySelector(".list");
    if (list && scroll) list.scrollTop = scroll;
  }

  _groups(entries, now) {
    const today = day(now);
    const yesterday = day(new Date(new Date(now).getTime() - 86400000).toISOString());
    let html = "";
    let current = null;
    for (const e of entries) {
      const dd = day(e.at);
      if (dd !== current) {
        current = dd;
        const label = dd === today ? "Aujourd'hui" : dd === yesterday ? "Hier"
          : new Date(`${dd}T12:00:00`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
        html += `<div class="day">${label}</div>`;
      }
      html += this._line(e);
    }
    return html;
  }

  _line(e) {
    const [icon, color] = KINDS[e.kind] || KINDS.decision;
    return `<div class="item" style="--k:${color}">
      <span class="time">${hm(e.at)}${e.sim ? `<small title="Heure simulée">sim. ${esc(e.sim)}</small>` : ""}</span>
      <span class="dot"><ha-icon icon="${icon}"></ha-icon></span>
      <div class="body">
        <div class="text">${esc(e.text)}</div>
        ${e.ctx ? `<div class="why">${this._why(e.ctx)}</div>` : ""}
      </div>
    </div>`;
  }

  /** What the engine saw: small filled chips, read left to right. */
  _why(c) {
    const chips = [];
    const who = WHO[c.who];
    if (who) chips.push(`<span class="chip"><ha-icon icon="${who[0]}"></ha-icon>${who[1]}</span>`);
    if (c.presence != null) {
      const src = c.presence && c.trigger ? ` · ${esc(c.trigger)}` : SOURCES[c.source] ? ` · ${SOURCES[c.source]}` : "";
      chips.push(`<span class="chip ${c.presence ? "ok" : ""}"><ha-icon icon="${c.presence ? "mdi:account" : "mdi:account-off-outline"}"></ha-icon>${c.presence ? "Présence" : "Personne"}${src}</span>`);
    }
    if (c.lux != null) {
      const dark = c.lux < c.threshold;
      chips.push(`<span class="chip" title="Seuil d'allumage : ${c.threshold} lx"><ha-icon icon="${dark ? "mdi:weather-night" : "mdi:white-balance-sunny"}"></ha-icon>${c.lux} lx ${dark ? "&lt;" : "≥"} ${c.threshold} lx</span>`);
    }
    if (c.on) {
      const sw = c.kelvin ? `<i class="sw" style="background:${kelvinToHex(c.kelvin)}"></i>` : "";
      chips.push(`<span class="chip light">${sw}${c.level ?? "?"} %${c.ambiance ? ` · ${esc(c.ambiance)}` : ""}${c.kelvin ? ` · ${c.kelvin} K` : ""}</span>`);
    } else {
      chips.push(`<span class="chip"><ha-icon icon="mdi:lightbulb-off-outline"></ha-icon>Éteinte</span>`);
    }
    if (c.control === "manuel") chips.push(`<span class="chip"><ha-icon icon="mdi:hand-back-right-off-outline"></ha-icon>Mode Manuel</span>`);
    if (c.sleep) chips.push(`<span class="chip night"><ha-icon icon="mdi:weather-night"></ha-icon>Sommeil</span>`);
    return chips.join("");
  }
}

const STYLES = `
  :host { display: block; }
  .loading { padding: 40px; text-align: center; color: var(--secondary-text-color); }
  .bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin-bottom: 14px; }
  .filters { display: inline-flex; gap: 3px; padding: 3px; border-radius: 14px; background: var(--av-soft); }
  .filters button { all: unset; cursor: pointer; padding: 7px 14px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); transition: background .2s, color .2s; }
  .filters button.active { background: var(--av-soft2); color: var(--primary-text-color); }
  .filters button:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 1px; }
  .note { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--secondary-text-color); --mdc-icon-size: 16px; }
  .list { background: var(--card-background-color); border-radius: 20px; padding: 6px 16px 12px; }
  .day { position: sticky; top: 0; z-index: 1; padding: 12px 0 6px; font-size: 12px; font-weight: 500; letter-spacing: .06em; text-transform: uppercase; color: var(--secondary-text-color); background: var(--card-background-color); }
  .day::first-letter { text-transform: uppercase; }
  .item { position: relative; display: grid; grid-template-columns: 52px 34px 1fr; gap: 10px; align-items: start; padding: 8px 0; }
  .item + .item::before { content: ""; position: absolute; left: 78px; top: -8px; height: 16px; width: 2px; border-radius: 1px; background: var(--av-soft); }
  .time { font-variant-numeric: tabular-nums; font-size: 13px; color: var(--secondary-text-color); padding-top: 7px; text-align: right; }
  .time small { display: block; font-size: 10px; color: var(--avantium-accent, #ffb74d); }
  .dot { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--k) 18%, transparent); color: var(--k); --mdc-icon-size: 18px; }
  .body { min-width: 0; padding-top: 6px; }
  .text { font-size: 14px; line-height: 1.35; overflow-wrap: anywhere; }
  .why { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
  .chip { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px; border-radius: 12px; background: var(--av-soft); font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; --mdc-icon-size: 14px; }
  .chip.ok { color: var(--avantium-ok-text, #81c784); background: color-mix(in srgb, var(--avantium-ok, #66bb6a) 14%, transparent); }
  .chip.light { color: var(--avantium-light, #ffcc80); background: color-mix(in srgb, var(--avantium-accent, #ffb74d) 14%, transparent); }
  .chip.night { color: var(--avantium-night, #9fa8da); background: color-mix(in srgb, var(--avantium-night, #7986cb) 16%, transparent); }
  .sw { width: 10px; height: 10px; border-radius: 50%; flex: none; }
  .hint { color: var(--secondary-text-color); font-size: 12px; text-align: center; margin: 14px auto 0; max-width: 640px; }
  @media (max-width: 600px) {
    .item { grid-template-columns: 42px 30px 1fr; gap: 8px; }
    .item + .item::before { left: 64px; }
    .dot { width: 30px; height: 30px; }
  }
`;

if (!customElements.get("avantium-room-history")) customElements.define("avantium-room-history", AvantiumRoomHistory);
