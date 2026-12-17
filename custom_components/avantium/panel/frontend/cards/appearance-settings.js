/** Général › Apparence : style of the dashboard cards, with a live preview. */
const V = new URL(import.meta.url).search;
const { kelvinToHex, kelvinGradient, morph } = await import(`../components/theme.js${V}`);
const { esc, ModuleStore, sharedStore } = await import(`../components/shared.js${V}`);
const { BLOCKS, BLOCK_NAMES, DEFAULT_ICONS, hhmm, span, APPEARANCE, LOOK_DEFAULTS, lookOf, SUB_BUTTONS, SUB_DEFAULT, RoomStore, roomStore, leaksOf, LEAK_ICON, openWindows, WINDOW_OPEN_ICON, unreachText, UNREACH_ICON, batteryIcon, AIR_ICONS, AIR_NAMES, frNum, airValue, airScale, pctOf, airGauge, airChart, AIR_HIST, airHistory, airBubble, ago, active, glowOf, presenceOf, luxOf, lampColor } = await import(`./room-data.js${V}`);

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
