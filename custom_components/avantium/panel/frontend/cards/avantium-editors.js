/**
 * Visual editors of the Avantium cards that are not room cards (those have
 * <avantium-card-editor> in avantium-cards.js):
 *
 *   <avantium-plan-card-editor>     custom:avantium-plan-card
 *   <avantium-maison-card-editor>   custom:avantium-maison-card
 *   <avantium-plants-card-editor>   custom:avantium-plants-card
 *
 * Loaded on demand by each card's getConfigElement(). Every option of the card
 * is a field with a one-line explanation; an option left at its default is
 * removed from the YAML, so the card's code stays short.
 */
const V = new URL(import.meta.url).search;
const { EDITOR_STYLES, roomStore } = await import(`./avantium-cards.js${V}`);
const { planState, loadPlan } = await import(`./avantium-plan.js${V}`);
const { plantsStore } = await import(`./avantium-plants.js${V}`);

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------------------------------------------------------------- helpers
const seg = (key, options, value) =>
  `<div class="seg" role="radiogroup">${options.map(([v, label, hint]) => `<button type="button" role="radio" aria-checked="${value === v}" data-seg="${key}" data-v="${v}" class="${value === v ? "on" : ""}" title="${esc(hint || "")}">${esc(label)}</button>`).join("")}</div>`;

const field = (title, control, hint) => `<div class="field">${esc(title)}${control}${hint ? `<small>${hint}</small>` : ""}</div>`;

const text = (key, value, placeholder) => `<input type="text" data-k="${key}" value="${esc(value || "")}" placeholder="${esc(placeholder || "")}">`;

const select = (key, options, value) =>
  `<select data-k="${key}">${options.map(([v, label]) => `<option value="${esc(v)}" ${String(value ?? "") === String(v) ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>`;

/** A switch row. `def` is the card's default: a value equal to it leaves the YAML. */
const toggle = (key, title, hint, checked, { def = true, disabled = false } = {}) =>
  `<label class="sw ${disabled ? "off" : ""}"><span><b>${esc(title)}</b>${hint ? `<small>${hint}</small>` : ""}</span><input type="checkbox" data-t="${key}" data-def="${def}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}></label>`;

const group = (icon, title, body) => `<div class="group"><div class="gtitle"><ha-icon icon="${icon}"></ha-icon>${esc(title)}</div>${body}</div>`;

/** Common plumbing: config in, `config-changed` out, re-render on demand. */
class AvantiumEditor extends HTMLElement {
  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._attach(hass);
    if (first || !this.innerHTML) this._render();
  }

  /** Subscribe to the stores the editor lists from (rooms, floors…). */
  _attach() {}

  _body() {
    return "";
  }

  _render() {
    if (!this._config) return;
    // Keep the focus (and caret) of a text field while typing elsewhere re-renders.
    const active = this.querySelector("input[type=text]:focus");
    const focused = active && { key: active.dataset.k, value: active.value, at: active.selectionStart };
    this.innerHTML = `<style>${EDITOR_STYLES}</style><div class="ae">${this._body()}</div>`;
    this.querySelectorAll("[data-k]").forEach((el) => el.addEventListener("change", () => this._set(el.dataset.k, el.value.trim())));
    this.querySelectorAll("[data-t]").forEach((el) => el.addEventListener("change", () => {
      const def = el.dataset.def === "true";
      this._set(el.dataset.t, el.checked === def ? "" : el.checked, true);
    }));
    this.querySelectorAll("[data-seg]").forEach((el) => el.addEventListener("click", () => this._set(el.dataset.seg, el.dataset.v === this._segDefault(el.dataset.seg) ? "" : el.dataset.v, true)));
    const again = focused && this.querySelector(`input[data-k="${focused.key}"]`);
    if (again) {
      again.value = focused.value;
      again.focus();
      again.setSelectionRange(focused.at, focused.at);
    }
  }

  /** The value of a segmented option that the card uses when the key is absent. */
  _segDefault() {
    return null;
  }

  _set(key, value, rerender = false) {
    const config = { ...this._config };
    if (value === "" || value == null) delete config[key];
    else config[key] = value;
    this._config = config;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
    if (rerender) this._render();
  }
}

// ------------------------------------------------------------------- plan
class AvantiumPlanCardEditor extends AvantiumEditor {
  _attach(hass) {
    this._redraw = () => this._render();
    planState.subs.add(this._redraw);
    loadPlan(hass).catch((err) => { this._error = err.message; this._render(); });
  }

  disconnectedCallback() {
    if (this._redraw) planState.subs.delete(this._redraw);
    this._redraw = null;
  }

  connectedCallback() {
    if (this._hass && !this._redraw) this._attach(this._hass);
  }

  _segDefault(key) {
    return key === "layer" ? "lumieres" : null;
  }

  _body() {
    const c = this._config;
    const veg = c.layer === "vegetaux";
    const floors = planState.data?.plan?.floors || [];
    const known = !c.floor || floors.some((f) => f.id === c.floor || f.name === c.floor);
    const floorOptions = [
      ["", floors.length > 1 ? "Tous, avec des onglets pour changer d'étage" : "Le seul étage dessiné"],
      ...floors.map((f) => [f.id, f.name]),
      ...(known ? [] : [[c.floor, `${c.floor} (introuvable dans le plan)`]]),
    ];
    const floorHint = planState.data
      ? floors.length ? "Fixez un étage pour un tableau par niveau. Sinon, la carte montre des onglets dès qu'il y a plusieurs étages." : "Aucun étage dessiné : le plan se dessine dans le panneau Avantium, onglet Plan."
      : esc(this._error || "Chargement des étages…");
    const admin = !!this._hass?.user?.is_admin;
    return `
      ${field("Titre", text("title", c.title, "Aucun titre"), "Affiché en haut de la carte. Laissez vide pour un plan sans en-tête.")}
      ${field("Étage", select("floor", floorOptions, c.floor || ""), floorHint)}
      ${field("Ce que montre le plan", seg("layer", [["lumieres", "Lumières", "Les pièces s'allument avec leurs lampes"], ["vegetaux", "Végétaux", "Les pots de plantes et l'humidité de leur terre"]], veg ? "vegetaux" : "lumieres"),
        veg ? "Mode Végétaux : le plan passe en sourdine, seuls les pots de plantes ont de la couleur, avec un anneau qui se remplit selon l'humidité de la terre."
          : "Les pièces s'allument avec leur vraie couleur, volets et portes sont des témoins. Un appui sur une pièce ouvre sa carte Avantium.")}
      ${group("mdi:eye-outline", "Affichage", `
        ${toggle("names", "Noms des pièces", veg ? "Le nom de chaque pièce et de chaque plante." : "Le nom de chaque pièce, avec ses pastilles (pile, air, présence).", c.names !== false)}
        ${veg ? "" : toggle("levels", "Niveau de lumière", "Le pourcentage sous le nom d'une pièce allumée.", c.levels !== false)}
        ${veg ? "" : toggle("banner", "Bandeau résumé", "Pièces allumées, occupées, ouvertures et fuites, avec le bouton Tout éteindre.", c.banner !== false)}`)}
      ${veg ? group("mdi:shovel", "Gestion des plantes", toggle("manage", "Gérer les pots depuis ce tableau", `Ajouter une plante, placer ou glisser un pot directement sur cette carte. Réservé aux administrateurs${admin ? "" : " (vous ne l'êtes pas : sans effet pour vous)"} ; les autres voient le plan sans rien pouvoir déplacer.`, !!c.manage, { def: false })) : ""}
      <div class="hint">Le dessin du plan (murs, pièces, fenêtres) se modifie dans le panneau Avantium, onglet Plan : il n'est jamais dans le YAML de la carte.</div>`;
  }
}

// ----------------------------------------------------------------- maison
class AvantiumMaisonCardEditor extends AvantiumEditor {
  _segDefault(key) {
    return key === "mode" ? "detaille" : null;
  }

  _body() {
    const c = this._config;
    const compact = c.mode === "compact";
    return `
      ${field("Présentation", seg("mode", [["detaille", "Détaillée", "Les trois modes et l'état de la maison"], ["compact", "Compacte", "Une pilule ; un appui montre les modes"]], compact ? "compact" : "detaille"),
        compact ? "Une pilule avec le mode actuel et une alerte si une ouverture est restée ouverte. Un appui déplie les modes pour en changer."
          : "Les pastilles Présent, Absent et Vacances, l'état de la maison et les ouvertures restées ouvertes.")}
      ${field("Nom", text("name", c.name, "Maison"), "Le titre de la carte. Par défaut : Maison.")}
      ${toggle("icons", "Pastilles en icônes", "Seul le mode actif garde son nom, les autres ne montrent que leur icône. Pratique sur une colonne étroite.", !!c.icons, { def: false })}
      <div class="hint">Le mode se change aussi par l'entité select.avantium_mode_maison et l'action avantium.set_mode_maison, pour vos automatisations.</div>`;
  }
}

// ----------------------------------------------------------------- plants
class AvantiumPlantsCardEditor extends AvantiumEditor {
  _attach(hass) {
    this._plants = plantsStore(hass);
    this._rooms = roomStore(hass);
    this._unsubs = [this._plants.subscribe(() => this._render()), this._rooms.subscribe(() => this._render())];
    this._plants.attach(hass);
    this._rooms.attach(hass);
  }

  connectedCallback() {
    if (this._hass && !this._unsubs) this._attach(this._hass);
  }

  disconnectedCallback() {
    this._unsubs?.forEach((f) => f());
    this._unsubs = null;
  }

  set hass(hass) {
    super.hass = hass;
    this._plants?.attach(hass);
    this._rooms?.attach(hass);
  }

  _segDefault(key) {
    return key === "mode" ? "detaille" : null;
  }

  _body() {
    const c = this._config;
    const plants = this._plants?.data?.plants || [];
    // Rooms that hold a plant first, then every other room of Avantium.
    const names = new Map();
    for (const p of plants) if (p.area_id) names.set(p.area_id, p.area_name || p.area_id);
    for (const r of this._rooms?.data?.rooms || []) if (!names.has(r.area_id)) names.set(r.area_id, r.name);
    const count = (id) => plants.filter((p) => p.area_id === id).length;
    const areaOptions = [
      ["", `Toute la maison${plants.length ? ` (${plants.length} plante${plants.length > 1 ? "s" : ""})` : ""}`],
      ...[...names].map(([id, name]) => [id, `${name}${count(id) ? ` (${count(id)})` : ""}`]),
      ...(c.area && !names.has(c.area) ? [[c.area, `${c.area} (introuvable)`]] : []),
    ];
    return `
      ${field("Titre", text("title", c.title, "Plantes"), "Affiché en tête de carte, à côté du nombre de plantes qui ont soif.")}
      ${field("Pièce", select("area", areaOptions, c.area || ""), "Une pièce pour n'en montrer que les plantes, ou toute la maison. Dans la maison, chaque plante indique sa pièce.")}
      ${field("Plantes affichées", seg("mode", [["detaille", "Toutes", "Toutes les plantes, celles qui ont soif en premier"], ["compact", "Celles qui ont soif", "Seulement les plantes à arroser"]], c.mode === "compact" ? "compact" : "detaille"),
        c.mode === "compact" ? "Seulement les plantes à arroser (soif ou terre sèche). Quand tout va bien, la carte le dit en une ligne."
          : "Toutes les plantes, triées : terre sèche, soif, trop d'eau, puis celles qui vont bien. Un appui ouvre la fiche de la plante.")}
      <div class="hint">Les plantes s'ajoutent et se règlent dans le panneau Avantium, mode Végétaux (bouton feuille).</div>`;
  }
}

for (const [name, cls] of [
  ["avantium-plan-card-editor", AvantiumPlanCardEditor],
  ["avantium-maison-card-editor", AvantiumMaisonCardEditor],
  ["avantium-plants-card-editor", AvantiumPlantsCardEditor],
]) if (!customElements.get(name)) customElements.define(name, cls);
