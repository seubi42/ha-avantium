/**
 * Général › Qualité de l'air (administrators): the house's recommendations,
 * measure by measure. Under the orange threshold the room's bubble stays
 * green; past it, orange; past the red one, red. Values come from the server
 * (recommended defaults in core/air.py).
 */
const V = new URL(import.meta.url).search;
const { cardStyles, helpText } = await import(`../components/theme.js${V}`);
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
    // 10A: one scale per measure, its thresholds are handles dragged along it.
    this.shadowRoot.addEventListener("pointerdown", (ev) => this._grab(ev));
    this.shadowRoot.addEventListener("keydown", (ev) => this._key(ev));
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

  /** Order of the handles on a scale (low → high). */
  _keys(m) {
    return ["humidity", "temperature"].includes(m) ? ["low_alert", "low_warn", "high_warn", "high_alert"].map((k) => `${m}_${k}`) : [`${m}_warn`, `${m}_alert`];
  }

  /** A value moved, kept between its neighbours and on the step. */
  _set(m, key, raw) {
    const [lo, hi, step] = this._s.ranges[m];
    const keys = this._keys(m);
    const i = keys.indexOf(key);
    const min = i > 0 ? this._value(keys[i - 1]) + step : lo;
    const max = i < keys.length - 1 ? this._value(keys[i + 1]) - step : hi;
    const v = Math.max(min, Math.min(max, Math.round(raw / step) * step));
    this._draft[key] = Number(v.toFixed(2));
    const card = this.shadowRoot.querySelector(`.card[data-metric="${m}"]`);
    card.querySelector(".scale").outerHTML = this._scale(m);
    card.querySelector(".legend").outerHTML = this._legend(m);
  }

  _grab(ev) {
    const h = ev.target.closest(".handle");
    const track = h?.closest(".scale");
    if (!h) return;
    ev.preventDefault();
    const m = track.dataset.metric, key = h.dataset.key;
    const [lo, hi] = this._s.ranges[m];
    this._dragging = true;
    const move = (e) => {
      const box = this.shadowRoot.querySelector(`.scale[data-metric="${m}"] .track`).getBoundingClientRect();
      this._set(m, key, lo + ((e.clientX - box.left) / box.width) * (hi - lo));
      this.shadowRoot.querySelector(`.scale[data-metric="${m}"] .handle[data-key="${key}"]`)?.classList.add("active");
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      this._dragging = false;
      this.shadowRoot.querySelector(`.scale[data-metric="${m}"] .handle[data-key="${key}"]`)?.classList.remove("active");
      if (this._draft[key] != null && this._draft[key] !== this._s.thresholds[key]) this._save({ [key]: this._draft[key] });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  _key(ev) {
    const h = ev.target.closest?.(".handle");
    if (!h) return;
    const m = h.closest(".scale").dataset.metric, key = h.dataset.key;
    const [lo, hi, step] = this._s.ranges[m];
    const big = Math.max(step, (hi - lo) / 20);
    const d = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -big, PageUp: big }[ev.key];
    if (d == null) return;
    ev.preventDefault();
    this._set(m, key, this._value(key) + d);
    this.shadowRoot.querySelector(`.scale[data-metric="${m}"] .handle[data-key="${key}"]`)?.focus();
    clearTimeout(this._keyTimer);
    this._keyTimer = setTimeout(() => this._save({ [key]: this._draft[key] }), 600);
  }

  _click(ev) {
    const btn = ev.target.closest("[data-show], [data-reset]");
    if (!btn) return;
    if (btn.dataset.show) this._save({ show: btn.dataset.show });
    if (btn.dataset.reset) this._save(null, CARDS.find((c) => c.m === btn.dataset.reset).keys);
  }

  /** The scale of a measure, painted green, orange and red where its thresholds
   *  fall; each threshold is a handle; a white mark per room shows its value now. */
  _scale(m) {
    const [lo, hi] = this._s.ranges[m];
    const pct = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)).toFixed(2);
    const G = "var(--avantium-air-ok, #66bb6a)", O = "var(--avantium-air-warn, #ffb547)", R = "var(--avantium-air-alert, #ff6b6b)";
    const keys = this._keys(m);
    let stops;
    if (keys.length === 4) {
      const [la, lw, hw, ha] = keys.map((k) => pct(this._value(k)));
      stops = `${R} 0 ${la}%, ${O} ${la}% ${lw}%, ${G} ${lw}% ${hw}%, ${O} ${hw}% ${ha}%, ${R} ${ha}% 100%`;
    } else {
      const [w, a] = keys.map((k) => pct(this._value(k)));
      stops = `${G} 0 ${w}%, ${O} ${w}% ${a}%, ${R} ${a}% 100%`;
    }
    const unit = this._s.metrics[m].unit;
    const marks = (this._store.data?.rooms || []).flatMap((r) => (r.air?.sensors || []).filter((x) => x.metric === m && !x.index).map((x) => {
      const v = Number(this._hass?.states?.[x.entity_id]?.state ?? x.value);
      return Number.isFinite(v) ? `<span class="mark" style="left:${pct(v)}%" title="${esc(r.name)} : ${num(v)} ${esc(unit)}"><small>${esc(r.name)} ${num(v)}</small></span>` : "";
    })).join("");
    const label = (k) => ({ warn: "Orange à partir de", alert: "Rouge à partir de", low_alert: "Rouge en dessous de", low_warn: "Orange en dessous de", high_warn: "Orange au-dessus de", high_alert: "Rouge au-dessus de" })[k.slice(m.length + 1)];
    return `<div class="scale ${marks ? "has-marks" : ""}" data-metric="${m}">
      <div class="track" style="background:linear-gradient(90deg, ${stops})">${marks}
        ${keys.map((k) => `<button class="handle ${k.endsWith("alert") ? "alert" : "warn"}" data-key="${k}" style="left:${pct(this._value(k))}%" role="slider" aria-label="${esc(label(k))}" aria-valuemin="${lo}" aria-valuemax="${hi}" aria-valuenow="${this._value(k)}" aria-valuetext="${num(this._value(k))} ${esc(unit)}"></button>`).join("")}
      </div>
      <div class="ends"><span>${num(lo)} ${esc(unit)}</span><span>${num(hi)} ${esc(unit)}</span></div>
    </div>`;
  }

  /** Under the scale, the thresholds in words. */
  _legend(m) {
    const unit = this._s.metrics[m].unit;
    const keys = this._keys(m);
    const txt = keys.length === 4
      ? [["alert", `Rouge sous ${num(this._value(keys[0]))}`], ["warn", `orange sous ${num(this._value(keys[1]))}`], ["warn", `orange au-dessus de ${num(this._value(keys[2]))}`], ["alert", `rouge au-dessus de ${num(this._value(keys[3]))} ${unit}`]]
      : [["warn", `Orange dès ${num(this._value(keys[0]))} ${unit}`], ["alert", `rouge dès ${num(this._value(keys[1]))} ${unit}`]];
    return `<p class="legend">${txt.map(([t, x]) => `<span><i class="dot ${t}"></i>${esc(x)}</span>`).join("")}</p>`;
  }

  _card(c) {
    const m = c.m;
    c.keys = c.two ? ["low_alert", "low_warn", "high_warn", "high_alert"].map((k) => `${m}_${k}`) : [`${m}_warn`, `${m}_alert`];
    const isDefault = c.keys.every((k) => this._s.thresholds[k] === this._s.defaults[k]);
    return `<div class="card" data-metric="${m}">
      <div class="head"><span class="hic"><ha-icon icon="${AIR_ICONS[m]}"></ha-icon></span><h2>${esc(c.title)}</h2>
        <button class="btn ghost" data-reset="${m}" ${isDefault ? "disabled" : ""} title="${isDefault ? "Déjà aux valeurs conseillées" : "Remettre les valeurs conseillées"}"><ha-icon icon="mdi:restore"></ha-icon>Conseillées</button></div>
      <p class="subtitle">${helpText(c.text)}</p>
      ${this._scale(m)}
      ${this._legend(m)}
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
        .scale { margin: 10px 0 4px; padding: 0 11px; touch-action: none; user-select: none; }
        .scale.has-marks { padding-top: 22px; }
        .track { position: relative; height: 26px; border-radius: 13px; }
        .track::after { content: ""; position: absolute; inset: 0; border-radius: inherit; background: rgba(0, 0, 0, .35); pointer-events: none; }
        .handle { all: unset; position: absolute; z-index: 2; top: 50%; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; background: #fff; cursor: grab; box-shadow: 0 1px 5px rgba(0, 0, 0, .5); transition: transform .15s; }
        .handle::after { content: ""; position: absolute; inset: 6px; border-radius: 50%; }
        .handle.warn::after { background: var(--avantium-air-warn, #ffb547); }
        .handle.alert::after { background: var(--avantium-air-alert, #ff6b6b); }
        .handle:focus-visible { outline: 2px solid var(--av-accent, #ffb547); outline-offset: 3px; }
        .handle.active, .handle:active { cursor: grabbing; transform: scale(1.15); }
        .mark { position: absolute; z-index: 1; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; background: #fff; border-radius: 1px; pointer-events: auto; }
        .mark small { position: absolute; bottom: calc(100% + 2px); left: 50%; transform: translateX(-50%); font-size: 11px; color: var(--primary-text-color); white-space: nowrap; }
        .ends { display: flex; justify-content: space-between; margin-top: 6px; font-size: 11px; color: var(--secondary-text-color); }
        .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 6px 0 0; font-size: 13px; color: var(--secondary-text-color); }
        .legend span { white-space: nowrap; }
        .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 8px; vertical-align: 1px; }
        .dot.warn { background: var(--avantium-air-warn, #ffb547); }
        .dot.alert { background: var(--avantium-air-alert, #ff6b6b); }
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
  }
}
if (!customElements.get("avantium-air-settings")) customElements.define("avantium-air-settings", AvantiumAirSettings);
