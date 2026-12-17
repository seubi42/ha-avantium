/**
 * "Ambiances" tab (admin, module "themes"): the global list of animated ambiances.
 *
 *  list    one card per theme · order · new theme · restore defaults
 *  editor  identity (name, icon, colour)
 *          lampes couleur  palette + gentle animation
 *          lampes blanches fixed white or off
 *          lampes à effets one rule per detected model: native effects in
 *                          random rotation every N minutes
 *          rubans WLED     native WLED scenes (effect + palette + speed +
 *                          intensity) in random rotation
 *
 * A theme is configured once and every room applies it with the lamps it
 * has. The server validates and stores; this file only edits a draft.
 */
const V = new URL(import.meta.url).search;
const { cardStyles, kelvinToHex, kelvinGradient, paintRanges, emptyState, morph } = await import(`../components/theme.js${V}`);

const MODULE = "themes";

const { esc } = await import(`../components/shared.js${V}`);
/** Effect names compared loosely: some lists contain odd spaces. */
const norm = (t) => String(t).replace(/Â /g, " ").replace(/ /g, " ").normalize("NFKC").split(/\s+/).filter(Boolean).join(" ").toLowerCase();
const clean = (t) => String(t).replace(/Â /g, " ").replace(/ /g, " ").replace(/\s+/g, " ").trim();

const COLOR_PRESETS = ["#7c4dff", "#ff7a1a", "#1e88e5", "#e91e63", "#43a047", "#fdd835", "#00acc1", "#8d6e63"];
// Quick picks, by mood; any other Material Design icon via Home Assistant's picker.
const ICON_PRESETS = [
  "mdi:rocket-launch-outline", "mdi:weather-night", "mdi:moon-waning-crescent", "mdi:star-four-points-outline", "mdi:weather-sunset", "mdi:white-balance-sunny",
  "mdi:fireplace", "mdi:candle", "mdi:campfire", "mdi:coffee-outline", "mdi:glass-wine", "mdi:silverware-fork-knife",
  "mdi:waves", "mdi:beach", "mdi:palm-tree", "mdi:forest", "mdi:pine-tree", "mdi:leaf",
  "mdi:flower-tulip-outline", "mdi:heart-outline", "mdi:spa-outline", "mdi:meditation", "mdi:book-open-variant", "mdi:sleep",
  "mdi:party-popper", "mdi:music-note", "mdi:speaker-wireless", "mdi:movie-open-outline", "mdi:gamepad-variant-outline", "mdi:television-classic",
  "mdi:snowflake", "mdi:gift-outline", "mdi:pumpkin", "mdi:city-variant-outline", "mdi:aurora", "mdi:lightning-bolt-outline",
];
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
    this.shadowRoot.addEventListener("value-changed", (ev) => this._onIconPicked(ev));
    this.shadowRoot.addEventListener("pointerdown", (ev) => this._dragStart(ev));
    this.shadowRoot.addEventListener("keydown", (ev) => {
      const grip = ev.target.closest?.(".grip");
      if (!grip || this._busy || !["ArrowUp", "ArrowDown"].includes(ev.key)) return;
      ev.preventDefault();
      const ids = this._data.themes.map((t) => t.id);
      const from = ids.indexOf(grip.dataset.id);
      const to = from + (ev.key === "ArrowDown" ? 1 : -1);
      if (to >= 0 && to < ids.length) this._moveSteps(grip.dataset.id, from, to, true);
    });
  }

  /** Drag a theme by its grip; dropped, it moves step by step on the server. */
  _dragStart(ev) {
    const grip = ev.target.closest?.(".grip");
    if (!grip || this._busy) return;
    const row = grip.closest(".trow");
    const list = row.parentElement;
    ev.preventDefault();
    row.classList.add("dragging");
    this._dragging = true;
    const move = (e) => {
      const rows = [...list.querySelectorAll(".trow[data-id]")].filter((x) => x !== row);
      const after = rows.find((x) => { const b = x.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
      if (after) list.insertBefore(row, after); else list.insertBefore(row, list.querySelector(".trow.new"));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      row.classList.remove("dragging");
      this._dragging = false;
      // Two lists (proposed / not proposed): the list's slots in the full order keep their place.
      const all = this._data.themes.map((t) => t.id);
      const mine = [...list.querySelectorAll(".trow[data-id]")].map((x) => x.dataset.id);
      const slots = new Set(mine);
      let k = 0;
      const order = all.map((id) => (slots.has(id) ? mine[k++] : id));
      const from = all.indexOf(row.dataset.id);
      const to = order.indexOf(row.dataset.id);
      if (from !== to) this._moveSteps(row.dataset.id, from, to);
      else this._render();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  async _moveSteps(id, from, to, keepFocus = false) {
    this._busy = true;
    this._render();
    try {
      for (let i = 0; i < Math.abs(to - from); i++) {
        this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes: { action: "move_theme", id, down: to > from } });
      }
      this._error = null;
      this._flash = "Ordre enregistré";
    } catch (err) {
      this._error = err.message || String(err);
      this._flash = "";
      await this._load();
    }
    this._busy = false;
    this._render();
    if (keepFocus) this.shadowRoot.querySelector(`.grip[data-id="${CSS.escape(id)}"]`)?.focus();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._load();
  }

  async _loadRooms() {
    if (this._rooms || this._roomsLoading) return;
    this._roomsLoading = true;
    try {
      const data = await this._hass.callWS({ type: "avantium/module/get", module: "rooms" });
      this._rooms = (data.rooms || []).filter((r) => r.managed).map((r) => ({ area_id: r.area_id, name: r.name }));
    } catch (_err) {
      this._rooms = [];
    }
    this._roomsLoading = false;
    if (this._draft) this._render();
  }

  /** « Essayer » : the draft shown in one room until switched off, 2 minutes at most, not saved. */
  _tryControls(d) {
    this._loadRooms();
    const rooms = this._rooms || [];
    if (!rooms.length) return "";
    if (!rooms.some((r) => r.area_id === this._tryRoom)) this._tryRoom = rooms[0].area_id;
    const on = !!this._trying;
    return `<span class="try" title="Montre cette ambiance (même non enregistrée) dans la pièce. Décochez pour revenir tout de suite à l'éclairage de la pièce ; si vous oubliez, l'essai s'arrête seul au bout de 2 minutes.">
        <select class="try-room" aria-label="Pièce où essayer" ${on ? "disabled" : ""}>${rooms.map((r) => `<option value="${esc(r.area_id)}" ${r.area_id === this._tryRoom ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select>
        <span class="try-label">Essayer</span>
        <button class="switch ${on ? "on" : ""}" data-do="try" role="switch" aria-checked="${on}" aria-label="Essayer cette ambiance dans la pièce" ${on || d.name?.trim() ? "" : "disabled"}><i></i></button>
      </span>`;
  }

  /** Stop a running trial (switch off, editor closed); the room's light comes back. */
  _stopTrial(render = true) {
    const trying = this._trying;
    if (!trying) return;
    clearTimeout(trying.timer);
    this._trying = null;
    this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes: { action: "end_trial", area_id: trying.area } })
      .catch((err) => { this._error = err.message || String(err); this._render(); });
    if (render) this._render();
  }

  disconnectedCallback() {
    this._stopTrial(false);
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
        this._draft.wled ??= { scenes: [], rotate_min: 10 };
        this._filters = {};
        this._confirmDelete = false;
        this._flash = "";
        this._render();
        this.scrollIntoView?.({ block: "start" });
        break;
      case "new":
        this._draft = { enabled: true, name: "", icon: "mdi:palette-outline", color: "#e91e63", rgb: { colors: ["#e91e63", "#9c27b0"], animate: true, period_s: 90 }, white: { kelvin: 2700, off: false }, models: [], wled: { scenes: [], rotate_min: 10 } };
        this._filters = {};
        this._confirmDelete = false;
        this._flash = "";
        this._render();
        break;
      case "cancel":
        this._stopTrial(false);
        this._draft = null;
        this._render();
        break;
      case "try": {
        if (this._trying) { this._flash = "Essai arrêté : retour à l'éclairage de la pièce"; this._stopTrial(); break; }
        const area = this.shadowRoot.querySelector("select.try-room")?.value || this._tryRoom;
        if (!area) break;
        this._tryRoom = area;
        const room = (this._rooms || []).find((r) => r.area_id === area);
        this._act({ action: "try_theme", area_id: area, theme: d }, `Essai dans ${room ? room.name : "la pièce"} : décochez « Essayer » pour arrêter (2 min au plus)`, () => {
          // The room ends the trial by itself after 2 minutes: the switch follows.
          const timer = setTimeout(() => { if (this._trying?.timer === timer) { this._trying = null; this._flash = ""; this._render(); } }, 120000);
          this._trying = { area, timer };
        });
        break;
      }
      case "save":
        this._stopTrial(false);
        this._act({ action: "save_theme", theme: d }, "Ambiance enregistrée", () => { this._draft = null; });
        break;
      case "delete":
        if (!this._confirmDelete) { this._confirmDelete = true; this._render(); break; }
        this._stopTrial(false);
        this._act({ action: "delete_theme", id: d.id }, "Ambiance supprimée", () => { this._draft = null; });
        break;
      case "move":
        this._act({ action: "move_theme", id, down: el.dataset.down === "1" });
        break;
      case "enable": {
        const t = this._data.themes.find((x) => x.id === id);
        const enable = t?.enabled === false;
        this._act({ action: "enable_theme", id, enabled: enable }, enable ? `${t.name} proposée dans les pièces` : `${t.name} retirée des pièces`);
        break;
      }
      case "enable-all":
        this._act({ action: "enable_all", enabled: el.dataset.value === "1" }, el.dataset.value === "1" ? "Toutes les ambiances sont proposées" : "Ambiances retirées des pièces");
        break;
      case "restore":
        this._act({ action: "restore_defaults" }, "Ambiances fournies rétablies");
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
      case "wled-add": {
        const fx = this._data.wled?.effects || [];
        d.wled.scenes.push({ effect: fx.includes("Colorwaves") ? "Colorwaves" : fx[1] || fx[0] || "Colorwaves", palette: "Default", speed: 128, intensity: 128 });
        this._render();
        break;
      }
      case "wled-remove":
        d.wled.scenes.splice(Number(index), 1);
        this._render();
        break;
      case "clear-model":
        d.models = d.models.filter((r) => r.model !== model);
        this._render();
        break;
      default:
    }
  }

  /** Home Assistant's icon picker (search + preview) is loaded on demand by HA: ask for it once. */
  async _loadIconPicker() {
    if (this._pickerAsked || customElements.get("ha-icon-picker")) return;
    this._pickerAsked = true;
    try {
      const helpers = await window.loadCardHelpers?.();
      const card = await helpers?.createCardElement({ type: "button", entity: "sun.sun" });
      await card?.constructor?.getConfigElement?.();
      await Promise.race([customElements.whenDefined("ha-icon-picker"), new Promise((r) => setTimeout(r, 4000))]);
    } catch (err) {
      return; // the text field stays
    }
    if (customElements.get("ha-icon-picker") && this._draft) this._render();
  }

  _onIconPicked(ev) {
    if (!this._draft || !ev.target.matches?.("ha-icon-picker")) return;
    const icon = String(ev.detail?.value || "").trim();
    if (!icon) return;
    this._draft.icon = icon;
    this.shadowRoot.querySelector(".id-preview ha-icon")?.setAttribute("icon", icon);
    this.shadowRoot.querySelectorAll(".preset[data-do=icon-preset]").forEach((b) => b.classList.toggle("active", b.dataset.icon === icon));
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
    else if (f === "wled-effect" || f === "wled-palette") { d.wled.scenes[Number(el.dataset.index)][f.slice(5)] = el.value.trim(); }
    else if (f === "wled-speed" || f === "wled-intensity") { d.wled.scenes[Number(el.dataset.index)][f.slice(5)] = Number(el.value); el.closest(".mini").querySelector("output").textContent = el.value; }
    else if (f === "wled-rotate") { d.wled.rotate_min = Number(el.value); el.closest(".pref").querySelector("output").textContent = `${el.value} min`; }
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
    if (el.matches("select.try-room")) { this._tryRoom = el.value; return; }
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
    if (this._dragging) return;
    const body = !this._data ? (this._error ? emptyState("mdi:alert-circle-outline", "Impossible de charger les ambiances", this._error) : `<div class="theme-list">${[1, 2, 3].map(() => `<div class="trow sk-row"><span class="sk" style="width:40px;height:40px;border-radius:50%"></span><span class="sk" style="height:12px;flex:1;max-width:240px"></span></div>`).join("")}</div>`) : this._draft ? this._renderEditor() : this._renderList();
    morph(this.shadowRoot, `<style>${cardStyles}${STYLES}</style>
      <div class="${this._busy ? "busy" : ""}">${body}</div>
      <div class="toast ${this._error && this._data ? "error-toast" : ""} ${(this._error && this._data) || this._flash ? "show" : ""}">${esc((this._data && this._error) || this._flash || "")}</div>`);
    if (this._draft) {
      this._paintPreview();
      const picker = this.shadowRoot.querySelector("ha-icon-picker");
      if (picker) {
        picker.hass = this._hass;
        if (picker.value !== this._draft.icon) picker.value = this._draft.icon;
      } else this._loadIconPicker();
    }
    paintRanges(this.shadowRoot);
    if ((this._flash || this._error) && !this._busy) {
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => { this._flash = ""; if (this._data) this._error = null; this.shadowRoot.querySelector(".toast")?.classList.remove("show"); }, this._error ? 5000 : 2500);
    }
  }

  _summary(t) {
    const parts = [];
    parts.push(`${t.rgb.colors.length} couleur${t.rgb.colors.length > 1 ? "s" : ""}${t.rgb.animate ? `, fondu toutes les ${fmtPeriod(t.rgb.period_s)}` : ", fixes"}`);
    parts.push(t.white.off ? "blancs éteints" : `blancs à ${t.white.kelvin} K`);
    if (t.models.length) parts.push(`${t.models.length} modèle${t.models.length > 1 ? "s" : ""} à effets`);
    if (t.wled?.scenes.length) parts.push(`${t.wled.scenes.length} scène${t.wled.scenes.length > 1 ? "s" : ""} WLED`);
    return parts.join(" · ");
  }

  /** Plain words for the list: colours, pace, whites. */
  _plain(t) {
    const n = t.rgb.colors.length;
    const pace = !t.rgb.animate ? "couleurs fixes" : t.rgb.period_s <= 45 ? "fondu rapide" : t.rgb.period_s <= 150 ? "fondu doux" : "fondu lent";
    const parts = [`${n} couleur${n > 1 ? "s" : ""} · ${pace}`, t.white.off ? "blancs éteints" : t.white.kelvin <= 3000 ? "blancs chauds" : "blancs neutres"];
    if (t.models.length) parts.push(`scènes sur ${t.models.length} modèle${t.models.length > 1 ? "s" : ""}`);
    if (t.wled?.scenes.length && this._data.wled?.lamps.length) parts.push("WLED");
    return parts.join(" · ");
  }

  _row(t) {
    const off = t.enabled === false;
    return `<div class="trow ${off ? "off" : ""}" data-id="${esc(t.id)}" style="--c:${esc(t.color)};--grad:linear-gradient(90deg, ${t.rgb.colors.map(esc).join(", ")}${t.rgb.colors.length === 1 ? `, ${esc(t.rgb.colors[0])}` : ""})">
      <button class="grip" data-id="${esc(t.id)}" title="Glisser pour changer l'ordre" aria-label="Déplacer ${esc(t.name)} (flèches haut et bas)"><ha-icon icon="mdi:drag-vertical"></ha-icon></button>
      <button class="trow-main" data-do="edit" data-id="${esc(t.id)}" title="${esc(this._summary(t))}">
        <span class="theme-icon"><ha-icon icon="${esc(t.icon)}"></ha-icon></span>
        <span class="trow-text"><b>${esc(t.name)}</b><small>${esc(this._plain(t))}</small></span>
        <span class="trow-pal"></span>
      </button>
      <button class="switch ${off ? "" : "on"}" data-do="enable" data-id="${esc(t.id)}" role="switch" aria-checked="${!off}" title="${off ? "Proposer cette ambiance dans les pièces" : "Ne plus proposer cette ambiance"}" aria-label="${esc(t.name)} : proposée dans les pièces"><i></i></button>
    </div>`;
  }

  _renderList() {
    const { themes, families } = this._data;
    const on = themes.filter((t) => t.enabled !== false);
    const off = themes.filter((t) => t.enabled === false);
    return `
      <div class="card intro">
        <div class="intro-head"><ha-icon icon="mdi:palette-swatch-variant"></ha-icon><div><h2>Ambiances</h2>
        <p class="subtitle">Une ambiance se règle une seule fois ici, puis chaque pièce peut la choisir dans son Pilotage. Elle dit quoi faire de chaque type de lampe : les lampes à effets jouent leurs scènes natives en rotation, les lampes couleur prennent une palette qui évolue doucement, les lampes blanches restent chaudes ou s'éteignent.</p></div></div>
        <div class="detected"><ha-icon icon="mdi:creation-outline"></ha-icon>${families.length
          ? `Lampes à effets dans Home Assistant : ${families.map((f) => `<b>${esc(f.model)}</b> (${f.lamps.length}${f.managed ? "" : ", hors pièce gérée"})`).join(", ")}`
          : "Aucune lampe à effets dans Home Assistant : les ambiances utiliseront les palettes de couleur."}</div>
        ${this._data.wled?.lamps.length ? `<div class="detected"><ha-icon icon="mdi:led-strip-variant"></ha-icon>Rubans WLED : ${this._data.wled.lamps.map((l) => `<b>${esc(l.name)}</b>${l.managed ? "" : " (hors pièce gérée)"}`).join(", ")}</div>` : ""}
      </div>
      <div class="list-head">
        <div><b>Proposées dans les pièces</b> <span class="count">${on.length}</span>
        <div class="small muted">L'interrupteur retire une ambiance des pièces sans la supprimer. Glissez la poignée pour l'ordre (ou flèches haut et bas).</div></div>
        <div class="bulk">${off.length ? `<button class="btn ghost" data-do="enable-all" data-value="1">Tout proposer</button>` : ""}${on.length ? `<button class="btn ghost" data-do="enable-all" data-value="0">Tout retirer</button>` : ""}</div>
      </div>
      <div class="theme-list">
        ${on.map((t) => this._row(t)).join("") || `<div class="empty small">Aucune ambiance proposée : les pièces n'ont que Naturel et Blanc.</div>`}
        <button class="trow new" data-do="new"><span class="theme-icon"><ha-icon icon="mdi:plus"></ha-icon></span><span class="trow-text"><b>Nouvelle ambiance</b><small>Nom, couleur, palette et scènes</small></span></button>
      </div>
      ${off.length ? `<div class="list-head off-head"><div><b>Non proposées</b> <span class="count">${off.length}</span><div class="small muted">Gardées avec leurs réglages, prêtes à revenir d'un geste.</div></div></div>
      <div class="theme-list">${off.map((t) => this._row(t)).join("")}</div>` : ""}
      <div class="foot"><button class="btn ghost" data-do="restore"><ha-icon icon="mdi:restore"></ha-icon>Restaurer les ambiances fournies</button><span class="small muted">Rajoute les ${this._data.defaults.length} ambiances fournies avec Avantium qui manquent, sans toucher aux vôtres.</span></div>`;
  }

  _renderEditor() {
    const d = this._draft;
    const families = this._data.families;
    const known = new Set(families.map((f) => f.model));
    const orphan = d.models.filter((r) => !known.has(r.model));
    return `<div class="editor" style="--c:${esc(d.color)}">
      <div class="editor-bar"><button class="btn ghost" data-do="cancel"><ha-icon icon="mdi:arrow-left"></ha-icon>Ambiances</button><h2>${d.id ? `Modifier « ${esc(d.name)} »` : "Nouvelle ambiance"}</h2></div>

      <div class="card">
        <div class="kind-head"><ha-icon icon="mdi:card-account-details-outline"></ha-icon><h2>Identité</h2></div>
        <p class="subtitle">Ce que voient les utilisateurs dans le Pilotage des pièces.</p>
        <div class="identity">
          <div class="id-preview"><span class="theme-icon big"><ha-icon icon="${esc(d.icon)}"></ha-icon></span></div>
          <div class="id-fields">
            <label class="field"><span>Nom</span><input type="text" maxlength="40" data-field="name" value="${esc(d.name)}" placeholder="Ex. Forêt, Cinéma, Noël…"></label>
            ${customElements.get("ha-icon-picker")
              ? `<div class="field"><span>Icône <small>(cherchez en anglais : forest, fire, star…)</small></span><ha-icon-picker data-key="icon-picker" data-field="icon-picker"></ha-icon-picker></div>`
              : `<label class="field"><span>Icône <small>(nom Material Design, ex. mdi:forest)</small></span><input type="text" data-field="icon" value="${esc(d.icon)}"></label>`}
            <div class="presets">${ICON_PRESETS.map((i) => `<button class="icon-btn preset ${i === d.icon ? "active" : ""}" data-do="icon-preset" data-icon="${i}" title="${i}"><ha-icon icon="${i}"></ha-icon></button>`).join("")}</div>
            <div class="field"><span>Couleur de l'ambiance</span><div class="presets">${COLOR_PRESETS.map((c) => `<button class="color-preset ${c === d.color ? "active" : ""}" data-do="color-preset" data-color="${c}" style="background:${c}"></button>`).join("")}<label class="color-pick" title="Autre couleur"><input type="color" data-field="color" value="${esc(d.color)}"><ha-icon icon="mdi:eyedropper-variant"></ha-icon></label></div></div>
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
        <label class="toggle"><input type="checkbox" data-field="white-off" ${d.white.off ? "checked" : ""}><span>Les éteindre pendant cette ambiance<small>Utile quand le blanc casserait l'ambiance (Spatial, Océan…).</small></span></label>
        ${d.white.off ? "" : `<div class="pref"><div class="pref-head"><label>Température</label><output>${d.white.kelvin} K</output></div>
          <input type="range" min="1500" max="6500" step="100" value="${d.white.kelvin}" data-field="kelvin" style="--track:${kelvinGradient(1500, 6500)}">
          <div class="hint">Un blanc chaud (2000 à 2700 K) accompagne bien la plupart des ambiances.</div></div>`}
      </div>

      <div class="card">
        <div class="kind-head"><ha-icon icon="mdi:creation-outline"></ha-icon><h2>Lampes à effets</h2></div>
        <p class="subtitle">Pour les lampes qui ont leurs propres scènes (Govee…). Choisissez les scènes de l'ambiance : Avantium en tire une au hasard, puis en change à l'intervalle choisi. Sans scène choisie, la lampe suit la palette couleur.</p>
        ${families.length ? families.map((f) => this._family(f)).join("") : `<div class="empty small">Aucune lampe à effets détectée dans les pièces gérées.</div>`}
        ${orphan.map((r) => `<div class="family orphan"><div class="family-head"><b>${esc(r.model)}</b><span class="chip">Modèle absent de Home Assistant</span><button class="btn ghost small-btn" data-do="clear-model" data-model="${esc(r.model)}">Retirer la règle</button></div>
          <div class="fx-list">${r.effects.map((e) => `<button class="fx on" data-do="effect" data-model="${esc(r.model)}" data-effect="${esc(e)}" title="Retirer">${esc(e)}</button>`).join("")}</div>
          ${r.effects.length > 1 ? `<div class="pref"><div class="pref-head"><label>Changer de scène toutes les</label><output>${r.rotate_min} min</output></div><input type="range" min="1" max="120" step="1" value="${r.rotate_min}" data-field="rotate" data-model="${esc(r.model)}"></div>` : ""}
          <p class="small muted">Aucune lampe de ce modèle dans Home Assistant pour l'instant : la règle est conservée pour le jour où il sera installé.</p></div>`).join("")}
      </div>

      ${this._wledCard()}

      <div class="actions">
        ${d.id ? `<button class="btn danger" data-do="delete">${this._confirmDelete ? "Confirmer la suppression" : `<ha-icon icon="mdi:delete-outline"></ha-icon>Supprimer`}</button>` : ""}
        <span class="spacer"></span>
        ${this._tryControls(d)}
        <button class="btn ghost" data-do="cancel">Annuler</button>
        <button class="btn primary" data-do="save" ${d.name?.trim() ? "" : "disabled"}><ha-icon icon="mdi:content-save-outline"></ha-icon>Enregistrer</button>
      </div>
    </div>`;
  }

  /** WLED strips: native scenes (effect + palette + speed + intensity). */
  _wledCard() {
    const d = this._draft;
    const w = this._data.wled || { lamps: [], effects: [], palettes: [] };
    const fx = new Set(w.effects.map(norm));
    const pal = new Set(w.palettes.map(norm));
    const where = (l) => (l.managed ? esc(l.room) : l.room ? `${esc(l.room)} (pièce non gérée)` : "sans pièce");
    const scene = (s, i) => `<div class="wscene">
        <div class="wscene-top">
          <label class="field"><span>Effet${w.effects.length && !fx.has(norm(s.effect)) ? ` <b class="warn">absent de vos WLED</b>` : ""}</span><input type="text" list="wled-fx" data-field="wled-effect" data-index="${i}" value="${esc(s.effect)}"></label>
          <label class="field"><span>Palette${w.palettes.length && s.palette && !pal.has(norm(s.palette)) ? ` <b class="warn">inconnue</b>` : ""}</span><input type="text" list="wled-pal" data-field="wled-palette" data-index="${i}" value="${esc(s.palette || "")}" placeholder="Inchangée"></label>
          <button class="icon-btn" data-do="wled-remove" data-index="${i}" title="Retirer cette scène"><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="wscene-sliders">
          <div class="mini"><div class="pref-head"><label>Vitesse</label><output>${s.speed ?? 128}</output></div><input type="range" min="0" max="255" value="${s.speed ?? 128}" data-field="wled-speed" data-index="${i}"></div>
          <div class="mini"><div class="pref-head"><label>Intensité</label><output>${s.intensity ?? 128}</output></div><input type="range" min="0" max="255" value="${s.intensity ?? 128}" data-field="wled-intensity" data-index="${i}"></div>
        </div>
      </div>`;
    return `<div class="card">
        <div class="kind-head"><ha-icon icon="mdi:led-strip-variant"></ha-icon><h2>Rubans WLED</h2></div>
        <p class="subtitle">Les rubans pilotés par l'intégration WLED jouent des scènes natives : un effet, une palette WLED, une vitesse et une intensité. Avantium en tire une au hasard et en change à l'intervalle choisi. Les effets qui utilisent une seule couleur (Respiration, Bougie, Uni…) prennent la palette couleur de l'ambiance. Sans scène, le ruban suit la palette couleur.</p>
        ${w.lamps.length ? `<div class="small muted">${w.lamps.map((l) => `${esc(l.name)} · ${where(l)}`).join(" / ")}</div>` : `<div class="small muted">Aucun ruban WLED dans Home Assistant pour l'instant : les scènes sont prêtes pour le jour où il sera installé.</div>`}
        <datalist id="wled-fx">${w.effects.map((e) => `<option value="${esc(e)}">`).join("")}</datalist>
        <datalist id="wled-pal">${w.palettes.map((p) => `<option value="${esc(p)}">`).join("")}</datalist>
        ${d.wled.scenes.map(scene).join("")}
        ${d.wled.scenes.length < 12 ? `<button class="btn ghost" data-do="wled-add"><ha-icon icon="mdi:plus"></ha-icon>Ajouter une scène WLED</button>` : ""}
        ${d.wled.scenes.length > 1 ? `<div class="pref"><div class="pref-head"><label>Changer de scène toutes les</label><output>${d.wled.rotate_min} min</output></div>
          <input type="range" min="1" max="120" step="1" value="${d.wled.rotate_min}" data-field="wled-rotate">
          <div class="hint">Au hasard parmi les scènes, jamais deux fois de suite le même effet.</div></div>` : ""}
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
        ${f.managed ? "" : `<div class="small warn">Pas encore dans une pièce gérée : l'ambiance est prête, il s'appliquera dès que la lampe sera dans une pièce Avantium.</div>`}</div>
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
  .small { font-size: 12px; }
  .intro-head { display: flex; gap: 16px; align-items: flex-start; }
  .intro-head > ha-icon { --mdc-icon-size: 32px; color: var(--avantium-simulation, #ce93d8); margin-top: 2px; }
  .detected { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--secondary-text-color); padding: 10px 14px; border-radius: 14px; background: var(--av-soft); }
  .detected ha-icon { --mdc-icon-size: 18px; color: var(--avantium-simulation, #ce93d8); }
  .detected b { color: var(--primary-text-color); font-weight: 500; }
  .list-head { margin: 4px 4px 10px; display: flex; align-items: flex-end; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; }
  .list-head b { font-size: 15px; font-weight: 600; }
  .list-head .small { margin-top: 2px; }
  .off-head { margin-top: 28px; }
  .count { display: inline-grid; place-items: center; min-width: 22px; height: 20px; padding: 0 6px; margin-left: 4px; border-radius: 10px; font-size: 12px; font-weight: 600; background: var(--av-soft); color: var(--secondary-text-color); box-sizing: border-box; }
  .bulk { display: flex; gap: 4px; flex-wrap: wrap; }
  .trow.off { background: color-mix(in srgb, var(--card-background-color) 55%, transparent); }
  .trow.off .theme-icon, .trow.off .trow-text, .trow.off .trow-pal { opacity: .5; filter: saturate(.4); }
  .switch { all: unset; cursor: pointer; flex: none; position: relative; width: 46px; height: 28px; border-radius: 14px; background: var(--av-soft2); transition: background .2s; margin: 0 6px 0 4px; }
  .switch i { position: absolute; top: 4px; left: 4px; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.4); transition: left .2s; }
  .switch.on { background: var(--c, var(--av-accent)); }
  .switch.on i { left: 22px; }
  .switch:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 2px; }
  .theme-list { display: flex; flex-direction: column; gap: 8px; }
  .trow { display: flex; align-items: center; gap: 4px; min-height: 64px; padding: 6px 8px 6px 4px; border-radius: 22px; user-select: none;
    background: linear-gradient(120deg, color-mix(in srgb, var(--c) 16%, transparent), transparent 55%), var(--card-background-color); transition: background .2s; }
  .trow.dragging { opacity: .9; box-shadow: 0 10px 28px rgba(0,0,0,.5); transform: scale(1.01); }
  .grip { all: unset; cursor: grab; touch-action: none; display: grid; place-items: center; width: 32px; height: 44px; border-radius: 10px; color: var(--secondary-text-color); }
  .grip:focus-visible, .trow-main:focus-visible, .trow.new:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 2px; }
  .trow.dragging .grip { cursor: grabbing; }
  .trow-main { all: unset; cursor: pointer; flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 4px 6px; border-radius: 16px; }
  .trow-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .trow-text b { font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .trow-text small { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .trow-pal { flex: none; width: 64px; height: 10px; border-radius: 5px; background: var(--grad); }
  .trow .chev { color: var(--secondary-text-color); flex: none; }
  @media (max-width: 480px) { .trow-pal { display: none; } .trow-text small { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; } }
  .trow.new { all: unset; cursor: pointer; display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 6px 14px 6px 44px; border-radius: 22px; background: color-mix(in srgb, var(--card-background-color) 55%, transparent); color: var(--secondary-text-color); }
  .trow.new:hover { background: var(--card-background-color); color: var(--primary-text-color); }
  .trow.new .theme-icon { --c: var(--av-accent); }
  .sk-row { gap: 14px; padding-left: 14px; }
  .theme-icon { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--c) 22%, transparent); color: var(--c); }
  .theme-icon.big { width: 84px; height: 84px; border-radius: 50%; box-shadow: 0 0 40px -10px var(--c); }
  .theme-icon.big ha-icon { --mdc-icon-size: 44px; }
  .order { display: flex; gap: 2px; }
  .icon-btn { all: unset; cursor: pointer; width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; color: var(--secondary-text-color); }
  .icon-btn:hover { background: var(--av-soft); color: var(--primary-text-color); }
  .icon-btn[disabled] { opacity: .3; cursor: default; background: none; }
  .icon-btn ha-icon { --mdc-icon-size: 20px; }
  .foot { display: flex; align-items: center; gap: 12px; margin-top: 20px; flex-wrap: wrap; }
  .btn.wide { width: 100%; }
  .small-btn { height: 30px; padding: 0 12px; font-size: 12px; }
  .editor-bar { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; }
  .editor-bar h2 { margin: 0; font-size: 20px; font-weight: 400; }
  .kind-head { display: flex; align-items: center; gap: 10px; }
  .kind-head > ha-icon { flex: none; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--c) 18%, transparent); --mdc-icon-size: 18px; color: var(--c); }
  .kind-head h2 { margin: 0; }
  .identity { display: flex; gap: 24px; align-items: flex-start; flex-wrap: wrap; }
  .id-fields { flex: 1; min-width: 260px; display: flex; flex-direction: column; gap: 14px; }
  .field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; color: var(--secondary-text-color); }
  .field small { opacity: .8; }
  input[type=text], input[type=search] { font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--av-soft); border: none; border-radius: 12px; padding: 10px 12px; outline: none; }
  input[type=text]:focus, input[type=search]:focus { box-shadow: inset 0 0 0 2px var(--c, var(--av-accent)); }
  .presets { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .preset.active { background: color-mix(in srgb, var(--c) 22%, transparent); color: var(--c); }
  .color-preset { all: unset; cursor: pointer; width: 28px; height: 28px; border-radius: 50%; box-shadow: inset 0 0 0 2px rgba(255,255,255,.08); transition: transform .15s; }
  .color-preset:hover { transform: scale(1.1); }
  .color-preset.active { box-shadow: 0 0 0 2px var(--card-background-color), 0 0 0 4px currentColor; color: var(--primary-text-color); }
  .color-pick { position: relative; width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft); cursor: pointer; color: var(--secondary-text-color); }
  .color-pick ha-icon { --mdc-icon-size: 16px; }
  .color-pick input, .swatch-input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; height: 100%; border: 0; padding: 0; }
  .palette { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
  .swatch { all: unset; position: relative; width: 52px; height: 52px; border-radius: 14px; background: var(--s); box-shadow: 0 6px 18px -8px var(--s); cursor: pointer; }
  .swatch-x { all: unset; cursor: pointer; position: absolute; top: -6px; right: -6px; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; background: var(--av-soft2); color: var(--primary-text-color); opacity: 0; transition: opacity .15s; }
  .swatch:hover .swatch-x { opacity: 1; }
  .swatch-x ha-icon { --mdc-icon-size: 12px; }
  .swatch.add { display: grid; place-items: center; background: var(--av-soft); color: var(--secondary-text-color); box-shadow: none; box-sizing: border-box; }
  .palette-preview { height: 46px; border-radius: 12px; background: var(--grad); background-size: 200% 100%; margin-bottom: 14px; }
  .palette-preview.animated { animation: slide var(--dur, 15s) linear infinite; }
  @keyframes slide { from { background-position: 0% 0; } to { background-position: -200% 0; } }
  .toggle { display: flex; gap: 12px; align-items: flex-start; cursor: pointer; margin: 6px 0 10px; font-size: 14px; }
  .toggle input { margin-top: 3px; accent-color: var(--c, var(--primary-color)); width: 18px; height: 18px; }
  .toggle small { display: block; color: var(--secondary-text-color); font-size: 12px; margin-top: 2px; }
  .pref { margin-top: 10px; }
  .pref-head { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; font-size: 14px; }
  .pref-head label { min-width: 0; }
  .pref-head output { flex: none; white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--c, var(--primary-color)); font-weight: 500; }
  .pref input[type=range] { --av-fill: color-mix(in srgb, var(--c, var(--av-accent)) 55%, transparent); }
  .hint { font-size: 12px; color: var(--secondary-text-color); margin-top: 4px; }
  .family { background: var(--av-soft); border-radius: 18px; padding: 14px 16px; margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
  .family-head { display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap; }
  .family-head b { font-size: 15px; font-weight: 500; }
  .chip { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; background: var(--av-soft); color: var(--secondary-text-color); }
  .chip.on { background: color-mix(in srgb, var(--c) 20%, transparent); color: var(--c); }
  .fx-list { display: flex; flex-wrap: wrap; gap: 6px; max-height: 210px; overflow-y: auto; padding: 2px; }
  .fx { all: unset; cursor: pointer; font-size: 12px; padding: 5px 11px; border-radius: 999px; background: var(--card-background-color); color: var(--secondary-text-color); transition: all .15s; }
  .fx:hover { color: var(--primary-text-color); }
  .fx.on { background: color-mix(in srgb, var(--c) 24%, transparent); box-shadow: inset 0 0 0 1.5px var(--c); color: var(--primary-text-color); }
  .fx[hidden] { display: none; }
  .wscene { background: var(--av-soft); border-radius: 18px; padding: 12px 14px; margin: 12px 0; display: flex; flex-direction: column; gap: 10px; }
  .wscene-top { display: flex; gap: 10px; align-items: flex-end; }
  .wscene-top .field { flex: 1; min-width: 0; }
  .wscene-top input { width: 100%; box-sizing: border-box; background: var(--card-background-color); }
  .wscene-sliders { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 16px; }
  .mini input[type=range] { width: 100%; --av-fill: color-mix(in srgb, var(--c, var(--av-accent)) 55%, transparent); }
  @media (max-width: 480px) { .wscene-sliders { grid-template-columns: 1fr; } }
  .fx.static { cursor: default; }
  .warn { color: var(--avantium-warning, #ffb74d); margin-top: 4px; }
  .orphan { opacity: .7; }
  .empty { padding: 16px; text-align: center; color: var(--secondary-text-color); background: var(--av-soft); border-radius: 16px; }
  .try { display: inline-flex; align-items: center; gap: 6px; }
  .try-label { font-size: 14px; font-weight: 500; }
  .switch:disabled { opacity: .4; cursor: default; }
  .try select { height: 36px; border: none; border-radius: 18px; padding: 0 12px; background: var(--avantium-soft, rgba(127,127,127,.12)); color: var(--primary-text-color); font: inherit; max-width: 160px; }
  .actions { flex-wrap: wrap; display: flex; align-items: center; gap: 10px; position: sticky; bottom: 0; padding: 14px 0; background: linear-gradient(transparent, var(--primary-background-color) 30%); }
  .spacer { flex: 1; }
`;

if (!customElements.get("avantium-tab-themes")) customElements.define("avantium-tab-themes", AvantiumTabThemes);
