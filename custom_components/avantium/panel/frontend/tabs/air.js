/**
 * Général › Qualité de l'air (administrators): the house's recommendations,
 * measure by measure. Under the orange threshold the room's bubble stays
 * green; past it, orange; past the red one, red. Values come from the server
 * (recommended defaults in core/air.py).
 */
const V = new URL(import.meta.url).search;
const { cardStyles, paintRanges, helpText } = await import(`../components/theme.js${V}`);
const { roomStore, AIR_ICONS } = await import(`../cards/avantium-cards.js${V}`);

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (v) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 });

// One card per measure: what it is, why it matters, which thresholds.
const CARDS = [
  { m: "co2", title: "CO₂ : besoin d'aérer", text: "Le CO₂ monte quand on respire dans une pièce fermée, c'est le meilleur indicateur du besoin d'aérer. Dehors, environ 420 ppm. Au-delà de 1 000 ppm, la concentration baisse ; au-delà de 1 500 ppm, il faut aérer (recommandations du HCSP et de l'ANSES).", two: false },
  { m: "voc", title: "COV : composés organiques volatils", text: "Produits ménagers, peintures, colles, parfums, cuisson. Repères usuels : sous 250 ppb, l'air est bon ; au-delà de 2 000 ppb, il est chargé. Les capteurs grand public sont peu précis : ajustez selon ce que montre le vôtre au quotidien. Un capteur qui donne un indice (0 à 500, sans unité) utilise l'échelle fixe 150 / 250.", two: false },
  { m: "hcho", title: "Formaldéhyde", text: "Dégagé par les meubles neufs, les panneaux de bois aggloméré, les colles et certaines bougies. Valeur guide de l'ANSES pour une exposition longue : 30 µg/m³ ; valeur de l'OMS sur 30 minutes : 100 µg/m³.", two: false },
  { m: "pm25", title: "Particules fines (PM2,5)", text: "Fumée, cuisson, bougies, pollution extérieure. L'OMS recommande de rester sous 15 µg/m³ en moyenne sur une journée ; 35 µg/m³ est le repère usuel d'un air malsain.", two: false },
  { m: "humidity", title: "Humidité", text: "Confortable entre 40 et 60 %. Au-dessus de 70 %, moisissures et acariens se développent ; sous 30 %, l'air sec irrite la gorge et les yeux.", two: true },
  { m: "temperature", title: "Température", text: "Repères de confort de l'ADEME : environ 19 °C dans les pièces de vie, 16 à 17 °C dans les chambres. La pastille signale une pièce trop froide ou trop chaude pour la maison.", two: true },
];
const SHOW = [["climate", "Température et humidité"], ["humidity", "Humidité"], ["temperature", "Température"], ["co2", "CO₂"], ["none", "Rien"]];

class AvantiumAirSettings extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._draft = {};
    this.shadowRoot.addEventListener("input", (ev) => this._input(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._change(ev));
    this.shadowRoot.addEventListener("click", (ev) => this._click(ev));
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!first) return;
    this._store = roomStore(hass);
    this._unsub = this._store.subscribe(() => this._fromStore());
    if (this._store.data) this._fromStore();
    else this._load();
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
  }

  async _load() {
    try {
      this._store.set(await this._hass.callWS({ type: "avantium/module/get", module: "rooms" }));
    } catch (err) {
      this._error = err.message || String(err);
      this._render();
    }
  }

  _fromStore() {
    const s = this._store.data?.air_settings;
    if (!s || this._dragging) return;
    const sig = JSON.stringify([s.thresholds, s.show]);
    if (sig === this._sig) return;
    this._sig = sig;
    this._s = s;
    this._draft = {};
    this._render();
  }

  async _save(changes, reset = null) {
    try {
      this._error = "";
      await this._store.act(reset ? { action: "reset_air_settings", keys: reset } : { action: "set_air_settings", changes });
    } catch (err) {
      this._error = err.message || String(err);
      this._sig = null;
      this._fromStore();
      this._render();
    }
  }

  _value(key) {
    return this._draft[key] ?? this._s.thresholds[key];
  }

  _input(ev) {
    const el = ev.target;
    if (el.type !== "range") return;
    this._dragging = true;
    this._draft[el.dataset.key] = Number(el.value);
    el.closest(".srow").querySelector(".val").textContent = `${num(el.value)} ${el.dataset.unit}`;
    const card = el.closest(".card");
    card.querySelector(".zones").outerHTML = this._zones(card.dataset.metric);
  }

  _change(ev) {
    const el = ev.target;
    if (el.type !== "range") return;
    this._dragging = false;
    this._save({ [el.dataset.key]: Number(el.value) });
  }

  _click(ev) {
    const btn = ev.target.closest("[data-show], [data-reset]");
    if (!btn) return;
    if (btn.dataset.show) this._save({ show: btn.dataset.show });
    if (btn.dataset.reset) this._save(null, CARDS.find((c) => c.m === btn.dataset.reset).keys);
  }

  /** The scale of a measure, painted green, orange and red where its thresholds fall. */
  _zones(m) {
    const [lo, hi] = this._s.ranges[m];
    const pct = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)).toFixed(2);
    const G = "var(--avantium-air-ok, #66bb6a)", O = "var(--avantium-air-warn, #ffb547)", R = "var(--avantium-air-alert, #ff6b6b)";
    let stops;
    if (["humidity", "temperature"].includes(m)) {
      const [la, lw, hw, ha] = ["low_alert", "low_warn", "high_warn", "high_alert"].map((k) => pct(this._value(`${m}_${k}`)));
      stops = `${R} 0 ${la}%, ${O} ${la}% ${lw}%, ${G} ${lw}% ${hw}%, ${O} ${hw}% ${ha}%, ${R} ${ha}% 100%`;
    } else {
      const [w, a] = ["warn", "alert"].map((k) => pct(this._value(`${m}_${k}`)));
      stops = `${G} 0 ${w}%, ${O} ${w}% ${a}%, ${R} ${a}% 100%`;
    }
    const unit = this._s.metrics[m].unit;
    return `<div class="zones"><i style="background:linear-gradient(90deg, ${stops})"></i><span>${num(lo)} ${esc(unit)}</span><span>${num(hi)} ${esc(unit)}</span></div>`;
  }

  _slider(m, key, title) {
    const [lo, hi, step] = this._s.ranges[m];
    const unit = this._s.metrics[m].unit;
    const v = this._value(key);
    const tone = key.endsWith("alert") ? "alert" : "warn";
    return `<div class="srow"><div class="sh"><span><i class="dot ${tone}"></i>${esc(title)}</span><span class="val">${num(v)} ${esc(unit)}</span></div>
      <input type="range" min="${lo}" max="${hi}" step="${step}" value="${v}" data-key="${key}" data-unit="${esc(unit)}"></div>`;
  }

  _card(c) {
    const m = c.m;
    c.keys = c.two ? ["low_alert", "low_warn", "high_warn", "high_alert"].map((k) => `${m}_${k}`) : [`${m}_warn`, `${m}_alert`];
    const isDefault = c.keys.every((k) => this._s.thresholds[k] === this._s.defaults[k]);
    const sliders = c.two
      ? [this._slider(m, `${m}_low_alert`, "Rouge en dessous de"), this._slider(m, `${m}_low_warn`, "Orange en dessous de"),
         this._slider(m, `${m}_high_warn`, "Orange au-dessus de"), this._slider(m, `${m}_high_alert`, "Rouge au-dessus de")]
      : [this._slider(m, `${m}_warn`, "Orange à partir de"), this._slider(m, `${m}_alert`, "Rouge à partir de")];
    return `<div class="card" data-metric="${m}">
      <div class="head"><span class="hic"><ha-icon icon="${AIR_ICONS[m]}"></ha-icon></span><h2>${esc(c.title)}</h2>
        <button class="btn ghost" data-reset="${m}" ${isDefault ? "disabled" : ""} title="${isDefault ? "Déjà aux valeurs conseillées" : "Remettre les valeurs conseillées"}"><ha-icon icon="mdi:restore"></ha-icon>Conseillées</button></div>
      <p class="subtitle">${helpText(c.text)}</p>
      ${this._zones(m)}
      <div class="${c.two ? "grid2" : ""}">${sliders.join("")}</div>
    </div>`;
  }

  _render() {
    if (!this._s) {
      this.shadowRoot.innerHTML = `<style>${cardStyles}</style><div class="card">${this._error ? `<span class="error">${esc(this._error)}</span>` : "Chargement…"}</div>`;
      return;
    }
    const rooms = (this._store.data?.rooms || []).filter((r) => r.air?.sensors?.length);
    this.shadowRoot.innerHTML = `<style>${cardStyles}
        .lead { margin: 0 0 14px; color: var(--secondary-text-color); font-size: 13px; }
        .head { display: flex; align-items: center; gap: 10px; margin-bottom: 4px; }
        .head h2 { flex: 1; margin: 0; }
        .hic { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; flex: none; color: var(--avantium-air-ok, #66bb6a); background: color-mix(in srgb, var(--avantium-air-ok, #66bb6a) 14%, transparent); --mdc-icon-size: 20px; }
        .seg { display: inline-flex; gap: 3px; padding: 3px; border-radius: 14px; background: var(--av-soft); flex-wrap: wrap; }
        .seg button { all: unset; cursor: pointer; padding: 8px 14px; border-radius: 11px; font-size: 13px; color: var(--secondary-text-color); }
        .seg button.on { background: var(--av-soft2); color: var(--primary-text-color); }
        .zones { position: relative; margin: 4px 0 10px; padding-bottom: 16px; }
        .zones i { display: block; height: 8px; border-radius: 4px; opacity: .85; }
        .zones span { position: absolute; bottom: 0; font-size: 11px; color: var(--secondary-text-color); }
        .zones span:last-child { right: 0; }
        .srow { padding: 6px 0 2px; }
        .sh { display: flex; justify-content: space-between; align-items: center; font-size: 14px; }
        .sh .val { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 8px; vertical-align: 1px; }
        .dot.warn { background: var(--avantium-air-warn, #ffb547); }
        .dot.alert { background: var(--avantium-air-alert, #ff6b6b); }
        .grid2 { display: grid; grid-template-columns: 1fr 1fr; column-gap: 24px; }
        @media (max-width: 700px) { .grid2 { grid-template-columns: 1fr; } }
        .note { font-size: 12.5px; color: var(--secondary-text-color); margin: 10px 0 0; }
      </style>
      <p class="lead">Les capteurs de chaque pièce sont trouvés tout seuls (Configuration de la pièce › Qualité de l'air). Ici, les recommandations de la maison : une pastille verte tant que tout va bien, orange puis rouge quand une mesure s'en écarte.</p>
      <div class="card">
        <div class="head"><span class="hic"><ha-icon icon="mdi:air-filter"></ha-icon></span><h2>Pastille des pièces</h2></div>
        <p class="subtitle">${helpText("Ce que montre la pastille tant que l'air est dans les recommandations. Dès qu'une mesure sort des clous, la pastille montre celle-là, en orange ou en rouge, quel que soit ce choix. « Rien » : la pastille n'apparaît qu'en cas d'alerte.")}</p>
        <div class="seg">${SHOW.map(([v, label]) => `<button data-show="${v}" class="${this._s.show === v ? "on" : ""}">${label}</button>`).join("")}</div>
        <p class="note">${rooms.length ? `${rooms.length} pièce${rooms.length > 1 ? "s" : ""} suivie${rooms.length > 1 ? "s" : ""} : ${rooms.map((r) => esc(r.name)).join(", ")}.` : "Aucune pièce n'a encore de capteur d'air, d'humidité ou de température."}</p>
      </div>
      ${CARDS.map((c) => this._card(c)).join("")}
      ${this._error ? `<div class="error">${esc(this._error)}</div>` : ""}`;
    paintRanges(this.shadowRoot);
  }
}
if (!customElements.get("avantium-air-settings")) customElements.define("avantium-air-settings", AvantiumAirSettings);
