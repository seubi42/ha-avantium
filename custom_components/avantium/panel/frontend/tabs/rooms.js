/**
 * "Pièces" tab: which Home Assistant areas AVANTIUM manages, with what.
 *
 *  list       stats · labels banner · managed rooms · proposed rooms · others
 *  room       one room: status, checks, equipment by family, validation
 *  assistant  4 steps: labels → rooms → equipment → summary
 *
 * Every change is a standard HA label (visible in Settings › Labels); the
 * panel only shows what the engine discovered and sends the user's choices.
 */
/** Copy text, also on plain http where navigator.clipboard does not exist. */
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_err) { /* fall back below */ }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none;";
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (_err) { ok = false; }
  ta.remove();
  return ok;
}

const V = new URL(import.meta.url).search;
const { cardStyles, kelvinToHex, kelvinGradient } = await import(`../components/theme.js${V}`);
const { roomStore, cardYaml } = await import(`../cards/avantium-cards.js${V}`);
const { loadPlan, planState, roomGlow } = await import(`../cards/avantium-plan.js${V}`);
await import(`../components/curve-edit.js${V}`);

const MODULE = "rooms";
const REFRESH_MS = 15_000;

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Actions a gesture of a physical control can run (same ids as core/commands.py).
const CMD_ACTIONS = [
  ["none", "Rien"], ["toggle", "Allumer / éteindre"], ["on", "Allumer"], ["off", "Éteindre"],
  ["brighter", "Plus fort (+10 %)"], ["dimmer", "Moins fort (−10 %)"], ["ambiance_next", "Ambiance suivante"],
  ["naturel", "Ambiance Naturel"], ["sleep", "Sommeil (marche / arrêt)"], ["auto", "Auto / Manuel"],
  ["covers_toggle", "Volets : ouvrir / fermer"], ["covers_open", "Volets : ouvrir"], ["covers_close", "Volets : fermer"],
];
const GESTURE_NAMES = {
  press: "Appui", initial_press: "Appui", single: "Appui", single_press: "Appui", short_press: "Appui court", click: "Clic",
  double: "Double appui", double_press: "Double appui", multi_press_2: "Double appui", triple_press: "Triple appui", multi_press_3: "Triple appui",
  long: "Appui long", long_press: "Appui long", hold: "Maintien", short_release: "Relâché (court)", long_release: "Relâché (long)", release: "Relâché",
  rotate_left: "Rotation à gauche", rotate_right: "Rotation à droite",
};
const gestureName = (t) => GESTURE_NAMES[t] || t.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const KIND_ORDER = ["light", "presence", "illuminance", "cover", "security", "command"];
const KIND_ICONS = { light: "mdi:lightbulb-group-outline", presence: "mdi:motion-sensor", illuminance: "mdi:brightness-5", cover: "mdi:window-shutter", command: "mdi:knob", security: "mdi:shield-lock-outline" };
const KIND_HELP = {
  light: "Les lampes que la pièce pilotera, chacune avec son rôle (plafonnier, chevet…).",
  presence: "Ce qui dit si quelqu'un est là. Un radar (mmWave) voit aussi une personne immobile.",
  illuminance: "Mesure de lumière (lux), pour ne pas allumer quand il fait déjà clair.",
  cover: "Volets et stores, utilisés pour le réveil naturel et la nuit.",
  command: "Variateurs et boutons physiques de la pièce.",
  security: "Capteurs d'ouverture et serrures : la pièce affiche un cadenas fermé quand tout est clos et verrouillé. Témoins seulement, rien n'est piloté.",
};
const CONFIDENCE = {
  sur: ["Sûr", "ok"],
  a_verifier: ["À vérifier", "warn"],
  a_preciser: ["À préciser", "ask"],
};
const VALIDATION = {
  validee: ["Validée", "ok"],
  a_revalider: ["À revalider", "warn"],
  non_validee: ["Non validée", "muted"],
};
const STEPS = ["Étiquettes", "Pièces", "Équipements", "Vérification"];
const DAYS = [["mon", "Lun"], ["tue", "Mar"], ["wed", "Mer"], ["thu", "Jeu"], ["fri", "Ven"], ["sat", "Sam"], ["sun", "Dim"]];
const SLOTS = 48; // 30 min
const DAY_NAMES = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const slotTime = (i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "");
const untilText = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  const days = Math.round((new Date(d.toDateString()) - new Date(today.toDateString())) / 86400000);
  return days === 0 ? hhmm(iso) : days === 1 ? `demain ${hhmm(iso)}` : `${d.toLocaleDateString("fr-FR", { weekday: "long" })} ${hhmm(iso)}`;
};
/** ranges [[start,end]] in minutes <-> 48 booleans */
const toSlots = (ranges) => { const a = new Array(SLOTS).fill(false); (ranges || []).forEach(([s0, e0]) => { for (let i = s0 / 30; i < e0 / 30; i++) a[i] = true; }); return a; };
const toRanges = (slots) => { const out = []; let start = null; slots.forEach((on, i) => { if (on && start === null) start = i; if (!on && start !== null) { out.push([start * 30, i * 30]); start = null; } }); if (start !== null) out.push([start * 30, 1440]); return out; };
const PALETTE = ["#4fc3f7", "#ffb74d", "#81c784", "#ce93d8", "#f06292", "#fff176", "#4db6ac", "#9575cd"];

const formatPref = (key, v) => {
  if (key === "schedule_absence_factor") return `× ${v}`;
  if (key.endsWith("_k") || key.endsWith("kelvin")) return `${v} K`;
  if (key === "covers_open_steps" || key === "covers_close_steps") return v === 1 ? "d'un coup" : `${v} crans`;
  if (key === "covers_open_duration_min" || key === "covers_close_duration_min") return `${v} min`;
  if (key === "covers_override_min") return v < 60 ? `${v} min` : `${Math.floor(v / 60)} h${v % 60 ? ` ${v % 60}` : ""}`;
  if (key.startsWith("covers_") && key.endsWith("offset_min")) return v === 0 ? "à l'heure" : `${v > 0 ? "+" : "−"}${Math.abs(v)} min`;
  if (key === "auto_power_min" || key === "auto_power_max") return `${v} %`;
  if (key.endsWith("_min")) return `${v} min`;
  if (key === "absence_delay_s") return v < 60 ? `${v} s` : `${Math.floor(v / 60)} min${v % 60 ? ` ${v % 60} s` : ""}`;
  if (key.endsWith("_s")) return v === 0 ? "immédiat" : `${v} s`;
  if (key === "lux_threshold" || key === "auto_power_lux_bright") return `${v} lx`;
  return `${v} %`;
};

class AvantiumTabRooms extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._view = { name: "list" };
    // Deep link from the plan card: /avantium?room=<area_id> opens that room.
    const linked = new URLSearchParams(location.search).get("room");
    if (linked) {
      this._view = { name: "room", area: linked };
      this._roomTab = "pilotage";
      history.replaceState(history.state, "", location.pathname);
    }
    this._data = null;
    this._busy = false;
    this._choices = {}; // assistant: entity_id -> {role, include}
    this._search = ""; // config: entity search text
    this._searchRoles = {}; // config: entity_id -> role picked in the search results
    this._showAll = false; // room view: show suggestions in every section
    this._roomTab = "pilotage"; // room view sub-tab: pilotage | configuration | preferences
    this._profile = "standard"; // pilotage and distribution: standard | sommeil
    this._config = localStorage.getItem("avantium.config") === "1"; // admin configuration mode
    this._cardMode = localStorage.getItem("avantium.cardMode") || "detaille"; // pilot cards preview
    this._usageView = localStorage.getItem("avantium.usageView") || "cards"; // Pièces: cards | plan
    // The plan card opens a room here instead of navigating.
    this.shadowRoot.addEventListener("avantium-open-room", (ev) => {
      ev.preventDefault();
      const area = ev.detail.area;
      this._roomTab = "pilotage";
      this._profile = this._room(area)?.engine?.profile || "standard";
      this._go({ name: "room", area });
    });
    this._openKinds = new Set(); // room view: sections whose suggestions are shown
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    this.shadowRoot.addEventListener("change", (ev) => this._onChange(ev));
    this.shadowRoot.addEventListener("input", (ev) => this._onInput(ev));
    this._brush = "presence"; // schedule painting layer
    // Power curves: saved when a gesture ends; no redraw while a point is dragged.
    this.shadowRoot.addEventListener("curve-change", (ev) => this._savePref(ev.target.dataset.key, ev.detail.points));
    this.shadowRoot.addEventListener("curve-drag", (ev) => {
      this._curveDrag = ev.detail.active;
      if (!this._curveDrag && this._curvePending) { this._curvePending = false; setTimeout(() => this._render(), 0); }
    });
    this._sched = null; // {area, presence: {day: bool[48]}, sleep: {...}, dirty}
    this.shadowRoot.addEventListener("pointerdown", (ev) => this._paintStart(ev));
    this.shadowRoot.addEventListener("pointerdown", (ev) => this._orderStart(ev));
    this.shadowRoot.addEventListener("pointerover", (ev) => this._paintMove(ev));
    window.addEventListener("pointerup", () => { this._painting = null; });
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      this._store = roomStore(hass);
      // Cards act through the shared store: follow their results here.
      this._store.subscribe(() => {
        if (this._store.data === this._data) return;
        this._data = this._store.data;
        if (!this._showsCards()) this._render();
      });
      this._load();
    } else if (this._showsCards()) {
      this.shadowRoot.querySelectorAll("[data-card], avantium-tab-diagnostic").forEach((el) => { el.hass = hass; });
      this._updateLive();
    }
    else if (this._view.name === "list" && !this._isConfig() && !this._busy) {
      // Usage screen: refresh the live room cards, at most every 2 s.
      if (!this._liveTimer) this._liveTimer = setTimeout(() => { this._liveTimer = null; this._render(); }, 2000);
    }
  }

  connectedCallback() {
    this._interval = setInterval(() => {
      if (!this._busy && document.visibilityState === "visible") this._load(true);
    }, REFRESH_MS);
  }

  disconnectedCallback() {
    clearInterval(this._interval);
  }

  // ---------------------------------------------------------------- server
  async _load(quiet = false) {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/get", module: MODULE });
      this._store?.set(this._data);
      this._error = null;
    } catch (err) {
      if (quiet) return;
      this._error = err.message || String(err);
    }
    this._render();
  }

  async _act(changes, flash) {
    this._busy = true;
    this._render();
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes });
      this._store?.set(this._data);
      this._error = null;
      this._flash = flash || "";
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
    const { do: action, area, entity, role, step } = el.dataset;
    switch (action) {
      case "open":
        this._roomTab = this._room(area)?.managed || !this._isConfig() ? "pilotage" : "configuration";
        this._showAll = false;
        this._openKinds = new Set();
        this._profile = this._room(area)?.engine?.profile || "standard";
        this._go({ name: "room", area });
        break;
      case "usage-view":
        this._usageView = el.dataset.value;
        localStorage.setItem("avantium.usageView", this._usageView);
        this._render();
        break;
      case "room-tab":
        this._roomTab = el.dataset.tab;
        this._render();
        break;
      case "more-info":
        this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: entity }, bubbles: true, composed: true }));
        break;
      case "light-toggle":
        this._service("light", "toggle", { entity_id: entity });
        break;
      case "cover":
        this._service("cover", el.dataset.service, { entity_id: entity });
        break;
      case "card-mode":
        this._cardMode = el.dataset.mode;
        localStorage.setItem("avantium.cardMode", this._cardMode);
        this._render();
        break;
      case "copy-card": {
        const yaml = cardYaml(el.dataset.type, { area: this._view.area, mode: el.dataset.mode || "detaille" });
        copyText(yaml).then((ok) => this._showYaml(yaml, ok));
        break;
      }
      case "navigate":
        history.pushState(null, "", el.dataset.path);
        window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
        break;
      case "brush":
        this._brush = el.dataset.layer;
        this._render();
        break;
      case "copy-day": {
        const sc = this._sched;
        const src = el.dataset.day;
        const weekend = src === "sat" || src === "sun";
        DAYS.map(([d]) => d).filter((d) => d !== src && (d === "sat" || d === "sun") === weekend).forEach((d) => {
          sc.presence[d] = [...sc.presence[src]];
          sc.sleep[d] = [...sc.sleep[src]];
        });
        sc.dirty = true;
        this._flash = weekend ? "Copié sur l'autre jour du week-end" : "Copié sur les autres jours de semaine";
        this._render();
        break;
      }
      case "sched-cancel":
        this._sched = null;
        this._render();
        break;
      case "sched-save": {
        const sc = this._sched;
        const layer = (k) => Object.fromEntries(DAYS.map(([d]) => [d, toRanges(sc[k][d])]));
        this._act({ action: "set_schedule", area_id: this._view.area, schedule: { presence: layer("presence"), sleep: layer("sleep") } }, "Planning enregistré");
        this._sched = null;
        break;
      }
      case "cover-toggle":
        this._act({ action: "cover", area_id: area, service: el.dataset.value }, el.dataset.value === "open_cover" ? "Ouverture des volets" : "Fermeture des volets");
        break;
      case "power":
        this._act({ action: "power", area_id: area || this._view.area, on: el.dataset.value === "on" }, el.dataset.value === "on" ? "Pièce allumée" : "Pièce éteinte");
        break;
      case "control":
        this._act({ action: "room_control", area_id: this._view.area, control: el.dataset.value }, el.dataset.value === "auto" ? "Mode automatique" : "Mode manuel");
        break;
      case "ambiance":
        this._act({ action: "room_control", area_id: this._view.area, ambiance: el.dataset.value }, "Ambiance appliquée");
        break;
      case "presence":
        this._act({ action: "set_presence", area_id: this._view.area, present: el.dataset.value === "planning" ? "planning" : el.dataset.value === "on" }, el.dataset.value === "planning" ? "La présence suit le planning" : el.dataset.value === "on" ? "Présence indiquée" : "Pièce indiquée vide");
        break;
      case "profile":
        this._profile = el.dataset.profile;
        if (this._roomTab === "pilotage" && this._room(this._view.area)?.engine) {
          this._act({ action: "room_control", area_id: this._view.area, profile: this._profile }, this._profile === "sommeil" ? "Profil Sommeil" : "Profil Standard");
        } else this._render();
        break;
      case "prio-move": {
        const r = this._house ? this._houseRoom() : this._room(this._view.area);
        const order = [...(r?.prefs?.auto_power_order || ["last", "time", "lux"])];
        const i = order.indexOf(el.dataset.k), j = i + Number(el.dataset.dir);
        if (i < 0 || j < 0 || j >= order.length) break;
        [order[i], order[j]] = [order[j], order[i]];
        this._savePref("auto_power_order", order);
        break;
      }
      case "reset-order":
        this._act({ action: "set_ambiance_order", area_id: this._view.area, order: [] }, "Ordre par défaut rétabli");
        break;
      case "order-move": {
        const ids = [...this.shadowRoot.querySelectorAll(".order-list:not(.prio) .order-row")].map((x) => x.dataset.id);
        const i = ids.indexOf(el.dataset.id);
        const j = i + Number(el.dataset.dir);
        if (i < 0 || j < 0 || j >= ids.length) break;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        this._act({ action: "set_ambiance_order", area_id: this._view.area, order: ids });
        break;
      }
      case "reset-prefs":
        if (this._house) {
          this._act({ action: "reset_house_prefs", keys: el.dataset.keys ? el.dataset.keys.split(",") : [] }, "Valeurs d'origine rétablies");
          break;
        }
        this._act({ action: "reset_prefs", area_id: this._view.area, keys: el.dataset.keys ? el.dataset.keys.split(",") : [], zones: el.dataset.zones === "1" }, "Valeurs par défaut rétablies");
        break;
      case "reset-zone":
        this._act({ action: "reset_zone", area_id: this._view.area, entity_id: entity }, "Valeurs par défaut du rôle rétablies");
        break;
      case "natural-now":
        this._applyNatural();
        break;
      case "toggle-kind":
        if (this._openKinds.has(el.dataset.kind)) this._openKinds.delete(el.dataset.kind);
        else this._openKinds.add(el.dataset.kind);
        this._render();
        break;
      case "back":
        this._go({ name: "list" });
        break;
      case "assistant":
        this._choices = {};
        this._go({ name: "assistant", step: this._data.missing_labels ? 0 : 1 });
        break;
      case "room-assistant":
        this._choices = {};
        this._go({ name: "assistant", step: 2, area: this._view.area });
        break;
      case "back-room":
        this._go({ name: "room", area: this._view.area });
        break;
      case "check-all":
      case "uncheck-all": {
        const room = this._room(area);
        for (const eq of room ? this._pending(room) : []) this._choice(eq.entity_id).include = el.dataset.do === "check-all";
        this._render();
        break;
      }
      case "assign-entity": {
        const role = this._searchRoles[entity] || this._guessRole(entity);
        const moving = this._areaOf(entity) !== this._view.area;
        this._act({ action: "assign_entity", entity_id: entity, area_id: this._view.area, role }, moving ? "Équipement déplacé dans la pièce et confirmé" : "Équipement confirmé").then(() => {
          this._search = "";
          this._render();
        });
        break;
      }
      case "step":
        this._go({ ...this._view, step: Number(step) });
        break;
      case "create-labels":
        this._act({ action: "create_labels" }, "Étiquettes créées").then(() => {
          if (this._view.name === "assistant") this._go({ ...this._view, step: 1 });
        });
        break;
      case "manage":
        this._act({ action: "manage_area", area_id: area, managed: true }, "Pièce ajoutée à AVANTIUM");
        break;
      case "unmanage":
        this._act({ action: "manage_area", area_id: area, managed: false }, "Pièce retirée d'AVANTIUM");
        break;
      case "accept":
        this._act({ action: "apply_labels", assignments: [{ entity_id: entity, role }] }, "Équipement ajouté");
        break;
      case "accept-row": {
        const chosen = this._choice(entity).role;
        if (!chosen) {
          this._error = "Choisissez d'abord un rôle.";
          this._render();
          break;
        }
        this._act({ action: "apply_labels", assignments: [{ entity_id: entity, role: chosen }] }, "Équipement ajouté");
        break;
      }
      case "cmd-actions":
        this._openCmd(el.dataset.entity);
        break;
      case "exclude":
        this._act({ action: "apply_labels", assignments: [{ entity_id: entity, role: "excluded" }] }, "Équipement exclu");
        break;
      case "restore":
        this._act({ action: "apply_labels", assignments: [{ entity_id: entity, role: null }] }, "Exclusion retirée");
        break;
      case "validate":
        this._act({ action: "validate_room", area_id: area }, "Pièce validée");
        break;
      case "confirm-equipment":
        this._confirmEquipment();
        break;
      case "finish":
        this._go({ name: "list" });
        break;
      default:
    }
  }

  _onChange(ev) {
    const el = ev.target;
    const { do: action, area, entity } = el.dataset;
    if (action === "role") {
      this._act({ action: "apply_labels", assignments: [{ entity_id: entity, role: el.value || null }] }, "Rôle enregistré");
    } else if (action === "brightness") {
      const pct = Number(el.value);
      if (pct === 0) this._service("light", "turn_off", { entity_id: entity });
      else this._service("light", "turn_on", { entity_id: entity, brightness_pct: pct });
    } else if (action === "kelvin") {
      this._service("light", "turn_on", { entity_id: entity, color_temp_kelvin: Number(el.value) });
    } else if (action === "position") {
      this._service("cover", "set_cover_position", { entity_id: entity, position: Number(el.value) });
    } else if (action === "room-dimmer") {
      this._act({ action: "dimmer", area_id: this._view.area, level: Number(el.value), profile: this._profile }, `Variateur à ${el.value} %`);
    } else if (action === "custom") {
      this._act({ action: "set_custom", area_id: this._view.area, group: el.dataset.group, custom: el.checked }, el.checked ? "Bloc réglé sur mesure pour la pièce" : "Le bloc suit les réglages de la maison");
    } else if (action === "pref" && this._house) {
      const value = el.type === "checkbox" ? el.checked : el.type === "time" || el.tagName === "SELECT" ? el.value : Number(el.value);
      this._act({ action: "set_house_prefs", changes: { [el.dataset.key]: value } }, "Réglage par défaut enregistré");
    } else if (action === "pref") {
      const value = el.type === "checkbox" ? el.checked : el.type === "time" || el.tagName === "SELECT" ? el.value : Number(el.value);
      this._act({ action: "set_prefs", area_id: this._view.area, changes: { [el.dataset.key]: value } }, "Préférence enregistrée");
    } else if (action === "zone") {
      const row = el.closest("[data-zone]");
      const ratio = Number(row.querySelector("[data-field=ratio]").value);
      const threshold = Number(row.querySelector("[data-field=threshold]").value);
      this._act({ action: "set_zone", area_id: this._view.area, entity_id: row.dataset.zone, profile: this._profile, ratio, threshold }, "Répartition enregistrée");
    } else if (action === "sched-template") {
      const t = this._data.schedule_templates?.[el.value];
      if (t && this._sched) {
        DAYS.forEach(([d]) => { this._sched.presence[d] = toSlots(t.presence[d]); this._sched.sleep[d] = toSlots(t.sleep[d]); });
        this._sched.dirty = true;
        this._flash = `Modèle « ${t.name} » appliqué : vérifiez puis enregistrez`;
        this._render();
      }
    } else if (action === "config-mode") {
      this._config = el.checked;
      localStorage.setItem("avantium.config", el.checked ? "1" : "0");
      if (!this._config && ["configuration", "cartes", "diagnostic"].includes(this._roomTab)) this._roomTab = "pilotage";
      this._render();
    } else if (action === "show-all") {
      this._showAll = el.checked;
      this._openKinds = new Set();
      this._render();
    } else if (action === "bedroom") {
      this._act({ action: "set_bedroom", area_id: area, bedroom: el.checked }, el.checked ? "Profil chambre activé" : "Profil chambre retiré");
    } else if (action === "pick-area") {
      this._act({ action: "manage_area", area_id: area, managed: el.checked });
    } else if (action === "choice-role") {
      this._choice(entity).role = el.value;
    } else if (action === "search-role") {
      this._searchRoles[entity] = el.value;
    } else if (action === "choice-include") {
      this._choice(entity).include = el.checked;
      this._render();
    }
  }

  /** Live labels while a slider moves; the value is sent on release. */
  _onInput(ev) {
    const el = ev.target;
    if (el.dataset.do === "eq-search") {
      this._search = el.value;
      const box = this.shadowRoot.querySelector(".search-results");
      if (box) box.innerHTML = this._searchResults();
      return;
    }
    if (el.type !== "range") return;
    const out = el.closest("[data-out]")?.querySelector("output") || el.parentElement.querySelector("output");
    if (out) out.textContent = formatPref(el.dataset.key || el.dataset.field || "pct", Number(el.value));
    if (el.dataset.do === "room-dimmer") {
      const label = this.shadowRoot.querySelector(".dimmer-label");
      if (label) label.textContent = `${el.value} %`;
    }
  }

  _go(view) {
    this._view = view;
    this._flash = "";
    this._error = null;
    this._render();
    this.scrollIntoView?.({ block: "start" });
  }

  // ------------------------------------------------------------- helpers
  _isAdmin() {
    return !!this._hass?.user?.is_admin;
  }

  _isConfig() {
    return this._isAdmin() && this._config;
  }
  _room(areaId) {
    return this._data?.rooms.find((r) => r.area_id === areaId);
  }

  _roleName(key) {
    return this._data.roles.find((r) => r.key === key)?.name ?? key;
  }

  _rolesOf(kind) {
    return this._data.roles.filter((r) => !kind || r.kind === kind);
  }

  _pending(room) {
    return room.equipment.filter((e) => e.source !== "etiquette" && !e.excluded);
  }

  _choice(entityId) {
    if (!this._choices[entityId]) {
      const eq = this._data.rooms.flatMap((r) => r.equipment).find((e) => e.entity_id === entityId);
      this._choices[entityId] = { role: eq?.role || "", include: eq?.confidence === "sur" || eq?.confidence === "a_verifier" };
    }
    return this._choices[entityId];
  }

  _confirmEquipment() {
    const only = this._view.area;
    const managed = this._data.rooms.filter((r) => (only ? r.area_id === only : r.managed));
    const assignments = [];
    for (const room of managed) {
      for (const eq of this._pending(room)) {
        const choice = this._choice(eq.entity_id);
        if (choice.include && choice.role) assignments.push({ entity_id: eq.entity_id, role: choice.role });
      }
    }
    const next = () => (only ? this._go({ name: "room", area: only }) : this._go({ ...this._view, step: 3 }));
    if (!assignments.length) return next();
    this._act({ action: "apply_labels", assignments }, `${assignments.length} équipement${assignments.length > 1 ? "s" : ""} étiqueté${assignments.length > 1 ? "s" : ""}`).then(next);
  }

  _roleSelect(eq, action, value, allowEmpty) {
    const roles = eq.kind ? this._rolesOf(eq.kind) : this._rolesOf();
    const opts = roles.map((r) => `<option value="${r.key}" ${r.key === value ? "selected" : ""}>${esc(r.name)}</option>`).join("");
    return `<select class="sel" data-do="${action}" data-entity="${esc(eq.entity_id)}" aria-label="Rôle de ${esc(eq.name)}">${allowEmpty ? `<option value="" ${value ? "" : "selected"}>— Choisir un rôle —</option>` : ""}${opts}</select>`;
  }

  _caps(eq) {
    return eq.capabilities.map((c) => `<span class="cap ${/Pas de blanc|seule|Marche/.test(c) && eq.kind === "light" ? "cap-warn" : ""}">${esc(c)}</span>`).join("");
  }

  _chip([label, tone], extra = "") {
    return `<span class="chip ${tone}" ${extra}>${esc(label)}</span>`;
  }

  // ---------------------------------------------------------------- render
  /** Give the embedded dashboard cards their config and hass. */
  _hydrateCards() {
    this.shadowRoot.querySelectorAll("[data-card]").forEach((el) => {
      try {
        el.setConfig(JSON.parse(el.dataset.card));
        el.hass = this._hass;
      } catch (err) {
        el.textContent = err.message;
      }
    });
  }

  /** Views built from Avantium cards (they need hass and hydration). */
  _showsCards() {
    return this._view.name === "room" && ["pilotage", "cartes", "diagnostic"].includes(this._roomTab);
  }

  /** One preference, for the house defaults or the room being shown. */
  _savePref(key, value) {
    if (this._house) this._act({ action: "set_house_prefs", changes: { [key]: value } }, "Réglage par défaut enregistré");
    else this._act({ action: "set_prefs", area_id: this._view.area, changes: { [key]: value } }, "Préférence enregistrée");
  }

  _render() {
    if (this._curveDrag) { this._curvePending = true; return; }
    if (this._orderDragging) return; // keep the row under the finger while it is dragged
    if (this._cmd && this.shadowRoot.querySelector("dialog.cmd-pop[open]")) { this._fillCmd(); return; }
    // A room popup is open on the plan: moving the card would close it. Refresh later.
    const openPlan = this.shadowRoot.querySelector("avantium-plan-card");
    if (openPlan?.shadowRoot?.querySelector("dialog[open]")) {
      openPlan.hass = this._hass;
      if (!openPlan._waitClose) {
        openPlan._waitClose = true;
        openPlan.shadowRoot.querySelector("dialog[open]").addEventListener("close", () => { openPlan._waitClose = false; setTimeout(() => this._render()); }, { once: true });
      }
      return;
    }
    const hadSearchFocus = this.shadowRoot.activeElement?.dataset?.do === "eq-search";
    const view = !this._data ? this._skeleton() : this._view.name === "room" ? this._renderRoom() : this._view.name === "assistant" ? this._renderAssistant() : this._renderList();
    const planCard = this.shadowRoot.querySelector("avantium-plan-card");
    this.shadowRoot.innerHTML = `<style>${cardStyles}${STYLES}</style>
      <div class="${this._busy ? "busy" : ""}">${view}</div>
      <div class="toast ${this._error ? "error-toast" : ""} ${this._error || this._flash ? "show" : ""}">${esc(this._error || this._flash || "")}</div>`;
    const slot = this.shadowRoot.querySelector(".plan-slot");
    if (slot) {
      // Kept across refreshes: an open room popup stays open.
      let card = planCard;
      if (!card) {
        card = document.createElement("avantium-plan-card");
        card.setConfig({});
      }
      slot.appendChild(card);
      card.hass = this._hass;
    }
    if (hadSearchFocus) {
      const input = this.shadowRoot.querySelector('[data-do="eq-search"]');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
    if (this._showsCards()) {
      this._hydrateCards();
      this._updateLive();
      const diag = this.shadowRoot.querySelector("avantium-tab-diagnostic");
      if (diag) diag.hass = this._hass;
    }
    if (this._flash && !this._error) {
      clearTimeout(this._flashTimer);
      this._flashTimer = setTimeout(() => {
        this._flash = "";
        this.shadowRoot.querySelector(".toast")?.classList.remove("show");
      }, 2500);
    }
  }

  _skeleton() {
    return this._error ? `<div class="card"><h2>Pièces</h2><p class="error">${esc(this._error)}</p></div>` : `<div class="card"><p class="muted">Chargement des pièces…</p></div>`;
  }

  _notice() {
    return `<div class="notice"><ha-icon icon="mdi:information-outline"></ha-icon><span>Configuration : AVANTIUM repère vos équipements et mémorise ceux que vous confirmez. <b>Seuls les équipements confirmés</b> sont pilotés par le moteur de la pièce.</span></div>`;
  }

  // ----- list
  /** Called by the panel header toggle (admins). */
  setConfigMode(on) {
    this._config = on;
    if (!on && ["configuration", "cartes", "diagnostic"].includes(this._roomTab)) this._roomTab = "pilotage";
    if (!on && this._view.name === "assistant") this._view = { name: "list" };
    this._render();
  }

  _configBar() {
    return "";
  }

  _renderList() {
    return this._configBar() + (this._isConfig() ? this._renderConfigList() : this._renderUsage());
  }

  _presenceOf(r) {
    const sensors = r.equipment.filter((e) => e.source === "etiquette" && !e.excluded && e.kind === "presence");
    if (!sensors.length) return r.manual_presence === "planning" ? r.schedule_now.presence : r.manual_presence == null ? null : r.manual_presence;
    const states = sensors.map((e) => this._hass.states[e.entity_id]).filter((st) => st && st.state !== "unavailable");
    if (!states.length) return null;
    return states.some((st) => st.state === "on");
  }

  /** Room card: shutters at a glance (open, partly, closed); a tap opens or closes them. */
  _coverBtn(r) {
    const c = r.engine?.covers;
    if (!c?.entities?.length) return "";
    const pos = c.position;
    const open = pos == null ? c.entities.some((id) => ["open", "opening"].includes(this._hass.states[id]?.state)) : pos > 0;
    const label = pos == null ? (open ? "Ouverts" : "Fermés") : pos === 0 ? "Fermés" : pos === 100 ? "Ouverts" : `${pos} %`;
    const p = pos ?? (open ? 100 : 0);
    return `<button class="ucover ${p >= 100 ? "open" : p <= 0 ? "" : "open partial"}" style="--pos:${p}" data-do="cover-toggle" data-area="${esc(r.area_id)}" data-value="${open ? "close_cover" : "open_cover"}" title="Volets : ${label}. ${open ? "Fermer" : "Ouvrir"}"><ha-icon icon="${open ? "mdi:window-shutter-open" : "mdi:window-shutter"}"></ha-icon><span>${label}</span></button>`;
  }

  /** Padlock of a room: closed when every opening is shut and every lock locked. */
  _lockBadge(r) {
    const items = this._active(r, "security");
    if (!items.length) return "";
    const states = this._hass.states;
    const name = (id) => states[id]?.attributes.friendly_name || id;
    const open = [], unknown = [];
    items.forEach((e) => {
      const st = states[e.entity_id];
      if (!st || ["unavailable", "unknown"].includes(st.state)) unknown.push(name(e.entity_id));
      else if (e.entity_id.startsWith("lock.") ? st.state !== "locked" : st.state === "on") open.push(`${name(e.entity_id)} : ${e.entity_id.startsWith("lock.") ? ({ unlocked: "déverrouillée", open: "ouverte", jammed: "bloquée", locking: "verrouillage…", unlocking: "déverrouillage…" }[st.state] || st.state) : "ouverte"}`);
    });
    const closed = !open.length && !unknown.length;
    const title = closed ? "Pièce fermée : tout est clos et verrouillé" : [...open, ...unknown.map((n) => `${n} : état inconnu`)].join("\n");
    return `<span class="ulock ${closed ? "closed" : open.length ? "open" : "unknown"}" title="${esc(title)}"><ha-icon icon="${closed ? "mdi:lock" : open.length ? "mdi:lock-open-variant" : "mdi:lock-question"}"></ha-icon>${open.length ? `<b>${open.length}</b>` : ""}</span>`;
  }

  _renderUsage() {
    const rooms = this._data.rooms.filter((r) => r.managed);
    if (!rooms.length) {
      return `<div class="empty usage-empty"><ha-icon icon="mdi:home-lightbulb-outline"></ha-icon><b>Aucune pièce pour l'instant</b><span>${this._isAdmin() ? "Activez « Configuration » en haut à droite pour ajouter des pièces avec l'assistant." : "Un administrateur doit d'abord configurer les pièces."}</span></div>`;
    }
    const floors = planState.data?.plan?.floors || [];
    const hasPlan = floors.some((f) => f.rooms.length);
    if (!planState.data && !this._planAsked) {
      this._planAsked = true;
      loadPlan(this._hass).then(() => this._render()).catch(() => {});
    }
    const view = hasPlan ? this._usageView : "cards";
    const switcher = hasPlan ? `<div class="view-switch"><div class="seg">
        <button data-do="usage-view" data-value="cards" class="${view === "cards" ? "active" : ""}"><ha-icon icon="mdi:view-grid-outline"></ha-icon>Cartes</button>
        <button data-do="usage-view" data-value="plan" class="${view === "plan" ? "active" : ""}"><ha-icon icon="mdi:floor-plan"></ha-icon>Plan</button></div></div>` : "";
    if (view === "plan") return `${switcher}<div class="plan-slot"></div>`;
    return `${switcher}<div class="usage">${rooms.map((r) => this._usageCard(r)).join("")}</div>`;
  }

  /** Room card of the usage screen: occupied, shutters, light (see and act). */
  _usageCard(r) {
    const lights = r.equipment.filter((e) => e.source === "etiquette" && !e.excluded && e.kind === "light");
    const presence = this._presenceOf(r);
    const en = r.engine;
    const glow = roomGlow(r, this._data);
    const lvl = glow ? Math.round(glow.level) : 0;
    const status = [
      `<i class="pdot ${presence ? "on" : presence === false ? "off" : ""}"></i>${presence ? "Occupée" : presence === false ? "Vide" : "Présence ?"}`,
      glow ? `<b>${lvl} %</b>` : en?.phase === "sommeil" ? "Sommeil" : "Éteint",
    ].join(" · ");
    return `<div class="ucard ${glow ? "lit" : ""}" style="--glow:${glow?.color || "#ffd54f"};--lvl:${lvl}" data-do="open" data-area="${esc(r.area_id)}" role="button" tabindex="0">
      ${en ? `<button class="upower ${en.on ? "on" : ""}" data-do="power" data-area="${esc(r.area_id)}" data-value="${en.on ? "off" : "on"}" title="${en.on ? "Éteindre" : "Allumer"}" ${lights.length ? "" : "disabled"}><ha-icon icon="${r.bedroom ? "mdi:bed-outline" : en.on ? "mdi:lightbulb-on" : "mdi:lightbulb-outline"}"></ha-icon></button>` : ""}
      <div class="uinfo"><b>${esc(r.name)}</b><span>${status}</span></div>
      ${this._lockBadge(r)}
      ${en ? this._coverBtn(r) : ""}
    </div>`;
  }

  _renderConfigList() {
    const d = this._data;
    const managed = d.rooms.filter((r) => r.managed);
    const candidates = d.rooms.filter((r) => r.status === "candidate");
    const others = d.rooms.filter((r) => r.status === "autre");
    const stat = (value, label, tone = "") => `<div class="stat ${tone}"><b>${value}</b><span>${label}</span></div>`;
    return `
      <div class="card hero">
        <div class="hero-icon"><ha-icon icon="mdi:home-lightbulb-outline"></ha-icon></div>
        <div class="hero-text">
          <h2>Pièces</h2>
          <p class="subtitle">AVANTIUM s'appuie sur les pièces de Home Assistant. Il repère les équipements de chaque pièce et vous propose un rôle pour chacun ; rien n'est utilisé tant que vous ne l'avez pas confirmé.</p>
        </div>
        <button class="btn primary" data-do="assistant"><ha-icon icon="mdi:auto-fix"></ha-icon>Assistant de configuration</button>
      </div>
      <div class="stats">
        ${stat(d.stats.managed, "pièces gérées")}
        ${stat(d.stats.validated, "validées", "ok")}
        ${stat(d.stats.pending, "équipements à confirmer", d.stats.pending ? "warn" : "")}
        ${stat(d.stats.candidates, "pièces proposées")}
      </div>
      ${d.missing_labels ? `<div class="banner-labels"><ha-icon icon="mdi:label-multiple-outline"></ha-icon><div><b>${d.missing_labels} étiquette${d.missing_labels > 1 ? "s" : ""} AVANTIUM à créer</b><span>Elles servent à dire à AVANTIUM quelle pièce il gère et quel rôle joue chaque équipement. Vous les retrouverez dans Paramètres › Étiquettes.</span></div><button class="btn" data-do="create-labels">Créer les étiquettes</button></div>` : ""}
      ${this._notice()}
      <h3 class="section">Pièces gérées <span>${managed.length}</span></h3>
      ${managed.length ? `<div class="rooms">${managed.map((r) => this._roomCard(r)).join("")}</div>` : `<div class="empty">Aucune pièce gérée pour l'instant. Lancez l'assistant ou ajoutez une pièce proposée ci-dessous.</div>`}
      ${candidates.length ? `<h3 class="section">Pièces proposées <span>${candidates.length}</span></h3><p class="section-help">Ces pièces ont des lampes : AVANTIUM peut les prendre en charge.</p><div class="rooms">${candidates.map((r) => this._roomCard(r)).join("")}</div>` : ""}
      ${others.length ? `<details class="others"><summary>Autres pièces (${others.length}) : rien d'utile à AVANTIUM pour l'instant</summary><div class="other-list">${others.map((r) => `<span>${esc(r.name)}</span>`).join("")}</div></details>` : ""}`;
  }

  _roomCard(r) {
    const counts = KIND_ORDER.filter((k) => r.counts[k]).map((k) => `<span class="count" title="${esc(this._data.kinds[k])}"><ha-icon icon="${KIND_ICONS[k]}"></ha-icon>${r.counts[k]}</span>`).join("");
    const lights = r.equipment.filter((e) => e.kind === "light" && !e.excluded).length;
    if (!r.managed) {
      return `<div class="room candidate">
        <div class="room-head"><h4>${esc(r.name)}</h4>${this._chip(["Proposée", "muted"])}</div>
        <p class="muted small">${lights} lampe${lights > 1 ? "s" : ""} trouvée${lights > 1 ? "s" : ""}, ${r.equipment.length} équipement${r.equipment.length > 1 ? "s" : ""} au total</p>
        <div class="room-actions"><button class="btn primary" data-do="manage" data-area="${esc(r.area_id)}">Ajouter à AVANTIUM</button><button class="btn ghost" data-do="open" data-area="${esc(r.area_id)}">Voir</button></div>
      </div>`;
    }
    const blocking = r.checks.find((c) => c.level === "bloquant");
    return `<div class="room" data-do="open" data-area="${esc(r.area_id)}" role="button" tabindex="0">
      <div class="room-head"><h4>${esc(r.name)}</h4>${r.bedroom ? this._chip(["Chambre", "info"]) : ""}${this._chip(VALIDATION[r.validation])}</div>
      <div class="counts">${counts || `<span class="muted small">Aucun équipement confirmé</span>`}</div>
      ${blocking ? `<p class="small warn-text"><ha-icon icon="mdi:alert-circle-outline"></ha-icon>${esc(blocking.text)}</p>` : r.pending ? `<p class="small warn-text"><ha-icon icon="mdi:help-circle-outline"></ha-icon>${r.pending} équipement${r.pending > 1 ? "s" : ""} à confirmer</p>` : `<p class="small ok-text"><ha-icon icon="mdi:check-circle-outline"></ha-icon>Équipements confirmés</p>`}
      <span class="open">Ouvrir ›</span>
    </div>`;
  }

  // ----- room
  _renderRoom() {
    const r = this._room(this._view.area);
    if (!r) return `<a class="back" data-do="back">‹ Toutes les pièces</a><div class="card"><p>Cette pièce n'existe plus dans Home Assistant.</p></div>`;
    const byKind = Object.fromEntries(KIND_ORDER.map((k) => [k, []]));
    const unknown = [];
    for (const eq of r.equipment) (eq.kind ? byKind[eq.kind] : unknown).push(eq);
    const blocking = r.checks.some((c) => c.level === "bloquant");
    const cfg = this._isConfig();
    if (!cfg && ["configuration", "cartes", "diagnostic"].includes(this._roomTab)) this._roomTab = "pilotage";
    return `
      <a class="back" data-do="back">‹ Toutes les pièces</a>
      <div class="card hero">
        <div class="hero-icon"><ha-icon icon="${r.bedroom ? "mdi:bed-outline" : "mdi:sofa-outline"}"></ha-icon></div>
        <div class="hero-text">
          <div class="title-row"><h2>${esc(r.name)}</h2>${cfg ? (r.managed ? this._chip(["Gérée", "ok"]) : this._chip(["Non gérée", "muted"])) : ""}${r.bedroom ? this._chip(["Chambre", "info"]) : ""}${cfg && r.managed ? this._chip(VALIDATION[r.validation]) : ""}</div>
          <p class="subtitle">${cfg ? `Pièce Home Assistant. ${r.validated_at ? `Validée le ${new Date(r.validated_at).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.` : ""}` : r.bedroom ? "Chambre : sommeil et réveil naturel." : "Pièce gérée par Avantium."}</p>
        </div>
        <div class="hero-side ${cfg ? "" : "hidden"}">
          ${r.managed ? `<label class="toggle"><input type="checkbox" data-do="bedroom" data-area="${esc(r.area_id)}" ${r.bedroom ? "checked" : ""}><span>Profil chambre<small>Sommeil et réveil naturel</small></span></label>` : ""}
          ${r.managed ? `<button class="btn ghost" data-do="unmanage" data-area="${esc(r.area_id)}">Retirer d'AVANTIUM</button>` : `<button class="btn primary" data-do="manage" data-area="${esc(r.area_id)}">Ajouter à AVANTIUM</button>`}
        </div>
      </div>
      <nav class="subtabs">
        <button data-do="room-tab" data-tab="pilotage" class="${this._roomTab === "pilotage" ? "active" : ""}"><ha-icon icon="mdi:gesture-tap-button"></ha-icon>Pilotage</button>
        ${cfg ? `<button data-do="room-tab" data-tab="configuration" class="${this._roomTab === "configuration" ? "active" : ""}"><ha-icon icon="mdi:devices"></ha-icon>Configuration matérielle</button>` : ""}
        <button data-do="room-tab" data-tab="preferences" class="${this._roomTab === "preferences" ? "active" : ""}"><ha-icon icon="mdi:tune-variant"></ha-icon>Préférences</button>
        ${cfg && r.managed ? `<button data-do="room-tab" data-tab="cartes" class="${this._roomTab === "cartes" ? "active" : ""}"><ha-icon icon="mdi:view-dashboard-edit-outline"></ha-icon>Cartes</button>` : ""}
        ${cfg && r.managed ? `<button data-do="room-tab" data-tab="diagnostic" class="${this._roomTab === "diagnostic" ? "active" : ""}"><ha-icon icon="mdi:stethoscope"></ha-icon>Diagnostic</button>` : ""}
      </nav>
      ${this._roomTab === "diagnostic" ? `<avantium-tab-diagnostic area="${esc(r.area_id)}"></avantium-tab-diagnostic>` : this._roomTab === "pilotage" ? this._renderPilot(r) : this._roomTab === "cartes" ? this._renderCards(r) : this._roomTab === "preferences" ? this._renderPrefs(r) : this._renderConfig(r, byKind, unknown, blocking)}`;
  }

  _renderConfig(r, byKind, unknown, blocking) {
    return `
      ${this._notice()}
      <div class="layout">
        <div class="main">
          ${this._addCard(r)}
          ${KIND_ORDER.map((k) => this._kindCard(k, byKind[k])).join("")}
          ${unknown.length ? this._kindCard(null, unknown, true) : ""}
        </div>
        <aside>
          ${r.engine_entities?.length ? `<div class="card ha-entities">
            <h2>Dans Home Assistant</h2>
            <p class="subtitle">Les entités qu'Avantium a créées pour cette pièce, à utiliser dans vos tableaux de bord et automatisations.</p>
            ${r.engine_entities.map((id) => { const st = this._hass.states[id]; return `<div class="ha-ent"><ha-icon icon="${id.startsWith("light.") ? "mdi:lightbulb-group" : id.startsWith("select.") ? "mdi:palette" : "mdi:robot-outline"}"></ha-icon><span><b>${esc(st?.attributes.friendly_name || id)}</b><small>${esc(id)}</small></span>${this._infoBtn(id)}</div>`; }).join("")}
            ${r.device_id ? `<button class="btn wide" data-do="navigate" data-path="/config/devices/device/${esc(r.device_id)}"><ha-icon icon="mdi:open-in-new"></ha-icon>Ouvrir l'appareil de la pièce</button>` : ""}
          </div>` : ""}
          <div class="card">
            <h2>Avant activation</h2>
            <p class="subtitle">Ce qu'AVANTIUM vérifie avant de pouvoir piloter la pièce.</p>
            <ul class="checks">${r.checks.map((c) => `<li class="${c.level}"><ha-icon icon="${c.level === "bloquant" ? "mdi:close-circle" : c.level === "ok" ? "mdi:check-circle" : "mdi:alert-circle-outline"}"></ha-icon><span>${esc(c.text)}</span></li>`).join("")}</ul>
            ${r.managed ? `<button class="btn primary wide" data-do="validate" data-area="${esc(r.area_id)}" ${blocking ? "disabled" : ""}>${r.validation === "validee" ? "Valider à nouveau" : "Valider la pièce"}</button><p class="hint">${blocking ? "Corrigez d'abord le point bloquant." : "Valider mémorise les équipements de la pièce. Si l'un d'eux change ensuite, la pièce repasse « à revalider »."}</p>` : `<p class="hint">Ajoutez la pièce à AVANTIUM pour pouvoir la valider.</p>`}
          </div>
          <div class="card">
            <h2>Comment AVANTIUM a trouvé</h2>
            <ul class="how">
              <li><b>La pièce</b> dit où se trouve l'équipement (pièce de l'entité ou de son appareil).</li>
              <li><b>Le type</b> dit ce qu'il sait faire (lampe, capteur, volet…).</li>
              <li><b>L'étiquette</b> dit son rôle. Sans étiquette, AVANTIUM propose un rôle d'après le nom et le type, avec un niveau de confiance.</li>
            </ul>
          </div>
        </aside>
      </div>`;
  }

  /** Config: add equipment, from the suggestions or from any room of the house. */
  _addCard(r) {
    const pending = this._pending(r).length;
    return `<div class="card add-eq">
      <h2>Ajouter un équipement</h2>
      <p class="subtitle">Cherchez une entité par son nom ou son identifiant, dans toute la maison. Si elle est rangée dans une autre pièce, Avantium la déplace ici en lui donnant son rôle.</p>
      <div class="search-box"><ha-icon icon="mdi:magnify"></ha-icon><input type="search" data-do="eq-search" placeholder="Ex. volet, cover.volet_bureau…" value="${esc(this._search)}" autocomplete="off"></div>
      <div class="search-results">${this._searchResults()}</div>
      ${pending ? `<div class="add-foot"><span class="muted small">${pending} suggestion${pending > 1 ? "s" : ""} à confirmer dans cette pièce.</span><button class="btn ghost small-btn" data-do="room-assistant"><ha-icon icon="mdi:auto-fix"></ha-icon>Les passer en revue</button></div>` : ""}
    </div>`;
  }

  /** Effective room of an entity: its own, else its device's. */
  _areaOf(entityId) {
    const ent = this._hass.entities?.[entityId];
    if (!ent) return null;
    return ent.area_id || (ent.device_id && this._hass.devices?.[ent.device_id]?.area_id) || null;
  }

  _guessRole(entityId) {
    const known = this._data.rooms.flatMap((x) => x.equipment).find((e) => e.entity_id === entityId);
    if (known?.role) return known.role;
    const domain = entityId.split(".")[0];
    const st = this._hass.states[entityId];
    if (domain === "cover") return "cover";
    if (domain === "lock") return "lock";
    if (domain === "binary_sensor" && ["door", "window", "opening", "garage_door"].includes(st?.attributes.device_class)) return "opening";
    if (domain === "binary_sensor") return "presence";
    if (domain === "sensor" && st?.attributes.device_class === "illuminance") return "illuminance";
    if (domain === "event" || domain === "sensor") return "command";
    return "ambient";
  }

  _searchResults() {
    const q = this._search.trim().toLowerCase();
    if (q.length < 2) return "";
    const area = this._view.area;
    const domains = new Set(["light", "switch", "binary_sensor", "sensor", "cover", "event", "lock"]);
    const hits = Object.keys(this._hass.states)
      .filter((id) => domains.has(id.split(".")[0]))
      .map((id) => ({ id, name: this._hass.states[id].attributes.friendly_name || id }))
      .filter((e) => e.id.toLowerCase().includes(q) || e.name.toLowerCase().includes(q))
      .slice(0, 12);
    if (!hits.length) return `<p class="muted small">Aucune entité ne correspond.</p>`;
    const room = this._room(area);
    return hits.map((e) => {
      const where = this._areaOf(e.id);
      const whereName = where ? this._hass.areas?.[where]?.name || where : null;
      const eq = room?.equipment.find((x) => x.entity_id === e.id);
      const confirmed = eq && eq.source === "etiquette" && !eq.excluded;
      const role = this._searchRoles[e.id] || this._guessRole(e.id);
      const opts = this._data.roles.map((x) => `<option value="${x.key}" ${x.key === role ? "selected" : ""}>${esc(x.name)}</option>`).join("");
      const placeChip = where === area ? this._chip(["Dans cette pièce", "ok"]) : whereName ? this._chip([`Dans ${whereName}`, "warn"]) : this._chip(["Sans pièce", "warn"]);
      return `<div class="hit">
        <div class="eq-name"><div><div>${esc(e.name)}</div><div class="eid">${esc(e.id)}</div></div></div>
        ${placeChip}
        ${confirmed ? this._chip([this._roleName(eq.role), "label"]) : `<select class="sel" data-do="search-role" data-entity="${esc(e.id)}" aria-label="Rôle">${opts}</select>
        <button class="btn primary small-btn" data-do="assign-entity" data-entity="${esc(e.id)}">${where === area ? "Ajouter" : "Déplacer ici et ajouter"}</button>`}
      </div>`;
    }).join("");
  }

  _infoBtn(entityId) {
    return `<button class="icon-btn info" title="Ouvrir dans Home Assistant" data-do="more-info" data-entity="${esc(entityId)}"><ha-icon icon="mdi:open-in-new"></ha-icon></button>`;
  }

  _kindCard(kind, list, isUnknown = false) {
    const title = kind ? this._data.kinds[kind] : "Autres équipements";
    const help = kind ? KIND_HELP[kind] : "AVANTIUM n'a pas su deviner leur rôle : choisissez-en un, ou excluez-les.";
    const active = list.filter((e) => e.source === "etiquette" && !e.excluded);
    const others = list.filter((e) => !(e.source === "etiquette" && !e.excluded));
    const key = kind || "unknown";
    const open = this._openKinds.has(key);
    const shown = open ? [...active, ...others] : active;
    const empty = kind === "presence" ? "Aucun capteur de présence confirmé. Sans lui, l'allumage et l'extinction resteront manuels." : "Rien de confirmé dans cette famille.";
    if (isUnknown && !open) {
      return `<div class="kind-foot more-equipment"><button class="btn ghost small-btn" data-do="toggle-kind" data-kind="unknown"><ha-icon icon="mdi:magnify"></ha-icon>Voir ${list.length} équipement${list.length > 1 ? "s" : ""} sans rôle deviné</button></div>`;
    }
    const searchBtn = others.length
      ? `<button class="btn ghost small-btn" data-do="toggle-kind" data-kind="${key}"><ha-icon icon="${open ? "mdi:chevron-up" : "mdi:magnify"}"></ha-icon>${open ? "Masquer les suggestions" : `Voir ${others.length} autre${others.length > 1 ? "s" : ""} trouvé${others.length > 1 ? "s" : ""}`}</button>`
      : "";
    return `<div class="card kind">
      <div class="kind-head"><ha-icon icon="${kind ? KIND_ICONS[kind] : "mdi:help-box-outline"}"></ha-icon><h2>${title}</h2><span class="muted small">${active.length} actif${active.length > 1 ? "s" : ""}</span></div>
      <p class="subtitle">${help}</p>
      ${shown.length ? `<div class="eq-list">${shown.map((eq) => this._eqRow(eq)).join("")}</div>` : `<p class="empty small">${empty}</p>`}
      ${searchBtn ? `<div class="kind-foot">${searchBtn}</div>` : ""}
    </div>`;
  }

  // ----- pilotage (live, direct commands to the equipment)
  _service(domain, service, data) {
    this._hass.callService(domain, service, data).catch((err) => {
      this._error = err.message || String(err);
      this._render();
    });
  }

  _active(r, kind) {
    return r.equipment.filter((e) => e.source === "etiquette" && !e.excluded && e.kind === kind);
  }

  _reference() {
    const st = this._hass.states["sensor.avantium_eclairage_temperature_couleur"];
    const k = Number(st?.state);
    return Number.isFinite(k) ? k : null;
  }

  _applyNatural() {
    const r = this._room(this._view.area);
    const k = this._reference();
    if (!k) return;
    const ids = this._active(r, "light").map((e) => e.entity_id).filter((id) => {
      const st = this._hass.states[id];
      return st?.state === "on" && (st.attributes.supported_color_modes || []).includes("color_temp");
    });
    if (!ids.length) {
      this._flash = "Aucune lampe allumée avec blanc réglable";
      this._render();
      return;
    }
    this._service("light", "turn_on", { entity_id: ids, color_temp_kelvin: k });
    this._flash = `${k} K envoyés à ${ids.length} lampe${ids.length > 1 ? "s" : ""}`;
    this._render();
  }

  _renderPilot(r) {
    if (!r.managed) return `<div class="empty">Ajoutez la pièce à AVANTIUM et confirmez ses équipements pour la piloter ici.</div>`;
    return `<div class="pilot-main"><avantium-room-card data-card='${esc(JSON.stringify({ area: r.area_id, mode: "detaille" }))}'></avantium-room-card></div>`;
  }

  /** Admin, configuration mode: every card of the room, detailed and compact, to copy. */
  _renderCards(r) {
    const cards = [
      ["avantium-room-card", "Pièce entière", "Pastilles, éclairage et ambiances. En compact : une pilule variateur."],
      ["avantium-presence-card", "Présence", "Pastille de présence ; un appui ouvre les choix Capteur, Présent, Pièce vide, Planning."],
      ["avantium-power-card", "Marche", "Allumé, Auto éclairage, Sommeil. En compact : bulle Auto avec interrupteur."],
      ["avantium-dimmer-card", "Variateur", "Barre à glisser et bouton vers la popup des lampes."],
      ["avantium-lights-card", "Lampes", "Ligne de résumé, ou une pastille par lampe en compact."],
      ["avantium-ambiance-card", "Ambiances", "Naturel, Blanc, ambiances récentes et « Autres ». En compact : une bulle."],
      ...(r.engine?.covers ? [["avantium-covers-card", "Volets", "Auto volets, pause manuelle et commandes. En compact : une pilule ↑ ↓."]] : []),
    ];
    const cell = (type, mode) => `<div class="cards-cell">
        <div class="slot-bar"><span>${mode === "compact" ? "Compact" : "Détaillé"}</span><button class="icon-btn mini" data-do="copy-card" data-type="${type}" data-mode="${mode}" title="Copier pour un tableau"><ha-icon icon="mdi:content-copy"></ha-icon></button></div>
        <${type} data-card='${esc(JSON.stringify({ area: r.area_id, mode }))}'></${type}>
      </div>`;
    return `<div class="notice"><ha-icon icon="mdi:content-copy"></ha-icon><span>Chaque bloc est une carte Avantium. Copiez-la, puis dans un tableau : <b>Modifier › Ajouter une carte › Manuel</b>, et collez. Les cartes apparaissent aussi dans la liste des cartes, sous « Avantium ».</span></div>
      ${cards.map(([type, label, desc]) => `<div class="cards-row">
        <div class="cards-label"><b>${label}</b><small>${desc}</small><code>custom:${type}</code></div>
        ${cell(type, "detaille")}${cell(type, "compact")}
      </div>`).join("")}`;
  }

  /** Refresh live values in place, without touching a slider being dragged. */
  _updateLive() {
    const root = this.shadowRoot;
    if (!root.querySelector(".pilot-main")) return;
    const states = this._hass.states;
    const focused = root.activeElement;
    const setRange = (input, value) => {
      if (input && input !== focused && value != null && !Number.isNaN(value)) input.value = value;
    };
    const fmtState = (st) => (!st ? "introuvable" : st.state === "unavailable" ? "indisponible" : null);
    let anyPresence = null;
    root.querySelectorAll("[data-live]").forEach((el) => {
      const st = states[el.dataset.live];
      const a = st?.attributes || {};
      el.classList.toggle("unavailable", !st || st.state === "unavailable");
      switch (el.dataset.kind) {
        case "presence": {
          const on = st?.state === "on";
          if (st && st.state !== "unavailable") anyPresence = anyPresence || on;
          el.classList.toggle("on", on);
          break;
        }
        case "light": {
          const on = st?.state === "on";
          el.classList.toggle("on", on);
          const pct = on ? Math.round(((a.brightness ?? 255) / 255) * 100) : 0;
          const k = a.color_temp_kelvin;
          el.querySelector(".lstate").textContent = fmtState(st) || (on ? `allumée${k ? ` · ${k} K` : ""}` : "éteinte");
          el.querySelector(".bulb").style.setProperty("--bulb", on ? (k ? kelvinToHex(k) : a.rgb_color ? `rgb(${a.rgb_color.join(",")})` : "#ffd54f") : "");
          setRange(el.querySelector(".bri"), pct);
          const bo = el.querySelector(".bri-out");
          if (bo) bo.textContent = on ? `${pct} %` : "éteinte";
          setRange(el.querySelector(".kel"), k);
          const ko = el.querySelector(".k-out");
          if (ko) ko.textContent = k ? `${k} K` : "—";
          break;
        }
        case "cover": {
          const pos = a.current_position;
          el.querySelector(".lstate").textContent = fmtState(st) || ({ open: "ouvert", closed: "fermé", opening: "s'ouvre…", closing: "se ferme…" }[st.state] ?? st.state);
          setRange(el.querySelector(".pos"), pos);
          el.querySelector(".pos-out").textContent = pos != null ? `${pos} %` : "—";
          break;
        }
        case "command": {
          const label = el.querySelector(".cmd-state");
          if (!st) label.textContent = "introuvable";
          else if (st.entity_id.startsWith("event.")) label.textContent = a.event_type ? `${a.event_type} · ${new Date(st.state).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "aucun appui";
          else label.textContent = `${st.state}${a.unit_of_measurement ? ` ${a.unit_of_measurement}` : ""}`;
          break;
        }
        default:
      }
    });
    const room0 = this._room(this._view.area);
    const sig = (room0?.engine_entities || []).map((id) => { const st = states[id]; return st ? `${st.state}|${st.attributes.brightness}|${st.attributes.current_option ?? ""}` : ""; }).join(";");
    if (this._engineSig !== undefined && sig !== this._engineSig && !this._busy && !this._engineTimer) {
      this._engineTimer = setTimeout(() => { this._engineTimer = null; this._load(true); }, 600);
    }
    this._engineSig = sig;
    const pv = root.querySelector(".presence-value");
    const room = this._room(this._view.area);
    if (room && !this._active(room, "presence").length) anyPresence = room.manual_presence === "planning" ? room.schedule_now.presence : room.manual_presence ?? null;
    if (pv) {
      pv.textContent = anyPresence === null ? "Inconnue" : anyPresence ? "Présent" : "Personne";
      root.querySelector("[data-live-presence]").classList.toggle("on", !!anyPresence);
    }
    const r = this._room(this._view.area);
    const luxIds = r ? this._active(r, "illuminance").map((e) => e.entity_id) : [];
    const luxVals = luxIds.map((id) => Number(states[id]?.state)).filter(Number.isFinite);
    const lv = root.querySelector(".lux-value");
    if (lv && luxIds.length) lv.textContent = luxVals.length ? `${Math.round(luxVals.reduce((x, y) => x + y, 0) / luxVals.length)} lx` : "indisponible";
    const k = this._reference();
    const rv = root.querySelector(".ref-value");
    if (rv) {
      rv.textContent = k ? `${k} K` : "—";
      root.querySelector(".ref-swatch").style.background = k ? kelvinToHex(k) : "";
    }
    // Room dimmer = average brightness of the room's active lights (off = 0)
    const lightIds = r ? this._active(r, "light").map((e) => e.entity_id) : [];
    const levels = lightIds.map((id) => states[id]).filter(Boolean).map((st) => (st.state === "on" ? Math.round(((st.attributes.brightness ?? 255) / 255) * 100) : 0));
    const avg = levels.length ? Math.round(levels.reduce((x, y) => x + y, 0) / levels.length) : 0;
    void avg;
  }

  // ----- préférences
  _profileSwitch() {
    return `<div class="segmented small-seg">${[["standard", "Standard", "mdi:white-balance-sunny"], ["sommeil", "Sommeil", "mdi:weather-night"]].map(([k, l, i]) => `<button data-do="profile" data-profile="${k}" class="${this._profile === k ? "active" : ""}"><ha-icon icon="${i}"></ha-icon>${l}</button>`).join("")}</div>`;
  }

  _prefSlider(r, key, label, hint, min, max, step = 1) {
    const value = r.prefs[key];
    return `<div class="pref" data-out>
      <div class="pref-head"><label>${label}</label><output>${formatPref(key, value)}</output></div>
      <input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-do="pref" data-key="${key}">
      <div class="hint">${hint}</div>
    </div>`;
  }

  /** Automatic switch-on: lux threshold, priorities and the two power curves. */
  _autoPowerCard(r) {
    const p = r.prefs;
    const names = { last: ["mdi:history", "Dernière valeur", "Le dernier niveau réglé au variateur. Toujours disponible : ce qui suit est ignoré."],
      time: ["mdi:clock-outline", "Selon l'heure", "La courbe heure → puissance ci-dessous."],
      lux: ["mdi:brightness-6", "Selon la luminosité", "La courbe lx → puissance, si la pièce a un capteur de luminosité."] };
    const order = p.auto_power_order || ["last", "time", "lux"];
    const lastAt = order.indexOf("last");
    const minute = this._data?.clock_minute;
    const lux = r.house ? null : r.engine?.lux;
    const curve = (key, kind, marker, label) => `<avantium-curve-edit data-key="${key}" kind="${kind}" points='${JSON.stringify(p[key])}'
      ${marker != null ? `marker="${marker}" marker-label="${label}"` : ""} ${kind === "lux" ? `threshold="${p.lux_threshold}"` : ""}></avantium-curve-edit>`;
    return `<div class="card wide ${this._inherited(r, "allumage") ? "inherited" : ""}">
      ${this._blockHead(r, "allumage", "mdi:lightbulb-auto", "Allumage automatique", ["lux_threshold", "auto_power_order", "auto_power_time_curve", "auto_power_lux_curve"])}
      <p class="subtitle">Quand une présence allume la pièce (profil Standard). Toucher au variateur reste prioritaire jusqu'à l'extinction.</p>
      ${this._prefSlider(r, "lux_threshold", "Seuil de luminosité", "Au-dessus, il fait assez clair : la présence n'allume pas.", 0, 1000, 5)}
      <h3 class="pref-title">Puissance : par ordre de priorité</h3>
      <div class="hint">La première source disponible décide.</div>
      <div class="order-list prio">${order.map((k, i) => `
        <div class="order-row ${lastAt >= 0 && i > lastAt ? "unused" : ""}">
          <span class="prio-n">${i + 1}</span>
          <span class="order-icon" style="--c:#ffb74d"><ha-icon icon="${names[k][0]}"></ha-icon></span>
          <span class="order-name">${names[k][1]}<small>${lastAt >= 0 && i > lastAt ? "Jamais utilisé : « Dernière valeur » passe avant." : names[k][2]}</small></span>
          <button class="order-btn" data-do="prio-move" data-k="${k}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Monter"><ha-icon icon="mdi:chevron-up"></ha-icon></button>
          <button class="order-btn" data-do="prio-move" data-k="${k}" data-dir="1" ${i === order.length - 1 ? "disabled" : ""} aria-label="Descendre"><ha-icon icon="mdi:chevron-down"></ha-icon></button>
        </div>`).join("")}</div>
      <h3 class="pref-title">Selon l'heure</h3>
      ${curve("auto_power_time_curve", "time", minute, "Maintenant")}
      <h3 class="pref-title">Selon la luminosité</h3>
      ${curve("auto_power_lux_curve", "lux", lux != null ? Math.round(lux) : null, `${lux != null ? Math.round(lux) : ""} lx`)}
      <div class="hint">Glissez un point pour le déplacer, cliquez sur la courbe pour en ajouter un, double-cliquez sur un point pour le retirer. Le point bleu montre la valeur actuelle${r.house ? " (heure)" : ""}.</div>
    </div>`;
  }

  _prefToggle(r, key, label, hint) {
    return `<label class="toggle pref-toggle"><input type="checkbox" data-do="pref" data-key="${key}" ${r.prefs[key] ? "checked" : ""}><span>${label}<small>${hint}</small></span></label>`;
  }

  /** A block that follows the house defaults (not "sur mesure") in this room. */
  _inherited(r, group) {
    return !r.house && !(r.custom_groups || []).includes(group);
  }

  _houseNote() {
    return `<div class="notice"><ha-icon icon="mdi:home-outline"></ha-icon><span>Les blocs marqués « Maison » suivent les réglages par défaut (onglet Général). Activez <b>Sur mesure</b> pour régler un bloc pour cette pièce seulement ; changer un réglage le fait aussi.</span></div>`;
  }

  /** Header of a preferences block: house defaults (reset) or room (Maison / Sur mesure). */
  _blockHead(r, group, icon, title, keys) {
    if (r.house) return `<div class="kind-head" data-block="${group}"><ha-icon icon="${icon}"></ha-icon><h2>${title}</h2>${this._resetBtn(r, keys)}</div>`;
    const custom = !this._inherited(r, group);
    return `<div class="kind-head"><ha-icon icon="${icon}"></ha-icon><h2>${title}</h2>
      <label class="toggle small-toggle custom-toggle" title="${custom ? "Réglé pour cette pièce. Décocher pour revenir aux réglages de la maison." : "Suit les réglages de la maison. Cocher pour régler cette pièce à part."}"><input type="checkbox" data-do="custom" data-group="${group}" ${custom ? "checked" : ""}><span>${custom ? "Sur mesure" : "Maison"}</span></label></div>`;
  }

  /** "Par défaut" button of a preferences block: active only when something differs. */
  _resetBtn(r, keys, zones = false) {
    const d = (r.house ? this._data.factory_defaults : this._data.pref_defaults) || {};
    const changed = keys.some((k) => d[k] !== undefined && r.prefs[k] !== d[k])
      || (zones && r.equipment.some((e) => e.zone && Object.values(e.zone).some((z) => z.custom)));
    return `<button class="reset-btn" data-do="reset-prefs" data-keys="${keys.join(",")}" data-zones="${zones ? "1" : ""}" ${changed ? "" : "disabled"} title="${changed ? "Remettre les valeurs par défaut de ce bloc" : "Déjà aux valeurs par défaut"}"><ha-icon icon="mdi:restore"></ha-icon>Par défaut</button>`;
  }

  _renderPrefs(r) {
    if (!r.managed) return `<div class="empty">Ajoutez la pièce à AVANTIUM pour régler ses préférences.</div>`;
    const p = r.prefs;
    const G = r.reference_k;
    const warmEnd = G - p.warm_offset_k;
    const coolEnd = G + p.cool_offset_k;
    const lights = r.house ? [] : this._active(r, "light");
    return `
      ${r.house ? "" : this._houseNote()}
      <div class="card ${this._inherited(r, "variateur") ? "inherited" : ""}">
        ${this._blockHead(r, "variateur", "mdi:knob", "Variateur et couleur", ["dimmer_temperature", "neutral_pct", "warm_offset_k", "cool_offset_k"])}
        <p class="subtitle">Ce que fait le variateur de la pièce en ambiance Naturel, en plus de régler la puissance.</p>
        ${this._prefToggle(r, "dimmer_temperature", "Le variateur change aussi la température", "Plus chaud quand on baisse, plus froid quand on monte, autour de la lumière naturelle.")}
        <div class="temp-preview ${p.dimmer_temperature ? "" : "off"}">
          <div class="temp-bar" style="background:${p.dimmer_temperature ? kelvinGradient(Math.max(1500, warmEnd), coolEnd) : kelvinToHex(G)}"><i style="left:${p.neutral_pct}%"></i></div>
          <div class="temp-scale"><span>Variateur 0 % · <b>${p.dimmer_temperature ? Math.max(1500, warmEnd) : G} K</b></span><span style="left:${p.neutral_pct}%">${p.neutral_pct} % · <b>${G} K</b><br><small>lumière naturelle actuelle</small></span><span>100 % · <b>${p.dimmer_temperature ? coolEnd : G} K</b></span></div>
        </div>
        <div class="prefs-grid ${p.dimmer_temperature ? "" : "dim"}">
          ${this._prefSlider(r, "neutral_pct", "Point neutre", "Position du variateur où la lumière est exactement la lumière naturelle.", 10, 90)}
          ${this._prefSlider(r, "warm_offset_k", "Écart chaud", "Combien la lumière se réchauffe variateur au minimum.", 0, 3000, 50)}
          ${this._prefSlider(r, "cool_offset_k", "Écart froid", "Combien la lumière se refroidit variateur au maximum.", 0, 3000, 50)}
        </div>
      </div>

      ${r.house ? "" : `<div class="card">
        <div class="kind-head"><ha-icon icon="mdi:chart-bell-curve-cumulative"></ha-icon><h2>Répartition des lampes</h2>${this._resetBtn(r, [], true)}${this._profileSwitch()}</div>
        <p class="subtitle">Chaque lampe a une <b>part</b> (sa puissance quand le variateur est à fond${this._profile === "sommeil" ? `, dans la limite du plafond Sommeil de ${p.sleep_ceiling} %` : ""}) et un <b>seuil</b> (la position du variateur où elle s'allume). Le graphique montre qui s'allume, et à quel niveau.</p>
        ${lights.length ? this._distributionChart(r, lights) : `<div class="empty">Aucune lampe confirmée dans la pièce.</div>`}
        <div class="zones">${lights.map((e, i) => this._zoneRow(e, i)).join("")}</div>
      </div>`}

      <div class="prefs-cols">
        <div class="card ${this._inherited(r, "sommeil") ? "inherited" : ""}">
          ${this._blockHead(r, "sommeil", "mdi:weather-night", "Sommeil", ["sleep_ceiling", "sleep_kelvin", "sleep_duration_min"])}
          <p class="subtitle">${r.house ? "Profil de nuit des chambres et coucher naturel." : r.bedroom ? "Profil de nuit de la chambre et coucher naturel." : "Activez le profil chambre (en haut) pour le coucher et le réveil naturels."}</p>
          ${this._prefSlider(r, "sleep_ceiling", "Plafond de puissance", "Puissance maximale de chaque lampe en Sommeil, variateur à fond.", 1, 100)}
          ${this._prefSlider(r, "sleep_kelvin", "Température", "Blanc très chaud conseillé la nuit.", 1500, 6500, 50)}
          ${this._prefSlider(r, "sleep_duration_min", "Durée du coucher naturel", "Temps pour descendre doucement jusqu'à l'extinction.", 1, 60)}
        </div>
        <div class="card ${this._inherited(r, "reveil") ? "inherited" : ""}">
          ${this._blockHead(r, "reveil", "mdi:weather-sunset-up", "Réveil", ["wakeup_enabled", "wakeup_time", "wakeup_duration_min", "wakeup_power"])}
          <p class="subtitle">Désactivé par défaut, pour ne réveiller personne sans le vouloir.</p>
          ${this._prefToggle(r, "wakeup_enabled", "Réveil programmé", "Lumière (et volets) qui montent progressivement avant l'heure.")}
          <div class="pref ${p.wakeup_enabled ? "" : "dim"}"><div class="pref-head"><label>Heure du réveil</label></div><input type="time" class="time" value="${p.wakeup_time}" data-do="pref" data-key="wakeup_time"></div>
          <div class="${p.wakeup_enabled ? "" : "dim"}">
            ${this._prefSlider(r, "wakeup_duration_min", "Durée de la montée", "La lumière commence à monter cette durée avant l'heure.", 1, 120)}
            ${this._prefSlider(r, "wakeup_power", "Puissance à l'heure du réveil", "Niveau atteint à la fin de la montée.", 1, 100)}
          </div>
        </div>
        <div class="card ${this._inherited(r, "presence") ? "inherited" : ""}">
          ${this._blockHead(r, "presence", "mdi:motion-sensor", "Présence", ["presence_delay_s", "absence_delay_s"])}
          <p class="subtitle">Quand allumer et éteindre automatiquement.</p>
          ${this._prefSlider(r, "presence_delay_s", "Délai avant allumage", "0 = immédiat dès qu'une présence est détectée.", 0, 60)}
          ${this._prefSlider(r, "absence_delay_s", "Délai d'absence", "Temps sans détection avant que le capteur passe à « Non détecté » et que la pièce s'éteigne.", 0, 3600, 10)}
        </div>
        ${this._autoPowerCard(r)}
      </div>
      ${this._coversCard(r)}
      ${r.house ? "" : `${this._orderCard(r)}
      ${this._scheduleCard(r)}`}
      <p class="hint center">${r.house ? "Les réglages sont enregistrés dès que vous relâchez un curseur, et s'appliquent aux pièces qui ne sont pas « sur mesure »." : "Les préférences sont enregistrées dès que vous relâchez un curseur ; le planning, avec son bouton Enregistrer."}</p>`;
  }

  // ----- shutters
  _coversCard(r) {
    if (!r.engine?.covers) return "";
    const p = r.prefs;
    const keys = ["covers_auto", "covers_open_offset_min", "covers_close_offset_min", "covers_override_min", "covers_close_on_sleep", "covers_wake_open", "covers_open_steps", "covers_open_duration_min", "covers_close_steps", "covers_close_duration_min"];
    return `<div class="card ${this._inherited(r, "volets") ? "inherited" : ""}">
      ${this._blockHead(r, "volets", "mdi:window-shutter-auto", "Volets", keys)}
      <p class="subtitle">Fermeture au coucher du soleil, ouverture au lever (sauf si la pièce dort). Toucher un volet met l'automatisme en pause.</p>
      ${this._prefToggle(r, "covers_auto", "Volets automatiques", "Sans cela, Avantium ne bouge jamais les volets de la pièce.")}
      <div class="prefs-grid ${p.covers_auto ? "" : "dim"}">
        ${this._prefSlider(r, "covers_open_offset_min", "Ouverture", "Décalage par rapport au lever du soleil.", -120, 120, 5)}
        ${this._prefSlider(r, "covers_close_offset_min", "Fermeture", "Décalage par rapport au coucher du soleil.", -120, 120, 5)}
        ${this._prefSlider(r, "covers_open_steps", "Crans à l'ouverture", "1 = ouverture d'un coup. 3 = 33 %, puis 67 %, puis 100 %.", 1, 10, 1)}
        ${p.covers_open_steps > 1 ? this._prefSlider(r, "covers_open_duration_min", "Durée de l'ouverture", "Temps entre le premier et le dernier cran.", 1, 120, 1) : ""}
        ${this._prefSlider(r, "covers_close_steps", "Crans à la fermeture", "1 = fermeture d'un coup. 3 = 67 %, puis 33 %, puis fermé.", 1, 10, 1)}
        ${p.covers_close_steps > 1 ? this._prefSlider(r, "covers_close_duration_min", "Durée de la fermeture", "Temps entre le premier et le dernier cran.", 1, 120, 1) : ""}
        ${this._prefSlider(r, "covers_override_min", "Pause après une commande manuelle", "Ensuite, Avantium reprend la règle du moment.", 5, 1440, 5)}
      </div>
      <div class="${p.covers_auto ? "" : "dim"}">
        ${this._prefToggle(r, "covers_close_on_sleep", "Fermer au Sommeil", "Les volets se ferment quand la pièce passe en Sommeil.")}
        ${r.bedroom ? this._prefToggle(r, "covers_wake_open", "Ouvrir au réveil", "Au début du réveil, avec les mêmes crans qu'à l'ouverture, seulement si le soleil est levé.") : ""}
      </div>
    </div>`;
  }

  // ----- ambiance order
  _orderedAmbiances(r) {
    const catalogue = this._data.ambiances || [];
    const byId = Object.fromEntries(catalogue.map((a) => [a.id, a]));
    const custom = (r.ambiance_order || []).filter((id) => byId[id]);
    return [...custom.map((id) => byId[id]), ...catalogue.filter((a) => !custom.includes(a.id))];
  }

  _orderCard(r) {
    const list = this._orderedAmbiances(r);
    if (!list.length) return "";
    const custom = (r.ambiance_order || []).length > 0;
    return `<div class="card">
      <div class="kind-head"><ha-icon icon="mdi:sort"></ha-icon><h2>Ordre des ambiances</h2><button class="reset-btn" data-do="reset-order" ${custom ? "" : "disabled"} title="${custom ? "Revenir à l'ordre du catalogue et aux ambiances récentes" : "Déjà l'ordre par défaut"}"><ha-icon icon="mdi:restore"></ha-icon>Par défaut</button></div>
      <p class="subtitle">${custom
        ? "Glissez pour réordonner. Les 5 premières s'affichent sur la carte de la pièce, les autres sont dans « Autres »."
        : "Par défaut, la carte montre Naturel, Blanc et vos ambiances récentes. Glissez une ambiance pour fixer votre propre ordre : les 5 premières s'afficheront sur la carte."}</p>
      <div class="order-list">${list.map((a, i) => `
        <div class="order-row ${custom && i < 5 ? "fav" : ""}" data-id="${esc(a.id)}" style="--c:${esc(a.color || "#888")}">
          <span class="grip" title="Glisser pour déplacer"><ha-icon icon="mdi:drag-vertical"></ha-icon></span>
          <span class="order-icon"><ha-icon icon="${esc(a.icon || "mdi:creation-outline")}"></ha-icon></span>
          <span class="order-name">${esc(a.name)}</span>
          ${custom && i < 5 ? `<span class="order-tag">Sur la carte</span>` : ""}
          <button class="order-btn" data-do="order-move" data-id="${esc(a.id)}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Monter"><ha-icon icon="mdi:chevron-up"></ha-icon></button>
          <button class="order-btn" data-do="order-move" data-id="${esc(a.id)}" data-dir="1" ${i === list.length - 1 ? "disabled" : ""} aria-label="Descendre"><ha-icon icon="mdi:chevron-down"></ha-icon></button>
        </div>`).join("")}</div>
    </div>`;
  }

  _orderStart(ev) {
    const grip = ev.target.closest?.(".order-row .grip") || (ev.composedPath?.() || []).find((n) => n.classList?.contains("grip"));
    if (!grip) return;
    const row = grip.closest(".order-row");
    const listEl = row.parentElement;
    ev.preventDefault();
    row.classList.add("dragging");
    this._orderDragging = true;
    const move = (e) => {
      const rows = [...listEl.querySelectorAll(".order-row")].filter((x) => x !== row);
      const after = rows.find((x) => { const b = x.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
      if (after) listEl.insertBefore(row, after); else listEl.appendChild(row);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      row.classList.remove("dragging");
      this._orderDragging = false;
      const ids = [...listEl.querySelectorAll(".order-row")].map((x) => x.dataset.id);
      const before = this._orderedAmbiances(this._room(this._view.area)).map((a) => a.id);
      if (ids.join() !== before.join()) this._act({ action: "set_ambiance_order", area_id: this._view.area, order: ids }, "Ordre enregistré");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  /** Popup with the card YAML, selected and ready to copy by hand. */
  // ----- physical controls: one action per gesture, with a learning mode
  _openCmd(entityId) {
    const root = this.shadowRoot;
    root.querySelector("dialog.cmd-pop")?.remove();
    const dlg = document.createElement("dialog");
    dlg.className = "cmd-pop";
    this._cmd = { entity_id: entityId, area: this._view.area, opened: Date.now() };
    dlg.addEventListener("click", (ev) => {
      if (ev.target === dlg) return dlg.close();
      const b = ev.target.closest("[data-cmd]");
      if (!b) return;
      if (b.dataset.cmd === "close") dlg.close();
      if (b.dataset.cmd === "defaults") this._saveCmd({});
    });
    dlg.addEventListener("change", (ev) => {
      const sel = ev.target.closest("select[data-gesture]");
      if (!sel) return;
      const mapping = { ...(this._cmdData()?.mapping || {}), [sel.dataset.gesture]: sel.value };
      this._saveCmd(mapping);
    });
    dlg.addEventListener("close", () => {
      clearInterval(this._cmdTimer);
      this._cmd = null;
      dlg.remove();
      this._render();
    });
    root.appendChild(dlg);
    this._fillCmd();
    dlg.showModal();
    // Learning mode: follow the gestures received while the popup is open.
    this._cmdTimer = setInterval(() => this._load(true), 1000);
  }

  _cmdData() {
    const r = this._data?.rooms.find((x) => x.area_id === this._cmd?.area);
    return r?.engine?.controls?.[this._cmd?.entity_id] || null;
  }

  async _saveCmd(mapping) {
    try {
      this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes: { action: "set_command", area_id: this._cmd.area, entity_id: this._cmd.entity_id, mapping } });
      this._store?.set(this._data);
      this._cmdNote = "Enregistré";
    } catch (err) {
      this._cmdNote = err.message || String(err);
    }
    this._fillCmd();
  }

  _fillCmd() {
    const dlg = this.shadowRoot.querySelector("dialog.cmd-pop");
    if (!dlg || !this._cmd) return;
    const ctl = this._cmdData();
    const st = this._hass.states[this._cmd.entity_id];
    const name = st?.attributes.friendly_name || this._cmd.entity_id;
    const last = ctl?.last;
    const fresh = last && Date.parse(last.at) > this._cmd.opened - 1000 && Date.now() - Date.parse(last.at) < 8000;
    const mapping = ctl?.mapping || {};
    const gestures = Object.keys(mapping);
    const focus = dlg.querySelector("select:focus")?.dataset.gesture;
    dlg.innerHTML = `
      <div class="cmd-head"><ha-icon icon="mdi:gesture-tap-button"></ha-icon>
        <div><div class="cmd-title">${esc(name)}</div><div class="hint">Choisissez ce que fait chaque geste dans la pièce.</div></div></div>
      <div class="learn ${fresh ? "hit" : ""}"><ha-icon icon="${fresh ? "mdi:check-circle" : "mdi:radar"}"></ha-icon>
        <span>${fresh ? `Reçu : <b>${esc(gestureName(last.type))}</b>` : "Appuyez sur la commande : le geste reçu s'allume ci-dessous."}</span></div>
      ${gestures.length ? `<div class="gestures">${gestures.map((g) => `
        <div class="gesture ${fresh && last.type === g ? "hit" : ""}">
          <div><b>${esc(gestureName(g))}</b><span class="eid">${esc(g)}</span></div>
          <select data-gesture="${esc(g)}">${CMD_ACTIONS.map(([id, label]) => `<option value="${id}" ${mapping[g] === id ? "selected" : ""}>${label}</option>`).join("")}</select>
        </div>`).join("")}</div>`
        : `<div class="empty">Cette commande n'annonce aucun geste. Appuyez dessus une fois : il apparaîtra ici.</div>`}
      <div class="yaml-actions"><span class="hint cmd-note">${esc(this._cmdNote || "")}</span><button class="small-btn" data-cmd="defaults"><ha-icon icon="mdi:restore"></ha-icon>Par défaut</button><button class="small-btn" data-cmd="close">Fermer</button></div>`;
    if (focus) dlg.querySelector(`select[data-gesture="${CSS.escape(focus)}"]`)?.focus();
    this._cmdNote = "";
  }

  _showYaml(yaml, copied) {
    const root = this.shadowRoot;
    root.querySelector("dialog.yaml-pop")?.remove();
    const dlg = document.createElement("dialog");
    dlg.className = "yaml-pop";
    dlg.innerHTML = `
      <div class="yaml-head">
        <ha-icon icon="${copied ? "mdi:check-circle" : "mdi:content-copy"}"></ha-icon>
        <div>
          <div class="yaml-title">${copied ? "Carte copiée" : "Code de la carte"}</div>
          <div class="hint">${copied ? "C'est aussi ci-dessous si besoin." : "Sélectionné : faites Ctrl+C."} Dans un tableau : Modifier › Ajouter une carte › Manuel, puis collez.</div>
        </div>
      </div>
      <textarea readonly spellcheck="false"></textarea>
      <div class="yaml-actions"><button class="small-btn" data-yaml="copy"><ha-icon icon="mdi:content-copy"></ha-icon>Copier</button><button class="small-btn" data-yaml="close">Fermer</button></div>`;
    const ta = dlg.querySelector("textarea");
    ta.value = yaml;
    ta.rows = Math.min(12, yaml.split("\n").length + 1);
    dlg.addEventListener("click", async (ev) => {
      if (ev.target === dlg) return dlg.close();
      const b = ev.target.closest("[data-yaml]");
      if (!b) return;
      if (b.dataset.yaml === "close") return dlg.close();
      ta.focus(); ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (_e) { ok = false; }
      if (!ok) ok = await copyText(yaml);
      b.innerHTML = ok ? '<ha-icon icon="mdi:check"></ha-icon>Copié' : "Ctrl+C";
    });
    dlg.addEventListener("close", () => dlg.remove());
    root.appendChild(dlg);
    dlg.showModal();
    ta.focus();
    ta.select();
  }

  // ----- planning
  _schedFor(r) {
    if (!this._sched || this._sched.area !== r.area_id) {
      const layer = (k) => Object.fromEntries(DAYS.map(([d]) => [d, toSlots(r.schedule[k][d])]));
      this._sched = { area: r.area_id, presence: layer("presence"), sleep: layer("sleep"), dirty: false };
    }
    return this._sched;
  }

  _scheduleCard(r) {
    const sc = this._schedFor(r);
    const hasSensor = this._active(r, "presence").length > 0;
    const now = new Date();
    const today = (now.getDay() + 6) % 7;
    const nowSlot = Math.floor((now.getHours() * 60 + now.getMinutes()) / 30);
    const tpl = this._data.schedule_templates || {};
    const use = hasSensor
      ? "Avec un capteur, le planning sert de filet de sécurité : délai d'extinction plus long pendant vos heures habituelles, et il prend le relais si le capteur ne répond plus."
      : r.manual_presence === "planning"
        ? "La présence de cette pièce suit ce planning (choix « Planning » dans le Pilotage)."
        : "Sans capteur, choisissez « Planning » dans le Pilotage pour que la présence suive cette grille.";
    return `<div class="card sched-card">
      <div class="kind-head"><ha-icon icon="mdi:calendar-clock"></ha-icon><h2>Habitudes de la semaine</h2>${r.schedule_saved ? "" : this._chip(["Modèle par défaut, pas encore enregistré", "muted"])}</div>
      <p class="subtitle">Quand la pièce est habituellement occupée, et quand on y dort. ${use}${r.bedroom ? " Dans une chambre, un allumage automatique pendant les heures de sommeil se fait en profil Sommeil." : ""}</p>
      <div class="sched-tools">
        <div class="segmented brush">${(r.bedroom ? [["presence", "Présence", "mdi:account"], ["sleep", "Sommeil", "mdi:weather-night"]] : [["presence", "Présence", "mdi:account"]]).map(([k, l, i]) => `<button data-do="brush" data-layer="${k}" class="${this._brush === k ? "active" : ""}"><i class="lg ${k}"></i>${l}</button>`).join("")}</div>
        <span class="hint">Cliquez ou glissez sur la grille pour peindre ; repassez pour effacer.</span>
        <span class="spacer"></span>
        <label class="tpl-label">Partir d'un modèle</label>
        <select data-do="sched-template"><option value="">Choisir…</option>${Object.entries(tpl).map(([k, t]) => `<option value="${esc(k)}">${esc(t.name)}</option>`).join("")}</select>
      </div>
      <div class="sched ${r.bedroom ? "" : "no-sleep"}" data-brush="${r.bedroom ? this._brush : "presence"}">
        <div class="sched-hours"><span></span>${Array.from({ length: 9 }, (_, i) => `<span style="left:calc(${(i * 3 * 100) / 24}% )">${String(i * 3).padStart(2, "0")}h</span>`).join("")}</div>
        ${DAYS.map(([d, label], di) => `<div class="sched-row ${di === today ? "today" : ""}"><span class="day">${label}</span><div class="cells">${Array.from({ length: SLOTS }, (_, i) => `<i class="cell ${sc.presence[d][i] ? "p" : ""} ${sc.sleep[d][i] ? "s" : ""} ${di === today && i === nowSlot ? "now" : ""} ${i % 6 === 0 ? "h3" : ""}" data-day="${d}" data-slot="${i}" title="${DAY_NAMES[di]} ${slotTime(i)} – ${slotTime(i + 1)}"></i>`).join("")}</div>
          <button class="icon-btn mini copy-day" data-do="copy-day" data-day="${d}" title="Copier ce jour sur les autres jours de semaine (ou du week-end)"><ha-icon icon="mdi:content-copy"></ha-icon></button></div>`).join("")}
      </div>
      <div class="sched-legend"><span><i class="lg presence"></i>Présence habituelle</span>${r.bedroom ? `<span><i class="lg sleep"></i>Sommeil</span><span><i class="lg both"></i>Les deux</span>` : ""}<span><i class="lg nowlg"></i>Maintenant</span>${r.bedroom ? "" : `<span>Le sommeil ne concerne que les chambres.</span>`}</div>
      ${hasSensor ? `<div class="prefs-grid sched-prefs">${this._prefToggle(r, "schedule_assist", "Aider le capteur", "Délai d'extinction allongé pendant les heures habituelles, planning si le capteur ne répond plus.")}
        <div class="${r.prefs.schedule_assist ? "" : "dim"}">${this._prefSlider(r, "schedule_absence_factor", "Délai allongé", `Pendant une plage habituelle : ${formatPref("absence_delay_s", r.prefs.absence_delay_s * r.prefs.schedule_absence_factor)} au lieu de ${formatPref("absence_delay_s", r.prefs.absence_delay_s)}.`, 1, 10)}</div></div>` : ""}
      ${r.bedroom ? this._prefToggle(r, "schedule_sleep_profile", "Profil Sommeil pendant les heures de sommeil", "Un allumage automatique la nuit reste doux, sans éblouir.") : ""}
      <div class="sched-save ${sc.dirty ? "show" : ""}"><span>Planning modifié</span><button class="btn ghost" data-do="sched-cancel">Annuler</button><button class="btn primary" data-do="sched-save"><ha-icon icon="mdi:content-save-outline"></ha-icon>Enregistrer</button></div>
    </div>`;
  }

  _paintStart(ev) {
    const cell = ev.target.closest?.(".cell");
    if (!cell || !this._sched) return;
    ev.preventDefault();
    if (!this._room(this._view.area)?.bedroom) this._brush = "presence";
    const layer = this._sched[this._brush][cell.dataset.day];
    this._painting = { value: !layer[Number(cell.dataset.slot)] };
    this._paintCell(cell);
  }

  _paintMove(ev) {
    if (!this._painting) return;
    const cell = ev.target.closest?.(".cell");
    if (cell) this._paintCell(cell);
  }

  _paintCell(cell) {
    const sc = this._sched;
    sc[this._brush][cell.dataset.day][Number(cell.dataset.slot)] = this._painting.value;
    cell.classList.toggle(this._brush === "presence" ? "p" : "s", this._painting.value);
    if (!sc.dirty) {
      sc.dirty = true;
      this.shadowRoot.querySelector(".sched-save")?.classList.add("show");
    }
  }

  _distributionChart(r, lights) {
    const W = 1040;
    const H = 260;
    const pad = { l: 44, r: 16, t: 14, b: 28 };
    const step = r.curve_step;
    const max = this._profile === "sommeil" ? Math.max(r.prefs.sleep_ceiling, 1) : 100;
    const x = (v) => pad.l + (v / 100) * (W - pad.l - pad.r);
    const y = (p) => H - pad.b - (p / max) * (H - pad.t - pad.b);
    const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(f * max)}" y2="${y(f * max)}" class="g"/><text x="${pad.l - 6}" y="${y(f * max) + 4}" text-anchor="end">${Math.round(f * max)}%</text>`).join("");
    const xs = [0, 25, 50, 75, 100].map((v) => `<text x="${x(v)}" y="${H - 6}" text-anchor="middle">${v}%</text>`).join("");
    const lines = lights.map((e, i) => {
      const pts = e.zone[this._profile].curve.map((p, k) => `${x(k * step).toFixed(1)},${y(p).toFixed(1)}`).join(" ");
      return `<polyline points="${pts}" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="2.5" stroke-linejoin="round"/>`;
    }).join("");
    const level = this._profile === "sommeil" ? r.prefs.sleep_power : r.prefs.standard_power;
    return `<div class="dist"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Puissance de chaque lampe selon la position du variateur">
      ${grid}${xs}<line x1="${x(level)}" x2="${x(level)}" y1="${pad.t}" y2="${H - pad.b}" class="now"/><text x="${x(level) + 4}" y="${pad.t + 10}" class="now-t">niveau mémorisé</text>${lines}
    </svg><div class="axis-label">Position du variateur →</div></div>`;
  }

  _zoneRow(e, i) {
    const z = e.zone[this._profile];
    return `<div class="zone" data-zone="${esc(e.entity_id)}">
      <div class="zone-name"><i style="background:${PALETTE[i % PALETTE.length]}"></i><div><b>${esc(e.name)}</b><span class="muted small">${esc(this._roleName(e.role))} · ${z.custom ? `personnalisé · <a data-do="reset-zone" data-entity="${esc(e.entity_id)}">valeurs du rôle</a>` : "valeurs du rôle"}</span></div></div>
      <div class="pref" data-out><div class="pref-head"><label>Part</label><output>${z.ratio} %</output></div><input type="range" min="0" max="100" step="5" value="${z.ratio}" data-field="ratio" data-do="zone"></div>
      <div class="pref" data-out><div class="pref-head"><label>S'allume à partir de</label><output>${z.threshold} %</output></div><input type="range" min="0" max="95" step="5" value="${z.threshold}" data-field="threshold" data-do="zone"></div>
    </div>`;
  }

  _eqRow(eq) {
    const id = `<div class="eq-name"><span class="dot ${eq.available ? "" : "off"}" title="${eq.available ? "Disponible" : "Indisponible"}"></span><div><div>${esc(eq.name)}</div><div class="eid">${esc(eq.entity_id)}</div></div></div>`;
    if (eq.excluded) {
      return `<div class="eq excluded">${id}<div class="muted small">Exclu : jamais piloté par AVANTIUM</div><div></div><div class="eq-actions">${this._infoBtn(eq.entity_id)}<button class="btn ghost" data-do="restore" data-entity="${esc(eq.entity_id)}">Réintégrer</button></div></div>`;
    }
    if (eq.source === "etiquette") {
      const cmd = eq.kind === "command" && eq.entity_id.startsWith("event.") && this._view.area
        ? `<button class="btn ghost cmd-btn" data-do="cmd-actions" data-entity="${esc(eq.entity_id)}" title="Choisir ce que fait chaque geste"><ha-icon icon="mdi:gesture-tap-button"></ha-icon>Actions</button>` : "";
      return `<div class="eq">${id}${this._roleSelect(eq, "role", eq.role, false)}<div class="caps">${this._caps(eq)}</div><div class="eq-actions">${cmd}${this._chip(["Étiquette", "label"], `title="Rôle donné par l'étiquette AVANTIUM"`)}${this._infoBtn(eq.entity_id)}<button class="icon-btn" title="Exclure" data-do="exclude" data-entity="${esc(eq.entity_id)}"><ha-icon icon="mdi:cancel"></ha-icon></button></div></div>`;
    }
    const [conf, tone] = CONFIDENCE[eq.confidence];
    return `<div class="eq proposed">${id}
      ${this._roleSelect(eq, "choice-role", this._choice(eq.entity_id).role, !eq.role)}
      <div class="caps">${this._caps(eq)}<div class="reason">${this._chip([conf, tone])} ${esc(eq.reason)}</div></div>
      <div class="eq-actions">${this._infoBtn(eq.entity_id)}<button class="btn primary" data-do="accept-row" data-entity="${esc(eq.entity_id)}">Ajouter</button><button class="btn ghost" data-do="exclude" data-entity="${esc(eq.entity_id)}">Exclure</button></div>
    </div>`;
  }

  // ----- assistant
  _renderAssistant() {
    const step = this._view.step ?? 0;
    const body = [this._stepLabels, this._stepRooms, this._stepEquipment, this._stepSummary][step].call(this);
    if (this._view.area) {
      return `<a class="back" data-do="back-room">‹ Retour à la pièce</a>${body}`;
    }
    return `
      <a class="back" data-do="${this._view.area ? "back-room" : "back"}">‹ ${this._view.area ? "Retour à la pièce" : "Quitter l'assistant"}</a>
      <div class="card">
        <h2>Assistant de configuration</h2>
        <p class="subtitle">Quatre étapes pour dire à AVANTIUM quelles pièces gérer et avec quels équipements. Tout reste modifiable ensuite.</p>
        <ol class="stepper">${STEPS.map((s, i) => `<li class="${i < step ? "done" : i === step ? "current" : ""}" ${i < step ? `data-do="step" data-step="${i}"` : ""}><span>${i < step ? "✓" : i + 1}</span>${s}</li>`).join("")}</ol>
      </div>
      ${body}`;
  }

  _nav(prev, next, nextLabel = "Continuer", nextAction = "step") {
    return `<div class="wizard-nav">${prev !== null ? `<button class="btn ghost" data-do="step" data-step="${prev}">Retour</button>` : "<span></span>"}<button class="btn primary" data-do="${nextAction}" ${next !== null ? `data-step="${next}"` : ""}>${nextLabel}</button></div>`;
  }

  _stepLabels() {
    const d = this._data;
    return `<div class="card">
      <h2>1. Les étiquettes AVANTIUM</h2>
      <p class="subtitle">AVANTIUM utilise des étiquettes Home Assistant standard. Une étiquette sur une pièce dit qu'elle est gérée ; une étiquette sur un équipement dit son rôle. Les étiquettes déjà présentes sont réutilisées.</p>
      <div class="labels">${d.labels.map((l) => `<div class="label-row"><span class="label-pill" style="--lc: var(--${l.color}-color, var(--primary-color))"><ha-icon icon="${l.icon}"></ha-icon>${esc(l.name)}</span><span class="muted small">${esc(l.description)}</span>${l.exists ? this._chip(["Présente", "ok"]) : this._chip(["À créer", "warn"])}</div>`).join("")}</div>
      ${d.missing_labels ? `<div class="wizard-nav"><span></span><button class="btn primary" data-do="create-labels">Créer les ${d.missing_labels} étiquettes et continuer</button></div>` : this._nav(null, 1)}
    </div>`;
  }

  _stepRooms() {
    const rooms = this._data.rooms;
    const row = (r) => {
      const lights = r.equipment.filter((e) => e.kind === "light" && !e.excluded).length;
      return `<div class="pick ${r.managed ? "on" : ""}">
        <label class="pick-main"><input type="checkbox" data-do="pick-area" data-area="${esc(r.area_id)}" ${r.managed ? "checked" : ""}>
        <div class="pick-text"><b>${esc(r.name)}</b><span class="muted small">${lights} lampe${lights > 1 ? "s" : ""} · ${r.equipment.length} équipement${r.equipment.length > 1 ? "s" : ""}${r.status === "candidate" && !r.managed ? " · proposée" : ""}</span></div></label>
        ${r.managed ? `<label class="toggle small-toggle" title="Profil chambre : sommeil et réveil naturel"><input type="checkbox" data-do="bedroom" data-area="${esc(r.area_id)}" ${r.bedroom ? "checked" : ""}><span>Chambre</span></label>` : ""}
      </div>`;
    };
    const useful = rooms.filter((r) => r.status !== "autre");
    const others = rooms.filter((r) => r.status === "autre");
    return `<div class="card">
      <h2>2. Les pièces à gérer</h2>
      <p class="subtitle">Cochez les pièces qu'AVANTIUM doit prendre en charge. Activez « Chambre » pour les pièces où l'on dort : elles auront le sommeil et le réveil naturel.</p>
      <div class="picks">${useful.map(row).join("") || `<p class="empty">Aucune pièce avec des lampes. Placez vos lampes dans des pièces Home Assistant.</p>`}</div>
      ${others.length ? `<details class="others"><summary>Pièces sans lampe (${others.length})</summary><div class="picks">${others.map(row).join("")}</div></details>` : ""}
      ${this._nav(0, 2)}
    </div>`;
  }

  _stepEquipment() {
    const only = this._view.area;
    const managed = this._data.rooms.filter((r) => (only ? r.area_id === only : r.managed));
    const sections = managed.map((r) => {
      const pending = this._pending(r);
      const done = r.equipment.filter((e) => e.source === "etiquette" && !e.excluded).length;
      return `<div class="wiz-room"><div class="kind-head"><h3>${esc(r.name)}</h3><span class="muted small">${done} déjà confirmé${done > 1 ? "s" : ""}${pending.length ? ` · ${pending.length} proposé${pending.length > 1 ? "s" : ""}` : ""}</span>
          ${pending.length > 1 ? `<span class="spacer"></span><button class="btn ghost small-btn" data-do="check-all" data-area="${esc(r.area_id)}">Tout cocher</button><button class="btn ghost small-btn" data-do="uncheck-all" data-area="${esc(r.area_id)}">Tout décocher</button>` : ""}</div>
        ${pending.length ? pending.map((eq) => {
          const c = this._choice(eq.entity_id);
          const [conf, tone] = CONFIDENCE[eq.confidence];
          return `<div class="wiz-eq ${c.include ? "" : "skipped"}">
            <label class="check"><input type="checkbox" data-do="choice-include" data-entity="${esc(eq.entity_id)}" ${c.include ? "checked" : ""}></label>
            <div class="eq-name"><div><div>${esc(eq.name)}</div><div class="eid">${esc(eq.entity_id)}</div></div></div>
            ${this._roleSelect(eq, "choice-role", c.role, !eq.role)}
            <div class="reason">${this._chip([conf, tone])} ${esc(eq.reason)}</div>
          </div>`;
        }).join("") : `<p class="muted small">Rien de nouveau à confirmer.</p>`}
      </div>`;
    });
    return `<div class="card">
      <h2>${only ? `Équipements proposés · ${esc(managed[0]?.name || "")}` : "3. Les équipements"}</h2>
      <p class="subtitle">${only ? "Cochez seulement ceux qu'Avantium doit utiliser. « Tout décocher » permet de repartir de zéro pour n'en confirmer qu'un. " : ""}Pour chaque pièce, AVANTIUM propose un rôle. Les propositions « À préciser » sont décochées : cochez-les si l'équipement doit servir. Ce qui reste décoché n'est pas modifié.</p>
      ${sections.join("") || `<p class="empty">Aucune pièce cochée à l'étape précédente.</p>`}
      ${only ? `<div class="wizard-nav"><button class="btn ghost" data-do="back-room">Retour à la pièce</button><button class="btn primary" data-do="confirm-equipment">Appliquer les étiquettes</button></div>` : this._nav(1, null, "Appliquer les étiquettes", "confirm-equipment")}
    </div>`;
  }

  _stepSummary() {
    const managed = this._data.rooms.filter((r) => r.managed);
    return `<div class="card">
      <h2>4. Vérification</h2>
      <p class="subtitle">Le bilan de chaque pièce. Validez celles qui sont prêtes ; vous pourrez ajuster les autres depuis leur fiche.</p>
      ${managed.map((r) => {
        const blocking = r.checks.some((c) => c.level === "bloquant");
        return `<div class="summary">
          <div class="summary-head"><h3>${esc(r.name)}</h3>${r.bedroom ? this._chip(["Chambre", "info"]) : ""}${this._chip(VALIDATION[r.validation])}
            <span class="spacer"></span><button class="btn ghost" data-do="open" data-area="${esc(r.area_id)}">Ouvrir la fiche</button>
            <button class="btn primary" data-do="validate" data-area="${esc(r.area_id)}" ${blocking || r.validation === "validee" ? "disabled" : ""}>${r.validation === "validee" ? "Validée" : "Valider"}</button></div>
          <ul class="checks">${r.checks.map((c) => `<li class="${c.level}"><ha-icon icon="${c.level === "bloquant" ? "mdi:close-circle" : c.level === "ok" ? "mdi:check-circle" : "mdi:alert-circle-outline"}"></ha-icon><span>${esc(c.text)}</span></li>`).join("")}</ul>
        </div>`;
      }).join("") || `<p class="empty">Aucune pièce gérée.</p>`}
      ${this._nav(2, null, "Terminer", "finish")}
    </div>`;
  }
}

const STYLES = `
  select option, select optgroup { background-color: var(--card-background-color, #1c1f26); color: var(--primary-text-color, #e8eaed); }
  select option:checked { background-color: var(--primary-color, #03a9f4); color: #fff; }
  select option:disabled { color: var(--secondary-text-color, #9aa0a6); }
  :host { display: block; }
  .card.inherited .prefs-grid, .card.inherited .pref, .card.inherited .pref-toggle, .card.inherited .temp-preview { opacity: .6; transition: opacity .2s; }
  .card.inherited:hover .prefs-grid, .card.inherited:hover .pref, .card.inherited:hover .pref-toggle, .card.inherited:hover .temp-preview { opacity: .85; }
  .custom-toggle { margin-left: auto; }
  .search-box { display: flex; align-items: center; gap: 8px; background: var(--av-surface-2, rgba(127,127,127,.12)); border-radius: 12px; padding: 0 12px; margin: 8px 0; }
  .search-box input { flex: 1; border: 0; background: transparent; color: inherit; font: inherit; height: 40px; outline: none; }
  .search-box ha-icon { --mdc-icon-size: 20px; opacity: .6; }
  .hit { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 0; border-top: 1px solid rgba(127,127,127,.12); }
  .hit .eq-name { flex: 1 1 200px; min-width: 0; }
  .hit .sel { width: auto; flex: 0 0 170px; }
  .add-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 10px; }
  .wiz-room .kind-head .spacer { flex: 1; }
  .wiz-room .kind-head .small-btn { margin-left: 6px; }
  .busy { opacity: .7; pointer-events: none; transition: opacity .2s; }
  .small { font-size: 12px; }
  .btn { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 36px; padding: 0 16px; border-radius: 10px; font-size: 13px; font-weight: 500; background: var(--secondary-background-color); color: var(--primary-text-color); white-space: nowrap; transition: filter .15s, background .15s; }
  .btn:hover { filter: brightness(1.15); }
  .btn.primary { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .btn.ghost { background: transparent; border: 1px solid var(--divider-color); color: var(--secondary-text-color); }
  .btn[disabled] { opacity: .4; cursor: default; filter: none; }
  .btn.wide { width: 100%; box-sizing: border-box; margin-top: 8px; }
  .btn ha-icon { --mdc-icon-size: 18px; }
  .sub-hint { margin: 14px 0 2px; font-weight: 500; }
  .pref-title { font-size: 14px; font-weight: 500; margin: 18px 0 4px; }
  .prio .order-row { cursor: default; }
  .prio .order-row.unused { opacity: .45; }
  .prio-n { width: 20px; text-align: center; font-weight: 600; color: var(--secondary-text-color); }
  .order-name small { display: block; font-size: 11px; color: var(--secondary-text-color); margin-top: 2px; }
  .card.wide { grid-column: 1 / -1; }
  .pref-select { font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--secondary-background-color); border: none; border-radius: 10px; padding: 8px 10px; width: 100%; margin: 6px 0 2px; }
  .segmented { display: inline-flex; padding: 3px; border-radius: 12px; background: var(--secondary-background-color); gap: 3px; margin-left: auto; }
  .segmented button { all: unset; cursor: pointer; display: flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 9px; font-size: 13px; color: var(--secondary-text-color); }
  .segmented button.active { background: var(--card-background-color); color: var(--primary-text-color); box-shadow: 0 1px 4px rgba(0,0,0,.3); }
  .segmented ha-icon { --mdc-icon-size: 16px; }
  .dimmer-row { display: flex; align-items: baseline; gap: 12px; margin-top: 6px; }
  .big-level { font-size: 34px; font-weight: 300; font-variant-numeric: tabular-nums; }
  .prefs-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px 28px; margin-top: 8px; transition: opacity .2s; }
  .prefs-cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; align-items: start; }
  .prefs-cols .card { margin-bottom: 0; }
  .dim { opacity: .45; }
  .pref { margin: 12px 0 4px; }
  .pref-head { display: flex; justify-content: space-between; align-items: baseline; font-size: 14px; }
  .pref-head output { font-weight: 500; font-variant-numeric: tabular-nums; }
  .pref input[type=range] { width: 100%; margin: 8px 0 2px; accent-color: var(--primary-color); }
  .pref-toggle { margin: 6px 0 10px; }
  .time { margin-top: 8px; height: 38px; border-radius: 8px; border: 1px solid var(--divider-color); background: var(--secondary-background-color); color: var(--primary-text-color); padding: 0 10px; font-size: 16px; color-scheme: dark; }
  .temp-preview { margin: 14px 0 6px; }
  .temp-bar { position: relative; height: 16px; border-radius: 8px; }
  .temp-bar i { position: absolute; top: -4px; bottom: -4px; width: 3px; border-radius: 2px; background: #fff; box-shadow: 0 0 6px rgba(0,0,0,.6); transform: translateX(-50%); }
  .temp-preview.off .temp-bar i { display: none; }
  .temp-scale { position: relative; height: 34px; margin-top: 6px; font-size: 11px; color: var(--secondary-text-color); }
  .temp-scale span { position: absolute; top: 0; }
  .temp-scale span:first-child { left: 0; }
  .temp-scale span:nth-child(2) { transform: translateX(-50%); text-align: center; }
  .temp-scale span:last-child { right: 0; }
  .temp-scale b { color: var(--primary-text-color); font-weight: 500; }
  .temp-preview.off .temp-scale span:nth-child(2) { display: none; }
  .dist svg { width: 100%; height: auto; display: block; }
  .dist text { fill: var(--secondary-text-color); font-size: 11px; }
  .dist .g { stroke: var(--divider-color); stroke-width: 1; }
  .dist .now { stroke: var(--primary-color); stroke-dasharray: 4 4; stroke-width: 1.5; }
  .dist .now-t { fill: var(--primary-color); font-size: 10px; }
  .axis-label { text-align: right; font-size: 11px; color: var(--secondary-text-color); margin-top: -2px; }
  .zones { display: flex; flex-direction: column; margin-top: 8px; }
  .zone { display: grid; grid-template-columns: minmax(0, 1.2fr) 1fr 1fr; gap: 24px; align-items: center; padding: 6px 0; border-top: 1px solid var(--divider-color); }
  @media (max-width: 760px) { .zone { grid-template-columns: 1fr; gap: 0; } }
  .zone-name { display: flex; gap: 10px; align-items: center; }
  .zone-name i { width: 12px; height: 12px; border-radius: 3px; flex: none; }
  .zone-name div { display: flex; flex-direction: column; }
  .zone-name a { color: var(--primary-color); cursor: pointer; }
  .center { text-align: center; margin: 16px 0; }
  .hidden { display: none !important; }
  .config-bar { display: flex; justify-content: flex-end; margin: 0 0 12px; }
  .manual-presence { margin: 6px 0 0; align-self: flex-start; }
  .usage { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 10px; }
  .ucard { position: relative; overflow: hidden; display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 10px 12px; border-radius: 22px; cursor: pointer; background: var(--card-background-color); transition: background .3s; }
  .ucard.lit { background: linear-gradient(90deg, color-mix(in srgb, var(--glow) 16%, transparent) calc(var(--lvl) * 1%), transparent calc(var(--lvl) * 1%)), var(--card-background-color); }
  .ucard:hover { background-color: color-mix(in srgb, var(--card-background-color) 92%, white); }
  .uinfo { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .uinfo b { font-size: 15px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .uinfo span { font-size: 12px; color: var(--secondary-text-color); display: flex; align-items: center; gap: 5px; white-space: nowrap; }
  .uinfo span b { font-size: 12px; color: var(--glow); }
  .pdot { width: 7px; height: 7px; border-radius: 50%; background: var(--disabled-color, #666); display: inline-block; }
  .pdot.on { background: #66bb6a; box-shadow: 0 0 6px #66bb6a; }
  .plan-slot avantium-plan-card { --avantium-plan-max-height: 72vh; }
  .view-switch { display: flex; justify-content: flex-end; margin: 0 0 12px; }
  .view-switch .seg { display: inline-flex; gap: 4px; background: rgba(255,255,255,.04); border-radius: 999px; padding: 4px; }
  .view-switch button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; border-radius: 999px; font-size: 13px; color: var(--secondary-text-color); }
  .view-switch button.active { background: rgba(144,202,249,.16); color: #90caf9; }
  .view-switch ha-icon { --mdc-icon-size: 16px; }
  .usage-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 40px; text-align: center; }
  .usage-empty ha-icon { --mdc-icon-size: 40px; color: var(--primary-color); }
  .order-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
  .order-row { display: flex; align-items: center; gap: 10px; padding: 6px 8px 6px 4px; border-radius: 14px; background: var(--secondary-background-color, #262a33); user-select: none; }
  .order-row.fav { background: color-mix(in srgb, var(--c) 12%, var(--secondary-background-color, #262a33)); }
  .order-row.dragging { opacity: .85; box-shadow: 0 8px 24px rgba(0,0,0,.45); transform: scale(1.01); }
  .order-row .grip { cursor: grab; touch-action: none; color: var(--secondary-text-color); display: flex; padding: 4px; }
  .order-row.dragging .grip { cursor: grabbing; }
  .order-icon { width: 32px; height: 32px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--c) 22%, transparent); color: var(--c); --mdc-icon-size: 18px; }
  .order-name { flex: 1; font-size: 14px; }
  .order-tag { font-size: 11px; color: var(--secondary-text-color); padding: 2px 8px; border-radius: 10px; background: rgba(255,255,255,.06); }
  .order-btn { border: none; background: none; color: var(--secondary-text-color); cursor: pointer; padding: 2px; display: flex; border-radius: 8px; }
  .order-btn:hover:not([disabled]) { background: rgba(255,255,255,.08); color: var(--primary-text-color); }
  .order-btn[disabled] { opacity: .25; cursor: default; }
  dialog.yaml-pop { border: none; border-radius: 20px; padding: 18px; width: min(520px, 92vw); background: var(--card-background-color, #1c1f26); color: var(--primary-text-color); box-shadow: 0 20px 60px rgba(0,0,0,.5); }
  dialog.yaml-pop::backdrop, dialog.cmd-pop::backdrop { background: rgba(0,0,0,.55); }
  dialog.cmd-pop { border: none; border-radius: 20px; padding: 18px; width: min(560px, 94vw); background: var(--card-background-color, #1c1f26); color: var(--primary-text-color); box-shadow: 0 20px 60px rgba(0,0,0,.5); }
  .cmd-head { display: flex; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
  .cmd-head ha-icon { color: var(--primary-color); }
  .cmd-title { font-size: 16px; font-weight: 500; margin-bottom: 2px; }
  .learn { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 14px; font-size: 13px; background: var(--secondary-background-color); color: var(--secondary-text-color); margin-bottom: 12px; transition: background .3s; }
  .learn.hit { background: color-mix(in srgb, #66bb6a 20%, var(--secondary-background-color)); color: var(--primary-text-color); }
  .learn.hit ha-icon { color: #66bb6a; }
  .gestures { display: flex; flex-direction: column; gap: 8px; max-height: 50vh; overflow: auto; }
  .gesture { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border-radius: 14px; background: var(--secondary-background-color); transition: background .3s, box-shadow .3s; }
  .gesture > div { display: flex; flex-direction: column; min-width: 0; }
  .gesture .eid { font-size: 11px; color: var(--secondary-text-color); }
  .gesture.hit { background: color-mix(in srgb, #66bb6a 22%, var(--secondary-background-color)); box-shadow: 0 0 0 2px #66bb6a inset; }
  .gesture select { font: inherit; font-size: 13px; color: var(--primary-text-color); background: var(--card-background-color); border: none; border-radius: 10px; padding: 8px 10px; min-width: 200px; }
  .cmd-note { margin-right: auto; align-self: center; }
  .cmd-btn ha-icon { --mdc-icon-size: 16px; }
  .yaml-head { display: flex; gap: 12px; align-items: flex-start; margin-bottom: 12px; }
  .yaml-head ha-icon { color: var(--primary-color); }
  .yaml-title { font-size: 16px; font-weight: 500; margin-bottom: 2px; }
  dialog.yaml-pop textarea { width: 100%; box-sizing: border-box; border: none; border-radius: 12px; padding: 12px; background: var(--secondary-background-color, #262a33); color: var(--primary-text-color); font: 13px/1.5 ui-monospace, Consolas, monospace; resize: vertical; }
  .yaml-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
  .yaml-actions button { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border: none; border-radius: 17px; background: var(--secondary-background-color, #262a33); color: var(--primary-text-color); font: inherit; font-size: 13px; cursor: pointer; }
  .yaml-actions button[data-yaml="copy"] { background: var(--primary-color); color: #fff; }
  .yaml-actions ha-icon { --mdc-icon-size: 16px; }
  .reset-btn { all: unset; cursor: pointer; margin-left: auto; display: inline-flex; align-items: center; gap: 5px; padding: 5px 10px; border-radius: 10px; font-size: 12px; color: var(--secondary-text-color); background: color-mix(in srgb, var(--primary-text-color) 7%, transparent); }
  .reset-btn ha-icon { --mdc-icon-size: 15px; }
  .reset-btn:hover:not([disabled]) { color: var(--primary-text-color); }
  .reset-btn[disabled] { opacity: .35; cursor: default; }
  .kind-head .reset-btn + .segmented, .kind-head .reset-btn + * { margin-left: 8px; }
  .subtabs { display: flex; gap: 4px; margin: 0 0 16px; border-bottom: 1px solid var(--divider-color); }
  .subtabs button { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; padding: 12px 18px; font-size: 14px; color: var(--secondary-text-color); border-bottom: 2px solid transparent; }
  .subtabs button.active { color: var(--primary-color); border-bottom-color: var(--primary-color); }
  .subtabs ha-icon { --mdc-icon-size: 18px; }
  .more-equipment { margin: 0 0 16px; }
  .icon-btn.info:hover { color: var(--primary-color); }
  .icon-btn.mini { width: 24px; height: 24px; }
  .icon-btn.mini ha-icon { --mdc-icon-size: 14px; }
  .engine-card { position: relative; overflow: hidden; margin-bottom: 16px; transition: box-shadow .4s, border-color .4s; }
  .engine-card.on { border-color: color-mix(in srgb, var(--glow) 55%, var(--divider-color)); box-shadow: 0 0 40px -14px var(--glow); }
  .engine-card::before { content: ""; position: absolute; inset: -40% auto auto -10%; width: 360px; height: 360px; border-radius: 50%; background: radial-gradient(circle, color-mix(in srgb, var(--glow) 22%, transparent), transparent 70%); pointer-events: none; opacity: 0; transition: opacity .5s; }
  .engine-card.on::before { opacity: 1; }
  .engine-top { position: relative; display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
  .power { all: unset; cursor: pointer; width: 64px; height: 64px; border-radius: 50%; display: grid; place-items: center; background: var(--secondary-background-color); color: var(--secondary-text-color); border: 1px solid var(--divider-color); transition: all .25s; }
  .power ha-icon { --mdc-icon-size: 30px; }
  .power:hover { filter: brightness(1.2); }
  .power[disabled] { opacity: .4; cursor: default; }
  .engine-card.on .power { background: var(--glow); color: #1a1a1a; border-color: transparent; box-shadow: 0 0 24px -4px var(--glow); }
  .engine-state { flex: 1; min-width: 220px; display: flex; flex-direction: column; gap: 6px; }
  .engine-title { font-size: 24px; font-weight: 300; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .engine-title .muted { font-size: 20px; }
  .amb-pill { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 500; padding: 4px 10px 4px 8px; border-radius: 999px; background: color-mix(in srgb, var(--c) 18%, transparent); color: var(--c); }
  .amb-pill ha-icon { --mdc-icon-size: 15px; }
  .engine-reason { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--secondary-text-color); }
  .engine-reason ha-icon { --mdc-icon-size: 16px; }
  .control-seg { margin-left: auto; }
  .engine-hint { position: relative; margin: 14px 0 4px; }
  .amb-label { position: relative; font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: var(--secondary-text-color); margin: 16px 0 8px; }
  .ambiances { position: relative; display: flex; flex-wrap: wrap; gap: 8px; }
  .amb { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px 6px 6px; border-radius: 999px; border: 1px solid var(--divider-color); font-size: 13px; background: var(--secondary-background-color); transition: all .2s; }
  .amb:hover { border-color: color-mix(in srgb, var(--c) 60%, var(--divider-color)); }
  .amb-dot { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--c) 25%, transparent); color: var(--c); }
  .amb-dot ha-icon { --mdc-icon-size: 15px; }
  .amb.active { border-color: var(--c); background: color-mix(in srgb, var(--c) 14%, var(--card-background-color)); box-shadow: 0 0 18px -6px var(--c); }
  .amb.active .amb-dot { background: var(--c); color: #1a1a1a; }
  .white-pref { position: relative; margin-top: 14px; }
  .effects { position: relative; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .effect { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 4px 10px; border-radius: 8px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .effect b { color: var(--primary-text-color); font-weight: 500; }
  .effect ha-icon { --mdc-icon-size: 14px; }
  .ufoot { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
  .umode { font-size: 12px; color: var(--secondary-text-color); }
  .upower { all: unset; cursor: pointer; flex: none; width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.06); color: var(--secondary-text-color); transition: all .2s; }
  .upower ha-icon { --mdc-icon-size: 20px; }
  .ucover { all: unset; cursor: pointer; flex: none; height: 36px; padding: 0 12px 0 10px; border-radius: 19px; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--secondary-text-color); background: linear-gradient(90deg, color-mix(in srgb, #4fc3f7 32%, transparent) calc(var(--pos) * 1%), transparent calc(var(--pos) * 1%)), var(--secondary-background-color); transition: all .2s; }
  .ucover ha-icon { --mdc-icon-size: 18px; }
  .ucover.open { color: #4fc3f7; }
  .ucover.partial span { font-weight: 600; }
  .ulock { flex: none; height: 36px; min-width: 36px; padding: 0 8px; box-sizing: border-box; border-radius: 19px; display: inline-flex; align-items: center; justify-content: center; gap: 3px; font-size: 12px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .ulock ha-icon { --mdc-icon-size: 18px; }
  .ulock.open { color: #ffb74d; background: color-mix(in srgb, #ffb74d 14%, var(--secondary-background-color)); }
  .ulock.unknown { opacity: .6; }
  .upower.on { background: var(--glow); color: #1a1a1a; box-shadow: 0 0 16px -4px var(--glow); }
  .sched-card { --pc: #4fc3f7; --sc: #9575cd; }
  .sched-tools { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
  .sched-tools .segmented { margin-left: 0; }
  .sched-tools .spacer { flex: 1; }
  .tpl-label { font-size: 13px; color: var(--secondary-text-color); }
  .sched-tools select { font: inherit; font-size: 13px; color: var(--primary-text-color); background: var(--secondary-background-color); border: 1px solid var(--divider-color); border-radius: 10px; padding: 7px 10px; }
  .lg { display: inline-block; width: 12px; height: 12px; border-radius: 4px; }
  .lg.presence { background: var(--pc); }
  .lg.sleep { background: var(--sc); }
  .lg.both { background: linear-gradient(135deg, var(--pc) 50%, var(--sc) 50%); }
  .lg.nowlg { background: transparent; box-shadow: inset 0 0 0 2px #fff; }
  .sched { user-select: none; touch-action: none; }
  .sched-hours { position: relative; height: 18px; margin-left: 46px; margin-right: 34px; font-size: 11px; color: var(--secondary-text-color); }
  .sched-hours span { position: absolute; transform: translateX(-50%); }
  .sched-hours span:first-child { display: none; }
  .sched-row { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
  .sched-row .day { width: 38px; font-size: 13px; color: var(--secondary-text-color); }
  .sched-row.today .day { color: var(--primary-text-color); font-weight: 600; }
  .cells { flex: 1; display: grid; grid-template-columns: repeat(48, 1fr); gap: 2px; }
  .cell { height: 26px; border-radius: 4px; background: var(--secondary-background-color); cursor: crosshair; transition: background .12s; }
  .cell.h3 { box-shadow: inset 1px 0 0 rgba(255,255,255,.08); }
  .cell:hover { filter: brightness(1.4); }
  .cell.p { background: color-mix(in srgb, var(--pc) 75%, transparent); }
  .cell.s { background: color-mix(in srgb, var(--sc) 75%, transparent); }
  .no-sleep .cell.s:not(.p) { background: var(--secondary-background-color); }
  .no-sleep .cell.p.s { background: color-mix(in srgb, var(--pc) 75%, transparent); }
  .cell.p.s { background: linear-gradient(135deg, color-mix(in srgb, var(--pc) 80%, transparent) 50%, color-mix(in srgb, var(--sc) 80%, transparent) 50%); }
  .cell.now { box-shadow: inset 0 0 0 2px #fff; }
  .sched[data-brush=presence] .cell:hover { outline: 1px solid var(--pc); }
  .sched[data-brush=sleep] .cell:hover { outline: 1px solid var(--sc); }
  .copy-day { opacity: .5; }
  .copy-day:hover { opacity: 1; }
  .sched-legend { display: flex; gap: 18px; flex-wrap: wrap; font-size: 12px; color: var(--secondary-text-color); margin: 12px 0 6px 46px; }
  .sched-legend span { display: inline-flex; align-items: center; gap: 6px; }
  .sched-prefs { margin-top: 12px; }
  .sched-save { display: none; align-items: center; gap: 10px; margin-top: 14px; padding: 10px 14px; border-radius: 12px; background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
  .sched-save.show { display: flex; }
  .sched-save span { flex: 1; font-size: 13px; }
  .ha-ent { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-top: 1px solid var(--divider-color); }
  .ha-ent > ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); }
  .ha-ent span { flex: 1; display: flex; flex-direction: column; min-width: 0; font-size: 13px; }
  .ha-ent small { color: var(--secondary-text-color); font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
  .pilot-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
  .pilot-bar .segmented { margin-left: 0; }
  .pilot-bar .hint { flex: 1; display: inline-flex; align-items: center; gap: 4px; }
  .pilot-bar .hint ha-icon { --mdc-icon-size: 14px; }
  .pilot-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-bottom: 16px; }
  .pilot-cards.compact { grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
  .pilot-cards.detaille .slot:first-child, .pilot-cards.detaille .slot:nth-child(2) { grid-column: 1 / -1; }
  .wide-slot { grid-column: 1 / -1; }
  .pilot-main { max-width: 560px; margin: 0 auto 16px; }
  .pilot-covers { display: flex; flex-direction: column; gap: 10px; }
  .cards-row { display: grid; grid-template-columns: 220px minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; padding: 18px 0; border-top: 1px solid var(--divider-color); }
  .cards-label { display: flex; flex-direction: column; gap: 4px; }
  .cards-label b { font-size: 15px; } .cards-label small { font-size: 12px; color: var(--secondary-text-color); line-height: 1.4; }
  .cards-label code { font-size: 11px; color: var(--secondary-text-color); margin-top: 4px; }
  @media (max-width: 900px) { .cards-row { grid-template-columns: 1fr; } }
  .slot-bar { display: flex; align-items: center; justify-content: space-between; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--secondary-text-color); margin: 0 6px 6px; }
  .slot-bar .icon-btn { opacity: .55; }
  .slot:hover .slot-bar .icon-btn { opacity: 1; }
  @media (max-width: 760px) { .pilot-cards { grid-template-columns: 1fr; } }
  .pilot-notice { background: rgba(156,39,176,.10); }
  .pilot-notice ha-icon { color: #ce93d8; }
  .pilot-top { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin-bottom: 16px; }
  .tile { background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 14px; padding: 16px 18px; display: flex; flex-direction: column; gap: 8px; transition: border-color .3s, box-shadow .3s; }
  .tile-head { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--secondary-text-color); }
  .tile-head ha-icon { --mdc-icon-size: 18px; }
  .tile-value { font-size: 26px; font-weight: 300; display: flex; align-items: center; gap: 10px; font-variant-numeric: tabular-nums; }
  .tile-sub { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--secondary-text-color); }
  .tile[data-live-presence].on { border-color: rgba(102,187,106,.6); box-shadow: 0 0 24px -8px rgba(102,187,106,.6); }
  .tile[data-live-presence].on .presence-value { color: #81c784; }
  .sensor-line { display: inline-flex; align-items: center; gap: 6px; }
  .sensor-line .dot { background: var(--disabled-color, #777); }
  .sensor-line.on .dot { background: #66bb6a; box-shadow: 0 0 8px #66bb6a; }
  .ref-swatch { width: 22px; height: 22px; border-radius: 50%; display: inline-block; box-shadow: 0 0 14px 2px currentColor; color: transparent; }
  .track { position: relative; margin: 10px 0 6px; }
  .track input[type=range], .ltile input[type=range] { -webkit-appearance: none; appearance: none; width: 100%; height: 12px; border-radius: 6px; background: var(--track, var(--secondary-background-color)); outline: none; margin: 4px 0 10px; }
  .track input.dimmer { height: 18px; border-radius: 9px; background: linear-gradient(90deg, #2a2d35, #ffe9b0); }
  input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 22px; height: 22px; border-radius: 50%; background: #fff; border: 3px solid var(--card-background-color); box-shadow: 0 1px 6px rgba(0,0,0,.5); cursor: grab; }
  input[type=range]::-moz-range-thumb { width: 18px; height: 18px; border-radius: 50%; background: #fff; border: 3px solid var(--card-background-color); box-shadow: 0 1px 6px rgba(0,0,0,.5); cursor: grab; }
  input[type=range][disabled] { opacity: .4; }
  .ltile input.bri { background: linear-gradient(90deg, #2a2d35, #fff3c4); }
  .scale { display: flex; justify-content: space-between; font-size: 11px; color: var(--secondary-text-color); }
  .commands { display: flex; flex-direction: column; gap: 6px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--divider-color); }
  .command { display: flex; align-items: center; gap: 10px; font-size: 13px; }
  .command ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .command .cmd-state { margin-left: auto; }
  .pilot-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
  .ltile { background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 14px; padding: 14px 16px; transition: border-color .3s; }
  .ltile.on { border-color: color-mix(in srgb, var(--bulb, #ffd54f) 45%, var(--divider-color)); }
  .ltile.unavailable { opacity: .5; }
  .ltile-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
  .ltile-name { flex: 1; display: flex; flex-direction: column; min-width: 0; }
  .bulb { all: unset; cursor: pointer; width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; background: var(--secondary-background-color); color: var(--secondary-text-color); flex: none; transition: background .3s, color .3s, box-shadow .3s; }
  .ltile.on .bulb { --bulb-c: var(--bulb, #ffd54f); background: color-mix(in srgb, var(--bulb-c) 22%, transparent); color: var(--bulb-c); box-shadow: 0 0 18px -4px var(--bulb-c); }
  .cover-icon { cursor: default; }
  .mini-label { display: flex; justify-content: space-between; font-size: 12px; color: var(--secondary-text-color); }
  .mini-label output { color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
  .cover-btns { display: flex; gap: 6px; }
  .small-btn { height: 30px; padding: 0 12px; font-size: 12px; }
  .kind-foot { margin-top: 12px; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin: 0 0 16px; padding: 10px 16px; border-radius: 12px; background: var(--card-background-color); border: 1px solid var(--divider-color); }
  .toolbar b { color: var(--primary-text-color); font-weight: 500; }
  .icon-btn { all: unset; cursor: pointer; width: 32px; height: 32px; display: grid; place-items: center; border-radius: 8px; color: var(--secondary-text-color); }
  .icon-btn:hover { background: var(--secondary-background-color); color: var(--error-color, #ef5350); }
  .icon-btn ha-icon { --mdc-icon-size: 18px; }

  .chip { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; white-space: nowrap; background: var(--secondary-background-color); color: var(--secondary-text-color); }
  .chip.ok { background: rgba(102,187,106,.16); color: #81c784; }
  .chip.warn { background: rgba(255,183,77,.16); color: #ffcc80; }
  .chip.ask { background: rgba(239,83,80,.14); color: #ef9a9a; }
  .chip.info { background: rgba(100,181,246,.16); color: #90caf9; }
  .chip.label { background: rgba(79,195,247,.14); color: #81d4fa; }
  .cap { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 11px; background: var(--secondary-background-color); color: var(--secondary-text-color); margin: 0 4px 4px 0; }
  .cap-warn { color: #ffcc80; }

  .hero { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; }
  .hero-icon { width: 64px; height: 64px; border-radius: 16px; display: grid; place-items: center; background: color-mix(in srgb, var(--primary-color) 14%, transparent); color: var(--primary-color); flex: none; }
  .hero-icon ha-icon { --mdc-icon-size: 32px; }
  .hero-text { flex: 1 1 380px; }
  .hero-text .subtitle { margin: 4px 0 0; }
  .title-row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .title-row h2 { font-size: 26px; font-weight: 400; margin: 0; }
  .hero-side { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }

  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .stat { background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 12px; padding: 14px 16px; }
  .stat b { display: block; font-size: 28px; font-weight: 300; font-variant-numeric: tabular-nums; }
  .stat span { font-size: 12px; color: var(--secondary-text-color); }
  .stat.ok b { color: #81c784; }
  .stat.warn b { color: #ffcc80; }

  .banner-labels { display: flex; gap: 14px; align-items: center; padding: 14px 18px; margin-bottom: 16px; border-radius: 12px; background: rgba(255,183,77,.08); border: 1px solid rgba(255,183,77,.35); flex-wrap: wrap; }
  .banner-labels > ha-icon { color: #ffcc80; }
  .banner-labels div { flex: 1 1 320px; display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
  .banner-labels span { color: var(--secondary-text-color); }
  .notice { display: flex; gap: 10px; align-items: flex-start; padding: 10px 14px; margin-bottom: 16px; border-radius: 10px; font-size: 13px; background: rgba(100,181,246,.08); color: var(--secondary-text-color); }
  .notice ha-icon { color: #90caf9; --mdc-icon-size: 18px; flex: none; }
  .notice b { color: var(--primary-text-color); font-weight: 500; }

  .section { display: flex; align-items: baseline; gap: 8px; margin: 24px 0 10px; font-size: 15px; font-weight: 500; }
  .section span { font-size: 12px; color: var(--secondary-text-color); font-weight: 400; }
  .section-help { margin: -4px 0 12px; font-size: 13px; color: var(--secondary-text-color); }
  .rooms { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
  .room { position: relative; background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 14px; padding: 16px 18px; cursor: pointer; transition: border-color .15s, transform .15s; }
  .room:hover { border-color: var(--primary-color); transform: translateY(-1px); }
  .room.candidate { cursor: default; border-style: dashed; }
  .room.candidate:hover { transform: none; }
  .room-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .room-head h4 { margin: 0 auto 0 0; font-size: 17px; font-weight: 500; }
  .counts { display: flex; gap: 14px; margin: 14px 0 8px; flex-wrap: wrap; }
  .count { display: inline-flex; align-items: center; gap: 4px; font-size: 14px; font-variant-numeric: tabular-nums; }
  .count ha-icon { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .warn-text, .ok-text { display: flex; gap: 6px; align-items: center; margin: 6px 0 0; }
  .warn-text { color: #ffcc80; } .ok-text { color: #81c784; }
  .warn-text ha-icon, .ok-text ha-icon { --mdc-icon-size: 16px; }
  .room .open { position: absolute; right: 16px; bottom: 14px; font-size: 12px; color: var(--primary-color); opacity: 0; transition: opacity .15s; }
  .room:hover .open { opacity: 1; }
  .room-actions { display: flex; gap: 8px; margin-top: 12px; }
  .empty { padding: 18px; border-radius: 12px; border: 1px dashed var(--divider-color); color: var(--secondary-text-color); font-size: 13px; }
  details.others { margin-top: 20px; }
  details.others summary { cursor: pointer; color: var(--secondary-text-color); font-size: 13px; }
  .other-list { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
  .other-list span { font-size: 12px; padding: 4px 10px; border-radius: 8px; background: var(--secondary-background-color); color: var(--secondary-text-color); }

  .back { display: inline-block; margin: 0 0 12px; font-size: 13px; color: var(--primary-color); cursor: pointer; }
  .layout { display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-start; }
  .layout .main { flex: 999 1 600px; min-width: 0; }
  .layout aside { flex: 1 1 280px; position: sticky; top: 16px; }
  .kind-head { display: flex; align-items: center; gap: 10px; }
  .kind-head h2, .kind-head h3 { margin: 0 auto 0 0; }
  .kind-head ha-icon { color: var(--secondary-text-color); }
  .kind .subtitle { margin-top: 4px; }
  .eq-list { display: flex; flex-direction: column; }
  .eq { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(140px, .9fr) minmax(0, 1.4fr) auto; gap: 12px; align-items: center; padding: 12px 0; border-top: 1px solid var(--divider-color); font-size: 14px; }
  .eq.proposed { background: rgba(255,183,77,.05); margin: 0 -12px; padding: 12px; border-radius: 10px; border-top-color: transparent; }
  .eq.excluded { opacity: .55; }
  @media (max-width: 760px) { .eq { grid-template-columns: 1fr; } }
  .eq-name { display: flex; gap: 10px; align-items: center; min-width: 0; }
  .eq-name > div { min-width: 0; }
  .eid { font-size: 11px; color: var(--secondary-text-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #66bb6a; flex: none; }
  .dot.off { background: var(--disabled-color, #777); }
  .reason { font-size: 12px; color: var(--secondary-text-color); margin-top: 2px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .eq-actions { display: flex; gap: 6px; align-items: center; justify-content: flex-end; }
  .sel { height: 36px; border-radius: 8px; border: 1px solid var(--divider-color); background: var(--secondary-background-color); color: var(--primary-text-color); padding: 0 10px; font-size: 13px; width: 100%; }
  .checks { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .checks li { display: flex; gap: 8px; font-size: 13px; line-height: 1.4; }
  .checks ha-icon { --mdc-icon-size: 18px; flex: none; }
  .checks .bloquant ha-icon { color: var(--error-color, #ef5350); }
  .checks .conseil ha-icon { color: #ffcc80; }
  .checks .ok ha-icon { color: #81c784; }
  .how { margin: 0; padding-left: 18px; font-size: 13px; color: var(--secondary-text-color); line-height: 1.5; display: flex; flex-direction: column; gap: 6px; }
  .how b { color: var(--primary-text-color); font-weight: 500; }
  .hint { font-size: 12px; color: var(--secondary-text-color); margin: 8px 0 0; }

  .toggle { display: flex; align-items: center; gap: 10px; font-size: 14px; cursor: pointer; user-select: none; }
  .toggle span { display: flex; flex-direction: column; }
  .toggle small { font-size: 11px; color: var(--secondary-text-color); }
  .toggle input { appearance: none; width: 42px; height: 24px; border-radius: 12px; background: var(--disabled-color, #666); position: relative; cursor: pointer; transition: background .2s; margin: 0; flex: none; }
  .toggle input::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: left .2s; }
  .toggle input:checked { background: var(--primary-color); }
  .toggle input:checked::after { left: 21px; }

  .stepper { list-style: none; display: flex; gap: 8px; padding: 0; margin: 8px 0 0; flex-wrap: wrap; }
  .stepper li { flex: 1 1 140px; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; background: var(--secondary-background-color); font-size: 13px; color: var(--secondary-text-color); }
  .stepper li span { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; background: var(--card-background-color); flex: none; }
  .stepper li.current { color: var(--primary-text-color); outline: 1px solid var(--primary-color); }
  .stepper li.current span { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .stepper li.done { cursor: pointer; color: #81c784; }
  .stepper li.done span { background: rgba(102,187,106,.2); }
  .labels { display: flex; flex-direction: column; }
  .label-row { display: grid; grid-template-columns: minmax(220px, auto) 1fr auto; gap: 12px; align-items: center; padding: 10px 0; border-top: 1px solid var(--divider-color); }
  .label-pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; font-size: 13px; background: color-mix(in srgb, var(--lc) 20%, transparent); color: var(--primary-text-color); border: 1px solid color-mix(in srgb, var(--lc) 50%, transparent); justify-self: start; }
  .label-pill ha-icon { --mdc-icon-size: 16px; }
  .wizard-nav { display: flex; justify-content: space-between; margin-top: 20px; }
  .picks { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; margin-top: 8px; }
  .pick { display: flex; gap: 12px; align-items: center; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--divider-color); }
  .pick.on { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 8%, transparent); }
  .pick-main { flex: 1; display: flex; gap: 12px; align-items: center; cursor: pointer; }
  .pick-main > input { width: 18px; height: 18px; accent-color: var(--primary-color); }
  .pick-text { flex: 1; display: flex; flex-direction: column; gap: 2px; }
  .small-toggle { font-size: 12px; }
  .wiz-room { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--divider-color); }
  .wiz-room h3 { font-size: 15px; font-weight: 500; }
  .wiz-eq { display: grid; grid-template-columns: 28px minmax(0, 1.2fr) minmax(150px, .8fr) minmax(0, 1.5fr); gap: 12px; align-items: center; padding: 10px 0; font-size: 14px; }
  .wiz-eq.skipped { opacity: .5; }
  .wiz-eq .check input { width: 18px; height: 18px; accent-color: var(--primary-color); }
  @media (max-width: 760px) { .wiz-eq { grid-template-columns: 28px 1fr; } }
  .summary { padding: 14px 0; border-top: 1px solid var(--divider-color); }
  .summary-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 10px; }
  .summary-head h3 { margin: 0; font-size: 16px; font-weight: 500; }
  .spacer { flex: 1; }

  .toast { position: fixed; left: 50%; bottom: 24px; transform: translate(-50%, 20px); opacity: 0; padding: 10px 18px; border-radius: 10px; background: #323232; color: #fff; font-size: 13px; transition: opacity .2s, transform .2s; pointer-events: none; z-index: 10; }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }
  .toast.error-toast { background: var(--error-color, #c62828); }
`;

if (!customElements.get("avantium-tab-rooms")) customElements.define("avantium-tab-rooms", AvantiumTabRooms);

/** House defaults of the room preferences, shown in the Général tab. */
class AvantiumHousePrefs extends AvantiumTabRooms {
  constructor() {
    super();
    this._house = true;
  }

  _houseRoom() {
    const d = this._data;
    return { house: true, managed: true, bedroom: true, area_id: null, prefs: d.house_prefs, reference_k: d.rooms.find((x) => x.reference_k)?.reference_k ?? 4000, engine: { covers: {} }, equipment: [] };
  }

  _render() {
    if (this._curveDrag) { this._curvePending = true; return; }
    const view = !this._data ? this._skeleton() : this._renderPrefs(this._houseRoom());
    this.shadowRoot.innerHTML = `<style>${cardStyles}${STYLES}</style>
      <div class="${this._busy ? "busy" : ""}">${view}</div>
      <div class="toast ${this._error ? "error-toast" : ""} ${this._error || this._flash ? "show" : ""}">${esc(this._error || this._flash || "")}</div>`;
    // One sub-tab of Général shows only its blocks.
    const keep = HOUSE_SECTIONS[this.getAttribute("section")];
    if (keep) {
      this.shadowRoot.querySelectorAll(".kind-head[data-block]").forEach((head) => {
        if (!keep.includes(head.dataset.block)) head.closest(".card").style.display = "none";
      });
    }
    if (this._flash && !this._error) {
      clearTimeout(this._flashTimer);
      this._flashTimer = setTimeout(() => { this._flash = ""; this.shadowRoot.querySelector(".toast")?.classList.remove("show"); }, 2500);
    }
  }

  static get observedAttributes() {
    return ["section"];
  }

  attributeChangedCallback() {
    if (this._data) this._render();
  }
}
const HOUSE_SECTIONS = { variateur: ["variateur"], sommeil: ["sommeil", "reveil"], presence: ["presence", "allumage"], volets: ["volets"] };
if (!customElements.get("avantium-house-prefs")) customElements.define("avantium-house-prefs", AvantiumHousePrefs);
