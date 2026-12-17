/**
 * Général › Installation › Zigbee2MQTT (administrators): are the options
 * Avantium relies on switched on? Read from Zigbee2MQTT's own configuration
 * (MQTT, <base>/bridge/info) by the "installation" module; a button switches a
 * missing option on, another restarts Zigbee2MQTT when it asks for it, and the
 * way to do it by hand is always shown.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, morph } = await import(`../components/theme.js${V}`);
const { esc, watchModule } = await import(`../components/shared.js${V}`);

const MODULE = "installation";

class AvantiumInstallationSettings extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._sent = {}; // "<base>|<option>" -> true while Zigbee2MQTT has not answered
    this.shadowRoot.addEventListener("click", (ev) => this._click(ev));
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!first) return;
    this._render();
    this._load();
    watchModule(hass, MODULE, () => {
      clearTimeout(this._pushTimer);
      this._pushTimer = setTimeout(() => this._load(), 150);
    }).then((unsub) => { this._unwatch = unsub; });
  }

  disconnectedCallback() {
    this._unwatch?.();
    this._unwatch = null;
    this._hass = null; // re-attached later: subscribe again
  }

  async _load() {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/get", module: MODULE });
      this._error = "";
      // An option now on, or an answer from Zigbee2MQTT: nothing is pending any more.
      for (const b of this._data.zigbee2mqtt || []) {
        for (const o of b.options) if (o.ok || b.response) delete this._sent[`${b.base}|${o.key}`];
      }
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._render();
  }

  async _act(changes) {
    try {
      this._error = "";
      this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes });
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._render();
  }

  _click(ev) {
    const btn = ev.target.closest("button[data-act]");
    if (!btn || btn.disabled) return;
    const base = btn.dataset.base;
    if (btn.dataset.act === "enable") {
      this._sent[`${base}|${btn.dataset.option}`] = true;
      this._act({ action: "enable_option", base, option: btn.dataset.option });
    } else if (btn.dataset.act === "restart") {
      if (!confirm("Redémarrer Zigbee2MQTT ? Les appareils Zigbee ne répondent plus pendant environ une minute.")) return;
      this._act({ action: "restart", base });
    }
  }

  _option(b, o) {
    const pending = this._sent[`${b.base}|${o.key}`];
    return `<div class="opt ${o.ok ? "ok" : "ko"}">
      <span class="state"><ha-icon icon="${o.ok ? "mdi:check-circle" : "mdi:alert-circle"}"></ha-icon></span>
      <div class="txt">
        <div class="name">${esc(o.label)} <span class="badge ${o.ok ? "actif" : "degrade"}">${o.ok ? "Activé" : "Désactivé"}</span></div>
        <p class="why">${esc(o.why)}</p>
        ${o.ok ? "" : `<details><summary>Le faire à la main</summary><p class="where">${esc(o.where)}</p></details>`}
      </div>
      ${o.ok ? "" : `<button class="btn primary" data-act="enable" data-base="${esc(b.base)}" data-option="${esc(o.key)}" ${pending ? "disabled" : ""}>
        <ha-icon icon="${pending ? "mdi:timer-sand" : "mdi:toggle-switch"}"></ha-icon>${pending ? "Envoyé…" : "Activer"}</button>`}
    </div>`;
  }

  _bridge(b) {
    const r = b.response;
    const restart = b.restart_required || r?.restart_required;
    return `<div class="card">
      <div class="head"><span class="hic ${b.ok ? "" : "warn"}"><ha-icon icon="mdi:zigbee"></ha-icon></span>
        <h2>Zigbee2MQTT${b.version ? ` <small>${esc(b.version)}</small>` : ""}</h2>
        <span class="badge ${b.ok ? "actif" : "degrade"}">${b.ok ? "Prêt pour Avantium" : "À régler"}</span></div>
      <p class="subtitle">Sujet MQTT : <code>${esc(b.base)}</code></p>
      ${b.options.map((o) => this._option(b, o)).join("")}
      ${r && !r.ok ? `<p class="error">Zigbee2MQTT a répondu : ${esc(r.error)}</p>` : ""}
      ${restart ? `<div class="restart"><ha-icon icon="mdi:restart-alert"></ha-icon>
        <span>Zigbee2MQTT doit redémarrer pour appliquer le changement.</span>
        <button class="btn" data-act="restart" data-base="${esc(b.base)}"><ha-icon icon="mdi:restart"></ha-icon>Redémarrer Zigbee2MQTT</button></div>` : ""}
    </div>`;
  }

  _render() {
    const d = this._data;
    let body;
    if (!d) {
      body = `<div class="card">${this._error ? `<span class="error">${esc(this._error)}</span>` : "Chargement…"}</div>`;
    } else if (!d.mqtt) {
      body = `<div class="card"><div class="head"><span class="hic"><ha-icon icon="mdi:zigbee"></ha-icon></span><h2>Zigbee2MQTT</h2></div>
        <p class="subtitle">Zigbee2MQTT n'est pas détecté : MQTT n'est pas configuré dans Home Assistant, ou pas encore connecté. Rien à régler si la maison n'utilise pas Zigbee2MQTT.</p></div>`;
    } else if (!d.zigbee2mqtt.length) {
      body = `<div class="card"><div class="head"><span class="hic"><ha-icon icon="mdi:zigbee"></ha-icon></span><h2>Zigbee2MQTT</h2></div>
        <p class="subtitle">MQTT est connecté, mais aucun Zigbee2MQTT ne s'est annoncé (sujet <code>&lt;base&gt;/bridge/info</code>). Rien à régler si la maison n'utilise pas Zigbee2MQTT.</p></div>`;
    } else {
      body = d.zigbee2mqtt.map((b) => this._bridge(b)).join("");
    }
    morph(this.shadowRoot, `<style>${cardStyles}
        .lead { margin: 0 0 14px; color: var(--secondary-text-color); font-size: 13px; }
        .head { display: flex; align-items: center; gap: 10px; margin-bottom: 4px; flex-wrap: wrap; }
        .head h2 { flex: 1; margin: 0; }
        .head h2 small { font-size: 12px; font-weight: 400; color: var(--secondary-text-color); margin-left: 6px; }
        .hic { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; flex: none; color: var(--avantium-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-ok, #66bb6a) 14%, transparent); --mdc-icon-size: 20px; }
        .hic.warn { color: var(--avantium-danger, #ef5350); background: color-mix(in srgb, var(--avantium-danger, #ef5350) 14%, transparent); }
        code { font-size: 12px; padding: 1px 6px; border-radius: 6px; background: var(--av-soft); }
        .opt { display: flex; align-items: flex-start; gap: 12px; padding: 14px 0; border-top: 1px solid var(--av-soft2); }
        .opt:first-of-type { border-top: none; }
        .opt .state { --mdc-icon-size: 22px; flex: none; padding-top: 1px; }
        .opt.ok .state { color: var(--avantium-ok, #66bb6a); }
        .opt.ko .state { color: var(--avantium-danger, #ef5350); }
        .opt .txt { flex: 1; min-width: 0; }
        .opt .name { font-weight: 500; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .opt .why { margin: 4px 0 0; font-size: 13px; color: var(--secondary-text-color); }
        .opt details { margin-top: 6px; font-size: 13px; }
        .opt summary { cursor: pointer; color: var(--secondary-text-color); }
        .opt .where { margin: 6px 0 0; }
        .restart { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 12px; padding: 12px 14px; border-radius: 14px; background: color-mix(in srgb, var(--avantium-manual, #2196f3) 12%, transparent); font-size: 13px; }
        .restart span { flex: 1; min-width: 180px; }
        @media (max-width: 560px) { .opt { flex-wrap: wrap; } .opt .btn { margin-left: 34px; } }
      </style>
      <p class="lead">Ce dont Avantium a besoin autour de lui pour bien travailler. Chaque point se règle d'un clic, ou à la main en suivant la procédure.</p>
      ${body}
      ${d && this._error ? `<div class="error">${esc(this._error)}</div>` : ""}`);
  }
}
if (!customElements.get("avantium-installation-settings")) customElements.define("avantium-installation-settings", AvantiumInstallationSettings);
