/**
 * "Thèmes" tab (admin): the global list of animated ambiances.
 *
 *  list    one card per theme · order · new theme · restore defaults
 *  editor  identity (name, icon, colour)
 *          lampes couleur  palette + gentle animation
 *          lampes blanches fixed white or off
 *          lampes à effets one rule per detected model: native effects in
 *                          random rotation every N minutes
 *
 * A theme is configured once and every room applies it with the lamps it
 * has. The server validates and stores; this file only edits a draft.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, kelvinToHex, kelvinGradient } = await import(`../components/theme.js${V}`);

const MODULE = "themes";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Effect names compared loosely: some lists contain odd spaces. */
const norm = (t) => String(t).replace(/Â /g, " ").replace(/ /g, " ").normalize("NFKC").split(/\s+/).filter(Boolean).join(" ").toLowerCase();
const clean = (t) => String(t).replace(/Â /g, " ").replace(/ /g, " ").replace(/\s+/g, " ").trim();

const COLOR_PRESETS = ["#7c4dff", "#ff7a1a", "#1e88e5", "#e91e63", "#43a047", "#fdd835", "#00acc1", "#8d6e63"];
const ICON_PRESETS = ["mdi:rocket-launch-outline", "mdi:fireplace", "mdi:waves", "mdi:forest", "mdi:party-popper", "mdi:movie-open-outline", "mdi:candle", "mdi:pine-tree", "mdi:heart-outline", "mdi:weather-night", "mdi:flower-tulip-outline", "mdi:music-note"];
const fmtPeriod = (s) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`);

class AvantiumTabThemes extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._data = null;
    this._draft = null; // theme being edited (copy)
    this._filters = {}; // model -> effect search text
    this._confirmDelete = false;
    this._busy = false;
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    this.shadowRoot.addEventListener("input", (ev) => this._onInput(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._onChange(ev));
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._load();
  }

  async _load() {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/get", module: MODULE });
      this._error = null;
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._render();
  }

  async _act(changes, flash, after) {
    this._busy = true;
    this._render();
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes });
      this._error = null;
      this._flash = flash || "";
      if (after) after();
    } catch (err) {
      this._error = err.message || String(err);
      this._flash = "";
    }
    this._busy = false;
    this._render();
  }

  // ---------------------------------------------------------------- events
  _onClick(ev) {
    const el = ev.target.closest("[data-do]");
    if (!el || this._busy) return;
    const d = this._draft;
    const { do: action, id, index, model, effect } = el.dataset;
    switch (action) {
      case "edit":
        this._draft = structuredClone(this._data.themes.find((t) => t.id === id));
        this._filters = {};
        this._confirmDelete = false;
        this._flash = "";
        this._render();
        this.scrollIntoView?.({ block: "start" });
        break;
      case "new":
        this._draft = { name: "", icon: "mdi:palette-outline", color: "#e91e63", rgb: { colors: ["#e91e63", "#9c27b0"], animate: true, period_s: 90 }, white: { kelvin: 2700, off: false }, models: [] };
        this._filters = {};
        this._confirmDelete = false;
        this._flash = "";
        this._render();
        break;
      case "cancel":
        this._draft = null;
        this._render();
        break;
      case "save":
        this._act({ action: "save_theme", theme: d }, "Thème enregistré", () => { this._draft = null; });
        break;
      case "delete":
        if (!this._confirmDelete) { this._confirmDelete = true; this._render(); break; }
        this._act({ action: "delete_theme", id: d.id }, "Thème supprimé", () => { this._draft = null; });
        break;
      case "move":
        this._act({ action: "move_theme", id, down: el.dataset.down === "1" });
        break;
      case "restore":
        this._act({ action: "restore_defaults" }, "Thèmes par défaut rétablis");
        break;
      case "color-preset":
        d.color = el.dataset.color;
        this._render();
        break;
      case "icon-preset":
        d.icon = el.dataset.icon;
        this._render();
        break;
      case "add-color":
        if (d.rgb.colors.length < 8) d.rgb.colors.push(d.rgb.colors.at(-1) || d.color);
        this._render();
        break;
      case "remove-color":
        if (d.rgb.colors.length > 1) d.rgb.colors.splice(Number(index), 1);
        this._render();
        break;
      case "effect": {
        const rule = this._rule(model, true);
        const i = rule.effects.findIndex((e) => norm(e) === norm(effect));
        if (i >= 0) rule.effects.splice(i, 1);
        else rule.effects.push(clean(effect));
        this._render();
        break;
      }
      case "clear-model":
        d.models = d.models.filter((r) => r.model !== model);
        this._render();
        break;
      default:
    }
  }

  _onInput(ev) {
    const el = ev.target;
    const d = this._draft;
    if (!d) return;
    const f = el.dataset.field;
    if (f === "name") d.name = el.value;
    else if (f === "icon") { d.icon = el.value.trim(); this.shadowRoot.querySelector(".id-preview ha-icon")?.setAttribute("icon", d.icon); }
    else if (f === "color") { d.color = el.value; this._paintPreview(); }
    else if (f === "palette") { d.rgb.colors[Number(el.dataset.index)] = el.value; this._paintPreview(); }
    else if (f === "period") { d.rgb.period_s = Number(el.value); el.closest(".pref").querySelector("output").textContent = fmtPeriod(d.rgb.period_s); this._paintPreview(); }
    else if (f === "kelvin") { d.white.kelvin = Number(el.value); el.closest(".pref").querySelector("output").textContent = `${d.white.kelvin} K`; }
    else if (f === "rotate") { this._rule(el.dataset.model, true).rotate_min = Number(el.value); el.closest(".pref").querySelector("output").textContent = `${el.value} min`; }
    else if (f === "filter") {
      this._filters[el.dataset.model] = el.value;
      const q = norm(el.value);
      el.closest(".family").querySelectorAll(".fx").forEach((chip) => { chip.hidden = q && !norm(chip.dataset.effect).includes(q); });
    }
  }

  _onChange(ev) {
    const el = ev.target;
    const d = this._draft;
    if (!d) return;
    if (el.dataset.field === "animate") { d.rgb.animate = el.checked; this._render(); }
    else if (el.dataset.field === "white-off") { d.white.off = el.checked; this._render(); }
  }

  /** Rule of the draft for a model, created on demand. */
  _rule(model, create = false) {
    let rule = this._draft.models.find((r) => r.model === model);
    if (!rule && create) {
      rule = { model, effects: [], rotate_min: 10 };
      this._draft.models.push(rule);
    }
    return rule;
  }

  /** Update the identity/palette preview without re-rendering inputs. */
  _paintPreview() {
    const d = this._draft;
    const root = this.shadowRoot;
    root.querySelector(".editor")?.style.setProperty("--c", d.color);
    const strip = root.querySelector(".palette-preview");
    if (strip) {
      strip.style.setProperty("--grad", `linear-gradient(90deg, ${[...d.rgb.colors, d.rgb.colors[0]].join(", ")})`);
      strip.style.setProperty("--dur", `${Math.max(6, d.rgb.period_s / 6)}s`);
    }
    root.querySelectorAll(".swatch-input").forEach((inp, i) => inp.parentElement.style.setProperty("--s", d.rgb.colors[i]));
  }

  // ---------------------------------------------------------------- render
  _render() {
    const body = !this._data ? `<div class="card muted">${this._error ? esc(this._error) : "Chargement…"}</div>` : this._draft ? this._renderEditor() : this._renderList();
    this.shadowRoot.innerHTML = `<style>${cardStyles}${STYLES}</style>
      ${this._error && this._data ? `<div class="banner error-banner"><ha-icon icon="mdi:alert-circle-outline"></ha-icon>${esc(this._error)}</div>` : ""}
      ${this._flash ? `<div class="banner ok-banner"><ha-icon icon="mdi:check-circle-outline"></ha-icon>${esc(this._flash)}</div>` : ""}
      <div class="${this._busy ? "busy" : ""}">${body}</div>`;
    if (this._draft) this._paintPreview();
  }

  _summary(t) {
    const parts = [];
    parts.push(`${t.rgb.colors.length} couleur${t.rgb.colors.length > 1 ? "s" : ""}${t.rgb.animate ? `, fondu toutes les ${fmtPeriod(t.rgb.period_s)}` : ", fixes"}`);
    parts.push(t.white.off ? "blancs éteints" : `blancs à ${t.white.kelvin} K`);
    if (t.models.length) parts.push(`${t.models.length} modèle${t.models.length > 1 ? "s" : ""} à effets`);
    return parts.join(" · ");
  }

  _renderList() {
    const { themes, families } = this._data;
    return `
      <div class="card intro">
        <div class="intro-head"><ha-icon icon="mdi:palette-swatch-variant"></ha-icon><div><h2>Thèmes d'ambiance</h2>
        <p class="subtitle">Un thème se règle une seule fois ici, puis chaque pièce peut le choisir dans son Pilotage. Il dit quoi faire de chaque type de lampe : les lampes à effets jouent leurs scènes natives en rotation, les lampes couleur prennent une palette qui évolue doucement, les lampes blanches restent chaudes ou s'éteignent.</p></div></div>
        <div class="detected"><ha-icon icon="mdi:creation-outline"></ha-icon>${families.length
          ? `Lampes à effets dans Home Assistant : ${families.map((f) => `<b>${esc(f.model)}</b> (${f.lamps.length}${f.managed ? "" : ", hors pièce gérée"})`).join(", ")}`
          : "Aucune lampe à effets dans Home Assistant : les thèmes utiliseront les palettes de couleur."}</div>
      </div>
      <div class="themes">
        ${themes.map((t, i) => `<div class="theme" style="--c:${esc(t.color)}">
          <div class="theme-glow"></div>
          <div class="theme-head"><span class="theme-icon"><ha-icon icon="${esc(t.icon)}"></ha-icon></span><h3>${esc(t.name)}</h3>
            <div class="order"><button class="icon-btn" title="Monter" data-do="move" data-id="${esc(t.id)}" data-down="0" ${i === 0 ? "disabled" : ""}><ha-icon icon="mdi:chevron-up"></ha-icon></button><button class="icon-btn" title="Descendre" data-do="move" data-id="${esc(t.id)}" data-down="1" ${i === themes.length - 1 ? "disabled" : ""}><ha-icon icon="mdi:chevron-down"></ha-icon></button></div></div>
          <div class="palette-mini">${t.rgb.colors.map((c) => `<i style="background:${esc(c)}"></i>`).join("")}</div>
          <p class="small muted">${esc(this._summary(t))}</p>
          ${t.models.length ? `<div class="fx-mini">${t.models.map((m) => `<span><b>${esc(m.model)}</b> ${m.effects.slice(0, 4).map(esc).join(", ")}${m.effects.length > 4 ? "…" : ""}</span>`).join("")}</div>` : ""}
          <button class="btn wide" data-do="edit" data-id="${esc(t.id)}"><ha-icon icon="mdi:pencil-outline"></ha-icon>Modifier</button>
        </div>`).join("")}
        <button class="theme new" data-do="new"><ha-icon icon="mdi:plus"></ha-icon><b>Nouveau thème</b><span class="small muted">Nom, couleur, palette et scènes</span></button>
      </div>
      <div class="foot"><button class="btn ghost" data-do="restore"><ha-icon icon="mdi:restore"></ha-icon>Restaurer les thèmes par défaut</button><span class="small muted">Rajoute les thèmes fournis (Spatial, Cheminée, Miami, Océan) qui manquent, sans toucher aux vôtres.</span></div>`;
  }

  _renderEditor() {
    const d = this._draft;
    const families = this._data.families;
    const known = new Set(families.map((f) => f.model));
    const orphan = d.models.filter((r) => !known.has(r.model));
    return `<div class="editor" style="--c:${esc(d.color)}">
      <div class="editor-bar"><button class="btn ghost" data-do="cancel"><ha-icon icon="mdi:arrow-left"></ha-icon>Thèmes</button><h2>${d.id ? `Modifier « ${esc(d.name)} »` : "Nouveau thème"}</h2></div>

      <div class="card">
        <div class="kind-head"><ha-icon icon="mdi:card-account-details-outline"></ha-icon><h2>Identité</h2></div>
        <p class="subtitle">Ce que voient les utilisateurs dans le Pilotage des pièces.</p>
        <div class="identity">
          <div class="id-preview"><span class="theme-icon big"><ha-icon icon="${esc(d.icon)}"></ha-icon></span></div>
          <div class="id-fields">
            <label class="field"><span>Nom</span><input type="text" maxlength="40" data-field="name" value="${esc(d.name)}" placeholder="Ex. Forêt, Cinéma, Noël…"></label>
            <label class="field"><span>Icône <small>(nom Material Design, ex. mdi:forest)</small></span><input type="text" data-field="icon" value="${esc(d.icon)}"></label>
            <div class="presets">${ICON_PRESETS.map((i) => `<button class="icon-btn preset ${i === d.icon ? "active" : ""}" data-do="icon-preset" data-icon="${i}" title="${i}"><ha-icon icon="${i}"></ha-icon></button>`).join("")}</div>
            <div class="field"><span>Couleur du thème</span><div class="presets">${COLOR_PRESETS.map((c) => `<button class="color-preset ${c === d.color ? "active" : ""}" data-do="color-preset" data-color="${c}" style="background:${c}"></button>`).join("")}<label class="color-pick" title="Autre couleur"><input type="color" data-field="color" value="${esc(d.color)}"><ha-icon icon="mdi:eyedropper-variant"></ha-icon></label></div></div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="kind-head"><ha-icon icon="mdi:palette-outline"></ha-icon><h2>Lampes couleur</h2></div>
        <p class="subtitle">Toutes les lampes RGB sans règle de modèle ci-dessous. Chaque lampe prend une couleur de la palette, décalée de ses voisines.</p>
        <div class="palette">${d.rgb.colors.map((c, i) => `<div class="swatch" style="--s:${esc(c)}"><input class="swatch-input" type="color" data-field="palette" data-index="${i}" value="${esc(c)}">${d.rgb.colors.length > 1 ? `<button class="swatch-x" data-do="remove-color" data-index="${i}" title="Retirer"><ha-icon icon="mdi:close"></ha-icon></button>` : ""}</div>`).join("")}
          ${d.rgb.colors.length < 8 ? `<button class="swatch add" data-do="add-color" title="Ajouter une couleur"><ha-icon icon="mdi:plus"></ha-icon></button>` : ""}</div>
        <div class="palette-preview ${d.rgb.animate ? "animated" : ""}"></div>
        <label class="toggle"><input type="checkbox" data-field="animate" ${d.rgb.animate ? "checked" : ""}><span>Animer en douceur<small>Les lampes glissent lentement d'une couleur à la suivante. Une seule commande par lampe et par période : sans risque pour un réseau Zigbee.</small></span></label>
        ${d.rgb.animate ? `<div class="pref"><div class="pref-head"><label>Une couleur toutes les</label><output>${fmtPeriod(d.rgb.period_s)}</output></div>
          <input type="range" min="30" max="600" step="10" value="${d.rgb.period_s}" data-field="period">
          <div class="hint">30 s : vivant. 2 à 5 min : presque imperceptible, idéal pour une soirée.</div></div>` : ""}
      </div>

      <div class="card">
        <div class="kind-head"><ha-icon icon="mdi:lightbulb-outline"></ha-icon><h2>Lampes blanches</h2></div>
        <p class="subtitle">Les lampes qui ne savent faire que du blanc.</p>
        <label class="toggle"><input type="checkbox" data-field="white-off" ${d.white.off ? "checked" : ""}><span>Les éteindre pendant ce thème<small>Utile quand le blanc casserait l'ambiance (Spatial, Océan…).</small></span></label>
        ${d.white.off ? "" : `<div class="pref"><div class="pref-head"><label>Température</label><output>${d.white.kelvin} K</output></div>
          <input type="range" min="1500" max="6500" step="100" value="${d.white.kelvin}" data-field="kelvin" style="--track:${kelvinGradient(1500, 6500)}">
          <div class="hint">Un blanc chaud (2000 à 2700 K) accompagne bien la plupart des ambiances.</div></div>`}
      </div>

      <div class="card">
        <div class="kind-head"><ha-icon icon="mdi:creation-outline"></ha-icon><h2>Lampes à effets</h2></div>
        <p class="subtitle">Pour les lampes qui ont leurs propres scènes (Govee…). Choisissez les scènes du thème : Avantium en tire une au hasard, puis en change à l'intervalle choisi. Sans scène choisie, la lampe suit la palette couleur.</p>
        ${families.length ? families.map((f) => this._family(f)).join("") : `<div class="empty small">Aucune lampe à effets détectée dans les pièces gérées.</div>`}
        ${orphan.map((r) => `<div class="family orphan"><div class="family-head"><b>${esc(r.model)}</b><span class="chip">Modèle absent de Home Assistant</span><button class="btn ghost small-btn" data-do="clear-model" data-model="${esc(r.model)}">Retirer la règle</button></div>
          <div class="fx-list">${r.effects.map((e) => `<button class="fx on" data-do="effect" data-model="${esc(r.model)}" data-effect="${esc(e)}" title="Retirer">${esc(e)}</button>`).join("")}</div>
          ${r.effects.length > 1 ? `<div class="pref"><div class="pref-head"><label>Changer de scène toutes les</label><output>${r.rotate_min} min</output></div><input type="range" min="1" max="120" step="1" value="${r.rotate_min}" data-field="rotate" data-model="${esc(r.model)}"></div>` : ""}
          <p class="small muted">Aucune lampe de ce modèle dans Home Assistant pour l'instant : la règle est conservée pour le jour où il sera installé.</p></div>`).join("")}
      </div>

      <div class="actions">
        ${d.id ? `<button class="btn danger" data-do="delete">${this._confirmDelete ? "Confirmer la suppression" : `<ha-icon icon="mdi:delete-outline"></ha-icon>Supprimer`}</button>` : ""}
        <span class="spacer"></span>
        <button class="btn ghost" data-do="cancel">Annuler</button>
        <button class="btn primary" data-do="save" ${d.name?.trim() ? "" : "disabled"}><ha-icon icon="mdi:content-save-outline"></ha-icon>Enregistrer</button>
      </div>
    </div>`;
  }

  _family(f) {
    const rule = this._rule(f.model) || { effects: [], rotate_min: 10 };
    const chosen = new Set(rule.effects.map(norm));
    const q = norm(this._filters[f.model] || "");
    const effects = [...f.effects].sort((a, b) => (chosen.has(norm(b)) - chosen.has(norm(a))));
    const where = (l) => (l.managed ? esc(l.room) : l.room ? `${esc(l.room)} (pièce non gérée)` : "sans pièce");
    return `<div class="family">
      <div class="family-head"><div><b>${esc(f.model)}</b>${f.manufacturer ? ` <span class="muted small">${esc(f.manufacturer)}</span>` : ""}
        <div class="small muted">${f.lamps.map((l) => `${esc(l.name)} · ${where(l)}`).join(" / ")}</div>
        ${f.managed ? "" : `<div class="small warn">Pas encore dans une pièce gérée : le thème est prêt, il s'appliquera dès que la lampe sera dans une pièce Avantium.</div>`}</div>
        <span class="chip ${rule.effects.length ? "on" : ""}">${rule.effects.length ? `${rule.effects.length} scène${rule.effects.length > 1 ? "s" : ""}` : "Palette couleur"}</span></div>
      <input class="filter" type="search" placeholder="Chercher parmi les ${f.effects.length} scènes…" data-field="filter" data-model="${esc(f.model)}" value="${esc(this._filters[f.model] || "")}">
      <div class="fx-list">${effects.map((e) => `<button class="fx ${chosen.has(norm(e)) ? "on" : ""}" data-do="effect" data-model="${esc(f.model)}" data-effect="${esc(e)}" ${q && !norm(e).includes(q) ? "hidden" : ""}>${esc(clean(e))}</button>`).join("")}</div>
      ${rule.effects.length > 1 ? `<div class="pref"><div class="pref-head"><label>Changer de scène toutes les</label><output>${rule.rotate_min} min</output></div>
        <input type="range" min="1" max="120" step="1" value="${rule.rotate_min}" data-field="rotate" data-model="${esc(f.model)}">
        <div class="hint">Au hasard parmi les scènes choisies, jamais deux fois de suite la même.</div></div>` : ""}
    </div>`;
  }
}

const STYLES = `
  :host { display: block; }
  .busy { opacity: .6; pointer-events: none; transition: opacity .2s; }
  .banner { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 10px; margin-bottom: 12px; font-size: 13px; }
  .banner ha-icon { --mdc-icon-size: 18px; }
  .ok-banner { background: color-mix(in srgb, var(--avantium-ok, #66bb6a) 12%, transparent); color: var(--avantium-ok-text, #81c784); }
  .error-banner { background: color-mix(in srgb, var(--avantium-danger, #ef5350) 12%, transparent); color: var(--avantium-danger, #ef5350); }
  .small { font-size: 12px; }
  .intro-head { display: flex; gap: 16px; align-items: flex-start; }
  .intro-head > ha-icon { --mdc-icon-size: 32px; color: var(--avantium-simulation, #ce93d8); margin-top: 2px; }
  .detected { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--secondary-text-color); padding: 10px 14px; border-radius: 10px; background: var(--secondary-background-color); }
  .detected ha-icon { --mdc-icon-size: 18px; color: var(--avantium-simulation, #ce93d8); }
  .detected b { color: var(--primary-text-color); font-weight: 500; }
  .themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
  .theme { position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 10px; padding: 18px; border-radius: 16px; background: var(--card-background-color); border: 1px solid color-mix(in srgb, var(--c) 35%, var(--divider-color)); }
  .theme-glow { position: absolute; inset: -60px -60px auto auto; width: 200px; height: 200px; border-radius: 50%; background: radial-gradient(circle, color-mix(in srgb, var(--c) 35%, transparent), transparent 70%); pointer-events: none; }
  .theme-head { position: relative; display: flex; align-items: center; gap: 12px; }
  .theme-head h3 { margin: 0; font-size: 17px; font-weight: 500; flex: 1; }
  .theme-icon { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: color-mix(in srgb, var(--c) 22%, transparent); color: var(--c); }
  .theme-icon.big { width: 84px; height: 84px; border-radius: 24px; box-shadow: 0 0 40px -10px var(--c); }
  .theme-icon.big ha-icon { --mdc-icon-size: 44px; }
  .order { display: flex; gap: 2px; }
  .icon-btn { all: unset; cursor: pointer; width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; color: var(--secondary-text-color); }
  .icon-btn:hover { background: var(--secondary-background-color); color: var(--primary-text-color); }
  .icon-btn[disabled] { opacity: .3; cursor: default; background: none; }
  .icon-btn ha-icon { --mdc-icon-size: 20px; }
  .palette-mini { position: relative; display: flex; height: 10px; border-radius: 999px; overflow: hidden; }
  .palette-mini i { flex: 1; }
  .theme p { position: relative; margin: 0; }
  .fx-mini { position: relative; display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--secondary-text-color); }
  .fx-mini b { color: var(--primary-text-color); font-weight: 500; margin-right: 4px; }
  .theme .btn { margin-top: auto; position: relative; }
  .theme.new { all: unset; cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; min-height: 180px; border-radius: 16px; border: 1px dashed var(--divider-color); color: var(--secondary-text-color); transition: border-color .2s, color .2s; }
  .theme.new:hover { border-color: var(--primary-color); color: var(--primary-text-color); }
  .theme.new ha-icon { --mdc-icon-size: 32px; }
  .foot { display: flex; align-items: center; gap: 12px; margin-top: 20px; flex-wrap: wrap; }
  .btn { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 36px; padding: 0 16px; border-radius: 10px; font-size: 13px; font-weight: 500; background: var(--secondary-background-color); color: var(--primary-text-color); white-space: nowrap; transition: filter .15s; box-sizing: border-box; }
  .btn:hover { filter: brightness(1.15); }
  .btn.primary { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .btn.ghost { background: transparent; border: 1px solid var(--divider-color); color: var(--secondary-text-color); }
  .btn.danger { background: color-mix(in srgb, var(--avantium-danger, #ef5350) 14%, transparent); color: var(--avantium-danger, #ef5350); }
  .btn[disabled] { opacity: .4; cursor: default; filter: none; }
  .btn.wide { width: 100%; }
  .btn ha-icon { --mdc-icon-size: 18px; }
  .small-btn { height: 30px; padding: 0 12px; font-size: 12px; }
  .editor-bar { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; }
  .editor-bar h2 { margin: 0; font-size: 20px; font-weight: 400; }
  .kind-head { display: flex; align-items: center; gap: 10px; }
  .kind-head ha-icon { --mdc-icon-size: 22px; color: var(--c); }
  .kind-head h2 { margin: 0; }
  .identity { display: flex; gap: 24px; align-items: flex-start; flex-wrap: wrap; }
  .id-fields { flex: 1; min-width: 260px; display: flex; flex-direction: column; gap: 14px; }
  .field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--secondary-text-color); }
  .field small { opacity: .8; }
  input[type=text], input[type=search] { font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--secondary-background-color); border: 1px solid var(--divider-color); border-radius: 10px; padding: 10px 12px; outline: none; }
  input[type=text]:focus, input[type=search]:focus { border-color: var(--c, var(--primary-color)); }
  .presets { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .preset.active { background: color-mix(in srgb, var(--c) 22%, transparent); color: var(--c); }
  .color-preset { all: unset; cursor: pointer; width: 28px; height: 28px; border-radius: 50%; box-shadow: inset 0 0 0 2px rgba(255,255,255,.08); transition: transform .15s; }
  .color-preset:hover { transform: scale(1.1); }
  .color-preset.active { box-shadow: 0 0 0 2px var(--card-background-color), 0 0 0 4px currentColor; color: var(--primary-text-color); }
  .color-pick { position: relative; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; border: 1px dashed var(--divider-color); cursor: pointer; color: var(--secondary-text-color); }
  .color-pick ha-icon { --mdc-icon-size: 16px; }
  .color-pick input, .swatch-input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; height: 100%; border: 0; padding: 0; }
  .palette { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
  .swatch { all: unset; position: relative; width: 52px; height: 52px; border-radius: 14px; background: var(--s); box-shadow: 0 6px 18px -8px var(--s); cursor: pointer; }
  .swatch-x { all: unset; cursor: pointer; position: absolute; top: -6px; right: -6px; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; background: var(--card-background-color); border: 1px solid var(--divider-color); color: var(--secondary-text-color); opacity: 0; transition: opacity .15s; }
  .swatch:hover .swatch-x { opacity: 1; }
  .swatch-x ha-icon { --mdc-icon-size: 12px; }
  .swatch.add { display: grid; place-items: center; background: transparent; border: 1px dashed var(--divider-color); color: var(--secondary-text-color); box-shadow: none; box-sizing: border-box; }
  .palette-preview { height: 46px; border-radius: 12px; background: var(--grad); background-size: 200% 100%; margin-bottom: 14px; }
  .palette-preview.animated { animation: slide var(--dur, 15s) linear infinite; }
  @keyframes slide { from { background-position: 0% 0; } to { background-position: -200% 0; } }
  .toggle { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; margin: 6px 0 10px; font-size: 14px; }
  .toggle input { margin-top: 3px; accent-color: var(--c, var(--primary-color)); width: 18px; height: 18px; }
  .toggle small { display: block; color: var(--secondary-text-color); font-size: 12px; margin-top: 2px; }
  .pref { margin-top: 10px; }
  .pref-head { display: flex; justify-content: space-between; align-items: baseline; font-size: 14px; }
  .pref-head output { font-variant-numeric: tabular-nums; color: var(--c, var(--primary-color)); font-weight: 500; }
  .pref input[type=range] { width: 100%; accent-color: var(--c, var(--primary-color)); }
  .pref input[type=range][style*="--track"] { -webkit-appearance: none; appearance: none; height: 8px; border-radius: 999px; background: var(--track); }
  .pref input[type=range][style*="--track"]::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.5); }
  .hint { font-size: 12px; color: var(--secondary-text-color); margin-top: 4px; }
  .family { border: 1px solid var(--divider-color); border-radius: 14px; padding: 14px 16px; margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
  .family-head { display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap; }
  .family-head b { font-size: 15px; font-weight: 500; }
  .chip { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .chip.on { background: color-mix(in srgb, var(--c) 20%, transparent); color: var(--c); }
  .fx-list { display: flex; flex-wrap: wrap; gap: 6px; max-height: 210px; overflow-y: auto; padding: 2px; }
  .fx { all: unset; cursor: pointer; font-size: 12px; padding: 5px 11px; border-radius: 999px; background: var(--secondary-background-color); color: var(--secondary-text-color); border: 1px solid transparent; transition: all .15s; }
  .fx:hover { color: var(--primary-text-color); }
  .fx.on { background: color-mix(in srgb, var(--c) 20%, transparent); border-color: var(--c); color: var(--primary-text-color); }
  .fx[hidden] { display: none; }
  .fx.static { cursor: default; }
  .warn { color: var(--avantium-warning, #ffb74d); margin-top: 4px; }
  .orphan { opacity: .75; border-style: dashed; }
  .empty { padding: 16px; text-align: center; color: var(--secondary-text-color); border: 1px dashed var(--divider-color); border-radius: 12px; }
  .actions { display: flex; align-items: center; gap: 10px; position: sticky; bottom: 0; padding: 14px 0; background: linear-gradient(transparent, var(--primary-background-color) 30%); }
  .spacer { flex: 1; }
`;

if (!customElements.get("avantium-tab-themes")) customElements.define("avantium-tab-themes", AvantiumTabThemes);
