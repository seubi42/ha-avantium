/**
 * "Lumière naturelle" tab.
 *
 *  ┌ Hero ─────────────── current reference ─────────── Auto | Manuel ┐
 *  ├ Pilotage ── auto: real time or simulated time slider             │
 *  │             manuel: temperature slider + presets                 │
 *  ├ Courbe du jour (chart)                                           │
 *  └ Réglages de la courbe (auto mode)                                ┘
 *
 * Moving a slider asks the server for a preview (nothing saved, nothing
 * published); releasing it applies the value. The panel never computes
 * anything itself: every number comes from the engine.
 */
const SUBTABS = [
  ["naturel", "mdi:white-balance-sunny", "Lumière naturelle"],
  ["variateur", "mdi:knob", "Variateur"],
  ["sommeil", "mdi:weather-night", "Sommeil et réveil"],
  ["presence", "mdi:motion-sensor", "Présence"],
  ["volets", "mdi:window-shutter-auto", "Volets"],
  ["maison", "mdi:home-switch-outline", "Modes Maison"],
  ["air", "mdi:air-filter", "Qualité de l'air"],
  ["apparence", "mdi:palette-swatch-outline", "Apparence"],
  ["pilotage", "mdi:view-dashboard-outline", "Page pièce"],
  ["zigbee", "mdi:zigbee", "Zigbee2MQTT"],
  ["virtuel", "mdi:test-tube", "Matériel virtuel"],
  ["govee", "mdi:lan-connect", "Govee"],
];
// Families above the sub-tabs; the URL keeps naming the sub-tab
// (/avantium/general/<sub>), so every existing link still opens the same page.
const FAMILIES = [
  ["lumiere", "mdi:lightbulb-on-outline", "Lumière", ["naturel", "variateur", "sommeil"]],
  ["foyer", "mdi:home-outline", "Maison", ["presence", "volets", "maison", "air"]],
  ["look", "mdi:palette-swatch-outline", "Apparence", ["apparence", "pilotage"]],
  ["installation", "mdi:tools", "Installation", ["zigbee", "virtuel", "govee"]],
];
const familyOf = (sub) => FAMILIES.find(([, , , subs]) => subs.includes(sub)) || FAMILIES[0];
const V = new URL(import.meta.url).search;
const { routeUrl, navigate, wantsNewTab } = await import(`../components/route.js${V}`);
const { cardStyles, formatMinute, minuteOfDay, kelvinGradient, paintRanges, helpText, morph } = await import(`../components/theme.js${V}`);
const { watchModule } = await import(`../components/shared.js${V}`);
await import(`../components/curve-chart.js${V}`);
await import(`./house.js${V}`);
await import(`./air.js${V}`);
await import(`./installation.js${V}`);
await import(`./virtual.js${V}`);
await import(`./govee.js${V}`);

const MODULE = "natural_light";
const REFRESH_MS = 60_000; // the clock line; every real change comes from the server push
const PREVIEW_DELAY_MS = 100;

const PHASES = { nuit: "Nuit", aube: "Aube", jour: "Jour", crepuscule: "Crépuscule" };
const STATUS = { auto: "Automatique", manuel: "Manuel", simulation: "Simulation", degrade: "Dégradé" };
const LIGHT_OF = { nuit: "Lumière de nuit", aube: "Lumière de l'aube", jour: "Lumière du jour", crepuscule: "Lumière du crépuscule" };
const SHAPES = [
  ["douce", "Douce", "Reste chaude plus longtemps le matin"],
  ["equilibree", "Équilibrée", "Suit le soleil proportionnellement"],
  ["dynamique", "Dynamique", "Se refroidit vite après l'aube"],
];
const PRESETS = [
  [1900, "Bougie"],
  [2700, "Chaud"],
  [3500, "Doux"],
  [4000, "Neutre"],
  [5000, "Jour"],
  [6500, "Froid"],
];
const CURVE_SLIDERS = [
  ["min_kelvin", "Température de nuit", "Blanc le plus chaud : la nuit, à l'aube et au crépuscule."],
  ["max_kelvin", "Température de midi", "Blanc le plus froid, atteint au midi solaire."],
  ["morning_offset_min", "Décalage du matin", "Positif : la lumière se refroidit plus tard le matin."],
  ["evening_offset_min", "Décalage du soir", "Positif : la lumière reste froide plus tard le soir."],
];
const ADVANCED = [
  ["interval_s", "Intervalle de recalcul", "Fréquence de mise à jour de la référence."],
  ["min_variation_k", "Variation minimale", "Écart en dessous duquel la référence n'est pas republiée, pour ne pas solliciter les lampes inutilement."],
];
const EVENTS = [
  ["dawn", "Aube"],
  ["sunrise", "Lever"],
  ["noon", "Midi"],
  ["sunset", "Coucher"],
  ["dusk", "Crépuscule"],
];

const formatValue = (key, value) => {
  if (key.endsWith("kelvin") || key.endsWith("_k")) return `${value} K`;
  if (key.endsWith("offset_min")) return value === 0 ? "aucun" : `${value > 0 ? "+" : "−"}${Math.abs(value)} min`;
  if (key === "interval_s") return value < 60 ? `${value} s` : `${Math.floor(value / 60)} min${value % 60 ? ` ${value % 60} s` : ""}`;
  return String(value);
};

class AvantiumTabNaturalLight extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._draft = {};
  }

  /** Set by the panel from the URL: [] (natural light) or [sub-tab]. */
  set route(parts) {
    this._routeSub = parts?.[0] || "naturel";
    this._showSub?.(this._routeSub);
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      this._build();
      this._load();
      watchModule(hass, MODULE, () => {
        clearTimeout(this._pushTimer);
        this._pushTimer = setTimeout(() => { if (!Object.keys(this._draft).length) this._load(); }, 150);
      }).then((unsub) => { this._unwatch = unsub; });
    }
    const house = this.shadowRoot.querySelector("avantium-house-prefs");
    if (house) house.hass = hass;
    const look = this.shadowRoot.querySelector("avantium-appearance-settings");
    if (look) look.hass = hass;
    const modes = this.shadowRoot.querySelector("avantium-house-settings");
    if (modes) modes.hass = hass;
    const air = this.shadowRoot.querySelector("avantium-air-settings");
    if (air) air.hass = hass;
    const install = this.shadowRoot.querySelector("avantium-installation-settings");
    if (install) install.hass = hass;
    const virtual = this.shadowRoot.querySelector("avantium-virtual-settings");
    if (virtual) virtual.hass = hass;
    const govee = this.shadowRoot.querySelector("avantium-govee-settings");
    if (govee) govee.hass = hass;
  }

  connectedCallback() {
    this._interval = setInterval(() => {
      if (!Object.keys(this._draft).length && !document.hidden) this._load();
    }, REFRESH_MS);
  }

  disconnectedCallback() {
    clearInterval(this._interval);
    clearInterval(this._playTimer);
    this._playTimer = null;
  }

  // ---------------------------------------------------------------- server
  _call(type, extra = {}) {
    return this._hass.callWS({ type: `avantium/module/${type}`, module: MODULE, ...extra });
  }

  async _load() {
    try {
      this._show(await this._call("get"));
    } catch (err) {
      this._setError(err);
    }
  }

  _preview() {
    clearTimeout(this._previewTimer);
    this._previewTimer = setTimeout(async () => {
      try {
        this._show(await this._call("preview", { changes: this._draft }), true);
        this._setError(null);
      } catch (err) {
        this._setError(err);
      }
    }, PREVIEW_DELAY_MS);
  }

  async _apply(changes) {
    clearTimeout(this._previewTimer);
    this._flash("Enregistrement…");
    try {
      const data = await this._call("update", { changes });
      for (const key of Object.keys(changes)) delete this._draft[key];
      this._show(data);
      this._setError(null);
      this._flash("Enregistré");
    } catch (err) {
      this._draft = {};
      this._setError(err);
      this._flash("");
      this._load();
    }
  }

  // ---------------------------------------------------------------- layout
  _build() {
    const sliderRow = ([key, label, hint]) => `
      <div class="setting" data-key="${key}">
        <div class="setting-head"><label for="${key}">${label}</label><output></output></div>
        <input id="${key}" type="range">
        <div class="hint">${helpText(hint)}</div>
      </div>`;

    this.shadowRoot.innerHTML = `
      <style>
        ${cardStyles}
        .house-title { font-size: 20px; font-weight: 500; margin: 36px 0 4px; }
        .house-sub { margin: 0 0 14px; }
        .house-title.first { margin-top: 0; margin-bottom: 14px; }
        .hero { display: grid; grid-template-columns: auto 1fr auto; gap: 8px 24px; align-items: center; }
        @media (max-width: 720px) { .hero { grid-template-columns: auto 1fr; } .hero .modes { grid-column: 1 / -1; justify-self: start; } }
        .swatch { width: 80px; height: 80px; border-radius: 50%; background: var(--c, #888); box-shadow: 0 0 36px 6px color-mix(in srgb, var(--c, #888) 50%, transparent), inset 0 0 0 1px rgba(0,0,0,.25); transition: background .5s, box-shadow .5s; animation: twinkle 4.5s ease-in-out infinite; }
        @keyframes twinkle { 0%, 100% { box-shadow: 0 0 32px 5px color-mix(in srgb, var(--c, #888) 45%, transparent), inset 0 0 0 1px rgba(0,0,0,.25); transform: scale(1); } 50% { box-shadow: 0 0 46px 10px color-mix(in srgb, var(--c, #888) 60%, transparent), inset 0 0 0 1px rgba(0,0,0,.25); transform: scale(1.03); } }
        @media (prefers-reduced-motion: reduce) { .swatch { animation: none; } }
        .reading { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 34px; font-weight: 500; line-height: 1.1; font-variant-numeric: tabular-nums; }
        .reading .status { font-size: 12px; font-weight: 600; }
        .badge.auto { display: none; }
        .story { margin-top: 6px; font-size: 14px; color: var(--secondary-text-color); }
        .day-band { grid-column: 1 / -1; margin-top: 14px; }
        .band { position: relative; height: 16px; border-radius: 8px; }
        .band i { position: absolute; top: -5px; bottom: -5px; width: 4px; border-radius: 2px; background: #fff; box-shadow: 0 0 8px rgba(0,0,0,.6); transform: translateX(-50%); transition: left .5s; }
        .band-scale { display: flex; justify-content: space-between; margin-top: 6px; font-size: 11px; color: var(--secondary-text-color); }
        .badge.auto { background: color-mix(in srgb, var(--avantium-ok, #4caf50) 18%, transparent); color: var(--avantium-ok, #66bb6a); }
        .badge.manuel { background: color-mix(in srgb, var(--avantium-manual, #2196f3) 18%, transparent); color: var(--avantium-manual, #64b5f6); }
        .badge.simulation { background: color-mix(in srgb, var(--avantium-simulation, #9c27b0) 22%, transparent); color: var(--avantium-simulation, #ce93d8); }

        .segmented { display: inline-flex; padding: 3px; border-radius: 14px; background: var(--av-soft); gap: 3px; }
        .segmented button { all: unset; cursor: pointer; display: flex; align-items: center; gap: 8px; padding: 9px 16px; border-radius: 11px; font-size: 14px; color: var(--secondary-text-color); transition: background .2s, color .2s; }
        .segmented button.active { background: var(--av-soft2); color: var(--primary-text-color); }
        .segmented ha-icon { --mdc-icon-size: 18px; }

        .pane { display: none; }
        :host([mode=auto]) .pane.auto, :host([mode=manuel]) .pane.manuel { display: block; }
        .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
        .toggle { display: flex; align-items: center; gap: 10px; font-size: 14px; cursor: pointer; user-select: none; }
        .toggle input { appearance: none; width: 42px; height: 24px; border-radius: 12px; background: var(--disabled-color, #666); position: relative; cursor: pointer; transition: background .2s; margin: 0; }
        .toggle input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .2s; }
        .toggle input:checked { background: var(--av-accent); }
        .toggle input:checked::after { left: 21px; }

        .big { font-size: 34px; font-weight: 300; font-variant-numeric: tabular-nums; }
        .track { position: relative; margin: 14px 0 6px; }
        .track input[type=range] { height: 28px; border-radius: 14px; margin: 0; }
        .track input[type=range]::-webkit-slider-thumb { width: 22px; height: 22px; }
        .track input[type=range]::-moz-range-thumb { width: 22px; height: 22px; }
        .scale { display: flex; justify-content: space-between; font-size: 11px; color: var(--secondary-text-color); }
        .chips { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
        .chips button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 16px; font-size: 12px; background: var(--av-soft); }
        .chips button:hover { background: var(--av-soft2); }
        .chips button.on { background: color-mix(in srgb, var(--av-accent) 20%, transparent); color: var(--av-accent); font-weight: 600; }
        .play-label { align-self: center; font-size: 12px; color: var(--secondary-text-color); }
        .chips i { width: 12px; height: 12px; border-radius: 50%; display: inline-block; }
        .chips b { font-weight: 500; }
        .sim-off { color: var(--secondary-text-color); font-size: 13px; margin-top: 10px; }
        .sim { display: none; }
        :host([simulating]) .sim { display: block; }
        :host([simulating]) .sim-off { display: none; }
        .banner { margin-top: 14px; padding: 12px 16px; border-radius: 16px; font-size: 13px; background: color-mix(in srgb, var(--avantium-simulation, #9c27b0) 14%, transparent); color: var(--avantium-simulation, #ce93d8); }

        .events { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
        .events span { font-size: 12px; padding: 5px 11px; border-radius: 13px; background: var(--av-soft); }
        .events b { font-weight: 500; margin-left: 4px; color: var(--primary-text-color); }

        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 18px 32px; }
        .setting-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; font-size: 14px; }
        .setting output { flex: none; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 500; }
        .hint { font-size: 12px; color: var(--secondary-text-color); margin-top: 2px; }
        .setting[data-key=min_kelvin] input { --av-fill: color-mix(in srgb, #ff9a3c 55%, transparent); }
        .setting[data-key=max_kelvin] input { --av-fill: color-mix(in srgb, #a8c8ff 55%, transparent); }
        .shapes { display: flex; gap: 8px; flex-wrap: wrap; }
        .shapes button { all: unset; cursor: pointer; flex: 1; min-width: 120px; padding: 12px 14px; border-radius: 16px; background: var(--av-soft); font-size: 13px; }
        .shapes button small { display: block; color: var(--secondary-text-color); font-size: 11px; margin-top: 2px; }
        .shapes button.active { background: color-mix(in srgb, var(--av-accent) 18%, transparent); box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--av-accent) 70%, transparent); }
        .curve-tools { display: flex; align-items: center; gap: 12px 16px; justify-content: space-between; flex-wrap: wrap; margin-bottom: 16px; }
        .curve-tools .btn[disabled] { opacity: .4; }
        details summary { cursor: pointer; color: var(--secondary-text-color); font-size: 13px; margin: 4px 0 14px; }
        .curve-settings { transition: opacity .3s; }
        :host([mode=manuel]) .curve-settings { opacity: .45; }
        .manual-note { display: none; font-size: 13px; color: var(--avantium-manual, #64b5f6); margin: -6px 0 14px; }
        :host([mode=manuel]) .manual-note { display: block; }
        .footer { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 20px; }
        .flash { font-size: 12px; color: var(--secondary-text-color); }
        .families { display: flex; gap: 8px; margin: 0 0 12px; flex-wrap: wrap; }
        .families button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; padding: 10px 18px; border-radius: 999px; font-size: 14px; font-weight: 500; color: var(--secondary-text-color); background: var(--av-soft); transition: background .2s, color .2s; }
        .families button ha-icon { --mdc-icon-size: 19px; }
        .families button.active { background: var(--av-soft2); color: var(--primary-text-color); }
        .families button.active ha-icon { color: var(--av-accent); }
        .families button:focus-visible, .subtabs button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
        .subtabs[hidden], .subtabs button[hidden] { display: none; }
        .subtabs { display: inline-flex; gap: 3px; padding: 3px; margin: 0 0 20px; border-radius: 14px; background: var(--av-soft); max-width: 100%; box-sizing: border-box; overflow-x: auto; scrollbar-width: none; }
        .subtabs button { all: unset; cursor: pointer; flex: none; display: inline-flex; align-items: center; gap: 7px; padding: 8px 14px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; transition: background .2s, color .2s; }
        .subtabs button ha-icon { --mdc-icon-size: 17px; }
        .subtabs button.active { background: var(--av-soft2); color: var(--primary-text-color); }
        .subtabs .sep { flex: none; width: 1px; background: var(--av-soft2); margin: 6px 3px; }
        .sub { display: none; }
        .sub.active { display: block; }
        
        details.accordion > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 12px; padding: 0; margin: 0; font-size: inherit; color: var(--primary-text-color); }
        details.accordion > summary::-webkit-details-marker { display: none; }
        details.accordion > summary h2 { margin: 0; }
        details.accordion > summary .grow { flex: 1; }
        details.accordion > summary .chev { transition: transform .2s; color: var(--secondary-text-color); }
        details.accordion[open] > summary .chev { transform: rotate(180deg); }
        details.accordion > .acc-body { padding-top: 18px; }
        .house-lead { margin: -6px 0 16px; font-size: 13px; color: var(--secondary-text-color); }
      </style>
      <div class="families" role="tablist" aria-label="Familles de réglages">
        ${FAMILIES.map(([key, icon, label]) => `<button data-family="${key}" role="tab"><ha-icon icon="${icon}"></ha-icon>${label}</button>`).join("")}
      </div>
      <div><div class="subtabs" role="tablist">
        ${SUBTABS.map(([key, icon, label]) => `<button data-sub="${key}" role="tab"><ha-icon icon="${icon}"></ha-icon>${label}</button>`).join("")}
      </div></div>
      <div class="sub" data-sub="naturel">

      <div class="card hero">
        <div class="swatch"></div>
        <div>
          <div class="reading"><span class="kelvin" title="Référence publiée">—</span><span class="status badge"></span></div>
          <div class="story"></div>
        </div>
        <div class="modes segmented" role="radiogroup" aria-label="Mode">
          <button data-mode="auto"><ha-icon icon="mdi:weather-sunny"></ha-icon>Automatique</button>
          <button data-mode="manuel"><ha-icon icon="mdi:hand-back-right-outline"></ha-icon>Manuel</button>
        </div>
        <div class="day-band" title="La journée de lumière naturelle, de minuit à minuit">
          <div class="band"><i></i></div>
          <div class="band-scale"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>24 h</span></div>
        </div>
      </div>

      <div class="card pane auto">
        <div class="row">
          <div>
            <h2>Heure de calcul</h2>
            <p class="subtitle" style="margin:0">La référence suit le soleil. Décochez pour simuler une autre heure et voir vos lampes suivre.</p>
          </div>
          <label class="toggle"><input type="checkbox" id="realtime"><span>Heure réelle</span></label>
        </div>
        <div class="sim-off">Calculée maintenant, à <b class="real-time"></b>.</div>
        <div class="sim">
          <div class="row" style="margin-top:14px"><span class="big sim-time">--:--</span><span class="muted sim-kelvin"></span></div>
          <div class="track"><input type="range" id="simulated_minute" min="0" max="1435" step="5"></div>
          <div class="scale"><span>00h</span><span>06h</span><span>12h</span><span>18h</span><span>24h</span></div>
          <div class="chips play-chips">
            <span class="muted small play-label">Faire avancer l'heure :</span>
            <button data-speed="0">⏸ Pause</button>
            <button data-speed="1" title="L'heure simulée avance au rythme réel">▶ Temps réel</button>
            <button data-speed="2">×2</button>
            <button data-speed="10">×10</button>
            <button data-speed="60">▶ 1 min / s</button>
            <button data-speed="300">▶▶ 5 min / s</button>
            <button data-speed="900">▶▶▶ 15 min / s</button>
          </div>
          <div class="chips sim-chips"></div>
          <div class="banner">Simulation : la référence publiée correspond à l'heure choisie, pas à l'heure réelle. Elle n'est pas enregistrée : un redémarrage de Home Assistant revient toujours à l'heure réelle.</div>
        </div>
      </div>

      <div class="card pane manuel">
        <h2>Température fixe</h2>
        <p class="subtitle">La référence ne suit plus le soleil : toutes les pièces en Naturel reçoivent cette température.</p>
        <div class="row"><span class="big manual-value">— K</span></div>
        <div class="track"><input type="range" id="manual_kelvin"></div>
        <div class="scale manual-scale"></div>
        <div class="chips">${PRESETS.map(([k, label]) => `<button data-kelvin="${k}"><i data-k="${k}"></i><b>${label}</b><span class="muted">${k} K</span></button>`).join("")}</div>
      </div>

      <div class="card">
        <h2>Courbe du jour</h2>
        <p class="subtitle">Température de référence heure par heure, calculée pour votre position Home Assistant.</p>
        <avantium-curve-chart></avantium-curve-chart>
        <div class="events"></div>
      </div>

      <details class="card accordion curve-settings">
        <summary><ha-icon icon="mdi:tune-vertical"></ha-icon><div class="grow"><h2>Réglages de la courbe</h2><span class="subtitle" style="margin:0">Températures de nuit et de midi, décalages, forme de la courbe.</span></div><ha-icon class="chev" icon="mdi:chevron-down"></ha-icon></summary>
        <div class="acc-body">
        <div class="curve-tools"><p class="subtitle" style="margin:0">La courbe se redessine pendant que vous déplacez un curseur ; la valeur est enregistrée quand vous le relâchez.</p>
          <button class="btn curve-defaults" title="Températures, décalages, forme et réglages avancés reprennent les valeurs d'origine"><ha-icon icon="mdi:restore"></ha-icon>Valeurs par défaut</button></div>
        <div class="manual-note">Utilisés en mode automatique. Vous pouvez les préparer pendant que la lumière est en manuel.</div>
        <div class="grid">${CURVE_SLIDERS.map(sliderRow).join("")}</div>
        <h3 style="font-size:14px;font-weight:500;margin:22px 0 10px">Forme de la courbe</h3>
        <div class="shapes">${SHAPES.map(([key, label, hint]) => `<button data-shape="${key}">${label}<small>${hint}</small></button>`).join("")}</div>
        <details style="margin-top:22px">
          <summary>Réglages avancés</summary>
          <div class="grid">${ADVANCED.map(sliderRow).join("")}</div>
        </details>
        </div>
      </details>
      <div class="footer"><span class="error"></span></div>
      <div class="toast"></div>
      </div>
      <div class="sub house" data-sub="house">
        <p class="subtitle house-lead">Réglages par défaut des pièces : elles les utilisent tant que ce bloc n'est pas réglé « sur mesure » dans leurs Préférences.</p>
        <avantium-house-prefs></avantium-house-prefs>
      </div>
      <div class="sub" data-sub="maison"><avantium-house-settings></avantium-house-settings></div>
      <div class="sub" data-sub="air"><avantium-air-settings></avantium-air-settings></div>
      <div class="sub" data-sub="apparence"><avantium-appearance-settings></avantium-appearance-settings></div>
      <div class="sub" data-sub="zigbee"><avantium-installation-settings></avantium-installation-settings></div>
      <div class="sub" data-sub="virtuel"><avantium-virtual-settings></avantium-virtual-settings></div>
      <div class="sub" data-sub="govee"><avantium-govee-settings></avantium-govee-settings></div>`;

    const $ = (sel) => this.shadowRoot.querySelector(sel);
    this._chart = $("avantium-curve-chart");

    // Sub-tabs: natural light first, then one per family of room defaults.
    const showSub = (key) => {
      if (!SUBTABS.some(([k]) => k === key)) key = "naturel";
      this._sub = key;
      localStorage.setItem("avantium.generalTab", key);
      const [famKey, , , famSubs] = familyOf(key);
      localStorage.setItem(`avantium.generalTab.${famKey}`, key);
      this.shadowRoot.querySelectorAll(".families button").forEach((b) => {
        b.classList.toggle("active", b.dataset.family === famKey);
        b.setAttribute("aria-selected", String(b.dataset.family === famKey));
      });
      $(".subtabs").hidden = famSubs.length < 2;
      this.shadowRoot.querySelectorAll(".subtabs button").forEach((b) => {
        b.hidden = !famSubs.includes(b.dataset.sub);
        b.classList.toggle("active", b.dataset.sub === key);
      });
      $('.sub[data-sub="naturel"]').classList.toggle("active", key === "naturel");
      const roomBlock = !["naturel", "apparence", "maison", "air", "zigbee", "virtuel", "govee"].includes(key);
      $('.sub[data-sub="house"]').classList.toggle("active", roomBlock);
      $('.sub[data-sub="apparence"]').classList.toggle("active", key === "apparence");
      $('.sub[data-sub="maison"]').classList.toggle("active", key === "maison");
      $('.sub[data-sub="air"]').classList.toggle("active", key === "air");
      $('.sub[data-sub="zigbee"]').classList.toggle("active", key === "zigbee");
      $('.sub[data-sub="virtuel"]').classList.toggle("active", key === "virtuel");
      $('.sub[data-sub="govee"]').classList.toggle("active", key === "govee");
      if (roomBlock) $("avantium-house-prefs").setAttribute("section", key);
      if (key === "naturel") this._chart?.requestUpdate?.();
    };
    const urlOf = (key) => routeUrl("general", key === "naturel" ? null : key);
    this.shadowRoot.querySelectorAll(".subtabs button").forEach((b) => {
      const open = (ev) => {
        if (wantsNewTab(ev)) { window.open(urlOf(b.dataset.sub), "_blank", "noopener"); return; }
        showSub(b.dataset.sub);
        navigate(urlOf(b.dataset.sub));
      };
      b.addEventListener("click", open);
      b.addEventListener("auxclick", (ev) => { if (ev.button === 1) open(ev); });
      b.addEventListener("mousedown", (ev) => { if (ev.button === 1) ev.preventDefault(); });
    });
    this.shadowRoot.querySelectorAll(".families button").forEach((b) => {
      const [, , , subs] = FAMILIES.find(([k]) => k === b.dataset.family);
      const target = () => {
        const last = localStorage.getItem(`avantium.generalTab.${b.dataset.family}`);
        return subs.includes(last) ? last : subs[0];
      };
      const open = (ev) => {
        const key = target();
        if (wantsNewTab(ev)) { window.open(urlOf(key), "_blank", "noopener"); return; }
        showSub(key);
        navigate(urlOf(key));
      };
      b.addEventListener("click", open);
      b.addEventListener("auxclick", (ev) => { if (ev.button === 1) open(ev); });
      b.addEventListener("mousedown", (ev) => { if (ev.button === 1) ev.preventDefault(); });
    });
    this._showSub = showSub;
    showSub(this._routeSub || localStorage.getItem("avantium.generalTab") || "naturel");

    // Mode
    this.shadowRoot.querySelectorAll(".modes button").forEach((btn) =>
      btn.addEventListener("click", () => {
        if (this._data?.settings.mode !== btn.dataset.mode) this._apply({ mode: btn.dataset.mode });
      }),
    );

    // Real time / simulation
    $("#realtime").addEventListener("change", (ev) => {
      const minute = ev.target.checked ? null : Math.floor(this._data.real_minute / 5) * 5;
      this._apply({ simulated_minute: minute });
    });
    const sim = $("#simulated_minute");
    sim.addEventListener("input", () => {
      this._draft.simulated_minute = Number(sim.value);
      $(".sim-time").textContent = `${formatMinute(Number(sim.value))}:00`;
      this._preview();
    });
    sim.addEventListener("change", () => this._apply({ simulated_minute: Number(sim.value) }));
    this.shadowRoot.querySelectorAll(".play-chips button").forEach((btn) =>
      btn.addEventListener("click", () => this._apply({ simulation_speed: Number(btn.dataset.speed) })),
    );

    // Manual temperature
    const manual = $("#manual_kelvin");
    manual.addEventListener("input", () => {
      this._draft.manual_kelvin = Number(manual.value);
      $(".manual-value").textContent = `${manual.value} K`;
      this._preview();
    });
    manual.addEventListener("change", () => this._apply({ manual_kelvin: Number(manual.value) }));
    this.shadowRoot.querySelectorAll("[data-kelvin]").forEach((btn) =>
      btn.addEventListener("click", () => this._apply({ manual_kelvin: Number(btn.dataset.kelvin) })),
    );
    this.shadowRoot.querySelectorAll("i[data-k]").forEach((dot) => {
      const k = Number(dot.dataset.k);
      dot.style.background = kelvinGradient(k, k, 1);
    });

    // Curve settings
    this.shadowRoot.querySelectorAll(".setting").forEach((row) => {
      const key = row.dataset.key;
      const input = row.querySelector("input");
      input.addEventListener("input", () => {
        this._draft[key] = Number(input.value);
        row.querySelector("output").textContent = formatValue(key, Number(input.value));
        this._preview();
      });
      input.addEventListener("change", () => this._apply({ [key]: Number(input.value) }));
    });
    this.shadowRoot.querySelectorAll(".shapes button").forEach((btn) =>
      btn.addEventListener("click", () => this._apply({ shape: btn.dataset.shape })),
    );
    this.shadowRoot.querySelector(".curve-defaults").addEventListener("click", () => {
      const changes = this._curveDefaults();
      if (Object.keys(changes).length) this._apply(changes).then(() => this._flash("Courbe remise aux valeurs par défaut"));
    });
  }

  /** Curve settings that differ from their default value (mode and manual temperature excluded). */
  _curveDefaults() {
    const d = this._data?.defaults || {};
    const s = this._data?.settings || {};
    const keys = [...CURVE_SLIDERS, ...ADVANCED].map(([k]) => k).concat("shape");
    return Object.fromEntries(keys.filter((k) => d[k] !== undefined && d[k] !== s[k]).map((k) => [k, d[k]]));
  }

  // ---------------------------------------------------------------- render
  _show(data, isPreview = false) {
    if (!isPreview) this._data = data;
    const $ = (sel) => this.shadowRoot.querySelector(sel);
    const s = data.settings;
    const ref = data.reference.kelvin ?? data.now.kelvin;
    const hex = data.reference.hex ?? data.now.hex;

    this.setAttribute("mode", s.mode);
    this.toggleAttribute("simulating", data.simulation.active);
    const speed = data.simulation.speed || 0;
    this.shadowRoot.querySelectorAll(".play-chips button").forEach((b) => b.classList.toggle("on", Number(b.dataset.speed) === speed));
    if (speed && !this._playTimer) {
      this._playTimer = setInterval(() => { if (!Object.keys(this._draft).length) this._load(); }, 1000);
    } else if (!speed && this._playTimer) {
      clearInterval(this._playTimer);
      this._playTimer = null;
    }

    // Hero
    $(".swatch").style.setProperty("--c", hex);
    $(".kelvin").textContent = `${ref} K`;
    const status = isPreview ? (s.mode === "manuel" ? "manuel" : data.simulation.active ? "simulation" : "auto") : data.status;
    $(".status").className = `status badge ${status}`;
    $(".status").textContent = isPreview ? "Aperçu" : (STATUS[status] ?? status);
    $(".kelvin").title = `Référence publiée · ${hex} · soleil ${data.now.elevation > 0 ? "+" : ""}${data.now.elevation.toFixed(1)}°`;
    $(".story").textContent = this._story(data, ref);
    const nowMinute = data.now.minute ?? data.simulation.minute ?? data.real_minute;
    $(".band").style.background = `linear-gradient(90deg, ${data.curve.map((p) => `${p.hex} ${((p.minute / 1440) * 100).toFixed(2)}%`).join(", ")})`;
    $(".band i").style.left = `${((nowMinute % 1440) / 1440) * 100}%`;
    this.shadowRoot.querySelectorAll(".modes button").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === s.mode);
      btn.setAttribute("aria-checked", btn.dataset.mode === s.mode);
    });

    // Auto pane
    $("#realtime").checked = !data.simulation.active;
    $(".real-time").textContent = formatMinute(data.real_minute);
    const curveGradient = `linear-gradient(90deg, ${data.curve.filter((_, i) => i % 6 === 0).map((p) => p.hex).join(", ")})`;
    $("#simulated_minute").style.setProperty("--track", curveGradient);
    if (!("simulated_minute" in this._draft)) {
      const minute = data.simulation.minute ?? data.real_minute;
      $("#simulated_minute").value = minute;
      $(".sim-time").textContent = `${formatMinute(minute)}:${String(data.simulation.active && minute === data.simulation.minute ? data.simulation.second || 0 : 0).padStart(2, "0")}`;
    }
    $(".sim-kelvin").textContent = `${data.now.kelvin} K · ${PHASES[data.now.phase] ?? ""}`;
    morph($(".sim-chips"), [...EVENTS, [null, "Minuit"]]
      .map(([key, label]) => {
        const minute = key ? minuteOfDay(data.events[key]) : 0;
        return minute === null ? "" : `<button data-minute="${Math.round(minute / 5) * 5}"><b>${label}</b><span class="muted">${formatMinute(minute)}</span></button>`;
      })
      .join(""));
    $(".sim-chips").onclick = (ev) => {
      const btn = ev.target.closest("button[data-minute]");
      if (btn) this._apply({ simulated_minute: Number(btn.dataset.minute) % 1440 });
    };

    // Manual pane
    const lim = data.limits.manual_kelvin;
    const manual = $("#manual_kelvin");
    Object.assign(manual, { min: lim.min, max: lim.max, step: lim.step });
    manual.style.setProperty("--track", kelvinGradient(lim.min, lim.max));
    if (!("manual_kelvin" in this._draft)) {
      manual.value = s.manual_kelvin;
      $(".manual-value").textContent = `${s.manual_kelvin} K`;
    }
    morph($(".manual-scale"), `<span>${lim.min} K · chaud</span><span>froid · ${lim.max} K</span>`);

    // Events
    morph($(".events"), EVENTS.map(([key, label]) => {
      const minute = minuteOfDay(data.events[key]);
      return minute === null ? "" : `<span>${label}<b>${formatMinute(minute)}</b></span>`;
    }).join(""));

    // Curve settings
    this.shadowRoot.querySelectorAll(".setting").forEach((row) => {
      const key = row.dataset.key;
      if (key in this._draft) return;
      const limit = data.limits[key];
      const input = row.querySelector("input");
      Object.assign(input, { min: limit.min, max: limit.max, step: limit.step });
      input.value = s[key];
      // A temperature: the track shows the real colours, from warm to cold.
      if (limit.unit === "K" && key.endsWith("_kelvin")) input.style.setProperty("--track", kelvinGradient(limit.min, limit.max));
      row.querySelector("output").textContent = formatValue(key, s[key]);
    });
    this.shadowRoot.querySelectorAll(".shapes button").forEach((btn) =>
      btn.classList.toggle("active", btn.dataset.shape === s.shape),
    );

    const reset = $(".curve-defaults");
    if (reset && !isPreview) reset.disabled = !Object.keys(this._curveDefaults()).length;
    this._chart.data = data;
    paintRanges(this.shadowRoot);
    if (data.error) this._setError(data.error);
  }

  /** One sentence on where the light is and where it goes next. */
  _story(data, ref) {
    if (data.settings.mode === "manuel") return "Valeur fixe : la lumière ne suit plus le soleil.";
    const now = (data.now.minute ?? data.simulation.minute ?? data.real_minute) % 1440;
    const light = LIGHT_OF[data.now.phase] || "Lumière naturelle";
    const next = EVENTS.map(([key, label]) => [label, minuteOfDay(data.events[key])]).find(([, m]) => m !== null && m > now + 10);
    if (!next) return `${light}. Stable jusqu'à demain matin.`;
    const at = data.curve.reduce((best, p) => (Math.abs(p.minute - next[1]) < Math.abs(best.minute - next[1]) ? p : best), data.curve[0]);
    const k = Math.round((at?.kelvin ?? ref) / 50) * 50;
    if (!at || Math.abs(k - ref) < 150) return `${light}. Stable jusqu'à ${next[0].toLowerCase()} (${formatMinute(next[1])}).`;
    return `${light}. ${k < ref ? "Se réchauffe" : "Se refroidit"} vers ${k.toLocaleString("fr-FR")} K d'ici ${formatMinute(next[1])}.`;
  }

  _setError(err) {
    const el = this.shadowRoot.querySelector(".error");
    if (el) el.textContent = err ? (err.message ?? String(err)) : "";
  }

  /** Shared toast: shown once a change is saved (the "Enregistrement…" step stays silent). */
  _flash(text) {
    const el = this.shadowRoot.querySelector(".toast");
    if (!el || !text || text === "Enregistrement…") return;
    el.textContent = text === "Enregistré" ? "Réglage enregistré" : text;
    el.classList.add("show");
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => el.classList.remove("show"), 2500);
  }
}

if (!customElements.get("avantium-tab-natural-light")) customElements.define("avantium-tab-natural-light", AvantiumTabNaturalLight);
