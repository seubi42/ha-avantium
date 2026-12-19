/** Visual editor of the room cards (<avantium-card-editor>) and styles shared by every card editor. */
const V = new URL(import.meta.url).search;
const { kelvinToHex, kelvinGradient, morph } = await import(`../components/theme.js${V}`);
const { esc, ModuleStore, sharedStore } = await import(`../components/shared.js${V}`);
const { BLOCKS, BLOCK_NAMES, DEFAULT_ICONS, hhmm, span, APPEARANCE, LOOK_DEFAULTS, LOOK_LABELS, lookOf, SUB_BUTTONS, SUB_DEFAULT, RoomStore, roomStore, leaksOf, LEAK_ICON, openWindows, WINDOW_OPEN_ICON, unreachText, UNREACH_ICON, batteryIcon, AIR_ICONS, AIR_NAMES, frNum, airValue, airScale, pctOf, airGauge, airChart, AIR_HIST, airHistory, airBubble, ago, active, glowOf, presenceOf, luxOf, lampColor } = await import(`./room-data.js${V}`);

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
    const isBadges = ["avantium-badges-card", "avantium-room-badges"].includes(this._type());
    const sw = (key, on, title, text) => `<label class="sw"><span><b>${title}</b><small>${text}</small></span><input type="checkbox" data-bool="${key}" ${on ? "checked" : ""}></label>`;
    const show = this._config.show || BLOCKS;
    const subs = Array.isArray(this._config.sub_buttons) ? this._config.sub_buttons : SUB_DEFAULT;
    const custom = this._config.apparence === "sur_mesure";
    const look = lookOf(this._config, this._store?.data);
    const seg = (key, options, value) => `<div class="seg" role="radiogroup">${options.map(([v, label, hint]) => `<button type="button" data-seg="${key}" data-v="${v}" class="${value === v ? "on" : ""}" title="${esc(hint || "")}">${esc(label)}</button>`).join("")}</div>`;
    this.innerHTML = `<style>${EDITOR_STYLES}</style>
    <div class="ae">
      <label>Pièce<select data-k="area">${rooms.length ? "" : `<option value="${this._config.area || ""}">${this._config.area || "Chargement…"}</option>`}${rooms.map((r) => `<option value="${esc(r.area_id)}" ${r.area_id === this._config.area ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select><small>La pièce Avantium que pilote la carte.</small></label>
      ${isBadges ? `<label>Mode<select data-k="mode"><option value="detaille" ${this._config.mode !== "compact" ? "selected" : ""}>Badges et explication</option><option value="compact" ${this._config.mode === "compact" ? "selected" : ""}>Badges seuls</option></select><small>Avec l'explication, une petite ligne sous les badges dit pourquoi la pièce est allumée ou éteinte (ex. « Allumé : présence détectée »).</small></label>
      ${sw("marche", !!this._config.marche, "Bouton Marche", "Ajoute un badge Allumé / Éteint. Inutile si la carte de la pièce, avec son variateur, est juste à côté.")}
      ${sw("air", this._config.air !== false, "Qualité de l'air", "Le badge température, humidité et alertes de l'air, quand la pièce a des capteurs.")}` : `<label>Mode<select data-k="mode"><option value="compact" ${this._config.mode === "compact" ? "selected" : ""}>Compact : une pilule minimaliste</option><option value="detaille" ${this._config.mode !== "compact" ? "selected" : ""}>Détaillé : comme dans le panneau Avantium</option></select><small>Compact : une pilule variateur avec ses sous-boutons. Détaillé : les blocs choisis ci-dessous, comme dans le panneau.</small></label>
      <div class="row"><label>Nom (facultatif)<input type="text" data-k="name" value="${esc(this._config.name || "")}" placeholder="Nom de la pièce"></label>
      <label>Icône (facultatif)<input type="text" data-k="icon" value="${esc(this._config.icon || "")}" placeholder="mdi:…"></label></div>
      <div class="hint">Nom et icône remplacent ceux de la pièce sur cette carte seulement ; vides, la carte reprend ceux de la pièce.</div>`}
      ${isRoom ? `<div><div class="hint">Blocs affichés en mode détaillé</div><div class="checks">${BLOCKS.map((b) => `<label><input type="checkbox" data-show="${b}" ${show.includes(b) ? "checked" : ""}>${BLOCK_NAMES[b]}</label>`).join("")}</div></div>
      ${sw("badges", this._config.badges !== false, "Badges en haut de la carte", "Présence, luminosité, Auto, air, piles… et la ligne d'explication (mode détaillé). Décochez pour les mettre ailleurs avec la carte ou le badge « Avantium · Badges de la pièce ».")}
      <div><div class="hint">Sous-boutons de la pilule (mode compact)</div><div class="checks">${SUB_BUTTONS.map(([b, label]) => `<label><input type="checkbox" data-subbtn="${b}" ${subs.includes(b) ? "checked" : ""}>${label}</label>`).join("")}</div></div>` : ""}
      <details ${custom ? "open" : ""}><summary><ha-icon icon="mdi:palette-swatch-outline"></ha-icon>Apparence · ${custom ? "sur mesure" : "comme la maison"}</summary>
        <div class="look">
          ${seg("apparence", [["maison", "Maison", "Suit Avantium › Général › Apparence"], ["sur_mesure", "Sur mesure", "Réglée pour cette carte seulement"]], custom ? "sur_mesure" : "maison")}
          ${custom ? `${Object.entries(APPEARANCE).map(([key, options]) => `<div class="field">${LOOK_LABELS[key][1]}${seg(key, options, look[key])}</div>`).join("")}
          ${look.accent === "fixe" ? `<label class="field">Couleur<input type="color" data-k="couleur" value="${esc(look.couleur)}"></label>` : ""}` : `<div class="hint">Forme ${look.forme}, fond ${look.fond}, accent ${look.accent}, densité ${look.densite}, boutons ${look.boutons}, volets ${look.volets}. Se règle pour toutes les cartes dans Avantium › Général › Apparence.</div>`}
        </div></details>
    </div>`;
    this.querySelectorAll("[data-k]").forEach((el) => el.addEventListener("change", () => this._set(el.dataset.k, el.value.trim())));
    // Switches: only the value that differs from the default is written.
    const DEF = { marche: false, air: true, badges: true };
    this.querySelectorAll("[data-bool]").forEach((el) => el.addEventListener("change", () => this._set(el.dataset.bool, el.checked === DEF[el.dataset.bool] ? "" : el.checked)));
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
    if (["accent", "forme", "fond", "densite", "boutons", "volets"].includes(key)) this._render();
  }
}
if (!customElements.get("avantium-card-editor")) customElements.define("avantium-card-editor", AvantiumCardEditor);
