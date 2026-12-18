/**
 * Général › Installation › Matériel virtuel (administrators): fake lamps,
 * plugs and shutters to switch on one by one, for testing without real
 * hardware. Each one is a real Home Assistant device: put it in a room here
 * (or in Home Assistant), and Avantium drives it like the real thing. The
 * "virtual" module does the work; this page only lists and switches.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, morph } = await import(`../components/theme.js${V}`);
const { esc, watchModule } = await import(`../components/shared.js${V}`);

const MODULE = "virtual";
const GROUPS = [
  ["light", "mdi:lightbulb-outline", "Lampes RGB", "Couleur et blanc de 2000 à 6500 K, variateur, transitions acceptées."],
  ["outlet", "mdi:power-socket-fr", "Prises connectées", "Marche / arrêt, comme une prise Zigbee ou Wi-Fi."],
  ["cover", "mdi:window-shutter", "Volets roulants", "Position de 0 à 100 %, le moteur met 20 s pour une course complète."],
  ["screen", "mdi:grid", "Moustiquaires", "Comme un volet (20 s de course). Avec l'étiquette Moustiquaire, Avantium ne les bouge jamais seul."],
];

class AvantiumVirtualSettings extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => this._click(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._change(ev));
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      this._render();
      this._load();
      watchModule(hass, MODULE, () => {
        clearTimeout(this._pushTimer);
        this._pushTimer = setTimeout(() => this._load(), 150);
      }).then((unsub) => { this._unwatch = unsub; });
      return;
    }
    // Live states of the virtual equipment only: no redraw for the rest of the house.
    const key = (this._data?.items || []).map((i) => {
      const s = i.entity_id && hass.states[i.entity_id];
      return s ? `${s.state}|${s.last_updated}` : "";
    }).join(",") + `|${Object.keys(hass.areas || {}).length}`;
    if (key !== this._key) this._render();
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

  _change(ev) {
    const el = ev.target;
    if (el.dataset.toggle) this._act({ action: "set", id: el.dataset.toggle, enabled: el.checked });
    else if (el.dataset.area) this._act({ action: "area", id: el.dataset.area, area_id: el.value || null });
  }

  _click(ev) {
    const btn = ev.target.closest("button[data-act]");
    if (!btn || btn.disabled) return;
    const { act, entity, kind } = btn.dataset;
    if (act === "all" || act === "none") this._act({ action: "set_all", kind, enabled: act === "all" });
    else if (act === "toggle") this._hass.callService("homeassistant", "toggle", { entity_id: entity });
    else if (["open_cover", "stop_cover", "close_cover"].includes(act)) this._hass.callService("cover", act, { entity_id: entity });
  }

  /** What the device does right now, in words, and the colour of its icon. */
  _live(item) {
    const s = item.entity_id && this._hass.states[item.entity_id];
    if (!item.enabled) return { text: "Non installé", color: "" };
    if (!s) return { text: "Création…", color: "" };
    if (item.kind === "light") {
      if (s.state !== "on") return { text: "Éteinte", color: "" };
      const a = s.attributes;
      const pct = Math.round(((a.brightness || 0) / 255) * 100);
      const rgb = a.rgb_color ? `rgb(${a.rgb_color.join(",")})` : "var(--av-accent)";
      const what = a.color_mode === "color_temp" ? `${a.color_temp_kelvin} K` : "couleur";
      return { text: `Allumée · ${pct} % · ${what}`, color: rgb, on: true };
    }
    if (item.kind === "outlet") return s.state === "on" ? { text: "Allumée", color: "var(--av-accent)", on: true } : { text: "Éteinte", color: "" };
    const pos = s.attributes.current_position ?? 0;
    const moving = s.state === "opening" ? " · s'ouvre" : s.state === "closing" ? " · se ferme" : "";
    return { text: `${pos === 100 ? "Ouvert" : pos === 0 ? "Fermé" : `Ouvert à ${pos} %`}${moving}`, color: pos ? "#4fc3f7" : "", on: pos > 0 };
  }

  _row(item, icon, areas) {
    const live = this._live(item);
    const controls = !item.enabled || !item.entity_id ? "" : item.kind === "cover" || item.kind === "screen"
      ? `<button class="btn ghost" data-act="open_cover" data-entity="${esc(item.entity_id)}" title="Ouvrir"><ha-icon icon="mdi:arrow-up"></ha-icon></button>
         <button class="btn ghost" data-act="stop_cover" data-entity="${esc(item.entity_id)}" title="Arrêter"><ha-icon icon="mdi:stop"></ha-icon></button>
         <button class="btn ghost" data-act="close_cover" data-entity="${esc(item.entity_id)}" title="Fermer"><ha-icon icon="mdi:arrow-down"></ha-icon></button>`
      : `<button class="btn ghost" data-act="toggle" data-entity="${esc(item.entity_id)}" title="Allumer / éteindre"><ha-icon icon="mdi:power"></ha-icon></button>`;
    return `<div class="row ${item.enabled ? "" : "off"}" data-key="${esc(item.id)}">
      <span class="ic ${live.on ? "on" : ""}" style="${live.color ? `--c:${live.color}` : ""}"><ha-icon icon="${icon}"></ha-icon></span>
      <div class="txt">
        <div class="name">${esc(item.name)}</div>
        <div class="muted">${esc(live.text)}${item.entity_id ? ` · <code>${esc(item.entity_id)}</code>` : ""}</div>
      </div>
      <div class="ctl">${controls}</div>
      <select data-area="${esc(item.id)}" title="Pièce">
        <option value="" ${item.area_id ? "" : "selected"}>Aucune pièce</option>
        ${areas.map((a) => `<option value="${esc(a.area_id)}" ${a.area_id === item.area_id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
      </select>
      <label class="toggle" title="${item.enabled ? "Retirer" : "Installer"}"><input type="checkbox" data-toggle="${esc(item.id)}" ${item.enabled ? "checked" : ""}></label>
    </div>`;
  }

  _render() {
    if (!this._hass) return;
    const d = this._data;
    this._key = (d?.items || []).map((i) => {
      const s = i.entity_id && this._hass.states[i.entity_id];
      return s ? `${s.state}|${s.last_updated}` : "";
    }).join(",") + `|${Object.keys(this._hass.areas || {}).length}`;
    const areas = Object.values(this._hass.areas || {}).sort((a, b) => a.name.localeCompare(b.name, "fr"));
    const body = !d
      ? `<div class="card">${this._error ? `<span class="error">${esc(this._error)}</span>` : "Chargement…"}</div>`
      : GROUPS.map(([kind, icon, title, text]) => {
        const items = d.items.filter((i) => i.kind === kind);
        const on = items.filter((i) => i.enabled).length;
        return `<div class="card" data-key="${kind}">
          <div class="head"><span class="hic"><ha-icon icon="${icon}"></ha-icon></span>
            <div class="ht"><h2>${title}</h2><p class="subtitle">${text}</p></div>
            ${on < items.length ? `<button class="btn" data-act="all" data-kind="${kind}"><ha-icon icon="mdi:plus"></ha-icon>Tout installer</button>` : ""}
            ${on ? `<button class="btn ghost" data-act="none" data-kind="${kind}">Tout retirer</button>` : ""}
          </div>
          ${items.map((i) => this._row(i, icon, areas)).join("")}
        </div>`;
      }).join("");
    morph(this.shadowRoot, `<style>${cardStyles}
        .lead { margin: 0 0 14px; color: var(--secondary-text-color); font-size: 13px; }
        .head { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; flex-wrap: wrap; }
        .head .ht { flex: 1; min-width: 200px; }
        .head h2 { margin: 0; }
        .head .subtitle { margin: 2px 0 0; }
        .hic { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; flex: none; color: var(--av-accent); background: color-mix(in srgb, var(--av-accent) 14%, transparent); --mdc-icon-size: 20px; }
        .row { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--av-soft2); }
        .row.off .txt, .row.off .ic { opacity: .5; }
        .ic { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; flex: none; background: var(--av-soft); color: var(--secondary-text-color); --mdc-icon-size: 18px; }
        .ic.on { color: var(--c, var(--av-accent)); background: color-mix(in srgb, var(--c, var(--av-accent)) 18%, transparent); }
        .txt { flex: 1; min-width: 0; }
        .txt .name { font-weight: 500; font-size: 14px; }
        .txt .muted { font-size: 12.5px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        code { font-size: 11.5px; padding: 1px 5px; border-radius: 6px; background: var(--av-soft); }
        .ctl { display: flex; gap: 2px; }
        .ctl .btn { height: 32px; padding: 0 8px; }
        select { flex: none; width: 150px; height: 34px; padding: 0 10px; border-radius: 17px; border: none; background: var(--av-soft); color: var(--primary-text-color); font: inherit; font-size: 13px; color-scheme: dark; }
        .toggle input { appearance: none; width: 42px; height: 24px; border-radius: 12px; background: var(--disabled-color, #666); position: relative; cursor: pointer; transition: background .2s; margin: 0; display: block; }
        .toggle input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .2s; }
        .toggle input:checked { background: var(--av-accent); }
        .toggle input:checked::after { left: 21px; }
        @media (max-width: 640px) { .row { flex-wrap: wrap; } .txt { flex-basis: calc(100% - 50px); } select { flex: 1; } }
      </style>
      <p class="lead">Des lampes, prises, volets et moustiquaires qui n'existent pas, pour essayer Avantium sans matériel. Pour Home Assistant ce sont de vrais appareils : mettez-les dans une pièce gérée et Avantium les pilote comme les autres. Retiré, l'appareil disparaît de Home Assistant ; sa pièce est gardée pour la prochaine fois.</p>
      ${body}
      ${d && this._error ? `<div class="error">${esc(this._error)}</div>` : ""}`);
  }
}
if (!customElements.get("avantium-virtual-settings")) customElements.define("avantium-virtual-settings", AvantiumVirtualSettings);
