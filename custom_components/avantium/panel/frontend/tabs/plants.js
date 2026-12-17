/**
 * Mode Végétaux of the panel (leaf button): three pages of their own.
 *
 *   /avantium/vegetaux            Plan: the house in the background, the pots in
 *                                 colour; admins add and move pots (2A, 3A, 4A)
 *   /avantium/vegetaux/plantes    the plants, the thirsty ones first, by room;
 *                                 new soil sensors to confirm (5C)
 *   /avantium/vegetaux/reglages   kinds of plants (profiles), reminders, sensors
 *                                 (administrators) (7C, 9C)
 */
const V = new URL(import.meta.url).search;
const { cardStyles, paintRanges, helpText, emptyState } = await import(`../components/theme.js${V}`);
await import(`../cards/avantium-plan.js${V}`);
const { plantsStore, plantPill, openPlantDialog, statusOf, needsWater, plantColor, PILL_STYLES, DIALOG_STYLES, PLANT_ACCENT } = await import(`../cards/avantium-plants.js${V}`);
const { navigate, routeUrl } = await import(`../components/route.js${V}`);

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (v, d = 0) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: d });
const ORDER = { dry: 0, thirst: 1, wet: 2, unknown: 3, ok: 4 };

const SLIDERS = [
  ["thirst", "Soif", "thirst", "%"],
  ["dry", "Sec", "dry", "%"],
  ["wet", "Trop d'eau", "wet", "%"],
  ["cold", "Froid sous", "unknown", "°C"],
];

class AvantiumTabPlants extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._route = [];
    this._openProfile = null;
    this.shadowRoot.addEventListener("click", (ev) => this._click(ev));
    this.shadowRoot.addEventListener("input", (ev) => this._input(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._change(ev));
    // A sheet opened from the list asks to place or move its pot: go to the plan.
    this.shadowRoot.addEventListener("avantium-plant-place", (ev) => {
      if (ev.composedPath().some((n) => n.localName === "avantium-plan-card")) return; // the plan handles its own
      this._placeOnPlan(ev.detail.id);
    });
  }

  set route(parts) {
    this._route = parts || [];
    this._render(true);
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = plantsStore(hass);
      this._unsub = this._store.subscribe(() => this._render());
    }
    this._store.attach(hass);
    if (this._plan) this._plan.hass = hass;
    this.shadowRoot.querySelectorAll("dialog avantium-plant-sheet").forEach((s) => { s.hass = hass; });
    this._render();
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
    this._store = null;
  }

  get _view() {
    const v = this._route[0];
    if (v === "reglages" && this._hass?.user?.is_admin) return "reglages";
    return v === "plantes" ? "plantes" : "plan";
  }

  _toast(text, error = false) {
    const t = this.shadowRoot.querySelector(".toast");
    if (!t) return;
    t.textContent = text;
    t.classList.toggle("error-toast", error);
    t.classList.add("show");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
  }

  async _act(changes, ok = "") {
    try {
      const d = await this._store.act(changes);
      if (ok) this._toast(ok);
      return d;
    } catch (err) {
      this._toast(err.message || String(err), true);
      this._render(true);
      return null;
    }
  }

  _placeOnPlan(id) {
    navigate(routeUrl("vegetaux"));
    // The panel gives us the new route; the plan card exists right after.
    setTimeout(() => this._plan?.startPlacing(id), 50);
  }

  // ------------------------------------------------------------ events
  async _click(ev) {
    const el = ev.target.closest("[data-do], .ppill[data-plant]");
    if (!el) return;
    if (el.classList.contains("ppill")) {
      openPlantDialog(this.shadowRoot, this._hass, el.dataset.plant, { place: !!this._hass.user?.is_admin });
      return;
    }
    const d = el.dataset.do;
    if (d === "adopt") {
      const res = await this._act({ action: "add_plant", sensor: el.dataset.id, name: el.dataset.name, profile: "verte" }, "Plante ajoutée : placez-la sur le plan");
      const pl = res?.plants?.find((p) => p.sensor === el.dataset.id);
      if (pl) this._placeOnPlan(pl.id);
    }
    if (d === "ignore") this._act({ action: "ignore_sensor", entity_id: el.dataset.id, on: true }, "Capteur ignoré (Réglages pour le reprendre)");
    if (d === "unignore") this._act({ action: "ignore_sensor", entity_id: el.dataset.id, on: false });
    if (d === "go-plan") navigate(routeUrl("vegetaux"));
    if (d === "profile-open") {
      this._openProfile = this._openProfile === el.dataset.id ? null : el.dataset.id;
      this._render(true);
    }
    if (d === "profile-reset") this._act({ action: "reset_profiles", ids: [el.dataset.id] }, "Valeurs conseillées remises");
  }

  _input(ev) {
    const el = ev.target;
    if (el.type !== "range") return;
    this._dragging = true;
    el.closest(".srow").querySelector(".val").textContent = `${num(el.value, 1)} ${el.dataset.unit}`;
  }

  _change(ev) {
    const el = ev.target;
    if (el.type === "range") {
      this._dragging = false;
      this._act({ action: "set_profile", id: el.dataset.profile, changes: { [el.dataset.key]: Number(el.value) } });
    }
    if (el.dataset.profileName != null && el.value.trim()) this._act({ action: "set_profile", id: el.dataset.profileName, changes: { name: el.value.trim() } });
    if (el.dataset.setting) {
      const value = el.type === "checkbox" ? el.checked : el.dataset.setting === "rest_hours" ? Number(el.value) : el.value;
      this._act({ action: "set_settings", changes: { [el.dataset.setting]: value } }, "Enregistré");
    }
  }

  // ------------------------------------------------------------ views
  _planView() {
    return `<div class="intro">${helpText(`Le plan de la maison, en sourdine : seules vos plantes ont de la couleur. L'anneau autour de chaque pot se remplit avec l'humidité de la terre. ${this._hass.user?.is_admin ? "Glissez un pot pour le déplacer. " : ""}Touchez un pot pour voir sa fiche.`)}</div>
      <div class="legend">${[["ok", "Tout va bien"], ["thirst", "Soif"], ["dry", "Sec"], ["wet", "Trop d'eau"]].map(([s, t]) => `<span><i style="background:${plantColor(s)}"></i>${t}</span>`).join("")}</div>
      <div class="plan-slot" data-keep></div>`;
  }

  _listView(d) {
    const admin = this._hass.user?.is_admin;
    const plants = [...(d.plants || [])].sort((a, b) => ORDER[statusOf(this._hass, a)] - ORDER[statusOf(this._hass, b)] || a.name.localeCompare(b.name, "fr"));
    const cands = admin ? d.candidates || [] : [];
    let html = "";
    if (cands.length) {
      html += `<section class="card new"><div class="ch"><span class="lf"><ha-icon icon="mdi:magnify"></ha-icon></span><div><h2>${cands.length > 1 ? `${cands.length} capteurs de sol trouvés` : "Un capteur de sol trouvé"}</h2><p class="subtitle">${cands.length > 1 ? "Ils ne sont dans aucun pot. Ajoutez ceux qui sont plantés, ignorez les autres." : "Il n'est dans aucun pot. Ajoutez-le s'il est planté, sinon ignorez-le."}</p></div></div>
        ${cands.map((c) => {
          const v = Number.parseFloat(this._hass.states[c.entity_id]?.state);
          return `<div class="crow"><span class="ct"><b>${esc(c.name)}</b><span>${esc(c.area_name || "Sans pièce")} · ${Number.isFinite(v) ? `${num(v)} %` : "pas de mesure"}</span></span>
            <button class="btn ghost" data-do="ignore" data-id="${esc(c.entity_id)}">Ignorer</button>
            <button class="btn primary" data-do="adopt" data-id="${esc(c.entity_id)}" data-name="${esc(c.name)}"><ha-icon icon="mdi:plus"></ha-icon>Ajouter</button></div>`;
        }).join("")}</section>`;
    }
    if (!plants.length) {
      return html + emptyState("mdi:sprout-outline", "Aucune plante pour l'instant",
        admin ? "Appairez un capteur d'humidité du sol (Zigbee2MQTT, ZHA…) : il apparaîtra ici. Vous pouvez aussi ajouter une plante depuis le plan." : "Un administrateur peut ajouter les plantes et leurs capteurs.",
        admin ? `<button class="btn primary" data-do="go-plan"><ha-icon icon="mdi:floor-plan"></ha-icon>Ouvrir le plan</button>` : "");
    }
    const thirsty = plants.filter((p) => needsWater(statusOf(this._hass, p)));
    if (thirsty.length) html += `<h3 class="grp warn"><ha-icon icon="mdi:water-alert-outline"></ha-icon>À arroser<span>${thirsty.length}</span></h3><div class="plist">${thirsty.map((p) => plantPill(this._hass, p, d.profiles)).join("")}</div>`;
    const rest = plants.filter((p) => !needsWater(statusOf(this._hass, p)));
    const rooms = new Map();
    rest.forEach((p) => {
      const key = p.area_name || "Sans pièce";
      if (!rooms.has(key)) rooms.set(key, []);
      rooms.get(key).push(p);
    });
    [...rooms.keys()].sort((a, b) => (a === "Sans pièce") - (b === "Sans pièce") || a.localeCompare(b, "fr")).forEach((room) => {
      html += `<h3 class="grp"><ha-icon icon="mdi:door-open"></ha-icon>${esc(room)}<span>${rooms.get(room).length}</span></h3><div class="plist">${rooms.get(room).map((p) => plantPill(this._hass, p, d.profiles, { room: false })).join("")}</div>`;
    });
    return html;
  }

  _profileCard(id, pr, d) {
    const open = this._openProfile === id;
    const used = (d.plants || []).filter((p) => p.profile === id && !p.custom).length;
    const def = d.default_profiles[id];
    const isDefault = def && ["thirst", "dry", "wet", "cold", "name"].every((k) => pr[k] === def[k]);
    const w = (a, b) => Math.max(0, b - a);
    const scale = `<div class="scale"><i style="width:${pr.dry}%;background:${plantColor("dry")}"></i><i style="width:${w(pr.dry, pr.thirst)}%;background:${plantColor("thirst")}"></i><i style="width:${w(pr.thirst, pr.wet)}%;background:${plantColor("ok")}"></i><i style="flex:1;background:${plantColor("wet")}"></i></div>`;
    const sliders = open ? SLIDERS.map(([key, title, tone, unit]) => {
      const [lo, hi, step] = d.ranges[key];
      return `<div class="srow" style="--c:${plantColor(tone)}"><div class="sh"><span><i></i>${title}</span><span class="val">${num(pr[key], 1)} ${unit}</span></div>
        <input type="range" min="${lo}" max="${hi}" step="${step}" value="${pr[key]}" data-profile="${esc(id)}" data-key="${key}" data-unit="${unit}" aria-label="${title}"></div>`;
    }).join("") : "";
    return `<div class="prof ${open ? "open" : ""}">
      <button class="ph" data-do="profile-open" data-id="${esc(id)}" aria-expanded="${open}"><span class="lf"><ha-icon icon="${esc(pr.icon)}"></ha-icon></span>
        <span class="pt"><b>${esc(pr.name)}</b><span>${esc(pr.hint || "")}${used ? ` · ${used} plante${used > 1 ? "s" : ""}` : ""}</span></span>
        <span class="pv">soif sous ${num(pr.thirst)} %</span><ha-icon class="chev" icon="mdi:chevron-down"></ha-icon></button>
      ${scale}
      ${open ? `<div class="pb"><label class="f">Nom<input type="text" value="${esc(pr.name)}" data-profile-name="${esc(id)}" maxlength="40"></label>${sliders}
        <div class="row"><span class="muted small">Les plantes « sur mesure » gardent leurs propres seuils.</span><span class="grow"></span>${isDefault ? "" : `<button class="btn ghost" data-do="profile-reset" data-id="${esc(id)}"><ha-icon icon="mdi:restore"></ha-icon>Valeurs conseillées</button>`}</div></div>` : ""}
    </div>`;
  }

  _toggle(key, title, text, on) {
    return `<label class="trow"><span class="tt"><b>${esc(title)}</b><span class="muted">${helpText(text)}</span></span><span class="toggle"><input type="checkbox" data-setting="${key}" ${on ? "checked" : ""}></span></label>`;
  }

  _settingsView(d) {
    const s = d.settings;
    const ignored = (d.sensors || []).filter((x) => x.ignored);
    return `<section class="card"><h2>Genres de plantes</h2><p class="subtitle">Chaque plante suit son genre ; touchez-en un pour régler ses seuils. Une plante peut aussi passer « sur mesure » dans sa fiche.</p>
        <div class="profs">${Object.entries(d.profiles).map(([id, pr]) => this._profileCard(id, pr, d)).join("")}</div>
        <div class="key">${[["dry", "sec"], ["thirst", "soif"], ["ok", "idéal"], ["wet", "trop d'eau"]].map(([k, t]) => `<span><i style="background:${plantColor(k)}"></i>${t}</span>`).join("")}</div></section>
      <section class="card"><h2>Rappels</h2><p class="subtitle">Hors du mode Végétaux, rien n'apparaît dans les pièces : seul le bouton feuille montre combien de plantes ont soif.</p>
        ${this._toggle("remind", "Rappel quotidien", "Une notification Home Assistant par jour, à l'heure choisie, seulement si des plantes ont soif. Elle disparaît d'elle-même une fois tout arrosé.", s.remind)}
        <div class="trow sub ${s.remind ? "" : "off"}"><span class="tt"><b>Heure du rappel</b></span><input type="time" value="${esc(s.remind_time)}" data-setting="remind_time" ${s.remind ? "" : "disabled"}></div>
        <div class="trow"><span class="tt"><b>Repos après un arrosage</b><span class="muted">${helpText("Juste après un arrosage, la terre dépasse toujours un moment le seuil « trop d'eau ». Pendant ce temps, la plante est « Vient d'être arrosée » (en vert) au lieu de « Trop d'eau ». Si la terre reste détrempée après ce délai, le bleu revient.")}</span></span>
          <select data-setting="rest_hours">${[[0, "Aucun"], [12, "12 h"], [24, "24 h"], [48, "48 h"], [72, "72 h"]].map(([v, l]) => `<option value="${v}" ${Number(s.rest_hours ?? 24) === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        ${this._toggle("dry_alert", "Prévenir quand une plante est sèche", "Une notification dès qu'une plante passe sous son seuil « sec », une seule fois par plante, sans attendre le rappel.", s.dry_alert)}
        <p class="muted small">Pour vos automatisations : <code>sensor.avantium_plantes_a_arroser</code> compte les plantes qui ont soif (leurs noms en attributs).</p></section>
      <section class="card"><h2>Capteurs</h2>
        ${this._toggle("sync_warning", "Recopier le seuil « soif » dans le capteur", "Certains capteurs (COOLO CS-201Z…) ont leur propre réglage « soil warning ». Avantium y écrit le seuil « soif » de la plante, pour que le capteur dise la même chose.", s.sync_warning)}
        ${ignored.length ? `<h3 class="sub-h">Capteurs ignorés</h3>${ignored.map((x) => `<div class="crow"><span class="ct"><b>${esc(x.name)}</b><span>${esc(x.area_name || "Sans pièce")}</span></span><button class="btn ghost" data-do="unignore" data-id="${esc(x.entity_id)}">Ne plus ignorer</button></div>`).join("")}` : ""}
      </section>`;
  }

  // ------------------------------------------------------------ render
  _render(force = false) {
    if (!this._hass || !this._store) return;
    const d = this._store.data;
    const view = this._view;
    if (this._dragging) return;
    const active = this.shadowRoot.activeElement;
    if (!force && active && (active.tagName === "INPUT" || active.tagName === "SELECT")) return;
    const states = this._hass.states;
    const sig = JSON.stringify([view, d, view === "plan" ? 0 : (d?.plants || []).map((p) => states[p.sensor]?.state), (d?.candidates || []).map((c) => states[c.entity_id]?.state), this._openProfile, this._store.error]);
    if (!force && sig === this._sig) return;
    this._sig = sig;
    if (!this.shadowRoot.querySelector(".page")) {
      this.shadowRoot.innerHTML = `<style>${cardStyles}${PILL_STYLES}${DIALOG_STYLES}${STYLES}</style><div class="page"></div><div class="toast" role="status"></div>`;
    }
    const page = this.shadowRoot.querySelector(".page");
    if (view === "plan") {
      if (page.dataset.view !== "plan") {
        page.innerHTML = this._planView();
        if (!this._plan) {
          this._plan = document.createElement("avantium-plan-card");
          this._plan.setConfig({ layer: "vegetaux", manage: true });
        }
        this._plan.hass = this._hass;
        page.querySelector(".plan-slot").appendChild(this._plan);
      }
    } else if (!d) {
      page.innerHTML = `<div class="muted" style="padding:24px">${esc(this._store.error || "Chargement…")}</div>`;
    } else {
      page.innerHTML = view === "plantes" ? this._listView(d) : this._settingsView(d);
      paintRanges(page);
    }
    page.dataset.view = view;
  }
}

const STYLES = `
  :host { display: block; --av-accent: ${PLANT_ACCENT}; --av-on-accent: #08150c; --av-fill: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 55%, transparent); }
  .intro { margin: 0 0 8px; color: var(--secondary-text-color); font-size: 13.5px; max-width: 760px; }
  .legend, .key { display: flex; flex-wrap: wrap; gap: 14px; margin: 0 0 12px; font-size: 12.5px; color: var(--secondary-text-color); }
  .legend i, .key i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: -1px; }
  .key { margin: 12px 0 0; }
  .ch { display: flex; gap: 12px; align-items: flex-start; }
  .lf { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 18%, transparent); color: ${PLANT_ACCENT}; --mdc-icon-size: 20px; }
  .crow { display: flex; align-items: center; gap: 8px; padding: 10px 0; border-top: 1px solid color-mix(in srgb, var(--primary-text-color) 7%, transparent); flex-wrap: wrap; }
  .ct { flex: 1; min-width: 160px; display: flex; flex-direction: column; line-height: 1.3; }
  .ct b { font-size: 14px; font-weight: 500; }
  .ct span { font-size: 12px; color: var(--secondary-text-color); }
  .card.new { background: color-mix(in srgb, var(--avantium-plant-accent, #7bd88f) 8%, var(--card-background-color)); }
  h3.grp { display: flex; align-items: center; gap: 8px; margin: 18px 4px 10px; font-size: 14px; font-weight: 600; --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  h3.grp:first-child { margin-top: 4px; }
  h3.grp span { font-weight: 500; font-size: 12px; padding: 1px 8px; border-radius: 10px; background: var(--av-soft); }
  h3.grp.warn { color: ${plantColor("thirst")}; }
  .plist { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 8px; }
  .profs { display: flex; flex-direction: column; gap: 8px; }
  .prof { border-radius: 18px; background: var(--av-soft); padding: 4px 12px 12px; }
  .prof .ph { all: unset; cursor: pointer; display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px 0; box-sizing: border-box; }
  .prof .ph:focus-visible { outline: 2px solid ${PLANT_ACCENT}; border-radius: 12px; }
  .prof .pt { flex: 1; min-width: 0; display: flex; flex-direction: column; line-height: 1.3; }
  .prof .pt b { font-size: 14.5px; font-weight: 600; }
  .prof .pt span { font-size: 12px; color: var(--secondary-text-color); }
  .prof .pv { font-size: 12.5px; color: var(--secondary-text-color); white-space: nowrap; }
  .prof .chev { color: var(--secondary-text-color); transition: transform .2s; }
  .prof.open .chev { transform: rotate(180deg); }
  .scale { height: 8px; border-radius: 4px; overflow: hidden; display: flex; opacity: .75; }
  .scale i { display: block; height: 100%; }
  .pb { display: flex; flex-direction: column; gap: 10px; padding-top: 14px; }
  label.f { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; color: var(--secondary-text-color); }
  input[type=text], input[type=time], .trow select { font: inherit; font-size: 16px; color: var(--primary-text-color); background: var(--card-background-color); border: none; border-radius: 12px; padding: 8px 12px; min-height: 44px; box-sizing: border-box; color-scheme: dark light; }
  .srow .sh { display: flex; justify-content: space-between; font-size: 13px; }
  .srow .sh i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; background: var(--c); }
  .srow .val { color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .grow { flex: 1; }
  .small { font-size: 12px; }
  code { font-size: 12px; padding: 1px 6px; border-radius: 6px; background: var(--av-soft); }
  .trow { display: flex; align-items: flex-start; gap: 16px; padding: 12px 0; cursor: pointer; }
  .trow + .trow { border-top: 1px solid color-mix(in srgb, var(--primary-text-color) 7%, transparent); }
  .trow.sub { align-items: center; cursor: default; }
  .trow.off { opacity: .5; }
  .tt { flex: 1; display: flex; flex-direction: column; gap: 2px; }
  .tt b { font-weight: 500; font-size: 14px; }
  .tt .muted { font-size: 12.5px; }
  .toggle input { appearance: none; width: 42px; height: 24px; border-radius: 12px; background: var(--disabled-color, #666); position: relative; cursor: pointer; transition: background .2s; margin: 0; flex: none; }
  .toggle input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .2s; }
  .toggle input:checked { background: var(--av-accent); }
  .toggle input:checked::after { left: 21px; }
  .toggle input:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 2px; }
  .sub-h { margin: 16px 0 4px; font-size: 13px; font-weight: 600; color: var(--secondary-text-color); }
`;

if (!customElements.get("avantium-tab-plants")) customElements.define("avantium-tab-plants", AvantiumTabPlants);
