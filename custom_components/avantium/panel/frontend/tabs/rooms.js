/**
 * "Pièces" tab: which Home Assistant areas Avantium manages, with what.
 *
 *  list       stats · labels banner · managed rooms · proposed rooms · others
 *  room       one room: status, checks, equipment by family, validation
 *  assistant  4 steps: labels → rooms → equipment → summary
 *
 * Every change is a standard HA label (visible in Settings › Labels); the
 * panel only shows what the engine discovered and sends the user's choices.
 */
const V = new URL(import.meta.url).search;
const { routeUrl, navigate, wantsNewTab } = await import(`../components/route.js${V}`);
const { autoOrder, copyText, cardStyles, kelvinToHex, kelvinGradient, roomStore, cardYaml, loadPlan, planState, roomGlow, MODULE, REFRESH_MS, esc, CMD_ACTIONS, GESTURE_NAMES, gestureName, KIND_ORDER, KIND_ICONS, KIND_HELP, CONFIDENCE, VALIDATION, STEPS, DAYS, SLOTS, DAY_NAMES, slotTime, hhmm, untilText, toSlots, toRanges, PALETTE, formatPref } = await import(`./rooms-shared.js${V}`);
const { STYLES } = await import(`./rooms-styles.js${V}`);
const { batteryIcon, airBubble, leaksOf, LEAK_ICON, unreachText, UNREACH_ICON } = await import(`../cards/avantium-cards.js${V}`);
const { paintRanges, skeletonCards, emptyState, morph } = await import(`../components/theme.js${V}`);
const { UsageMethods } = await import(`./rooms-usage.js${V}`);
const { ConfigMethods } = await import(`./rooms-config.js${V}`);
const { PrefsMethods } = await import(`./rooms-prefs.js${V}`);
await import(`./history.js${V}`);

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
      this._linked = true; // the panel's first route ([]) must not close it
      history.replaceState(history.state, "", routeUrl("pieces", linked));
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
    // Middle click on a room or a sub-tab: open it in a new browser tab.
    this.shadowRoot.addEventListener("auxclick", (ev) => { if (ev.button === 1) this._onClick(ev); });
    this.shadowRoot.addEventListener("mousedown", (ev) => {
      if (ev.button === 1 && ev.target.closest('[data-do="open"], [data-do="room-tab"]')) ev.preventDefault(); // no autoscroll
    });
    this.shadowRoot.addEventListener("change", (ev) => this._onChange(ev));
    this.shadowRoot.addEventListener("keydown", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches?.('h2[data-do="pref-fold"]')) { ev.preventDefault(); ev.target.click(); return; }
      if (ev.key === "Escape" && this._roomMenu) { this._roomMenu = false; this._render(); this.shadowRoot.querySelector(".room-pick")?.focus(); }
    });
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
    // Phone (11A): a horizontal swipe on a room goes to the previous or next room.
    this.shadowRoot.addEventListener("touchstart", (ev) => {
      const t = ev.touches[0];
      const busy = ev.composedPath().some((n) => n.matches?.("input, select, textarea, dialog, .sched-grid, .order-list, avantium-curve-edit, .plan-slot, .chart, svg, [data-slide], [data-swipe-off]"));
      this._swipe = this._view.name === "room" && ev.touches.length === 1 && !busy && window.matchMedia("(max-width: 600px)").matches ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
    }, { passive: true });
    this.shadowRoot.addEventListener("touchend", (ev) => {
      const s = this._swipe;
      this._swipe = null;
      if (!s || this._roomMenu) return;
      const t = ev.changedTouches[0];
      const dx = t.clientX - s.x, dy = t.clientY - s.y;
      if (Math.abs(dx) < 80 || Math.abs(dy) > Math.abs(dx) * 0.5 || Date.now() - s.at > 700) return;
      const cfg = this._isConfig();
      const list = this._data.rooms.filter((x) => x.managed || cfg);
      const idx = list.findIndex((x) => x.area_id === this._view.area);
      const to = list[idx + (dx < 0 ? 1 : -1)];
      if (to) this._gotoRoom(to.area_id);
    }, { passive: true });
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) {
      this._store = roomStore(hass);
      this._store.listen();
      // Cards act through the shared store: follow their results here.
      this._store.subscribe(() => {
        if (this._store.data === this._data) return;
        this._data = this._store.data;
        if (!this._showsCards()) this._render();
      });
      this._load();
    } else if (this._showsCards()) {
      this.shadowRoot.querySelectorAll("[data-card], avantium-tab-diagnostic, avantium-room-history").forEach((el) => { el.hass = hass; });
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
    if (wantsNewTab(ev) && (action === "open" || action === "room-tab")) {
      const url = action === "open" ? this._url({ name: "room", area }, "pilotage")
        : this._url(this._view, el.dataset.tab);
      window.open(url, "_blank", "noopener");
      return;
    }
    if (ev.button === 1) return;
    switch (action) {
      case "open":
        this._roomTab = this._room(area)?.managed || !this._isConfig() ? "pilotage" : "configuration";
        this._showAll = false;
        this._openKinds = new Set();
        this._profile = this._room(area)?.engine?.profile || "standard";
        this._go({ name: "room", area });
        break;
      case "sec-move": {
        const r = this._house ? this._houseRoom() : this._room(this._view.area);
        const list = [...(r?.prefs?.pilot_sections || [])];
        const i = list.findIndex((x) => x.id === el.dataset.id), j = i + Number(el.dataset.dir);
        if (i < 0 || j < 0 || j >= list.length) break;
        [list[i], list[j]] = [list[j], list[i]];
        this._savePref("pilot_sections", list);
        break;
      }
      case "pref-family": {
        this._prefFamily = el.dataset.family;
        localStorage.setItem("avantium.prefFamily", this._prefFamily);
        this._openPref = null;
        this._render();
        break;
      }
      case "pref-fold": {
        const key = el.dataset.fold;
        this._openPref = this._openPref === key ? null : key;
        this._render();
        if (this._openPref) requestAnimationFrame(() => this.shadowRoot.querySelector(`[data-key="fold-${key}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
        break;
      }
      case "custom-set": {
        if (el.classList.contains("active")) break;
        const custom = el.dataset.value === "1";
        this._act({ action: "set_custom", area_id: this._view.area, group: el.dataset.group, custom }, custom ? "Bloc réglé sur mesure pour la pièce" : "Le bloc suit les réglages de la maison");
        break;
      }
      case "goto-room":
        this._roomMenu = false;
        if (area && area !== this._view.area) this._gotoRoom(area);
        else this._render();
        break;
      case "room-menu":
        this._roomMenu = !this._roomMenu;
        this._render();
        if (this._roomMenu) this.shadowRoot.querySelector(".rm-item.current")?.scrollIntoView({ block: "nearest" });
        break;
      case "room-menu-close":
        this._roomMenu = false;
        this._render();
        break;
      case "all-off":
        this._allOff();
        break;
      case "usage-view":
        this._usageView = el.dataset.value;
        localStorage.setItem("avantium.usageView", this._usageView);
        this._render();
        break;
      case "air-open":
        this._roomTab = this._isConfig() ? "configuration" : "pilotage";
        this._render();
        this._syncUrl();
        requestAnimationFrame(() => {
          const root = this.shadowRoot;
          if (this._isConfig()) root.querySelector(".air-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
          else root.querySelector("avantium-room-card")?._open?.("air");
        });
        break;
      case "unreach-open":
        this._roomTab = "pilotage";
        this._render();
        this._syncUrl();
        requestAnimationFrame(() => this.shadowRoot.querySelector("avantium-room-card")?._open?.("unreachable"));
        break;
      case "batt-open":
        // Admin in configuration: the room's list; otherwise the popup of the room card.
        this._roomTab = this._isConfig() ? "configuration" : "pilotage";
        this._render();
        this._syncUrl();
        requestAnimationFrame(() => {
          const root = this.shadowRoot;
          if (this._isConfig()) root.querySelector(".batt-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
          else root.querySelector("avantium-room-card")?._open?.("batteries");
        });
        break;
      case "room-tab":
        this._roomTab = el.dataset.tab;
        this._render();
        this._syncUrl();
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
        const order = autoOrder(r?.prefs?.auto_power_order);
        const i = order.indexOf(el.dataset.k), j = i + Number(el.dataset.dir);
        if (i < 0 || j < 0 || j >= order.length) break;
        [order[i], order[j]] = [order[j], order[i]];
        this._savePref("auto_power_order", order);
        break;
      }
      case "amb-hide": {
        const r = this._room(this._view.area);
        const hidden = new Set(r?.ambiance_hidden || []);
        const hide = !hidden.has(el.dataset.id);
        if (hide) hidden.add(el.dataset.id); else hidden.delete(el.dataset.id);
        const name = (this._data.ambiances || []).find((x) => x.id === el.dataset.id)?.name || "Ambiance";
        this._act({ action: "set_ambiance_hidden", area_id: this._view.area, hidden: [...hidden] }, hide ? `${name} masquée pour la pièce` : `${name} de nouveau proposée`);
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
      case "curve-reset": {
        const r = this._house ? this._houseRoom() : this._room(this._view.area);
        const d = (this._house ? this._data.factory_defaults : this._data.pref_defaults) || {};
        if (r && d[el.dataset.key] !== undefined) this._savePref(el.dataset.key, d[el.dataset.key]);
        break;
      }
      case "reevaluate":
        this._act(this._house ? { action: "reevaluate" } : { action: "reevaluate", area_id: this._view.area }, this._house ? "Toutes les pièces réévaluées" : "Pièce réévaluée");
        break;
      case "reset-prefs":
        if (this._house) {
          this._act({ action: "reset_house_prefs", keys: el.dataset.keys ? el.dataset.keys.split(",") : [] }, "Valeurs d'origine rétablies");
          break;
        }
        this._act({ action: "reset_prefs", area_id: this._view.area, keys: el.dataset.keys ? el.dataset.keys.split(",") : [], zones: el.dataset.zones === "1" }, "Valeurs par défaut rétablies");
        break;
      case "batt-kind":
        this._act({ action: "set_battery", id: el.dataset.id, changes: { kind: el.dataset.value } }, el.dataset.value === "ignore" ? "Appareil ignoré" : el.dataset.value === "pile" ? "Noté : pile à remplacer" : "Noté : batterie à recharger");
        break;
      case "batt-done":
        this._act({ action: "battery_replaced", id: el.dataset.id }, "C'est noté, la pastille disparaît");
        break;
      case "white-range-set":
        this._act({ action: "set_prefs", area_id: this._view.area, changes: { range_min_k: Number(el.dataset.min), range_max_k: Number(el.dataset.max) } }, "Plage de blanc enregistrée");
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
        this._act({ action: "manage_area", area_id: area, managed: true }, "Pièce ajoutée à Avantium");
        break;
      case "unmanage":
        this._act({ action: "manage_area", area_id: area, managed: false }, "Pièce retirée d'Avantium");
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
    if (action === "air-sensor") {
      this._act({ action: "set_air_sensor", area_id: this._view.area, metric: el.dataset.metric, entity_id: el.value || null }, "Capteur enregistré");
    } else if (action === "air-sync") {
      this._act({ action: "set_air_sync", area_id: this._view.area, on: el.checked }, el.checked ? "Les seuils sont recopiés sur le capteur" : "Le capteur garde ses propres réglages");
    } else if (action === "batt-ref") {
      this._act({ action: "set_battery", id: el.dataset.id, changes: { ref: el.value } }, "Référence enregistrée");
    } else if (action === "batt-threshold") {
      this._act({ action: "set_battery", id: el.dataset.id, changes: { threshold: el.value ? Number(el.value) : null } }, "Seuil enregistré");
    } else if (action === "batt-house-threshold") {
      this._act({ action: "set_battery_threshold", threshold: Number(el.value) }, "Seuil de la maison enregistré");
    } else if (action === "role") {
      this._act({ action: "apply_labels", assignments: [{ entity_id: entity, role: el.value || null }] }, "Rôle enregistré");
    } else if (action === "brightness") {
      const pct = Number(el.value);
      if (pct === 0) this._service("light", "turn_off", { entity_id: entity });
      else this._service("light", "turn_on", { entity_id: entity, brightness_pct: pct });
    } else if (action === "kelvin") {
      this._service("light", "turn_on", { entity_id: entity, color_temp_kelvin: Number(el.value) });
    } else if (action === "position") {
      this._service("cover", "set_cover_position", { entity_id: entity, position: Number(el.value) });
    } else if (action === "white-sim") {
      const rgbw = (this._hass.states[entity]?.attributes.supported_color_modes || []).includes("rgbw");
      this._act({ action: "set_white_sim", area_id: this._view.area, entity_id: entity, enabled: el.checked, white_led_k: rgbw ? 4000 : 0 }, el.checked ? "Blanc simulé activé" : "Blanc simulé désactivé");
    } else if (action === "white-sim-led") {
      this._act({ action: "set_white_sim", area_id: this._view.area, entity_id: entity, enabled: true, white_led_k: Number(el.value) }, "LED blanche enregistrée");
    } else if (action === "room-dimmer") {
      this._act({ action: "dimmer", area_id: this._view.area, level: Number(el.value), profile: this._profile }, `Variateur à ${el.value} %`);
    } else if (action === "custom") {
      this._act({ action: "set_custom", area_id: this._view.area, group: el.dataset.group, custom: el.checked }, el.checked ? "Bloc réglé sur mesure pour la pièce" : "Le bloc suit les réglages de la maison");
    } else if (action === "sec-toggle") {
      const r = this._house ? this._houseRoom() : this._room(this._view.area);
      const list = (r?.prefs?.pilot_sections || []).map((x) => (x.id === el.dataset.id ? { ...x, [el.dataset.field]: el.checked } : x));
      this._savePref("pilot_sections", list);
    } else if (action === "house-look") {
      this._act({ action: "set_appearance", changes: { [el.dataset.key]: el.value } }, "Réglage de la maison enregistré");
    } else if (action === "pref" && this._house) {
      const value = el.type === "checkbox" ? el.checked : el.type === "time" || el.tagName === "SELECT" ? el.value : Number(el.value);
      this._act({ action: "set_house_prefs", changes: { [el.dataset.key]: value } }, "Réglage par défaut enregistré");
    } else if (action === "pref") {
      const value = el.type === "checkbox" ? el.checked : el.type === "time" || el.tagName === "SELECT" ? el.value : Number(el.value);
      this._act({ action: "set_prefs", area_id: this._view.area, changes: { [el.dataset.key]: value } }, "Préférence enregistrée");
    } else if (action === "wake-day") {
      // The seven days are sent together: "" = no wake-up that day.
      const box = el.closest(".wake-days");
      const days = [...box.querySelectorAll(".wake-day")].map((row) => (row.querySelector("input[type=checkbox]").checked ? row.querySelector("input[type=time]").value || "07:00" : ""));
      const changes = { wakeup_days: days };
      if (this._house) this._act({ action: "set_house_prefs", changes }, "Réveils enregistrés");
      else this._act({ action: "set_prefs", area_id: this._view.area, changes }, "Réveils enregistrés");
    } else if (action === "white-range") {
      // The other bound follows when the two cross, so the range stays valid.
      const card = el.closest(".card");
      let min = Number(card.querySelector("[data-key=range_min_k]").value);
      let max = Number(card.querySelector("[data-key=range_max_k]").value);
      if (min > max) {
        if (el.dataset.key === "range_min_k") max = min;
        else min = max;
      }
      this._act({ action: "set_prefs", area_id: this._view.area, changes: { range_min_k: min, range_max_k: max } }, "Plage de blanc enregistrée");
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

  /** URL of a view of this tab (see components/route.js). */
  _url(view, roomTab = this._roomTab) {
    if (view?.name !== "room") return routeUrl("pieces");
    return routeUrl("pieces", view.area, roomTab && roomTab !== "pilotage" ? roomTab : null);
  }

  _syncUrl() {
    if (this._view.name === "list" || this._view.name === "room") navigate(this._url(this._view));
  }

  /** Set by the panel from the URL: [] (all rooms) or [area_id, sub-tab?]. */
  set route(parts) {
    if (this._linked) { this._linked = false; return; }
    const [area, tab] = parts || [];
    const view = area ? { name: "room", area } : { name: "list" };
    const roomTab = area ? tab || "pilotage" : this._roomTab;
    if (view.name === this._view.name && view.area === this._view.area && roomTab === this._roomTab) return;
    if (this._view.name === "assistant" && !area) return; // the assistant has no URL of its own
    this._roomTab = roomTab;
    if (area) this._profile = this._room(area)?.engine?.profile || this._profile;
    this._view = view;
    this._flash = "";
    this._error = null;
    if (this._data) this._render();
  }

  _go(view) {
    this._view = view;
    this._flash = "";
    this._error = null;
    this._render();
    this._syncUrl();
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

  _render() {
    if (this._curveDrag) { this._curvePending = true; return; }
    if (this._orderDragging) return; // keep the row under the finger while it is dragged
    if (this._cmd && this.shadowRoot.querySelector("dialog.cmd-pop[open]")) { this._fillCmd(); return; }
    const hadSearchFocus = this.shadowRoot.activeElement?.dataset?.do === "eq-search";
    const view = !this._data ? this._skeleton() : this._view.name === "room" ? this._renderRoom() : this._view.name === "assistant" ? this._renderAssistant() : this._renderList();
    const planCard = this.shadowRoot.querySelector("avantium-plan-card");
    // Targeted update: the embedded cards, their open popups and the plan stay.
    morph(this.shadowRoot, `<style>${cardStyles}${STYLES}</style>
      <div class="${this._busy ? "busy" : ""}">${view}</div>
      <div class="toast ${this._error ? "error-toast" : ""} ${this._error || this._flash ? "show" : ""}">${esc(this._error || this._flash || "")}</div>`);
    const slot = this.shadowRoot.querySelector(".plan-slot");
    if (slot) {
      // Kept across refreshes: an open room popup stays open.
      let card = planCard;
      if (!card) {
        card = document.createElement("avantium-plan-card");
        card.setConfig({ banner: "alerts" }); // the house summary above already counts and switches off
      }
      if (card.parentNode !== slot) slot.appendChild(card);
      card.hass = this._hass;
    }
    if (hadSearchFocus) {
      const input = this.shadowRoot.querySelector('[data-do="eq-search"]');
      if (input && this.shadowRoot.activeElement !== input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }
    paintRanges(this.shadowRoot);
    if (this._showsCards()) {
      this._hydrateCards();
      this._updateLive();
      const diag = this.shadowRoot.querySelector("avantium-tab-diagnostic, avantium-room-history");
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
    return this._error ? emptyState("mdi:alert-circle-outline", "Impossible de charger les pièces", this._error) : skeletonCards(6);
  }

  _notice() {
    return `<div class="notice"><ha-icon icon="mdi:information-outline"></ha-icon><span>Configuration : Avantium repère vos équipements et mémorise ceux que vous confirmez. <b>Seuls les équipements confirmés</b> sont pilotés par le moteur de la pièce.</span></div>`;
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

  // ----- room
  /** Live line under the room name: presence, level, ambiance. In the head of
   *  Pilotage (`head`), the air bubble is left to the room card's own row. */
  _roomLine(r, head = false) {
    const en = r.engine;
    const presence = this._presenceOf(r);
    const parts = [];
    if (presence != null) parts.push(`<i class="pdot ${presence ? "on" : ""}"></i>${presence ? "Occupée" : "Vide"}`);
    if (!r.managed) parts.push("Pas encore gérée par Avantium");
    else if (en?.on) {
      const amb = this._data.ambiances?.find((a) => a.id === en.ambiance);
      parts.push(`<b>${Math.round(en.level || 0)} %</b>`);
      if (amb) parts.push(esc(amb.name) + (en.ambiance === "naturel" && en.kelvin ? ` ${Math.round(en.kelvin)} K` : ""));
    } else parts.push(en?.phase === "sommeil" ? "Sommeil" : "Éteinte");
    // In Pilotage the room card's badge row already shows air, leak, batteries and unreachable.
    const inCard = head && this._roomTab === "pilotage" && r.managed;
    const b = inCard ? null : r.battery_alert;
    const a = inCard ? null : airBubble(this._hass, r);
    const wet = inCard ? [] : leaksOf(this._hass, r);
    return parts.join(" · ") + (wet.length ? ` <span class="rh-leak" title="${esc(wet.map((l) => l.name).join(", "))}"><ha-icon icon="${LEAK_ICON}"></ha-icon>Fuite d'eau</span>` : "") + (a ? ` <button class="rh-air ${a.level}" data-do="air-open" title="${esc(a.title)}"><ha-icon icon="${a.icon}"></ha-icon>${esc(a.value)}${a.level !== "ok" ? ` · ${esc(a.text)}` : ""}</button>` : "")
      + (b ? ` <button class="rh-batt ${b.level}" data-do="batt-open" title="${esc(b.names.join(", "))}"><ha-icon icon="${batteryIcon(b)}"></ha-icon>${esc(b.text)}</button>` : "")
      + (!inCard && r.unreachable?.length ? ` <button class="rh-batt unreach" data-do="unreach-open" title="${esc(r.unreachable.map((i) => i.name).join(", "))}"><ha-icon icon="${UNREACH_ICON}"></ha-icon>${esc(unreachText(r))}</button>` : "");
  }

  /** Another room, on the same sub-tab when it exists there. */
  _gotoRoom(area) {
    const r = this._room(area);
    if (!r) return;
    if (!r.managed && ["pilotage", "preferences", "cartes", "diagnostic", "historique"].includes(this._roomTab)) this._roomTab = this._isConfig() ? "configuration" : "pilotage";
    this._profile = r.engine?.profile || "standard";
    this._showAll = false;
    this._openKinds = new Set();
    this._go({ name: "room", area });
  }

  /** Sub-tabs of a room, in the header on the right (own row on a narrow screen). */
  _subtabs(r, cfg) {
    const tabs = [
      ["pilotage", "mdi:gesture-tap-button", "Pilotage", true],
      ["configuration", "mdi:devices", "Matériel", cfg],
      ["preferences", "mdi:tune-variant", "Préférences", true],
      ["historique", "mdi:history", "Historique", r.managed],
      ["cartes", "mdi:view-dashboard-edit-outline", "Cartes", cfg && r.managed],
      ["diagnostic", "mdi:stethoscope", "Diagnostic", cfg && r.managed],
    ].filter((t) => t[3]);
    return `<nav class="subtabs in-head ${tabs.length > 3 ? "many" : ""}" role="tablist">${tabs.map(([key, icon, label]) =>
      `<button role="tab" data-do="room-tab" data-tab="${key}" class="${this._roomTab === key ? "active" : ""}" aria-selected="${this._roomTab === key}" title="${label}"><ha-icon icon="${icon}"></ha-icon><span>${label}</span></button>`).join("")}</nav>`;
  }

  /** Room menu: every room as a large row, easy to tap. */
  _roomMenuHtml(list, current) {
    return `<div class="room-menu-scrim" data-do="room-menu-close"></div>
      <div class="room-menu" role="menu" aria-label="Pièces">
        <div class="rm-title">Pièces</div>
        <div class="rm-list">${list.map((x) => {
          const glow = roomGlow(x, this._data);
          const on = x.area_id === current.area_id;
          return `<button class="rm-item ${on ? "current" : ""}" role="menuitem" data-do="goto-room" data-area="${esc(x.area_id)}" style="--glow:${glow?.color || "var(--avantium-bulb, #ffd54f)"}">
            <span class="rm-icon ${glow ? "lit" : ""}"><ha-icon icon="${esc(x.icon || (x.bedroom ? "mdi:bed-outline" : "mdi:sofa-outline"))}"></ha-icon></span>
            <span class="rm-text"><b>${esc(x.name)}</b><small>${x.managed ? this._roomLine(x) : "Non gérée"}</small></span>
            ${on ? `<ha-icon class="rm-check" icon="mdi:check"></ha-icon>` : ""}
          </button>`;
        }).join("")}</div>
      </div>`;
  }

  _renderRoom() {
    const r = this._room(this._view.area);
    if (!r) return `<a class="back" data-do="back"><ha-icon icon="mdi:arrow-left"></ha-icon>Toutes les pièces</a>${emptyState("mdi:home-remove-outline", "Pièce introuvable", "Cette pièce n'existe plus dans Home Assistant.")}`;
    const byKind = Object.fromEntries(KIND_ORDER.map((k) => [k, []]));
    const unknown = [];
    for (const eq of r.equipment) (eq.kind ? byKind[eq.kind] : unknown).push(eq);
    const blocking = r.checks.some((c) => c.level === "bloquant");
    const cfg = this._isConfig();
    if (!cfg && ["configuration", "cartes", "diagnostic"].includes(this._roomTab)) this._roomTab = "pilotage";
    const list = this._data.rooms.filter((x) => x.managed || cfg);
    const idx = list.findIndex((x) => x.area_id === r.area_id);
    const prev = idx > 0 ? list[idx - 1] : null;
    const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
    const glow = roomGlow(r, this._data);
    return `
      <div class="room-head">
        <button class="rh-btn" data-do="back" title="Toutes les pièces" aria-label="Toutes les pièces"><ha-icon icon="mdi:arrow-left"></ha-icon></button>
        <span class="rh-icon ${glow ? "lit" : ""}" style="--glow:${glow?.color || "var(--avantium-bulb, #ffd54f)"}"><ha-icon icon="${esc(r.icon || (r.bedroom ? "mdi:bed-outline" : "mdi:sofa-outline"))}"></ha-icon></span>
        <div class="rh-text">
          <button class="room-pick ${this._roomMenu ? "open" : ""}" data-do="room-menu" aria-haspopup="menu" aria-expanded="${this._roomMenu ? "true" : "false"}" title="Changer de pièce"><h2>${esc(r.name)}</h2><ha-icon icon="mdi:chevron-down"></ha-icon></button>
          <span class="rh-line">${this._roomLine(r, true)}</span>
          ${this._roomMenu ? this._roomMenuHtml(list, r) : ""}
        </div>
        ${this._subtabs(r, cfg)}
        <button class="rh-btn small" data-do="goto-room" data-area="${esc(prev?.area_id || "")}" ${prev ? `title="${esc(prev.name)}"` : "disabled"} aria-label="Pièce précédente"><ha-icon icon="mdi:chevron-left"></ha-icon></button>
        <button class="rh-btn small" data-do="goto-room" data-area="${esc(next?.area_id || "")}" ${next ? `title="${esc(next.name)}"` : "disabled"} aria-label="Pièce suivante"><ha-icon icon="mdi:chevron-right"></ha-icon></button>
      </div>
      ${cfg ? `<div class="room-admin">
        <div class="title-row">${r.managed ? this._chip(["Gérée", "ok"]) : this._chip(["Non gérée", "muted"])}${r.bedroom ? this._chip(["Chambre", "info"]) : ""}${r.managed ? this._chip(VALIDATION[r.validation]) : ""}${r.managed && r.validation === "validee" && r.pending ? this._chip([`${r.pending} nouveauté${r.pending > 1 ? "s" : ""}`, "muted"]) : ""}<span class="muted small">${r.validated_at ? `Validée le ${new Date(r.validated_at).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}` : ""}</span></div>
        <div class="hero-side">
          ${r.managed ? `<label class="toggle"><input type="checkbox" data-do="bedroom" data-area="${esc(r.area_id)}" ${r.bedroom ? "checked" : ""}><span>Profil chambre<small>Sommeil et réveil naturel</small></span></label>` : ""}
          ${r.managed ? `<button class="btn danger" data-do="unmanage" data-area="${esc(r.area_id)}">Retirer d'Avantium</button>` : `<button class="btn primary" data-do="manage" data-area="${esc(r.area_id)}">Ajouter à Avantium</button>`}
        </div>
      </div>` : ""}
      ${this._roomTab === "diagnostic" ? `<avantium-tab-diagnostic data-key="diag-${esc(r.area_id)}" area="${esc(r.area_id)}"></avantium-tab-diagnostic>` : this._roomTab === "historique" && r.managed ? `<avantium-room-history data-key="hist-${esc(r.area_id)}" area="${esc(r.area_id)}"></avantium-room-history>` : this._roomTab === "pilotage" ? this._renderPilot(r) : this._roomTab === "cartes" ? this._renderCards(r) : this._roomTab === "preferences" ? this._renderPrefs(r) : this._renderConfig(r, byKind, unknown, blocking)}
      <div class="bnav-space"></div>`;
  }

}

// The tab's views live in their own files (usage, configuration, preferences).
for (const part of [UsageMethods, ConfigMethods, PrefsMethods]) {
  for (const name of Object.getOwnPropertyNames(part.prototype)) {
    if (name !== "constructor") AvantiumTabRooms.prototype[name] = part.prototype[name];
  }
}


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
    morph(this.shadowRoot, `<style>${cardStyles}${STYLES}</style>
      <div class="${this._busy ? "busy" : ""}">${view}</div>
      <div class="toast ${this._error ? "error-toast" : ""} ${this._error || this._flash ? "show" : ""}">${esc(this._error || this._flash || "")}</div>`);
    paintRanges(this.shadowRoot);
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
const HOUSE_SECTIONS = { variateur: ["variateur"], sommeil: ["sommeil", "reveil"], presence: ["presence", "allumage"], volets: ["volets"], pilotage: ["affichage"] };
if (!customElements.get("avantium-house-prefs")) customElements.define("avantium-house-prefs", AvantiumHousePrefs);
