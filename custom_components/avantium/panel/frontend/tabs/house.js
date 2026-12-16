/**
 * Général › Modes Maison (administrators): what Absent does, how the house
 * comes back to Présent (and leaves by itself), the Vacances simulation.
 * The mode itself is chosen with the pills at the top of the panel.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, paintRanges, helpText } = await import(`../components/theme.js${V}`);

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const TRIGGER_CLASSES = ["door", "garage_door", "opening", "motion", "occupancy", "presence", "gate", "garage", "lock"];
const YAML = `action: avantium.set_mode_maison
data:
  mode: present   # present, absent ou vacances`;

class AvantiumHouseSettings extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("change", (ev) => this._change(ev));
    this.shadowRoot.addEventListener("click", (ev) => this._click(ev));
    this.shadowRoot.addEventListener("input", (ev) => {
      const el = ev.target;
      if (el.type === "range") el.closest(".srow").querySelector(".val").textContent = `${el.value} ${el.dataset.unit || ""}`;
    });
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      hass.connection.subscribeMessage(() => this._load(), { type: "avantium/module/subscribe", module: "house" }).then((u) => { this._unsub = u; }).catch(() => {});
      this._load();
    }
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
  }

  async _load() {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/get", module: "house" });
      this._error = "";
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._render();
  }

  async _save(changes) {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/update", module: "house", changes: { action: "set_settings", changes } });
      this._error = "";
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._render();
  }

  _change(ev) {
    const el = ev.target;
    if (el.dataset.key && el.type === "checkbox") this._save({ [el.dataset.key]: el.checked });
    else if (el.dataset.key && el.type === "range") this._save({ [el.dataset.key]: Number(el.value) });
    else if (el.id === "add-trigger" && el.value) this._save({ return_triggers: [...this._data.settings.return_triggers, el.value] });
  }

  async _click(ev) {
    const btn = ev.target.closest("[data-remove], [data-copy]");
    if (!btn) return;
    if (btn.dataset.remove) this._save({ return_triggers: this._data.settings.return_triggers.filter((e) => e !== btn.dataset.remove) });
    if (btn.dataset.copy !== undefined) {
      try { await navigator.clipboard.writeText(YAML); btn.textContent = "Copié"; } catch (_e) { btn.textContent = "Sélectionnez le texte"; }
    }
  }

  _candidates() {
    const taken = new Set(this._data.settings.return_triggers);
    return Object.values(this._hass.states)
      .filter((s) => {
        const domain = s.entity_id.split(".")[0];
        if (taken.has(s.entity_id)) return false;
        if (domain === "lock" || domain === "input_boolean" || domain === "event") return true;
        if (domain === "binary_sensor" || domain === "cover") return TRIGGER_CLASSES.includes(s.attributes.device_class);
        return domain === "device_tracker";
      })
      .sort((a, b) => (a.attributes.friendly_name || a.entity_id).localeCompare(b.attributes.friendly_name || b.entity_id, "fr"));
  }

  _toggle(key, title, text) {
    const on = !!this._data.settings[key];
    return `<label class="trow"><span class="tt"><b>${esc(title)}</b><span class="muted">${helpText(text)}</span></span><span class="toggle"><input type="checkbox" data-key="${key}" ${on ? "checked" : ""}></span></label>`;
  }

  _slider(key, title, min, max, unit, disabled = false) {
    const v = this._data.settings[key];
    return `<div class="srow ${disabled ? "dim" : ""}"><div class="sh"><b>${esc(title)}</b><span class="val">${v} ${unit}</span></div><input type="range" min="${min}" max="${max}" value="${v}" data-key="${key}" data-unit="${unit}" ${disabled ? "disabled" : ""}></div>`;
  }

  _render() {
    const d = this._data;
    if (!d) {
      this.shadowRoot.innerHTML = `<style>${cardStyles}</style><div class="card">${this._error ? `<span class="error">${esc(this._error)}</span>` : "Chargement…"}</div>`;
      return;
    }
    const s = d.settings;
    const persons = d.persons?.total || 0;
    const name = (id) => this._hass.states[id]?.attributes.friendly_name || id;
    this.shadowRoot.innerHTML = `<style>${cardStyles}
        .lead { margin: 0 0 14px; color: var(--secondary-text-color); font-size: 13px; }
        .card h2 { display: flex; align-items: center; gap: 10px; }
        .card h2 ha-icon { color: var(--av-accent); --mdc-icon-size: 22px; }
        .trow { display: flex; align-items: flex-start; gap: 16px; padding: 12px 0; cursor: pointer; }
        .trow + .trow, .srow, .block { border-top: 1px solid color-mix(in srgb, var(--primary-text-color) 7%, transparent); }
        .tt { flex: 1; display: flex; flex-direction: column; gap: 3px; min-width: 0; font-size: 14px; }
        .tt .muted { font-size: 12.5px; }
        .toggle input { appearance: none; width: 42px; height: 24px; border-radius: 12px; background: var(--disabled-color, #666); position: relative; cursor: pointer; transition: background .2s; margin: 0; }
        .toggle input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .2s; }
        .toggle input:checked { background: var(--av-accent); }
        .toggle input:checked::after { left: 21px; }
        .srow { padding: 12px 0 4px; }
        .srow.dim { opacity: .45; }
        .sh { display: flex; justify-content: space-between; font-size: 14px; }
        .sh .val { color: var(--av-accent); font-weight: 600; }
        .block { padding: 12px 0; display: flex; flex-direction: column; gap: 8px; font-size: 14px; }
        .chips { display: flex; flex-wrap: wrap; gap: 6px; }
        .chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 6px 0 12px; border-radius: 15px; background: var(--av-soft); font-size: 13px; }
        .chip button { all: unset; cursor: pointer; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; color: var(--secondary-text-color); --mdc-icon-size: 16px; }
        .chip button:hover { background: var(--av-soft2); color: var(--primary-text-color); }
        select { font: inherit; font-size: 13px; color: var(--primary-text-color); background: var(--av-soft); border: none; border-radius: 12px; padding: 8px 10px; max-width: 100%; color-scheme: dark light; }
        select option { background: var(--card-background-color); color: var(--primary-text-color); }
        pre { margin: 0; padding: 10px 12px; border-radius: 12px; background: var(--av-soft); font-size: 12px; white-space: pre-wrap; }
        .note { font-size: 12.5px; color: var(--secondary-text-color); }
      </style>
      <p class="lead">Le mode se choisit avec les pastilles en haut du panneau, la carte « Avantium · Maison », l'entité select.avantium_mode_maison ou une commande physique. Ici, ce que fait chaque mode.</p>
      <div class="card">
        <h2><ha-icon icon="mdi:home-export-outline"></ha-icon>Absent</h2>
        <p class="subtitle">Toutes les lampes gérées s'éteignent et la détection n'allume plus rien. Un bouton, une carte ou le panneau marchent toujours.</p>
        ${this._toggle("covers_close_on_leave", "Fermer les volets en partant", "Tous les volets des pièces gérées se ferment au passage en Absent ou Vacances.")}
        ${this._toggle("covers_close_at_night", "Fermer les volets à la nuit tombée", "Pour les pièces dont les volets ne sont pas déjà automatiques (ou mis en pause à la main). Les volets automatiques suivent leur réglage habituel.")}
        ${this._toggle("alert_openings", "Signaler les ouvertures restées ouvertes", "Notification Home Assistant, et en rouge sur le plan et la carte Maison. Fenêtres, portes et serrures étiquetées dans les pièces.")}
      </div>
      <div class="card">
        <h2><ha-icon icon="mdi:home-import-outline"></ha-icon>Retour et départ</h2>
        <p class="subtitle">On part à la main ; on revient tout seul. Le retour repasse la maison en Présent et chaque pièce redécide comme si quelqu'un venait d'entrer.</p>
        ${this._toggle("return_on_person", "Retour quand une personne rentre", persons ? `${persons} personne${persons > 1 ? "s" : ""} suivie${persons > 1 ? "s" : ""} par Home Assistant (zone Maison, app Compagnon).` : "Aucune personne dans Home Assistant pour l'instant : ce réglage n'a pas d'effet.")}
        <div class="block">
          <b>Capteurs de retour</b>
          <span class="note">Porte d'entrée, détecteur de l'entrée, serrure qui se déverrouille, portail qui s'ouvre : dès qu'un de ces capteurs s'active pendant une absence, la maison repasse en Présent.</span>
          <div class="chips">${s.return_triggers.map((id) => `<span class="chip">${esc(name(id))}<button data-remove="${esc(id)}" aria-label="Retirer ${esc(name(id))}"><ha-icon icon="mdi:close"></ha-icon></button></span>`).join("") || `<span class="note">Aucun pour l'instant.</span>`}</div>
          <select id="add-trigger"><option value="">Ajouter un capteur…</option>${this._candidates().map((st) => `<option value="${esc(st.entity_id)}">${esc(st.attributes.friendly_name || st.entity_id)} · ${esc(st.entity_id)}</option>`).join("")}</select>
        </div>
        ${this._toggle("auto_leave", "Départ automatique quand plus personne n'est là", "Toutes les personnes hors de la zone Maison pendant le délai ci-dessous : la maison passe en Absent. Éteint par défaut : il dépend de la géolocalisation des téléphones.")}
        ${this._slider("leave_delay_min", "Délai avant le départ automatique", 1, 120, "min", !s.auto_leave)}
        <div class="block">
          <b>Dans vos automatisations</b>
          <span class="note">Par exemple pour revenir en Présent quand la serrure connectée s'ouvre ou que le portail s'ouvre, ou partir en Absent depuis un bouton.</span>
          <pre>${esc(YAML)}</pre>
          <div><button class="btn" data-copy>Copier</button></div>
        </div>
      </div>
      <div class="card">
        <h2><ha-icon icon="mdi:island"></ha-icon>Vacances</h2>
        <p class="subtitle">Comme Absent, avec une date de retour : la maison repasse en Présent toute seule ce jour-là.</p>
        ${this._toggle("sim_enabled", "Simuler une présence", "À la nuit tombée, chaque pièce s'allume pendant ses plages « Présence habituelle » (grille Habitudes de la pièce), décalées au hasard chaque jour. Les volets non automatiques s'ouvrent au lever et se ferment au coucher du soleil.")}
        ${this._slider("sim_max_rooms", "Pièces allumées en même temps, au plus", 1, 6, "", !s.sim_enabled)}
        ${this._slider("sim_jitter_min", "Décalage au hasard", 0, 60, "min", !s.sim_enabled)}
      </div>
      ${this._error ? `<div class="error">${esc(this._error)}</div>` : ""}`;
    paintRanges(this.shadowRoot);
  }
}
if (!customElements.get("avantium-house-settings")) customElements.define("avantium-house-settings", AvantiumHouseSettings);
