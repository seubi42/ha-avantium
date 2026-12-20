/**
 * Avantium dashboard cards.
 *
 * Loaded automatically by the integration (no resource to add). One element
 * per block, each with two modes:
 *
 *   detaille  the full block, as in the Avantium panel
 *   compact   a minimal pill, one line, in the spirit of Bubble Card
 *
 *   custom:avantium-room-card       the room: every block (detaille) or one
 *                                    dimmer pill with power (compact)
 *   custom:avantium-power-card      on / off, Auto / Manuel, why
 *   custom:avantium-ambiance-card   Naturel, Blanc, themes
 *   custom:avantium-dimmer-card     room dimmer (zones + temperature)
 *   custom:avantium-presence-card   presence and light level
 *   custom:avantium-lights-card     the room's lamps
 *   custom:avantium-badges-card     the room's badges (presence, lux, Auto, air,
 *                                    batteries…) and the reason line; also a
 *                                    dashboard badge: custom:avantium-room-badges
 *
 * Config: { area, mode, name, icon, show } (show: room card blocks).
 *
 * Every card reads one shared store of the rooms module and sends the same
 * actions as the panel: the logic stays on the server.
 *
 * Split in files: room-data.js (store + helpers), card-styles.js, card-editor.js
 * (+ EDITOR_STYLES), appearance-settings.js (Général › Apparence).
 */
const V = new URL(import.meta.url).search;
// The first copy loaded defines the elements: the panel compares it with its own
// version and asks for a reload when an old one (page not refreshed) is in use.
window.__avantiumCards ??= V;
const { kelvinToHex, kelvinGradient, morph } = await import(`../components/theme.js${V}`);
const { esc, ModuleStore, sharedStore } = await import(`../components/shared.js${V}`);
const data = await import(`./room-data.js${V}`);
const { BLOCKS, BLOCK_NAMES, DEFAULT_ICONS, hhmm, span, APPEARANCE, LOOK_DEFAULTS, lookOf, SUB_BUTTONS, SUB_DEFAULT, RoomStore, roomStore, leaksOf, LEAK_ICON, openWindows, WINDOW_OPEN_ICON, unreachText, UNREACH_ICON, batteryIcon, AIR_ICONS, AIR_NAMES, frNum, airValue, airScale, pctOf, airGauge, airChart, airFmt, airChartHover, AIR_HIST, airHistory, airBubble, ago, active, glowOf, presenceOf, luxOf, lampColor } = data;
const { STYLES } = await import(`./card-styles.js${V}`);
const { EDITOR_STYLES, cardYaml } = await import(`./card-editor.js${V}`);
await import(`./appearance-settings.js${V}`);
// Kept for the files that import them from here.
export { APPEARANCE, roomStore, leaksOf, LEAK_ICON, openWindows, unreachText, UNREACH_ICON, batteryIcon, AIR_ICONS, AIR_NAMES, airValue, airScale, airGauge, airBubble };
export { EDITOR_STYLES, cardYaml };

class AvantiumCard extends HTMLElement {
  static block = "room";

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
    // Rows that act as buttons (role="button"): Entrée or Espace too.
    this.shadowRoot.addEventListener("keydown", (ev) => {
      if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches?.('[role="button"][data-act]')) { ev.preventDefault(); ev.target.click(); }
    });
    this.shadowRoot.addEventListener("change", (ev) => this._onChange(ev));
    this.shadowRoot.addEventListener("input", (ev) => this._onInput(ev));
    this.shadowRoot.addEventListener("pointerdown", (ev) => this._slideStart(ev));
    // 24 h charts of the air popup: time and value under the cursor.
    for (const type of ["pointermove", "pointerdown", "pointerout", "pointercancel"]) this.shadowRoot.addEventListener(type, airChartHover);
  }

  get block() {
    return this.constructor.block;
  }

  setConfig(config) {
    if (!config || !config.area) throw new Error("Indiquez la pièce : area: <id de la pièce>");
    this._config = { mode: "detaille", ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._store) {
      this._store = roomStore(hass);
      this._unsub = this._store.subscribe(() => this._render());
    }
    this._store.attach(hass);
    // Live states (lamps, sensors) without waiting for the store.
    const r = this._room();
    if (r) {
      const ids = [...(r.engine_entities || []), ...r.equipment.filter((e) => e.source === "etiquette" && !e.excluded).map((e) => e.entity_id), ...(r.air?.sensors || []).map((x) => x.entity_id), ...(r.windows || []).map((w) => w.entity_id)];
      const sig = ids.map((id) => { const s = hass.states[id]; return s ? `${s.state}|${s.attributes.brightness}|${s.attributes.color_temp_kelvin}|${s.attributes.rgb_color}|${s.attributes.current_position}|${s.attributes.current_option ?? ""}` : ""; }).join(";");
      if (sig !== this._sig) {
        this._sig = sig;
        this._render();
      }
    } else if (!this.shadowRoot.innerHTML) this._render();
  }

  connectedCallback() {
    if (this._store && !this._unsub) this._unsub = this._store.subscribe(() => this._render());
    // "depuis 12 min", countdowns: refresh the text every 30 s.
    this._tick ||= setInterval(() => { if (!this._pop) this._render(); }, 30_000);
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
    clearInterval(this._tick);
    this._tick = null;
  }

  getCardSize() {
    if (this._config?.mode === "compact") return 1;
    return { room: 8, power: 2, ambiance: 2, dimmer: 2, presence: 2, lights: 3, air: 4, badges: 1 }[this.block] || 2;
  }

  getGridOptions() {
    if (this.block === "badges") return { columns: 12, rows: "auto", min_columns: 3 };
    const mural = lookOf(this._config, this._store?.data).densite === "mural";
    return this._config?.mode === "compact" ? { columns: 6, rows: mural ? "auto" : 1, min_rows: 1 } : { columns: 12, min_columns: 6 };
  }

  static getConfigElement() {
    return document.createElement("avantium-card-editor");
  }

  static getStubConfig(hass) {
    const store = hass ? roomStore(hass) : null;
    const first = store?.data?.rooms.find((r) => r.managed);
    // Badges: detailed (badges + reason line) is the default, nothing to write.
    return this.block === "badges" ? { area: first?.area_id || "" } : { area: first?.area_id || "", mode: "compact" };
  }

  _room() {
    return this._store?.room(this._config?.area);
  }

  // --------------------------------------------------------------- actions
  async _act(changes) {
    try {
      this._error = null;
      await this._store.act({ area_id: this._room().area_id, ...changes });
    } catch (err) {
      this._error = err.message || String(err);
      this._render();
    }
  }

  _service(domain, service, data) {
    this._hass.callService(domain, service, data).catch((err) => { this._error = err.message; this._render(); });
  }

  _moreInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  _onClick(ev) {
    const el = ev.target.closest("[data-act]");
    if (!el || this._slid) { this._slid = false; return; }
    const r = this._room();
    if (!r?.engine) return;
    const { act, value, entity } = el.dataset;
    if (act !== "pop" && act !== "close") window.dispatchEvent(new CustomEvent("haptic", { detail: "light" }));
    switch (act) {
      case "power": {
        // A double tap must not switch the room off then on again: a second
        // press within a second of the first is ignored.
        const now = Date.now();
        if (now - (this._powerAt || 0) < 1000) break;
        this._powerAt = now;
        this._act({ action: "power", on: !r.engine.on });
        break;
      }
      case "control": this._act({ action: "room_control", control: value }); break;
      case "auto-item":
        if (value === "lighting") this._act({ action: "room_control", control: r.engine.control === "auto" ? "manuel" : "auto" });
        else if (value === "power") this._act({ action: "auto_power", on: !r.engine.auto_power });
        else if (r.engine.covers?.auto && r.engine.covers.override_until) this._act({ action: "resume_covers" });
        else this._act({ action: "set_prefs", changes: { covers_auto: !r.engine.covers?.auto } });
        break;
      case "automations": this._act({ action: "automations", on: value === "on" }); break;
      case "toggle-auto-power": this._act({ action: "auto_power", on: !r.engine.auto_power }); break;
      case "toggle-control": this._act({ action: "room_control", control: r.engine.control === "auto" ? "manuel" : "auto" }); break;
      case "ambiance": this._close(); this._act({ action: "room_control", ambiance: value }); break;
      case "profile": this._act({ action: "room_control", profile: value }); break;
      case "sleep": this._act({ action: "sleep", on: value === "on" }); break;
      case "cover": this._act({ action: "cover", service: value, entity_id: entity || undefined }); break;
      case "screen": this._act({ action: "screen", service: value, entity_id: entity || undefined }); break;
      case "resume-covers": this._act({ action: "resume_covers" }); break;
      case "covers-auto":
        if (r.engine.covers.auto && r.engine.covers.override_until) this._act({ action: "resume_covers" });
        else this._act({ action: "set_prefs", changes: { covers_auto: !r.engine.covers.auto } });
        break;
      case "toggle-profile": this._act({ action: "room_control", profile: r.engine.profile === "sommeil" ? "standard" : "sommeil" }); break;
      case "presence": this._act({ action: "set_presence", present: { on: true, off: false, planning: "planning", capteur: null }[value] }); break;
      case "pop": this._airOpen = null; this._open(value); break;
      case "air-expand": this._airExpand(value); break;
      case "batt-done": this._act({ action: "battery_replaced", id: value }); break;
      case "close": this._close(); break;
      case "lamp": this._service("light", "toggle", { entity_id: entity }); break;
      case "more-info": this._close(); this._moreInfo(entity); break;
      case "fold": {
        const key = `avantium.fold.${r.area_id}.${value}`;
        if (localStorage.getItem(key) === "1") localStorage.removeItem(key);
        else localStorage.setItem(key, "1");
        this._render();
        break;
      }
      case "room-info": { const id = r.engine_entities?.find((x) => x.startsWith("light.")); if (id) { this._close(); this._moreInfo(id); } break; }
      default:
    }
  }

  _onChange(ev) {
    const el = ev.target;
    const { act, entity } = el.dataset;
    if (act === "white") this._act({ action: "set_prefs", changes: { white_kelvin: Number(el.value) } });
    else if (act === "lamp-k") this._service("light", "turn_on", { entity_id: entity, color_temp_kelvin: Number(el.value) });
  }

  _onInput(ev) {
    const el = ev.target;
    if (el.dataset.act === "white") {
      const out = this.shadowRoot.querySelector(".white-out");
      if (out) out.textContent = `${el.value} K`;
    }
  }

  // ---------------------------------------------------------------- popup
  _open(kind) {
    this._pop = kind;
    this._renderPop();
    const dlg = this.shadowRoot.querySelector("dialog");
    if (dlg && !dlg.open) dlg.showModal();
  }

  _close() {
    const dlg = this.shadowRoot.querySelector("dialog");
    if (dlg?.open) dlg.close();
    this._pop = null;
  }

  /**
   * Drag a level bar (Bubble style): anywhere on a `[data-slide]` element.
   * data-slide="dimmer" drives the room dimmer, "lamp" one lamp. A tap on a
   * bar (not a pill) sets the level where it lands.
   */
  _slideStart(ev) {
    const bar = ev.target.closest("[data-slide]");
    if (!bar || ev.target.closest("[data-act]")) return;
    const r = this._room();
    const rect = bar.getBoundingClientRect();
    const startX = ev.clientX;
    const fill = bar.querySelector(".fill");
    const out = bar.dataset.out ? this.shadowRoot.getElementById(bar.dataset.out) : bar.querySelector(".pill-state");
    const isPill = bar.classList.contains("pill");
    const at = (x) => Math.round(Math.max(0, Math.min(100, ((x - rect.left) / rect.width) * 100)));
    let level = null;
    this._dragging = true;
    const show = (lvl) => {
      fill.style.width = `${lvl}%`;
      if (bar.dataset.slide === "dimmer") bar.closest(".panel")?.style.setProperty("--fill", lvl);
      if (out) out.textContent = lvl ? `${lvl} %` : "Off";
    };
    const move = (e) => {
      if (Math.abs(e.clientX - startX) < 4 && level === null) return;
      level = at(e.clientX);
      show(level);
    };
    const up = (e) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      this._dragging = false;
      if (level === null && !isPill) {
        level = at(e.clientX);
        show(level);
      }
      if (level === null) return;
      this._slid = true;
      setTimeout(() => { this._slid = false; }, 50);
      if (bar.dataset.slide === "dimmer") this._act({ action: "dimmer", level, profile: r.engine.profile });
      else {
        const entity_id = bar.dataset.entity;
        this._service("light", level ? "turn_on" : "turn_off", level ? { entity_id, brightness_pct: level } : { entity_id });
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // ---------------------------------------------------------------- render
  _render() {
    if (!this._config || this._dragging) return;
    const store = this._store;
    const r = this._room();
    let body;
    const msg = (icon, text) => `<div class="msg"><span class="msg-icon"><ha-icon icon="${icon}"></ha-icon></span><span>${text}</span></div>`;
    if (!store?.data) body = store?.error ? msg("mdi:alert-circle-outline", `Avantium : ${esc(store.error)}`) : `<div class="msg skel"><span class="sk sk-dot"></span><span class="sk-lines"><span class="sk" style="width:45%"></span><span class="sk" style="width:65%;height:10px"></span></span></div>`;
    else if (!r) body = msg("mdi:home-search-outline", `Pièce « ${esc(this._config.area)} » introuvable dans Avantium.`);
    else if (!r.managed || !r.engine) body = msg("mdi:home-plus-outline", `« ${esc(r.name)} » n'est pas encore gérée par Avantium.`);
    else body = this._config.mode === "compact" ? this._compact(r) : this._detailed(r);
    const look = lookOf(this._config, store?.data);
    const glow = r && store?.data ? this._accent(r, look) : "";
    if (!this.shadowRoot.querySelector("dialog")) {
      this.shadowRoot.innerHTML = `<style>${STYLES}</style><ha-card></ha-card><dialog></dialog>`;
      const dlg = this.shadowRoot.querySelector("dialog");
      dlg.addEventListener("close", () => { this._pop = null; });
      // Phone: the popup is a bottom sheet, pulled down by its head to close.
      dlg.addEventListener("pointerdown", (e) => {
        if (!window.matchMedia("(max-width: 600px)").matches || e.target.closest("button, input, select")) return;
        if (!e.target.closest(".grabber, .sheet-head")) return;
        const sheet = dlg.querySelector(".sheet");
        const y0 = e.clientY;
        let dy = 0;
        const move = (ev) => { dy = Math.max(0, ev.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          sheet.style.transform = "";
          if (dy > 80) this._close();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
      });
    }
    const card = this.shadowRoot.querySelector("ha-card");
    card.className = `${this.constructor.asBadge ? "as-badge" : ""} ${this._config.mode === "compact" ? "compact" : ""} ${glow ? "lit" : ""} shape-${look.forme} bg-${look.fond} dens-${look.densite}`;
    card.style.setProperty("--glow", glow || "transparent");
    // Targeted update (Bubble style): only what changed is touched.
    morph(card, `${body}${this._error ? `<div class="err">${esc(this._error)}</div>` : ""}`);
    if (this._pop) this._renderPop();
  }

  _renderPop() {
    const dlg = this.shadowRoot.querySelector("dialog");
    const r = this._room();
    if (!dlg || !r?.engine) return;
    const glow = this._accent(r, lookOf(this._config, this._store.data));
    dlg.style.setProperty("--glow", glow || "transparent");
    const [icon, title, sub, body] = {
      presence: () => this._popPresence(r),
      automations: () => this._popAutomations(r),
      lamps: () => this._popLamps(r),
      ambiances: () => this._popAmbiances(r, false),
      "ambiances-all": () => this._popAmbiances(r, true),
      batteries: () => this._popBatteries(r),
      unreachable: () => this._popUnreachable(r),
      air: () => this._popAir(r),
      covers: () => [`<ha-icon icon="mdi:window-shutter"></ha-icon>`, r.engine.covers ? "Volets" : "Moustiquaires", "", r.engine.covers || r.engine.screens ? this._coversD(r, true) : `<div class="msg">Aucun volet dans cette pièce.</div>`],
    }[this._pop]?.() || ["", "", "", ""];
    morph(dlg, `<div class="sheet" tabindex="-1" autofocus>
      <div class="grabber" aria-hidden="true"></div>
      <div class="sheet-head"><span class="sheet-icon">${icon}</span><div class="sheet-title"><b>${esc(title)}</b><span>${esc(r.name)}${sub ? ` · ${sub}` : ""}</span></div>
        <button class="round" data-act="close" aria-label="Fermer"><ha-icon icon="mdi:close"></ha-icon></button></div>
      ${body}</div>`);
  }

  /** Accent colour of a lit room: the real light, the ambiance colour, or a fixed one. */
  _accent(r, look) {
    if (!r?.engine?.on) return "";
    if (look.accent === "fixe" && /^#[0-9a-f]{6}$/i.test(look.couleur || "")) return look.couleur;
    if (look.accent === "ambiance") return this._store.data.ambiances?.find((a) => a.id === r.engine.ambiance)?.color || glowOf(r, this._store.data);
    return glowOf(r, this._store.data);
  }

  _title(r) {
    return esc(this._config.name || (this.block === "room" ? r.name : `${BLOCK_NAMES[this.block]} · ${r.name}`));
  }

  _detailed(r) {
    if (this.block !== "room") return this[`_${this.block}D`](r);
    const show = this._config.show || BLOCKS;
    const has = (b) => show.includes(b);
    // badges: false = the room without its badges (an avantium-badges-card shows them elsewhere).
    const badges = this._config.badges !== false;
    const bar = !badges ? "" : [has("presence") ? this._presenceBits(r) : "", has("power") ? this._powerBits(r, has("dimmer")) : "", this._leakChip(r), this._batteryChip(r), this._unreachChip(r), this._config.air !== false ? this._airChip(r) : ""].join("");
    const light = [has("dimmer") ? this._dimmerD(r, true) : "", has("lights") && !has("dimmer") ? this._lightsD(r, true) : ""  /* the dimmer's settings button already opens the lamps */].join("");
    // The reason line is left out while the presence badge counts down: it would say it twice.
    const counting = has("presence") && r.engine.pending === "off" && r.engine.pending_until;
    const blocks = this._pilotBlocks(r, has, light);
    return `${bar ? `<div class="chipbar">${bar}</div>` : ""}
      ${badges && has("power") && !counting ? `<div class="reason-line">${this._reason(r)}</div>` : ""}
      <div class="cols" data-key="cols"><div class="col" data-key="col-a">${blocks.a}</div><div class="col" data-key="col-b">${blocks.b}</div></div>`;
  }

  /** Sections of the detailed room card, in the room's order (Préférences › Affichage):
   *  hidden ones left out, foldable ones with a chevron and a summary once folded.
   *  Two columns on a wide screen (what you adjust on the left, ambiances and
   *  what comes next on the right); one column on a phone, in the chosen order. */
  _pilotBlocks(r, has, light) {
    const list = Array.isArray(r.prefs?.pilot_sections) && r.prefs.pilot_sections.length ? r.prefs.pilot_sections
      : [{ id: "eclairage", show: true }, { id: "volets", show: true, fold: true }, { id: "moustiquaires", show: true, fold: true }, { id: "ambiances", show: true }, { id: "a_venir", show: true, fold: true }];
    const c = r.engine.covers, sc = r.engine.screens;
    const grouped = this._coversGrouped(r);
    const out = { a: "", b: "" };
    list.forEach((sec, i) => {
      if (sec.show === false) return;
      const fold = sec.fold ? { id: sec.id, folded: this._folded(r, sec.id) } : null;
      let html = "";
      if (sec.id === "eclairage" && light) {
        const en = r.engine;
        const sum = en.on ? `${Math.round(en.level || 0)} %` : en.phase === "sommeil" ? "Sommeil" : "Éteint";
        html = fold?.folded ? this._section("mdi:lightbulb-outline", "Éclairage", `<span class="mini">${sum}</span>`, fold) : `${this._section("mdi:lightbulb-outline", "Éclairage", "", fold)}${light}`;
      } else if (sec.id === "volets" && has("covers") && c) {
        html = this._coversD(r, false, "Volets", { screens: grouped, fold });
      } else if (sec.id === "moustiquaires" && has("covers") && sc && !(c && grouped)) {
        html = this._coversD(r, false, null, { only: "screens", fold });
      } else if (sec.id === "ambiances" && has("ambiance")) {
        const amb = this._store.data.ambiances?.find((a) => a.id === r.engine.ambiance);
        html = fold?.folded ? this._section("mdi:creation-outline", "Ambiances", `<span class="mini">${esc(amb?.name || "")}</span>`, fold) : `${this._section("mdi:creation-outline", "Ambiances", "", fold)}${this._ambianceD(r, true)}`;
      } else if (sec.id === "a_venir") {
        html = this._upcomingD(r, fold);
      }
      if (!html) return;
      const col = ["ambiances", "a_venir"].includes(sec.id) ? "b" : "a";
      out[col] += `<div class="blk" data-key="blk-${sec.id}" style="order:${i}">${html}</div>`;
    });
    return out;
  }

  /** Folded sections, remembered per room on this device. */
  _folded(r, id) {
    return localStorage.getItem(`avantium.fold.${r.area_id}.${id}`) === "1";
  }

  // ----- what comes next in the room: shutters, wake-up, switch-off, sleep hours
  _upcoming(r) {
    const en = r.engine, ev = [];
    const c = en.covers;
    if (c?.auto && c.next_event && !c.override_until) ev.push({ at: c.next_event.at, color: "var(--avantium-covers-open, #4fc3f7)", text: c.next_event.kind === "open" ? "Volets s'ouvrent" : "Volets se ferment" });
    if (en.pending === "off" && en.pending_until) ev.push({ at: en.pending_until, color: "var(--av-amber)", text: "Extinction (absence)" });
    if (en.phase === "endormissement" && en.transition_end) ev.push({ at: en.transition_end, color: "var(--av-blue)", text: "Fin de l'endormissement" });
    if (en.next_wakeup) ev.push({ at: en.next_wakeup, color: "var(--av-amber)", text: "Réveil" });
    const s = r.schedule_now;
    if (r.schedule_saved && r.bedroom && s?.sleep_until) ev.push({ at: s.sleep_until, color: "var(--av-blue)", text: s.sleep ? "Fin des heures de sommeil" : "Heures de sommeil" });
    const now = Date.now();
    return ev.filter((e) => new Date(e.at) > now).sort((x, y) => new Date(x.at) - new Date(y.at)).slice(0, 3);
  }

  _upcomingD(r, fold) {
    const ev = this._upcoming(r);
    const today = new Date().toDateString();
    const when = (iso) => `${new Date(iso).toDateString() === today ? "" : "Demain "}${hhmm(iso)}`;
    if (fold?.folded) return this._section("mdi:clock-outline", "À venir", ev.length ? `<span class="mini">${when(ev[0].at)} · ${esc(ev[0].text.toLowerCase())}</span>` : "", fold);
    const body = ev.length
      ? `<div class="upcoming" style="--n:${ev.length}">${ev.map((e) => `<div class="up-ev"><i style="--c:${e.color}"></i><b>${when(e.at)}</b><span>${esc(e.text)}</span></div>`).join("")}</div>`
      : `<div class="msg">Rien de prévu pour l'instant dans cette pièce.</div>`;
    return `${this._section("mdi:clock-outline", "À venir", "", fold)}${body}`;
  }

  _compact(r) {
    return this[`_${this.block}C`].call(this, r);
  }

  /** Section title; `extra` (html) sits on its right: state, Auto pill…
   *  `fold` ({id, folded}): a chevron folds or opens the section. */
  _section(icon, label, extra = "", fold = null) {
    const btn = fold ? `<button class="fold-btn ${fold.folded ? "folded" : ""}" data-act="fold" data-value="${esc(fold.id)}" aria-expanded="${!fold.folded}" aria-label="${fold.folded ? "Déplier" : "Replier"} ${esc(label)}"><ha-icon icon="mdi:chevron-down"></ha-icon></button>` : "";
    return `<div class="section ${fold?.folded ? "is-folded" : ""}"><ha-icon icon="${icon}"></ha-icon><span class="sec-label">${esc(label)}</span>${extra ? `<span class="sec-extra">${extra}</span>` : ""}${btn}</div>`;
  }

  _reason(r) {
    const en = r.engine;
    return `<ha-icon icon="${en.control === "auto" ? "mdi:robot-outline" : "mdi:hand-back-right-outline"}"></ha-icon>${esc(en.reason || "")}`;
  }

  _subtitle(r) {
    const en = r.engine;
    const amb = this._store.data.ambiances?.find((a) => a.id === en.ambiance);
    // The temperature really applied (Naturel follows the dimmer); the tiles show the references.
    const k = en.kelvin ? ` · ${en.kelvin} K` : en.ambiance === "naturel" ? ` · ${r.reference_k} K` : en.ambiance === "blanc" ? ` · ${r.prefs.white_kelvin} K` : "";
    if (en.phase === "endormissement") return "Endormissement en cours";
    if (en.phase === "reveil") return "Réveil en cours";
    return `${en.control === "auto" ? "Auto" : "Manuel"} · ${esc(amb?.name || en.ambiance)}${k}${en.profile === "sommeil" ? " · Sommeil" : ""}`;
  }

  // ----- power: chips (detailed) or an Auto pill with its toggle (compact)
  /** With the dimmer shown, its own power button already turns the room on and off. */
  _powerBits(r, dimmerShown = false) {
    const en = r.engine;
    return `${dimmerShown ? "" : `<button class="chip ${en.on ? "lit" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="mdi:power"></ha-icon>${en.on ? "Allumé" : "Éteint"}</button>`}
      ${this._autoBadge(r)}
      ${r.bedroom ? this._sleepChip(r) : en.profile === "sommeil" ? `<button class="chip blue" data-act="toggle-profile" title="Revenir au profil Standard"><ha-icon icon="mdi:weather-night"></ha-icon>Profil Sommeil</button>` : ""}`;
  }

  /** The room's automations: switching on/off, power, shutters (those that exist). */
  _autoItems(r) {
    const en = r.engine, p = r.prefs || {};
    const mins = (s) => (s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);
    const items = [{ key: "lighting", icon: "mdi:lightbulb-auto-outline", label: "Allumage / extinction des éclairages", on: en.control === "auto",
      text: en.control === "auto" ? `Allume quand quelqu'un entre${p.lux_threshold != null ? ` (sous ${p.lux_threshold} lx)` : ""}, éteint ${p.absence_delay_s ? `après ${mins(p.absence_delay_s)} sans personne` : "dès que la pièce est vide"}` : "À la main : Avantium n'allume ni n'éteint seul" }];
    if (en.auto_power != null) {
      items.push({ key: "power", icon: "mdi:brightness-auto", label: "Puissance des éclairages", on: en.auto_power,
        text: en.auto_power ? (en.on ? `${en.level} %${en.auto_power_how ? ` · ${esc(en.auto_power_how)}` : ""}` : "Calculée au prochain allumage automatique")
          : `À la main${en.on ? ` : ${en.level} %` : ""}${en.auto_preview != null ? ` · l'auto donnerait ${en.auto_preview} %` : ""}` });
    }
    const c = en.covers;
    if (c?.entities?.length) {
      const next = c.next_event ? `${c.next_event.kind === "open" ? "ouverture" : "fermeture"} ${hhmm(c.next_event.at)}` : "";
      const paused = c.auto && !!c.override_until;
      items.push({ key: "covers", icon: "mdi:window-shutter-auto", label: "Ouverture / fermeture des volets", on: c.auto && !paused, paused,
        text: paused ? `En pause jusqu'à ${hhmm(c.override_until)}${next ? ` · puis ${next}` : ""}` : c.auto ? (next ? next.charAt(0).toUpperCase() + next.slice(1) : "Automatique") : "À la main" });
    }
    return items;
  }

  /** One badge for every automation: their icons stacked, lit when active (amber when paused). */
  _autoBadge(r) {
    const items = this._autoItems(r);
    const on = items.filter((i) => i.on).length;
    const cls = on === items.length ? "green" : on || items.some((i) => i.paused) ? "part" : "";
    const stack = items.map((i) => `<i class="${i.on ? "on" : i.paused ? "paused" : "off"}"><ha-icon icon="${i.icon}"></ha-icon></i>`).join("");
    const title = items.map((i) => `${i.label} : ${i.on ? "auto" : i.paused ? "en pause" : "à la main"}`).join("\n");
    return `<button class="chip auto-badge ${cls}" data-act="pop" data-value="automations" title="${esc(title)}"><span class="stack">${stack}</span>${on || items.some((i) => i.paused) ? "Auto" : "Manuel"}</button>`;
  }

  _popAutomations(r) {
    const rows = this._autoItems(r).map((i) => `<div class="option auto-opt">
        <span class="auto-ico ${i.key}"><ha-icon icon="${i.icon}"></ha-icon></span>
        <span><b>${i.label}</b><small>${i.text}</small></span>
        ${i.paused ? `<em class="auto-state pause">Pause</em>` : !i.on ? `<em class="auto-state">Main</em>` : ""}
        <button class="switch ${i.on || i.paused ? "on" : ""}" data-act="auto-item" data-value="${i.key}" role="switch" aria-checked="${i.on}" aria-label="${i.label}"><i></i></button>
      </div>`).join("");
    return [`<ha-icon icon="mdi:auto-mode"></ha-icon>`, "Automatismes", "Ce qu'Avantium décide seul dans cette pièce.",
      `<div class="options">${rows}</div>
      <div class="auto-all"><button class="pri" data-act="automations" data-value="on"><ha-icon icon="mdi:refresh-auto"></ha-icon>Tout en auto et réappliquer</button>
        <button data-act="automations" data-value="off"><ha-icon icon="mdi:hand-back-right-outline"></ha-icon>Tout à la main</button></div>`];
  }

  /** « Auto » pill inside a card: green = Avantium drives, grey = by hand, amber ring = pause. */
  _autoPill(act, on, pause = null) {
    if (pause) return `<button class="auto-pill pause" data-act="${act}" title="Bougé à la main : reprise à ${hhmm(pause.until)}. Touchez pour reprendre maintenant."><span class="ring" style="--left:${pause.left}"></span>Reprise ${hhmm(pause.until)}</button>`;
    return `<button class="auto-pill ${on ? "on" : ""}" data-act="${act}" title="${on ? "Automatique. Touchez pour passer à la main" : "À la main. Touchez pour revenir en automatique et réappliquer"}"><span class="dot"><ha-icon icon="mdi:alpha-a-circle"></ha-icon></span>Auto</button>`;
  }

  /** Bedrooms: Sommeil starts the natural bedtime; pressed again, leaves Sommeil. */
  _sleepChip(r) {
    const en = r.engine;
    const pct = en.transition_progress != null ? ` · ${Math.round(en.transition_progress * 100)} %` : "";
    const [cls, icon, label, title] = {
      endormissement: ["blue", "mdi:weather-night", `Endormissement${pct}`, "Coucher naturel en cours : appuyer pour l'arrêter et sortir du Sommeil"],
      sommeil: ["blue", "mdi:weather-night", en.next_wakeup ? `Sommeil · réveil ${hhmm(en.next_wakeup)}` : "Sommeil", "Appuyer pour sortir du Sommeil"],
      reveil: ["amber", "mdi:weather-sunset-up", `Réveil${pct}`, "Réveil en cours : appuyer pour se lever tout de suite"],
    }[en.phase] || ["", "mdi:weather-night", "Sommeil", "Lancer le coucher naturel"];
    return `<button class="chip ${cls}" data-act="sleep" data-value="${en.phase === "standard" || !en.phase ? "on" : "off"}" title="${title}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`;
  }

  _powerD(r) {
    return `<div class="chipbar">${this._powerBits(r)}</div><div class="reason-line">${this._reason(r)}</div>`;
  }

  _powerC(r) {
    const auto = r.engine.control === "auto";
    return `<div class="pill">
      <button class="pill-icon ${r.engine.on ? "on" : ""}" data-act="power" title="${r.engine.on ? "Éteindre" : "Allumer"}"><ha-icon icon="${esc(this._config.icon || "mdi:lightbulb-auto-outline")}"></ha-icon></button>
      <div class="pill-text" data-act="pop" data-value="automations"><b>${esc(this._config.name || "Auto")}</b><span>Éclairage${this._config.name ? "" : ` · ${esc(r.name)}`}</span></div>
      <button class="switch ${auto ? "on" : ""}" data-act="toggle-control" role="switch" aria-checked="${auto}" aria-label="Éclairage automatique"><i></i></button>
    </div>`;
  }

  // ----- ambiance: tiles (detailed) or a pill opening every ambiance (compact)
  _tiles(r) {
    // Ambiances hidden for this room are left out (the active one always stays).
    const hidden = new Set((r.ambiance_hidden || []).filter((id) => id !== r.engine.ambiance));
    const catalogue = (this._store.data.ambiances || []).filter((a) => !hidden.has(a.id));
    const byId = Object.fromEntries(catalogue.map((a) => [a.id, a]));
    // Order: the room's own (Préférences › Ordre des ambiances), else the catalogue's.
    // Fixed either way, so a tap never moves the tile under the finger.
    const custom = (r.ambiance_order || []).filter((id) => byId[id]);
    const list = [...custom.map((id) => byId[id]), ...catalogue.filter((a) => !custom.includes(a.id))];
    let picked;
    if (custom.length) {
      // Ordered room: the first five are its favourites; the active one stays visible.
      const first = list.slice(0, 5).map((a) => a.id);
      const active = r.engine.ambiance;
      if (byId[active] && !first.includes(active)) first.splice(4, 1, active);
      picked = new Set(first);
    } else {
      // Default: Naturel, Blanc and the most recent themes.
      picked = new Set(["naturel", "blanc"].filter((id) => byId[id]));
      for (const id of [r.engine.ambiance, ...(r.recent_ambiances || []), ...list.map((a) => a.id)]) {
        if (picked.size >= 5) break;
        if (byId[id]) picked.add(id);
      }
    }
    return { shown: list.filter((a) => picked.has(a.id)), rest: list.filter((a) => !picked.has(a.id)), list };
  }

  _tile(a, active, r) {
    const sub = a.id === "naturel" && r?.reference_k ? `${r.reference_k} K` : a.id === "blanc" && r?.prefs?.white_kelvin ? `${r.prefs.white_kelvin} K` : "";
    const pal = (a.palette || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
    const strip = pal.length ? `<i class="pal" style="background:linear-gradient(90deg,${pal.length > 1 ? pal.join(",") : `${pal[0]},${pal[0]}`})"></i>` : "";
    return `<button class="tile ${active ? "active" : ""}" data-act="ambiance" data-value="${esc(a.id)}" style="--c:${esc(a.color)}"><ha-icon icon="${esc(a.icon)}"></ha-icon><span>${esc(a.name)}${sub ? `<small>${sub}</small>` : ""}</span>${strip}</button>`;
  }

  _ambianceExtras(r) {
    const en = r.engine;
    const effects = Object.entries(en.effects || {});
    const lamp = (id) => r.equipment.find((e) => e.entity_id === id)?.name || id;
    return `${en.ambiance === "blanc" ? `<div class="row-slider"><span>Blanc</span><input type="range" min="1500" max="6500" step="100" value="${r.prefs.white_kelvin}" data-act="white" style="--track:${kelvinGradient(1500, 6500)}"><output class="white-out">${r.prefs.white_kelvin} K</output></div>` : ""}

      ${effects.length ? `<div class="fx-pills">${effects.map(([id, fx]) => `<span class="fx-pill"><span>${esc(lamp(id))}</span><b>${esc(fx)}</b></span>`).join("")}</div>` : ""}`;
  }

  _ambianceD(r, inRoom = false) {
    const { shown, rest } = this._tiles(r);
    return `${inRoom ? "" : this._section(this._config.icon || "mdi:creation-outline", this._config.name || "Ambiances")}
      <div class="tiles">${shown.map((a) => this._tile(a, a.id === r.engine.ambiance, r)).join("")}
        ${rest.length ? `<button class="tile more" data-act="pop" data-value="ambiances"><ha-icon icon="mdi:dots-horizontal"></ha-icon><span>Autres · ${rest.length}</span></button>` : ""}</div>
      ${this._ambianceExtras(r)}`;
  }

  _ambianceC(r) {
    const amb = this._store.data.ambiances?.find((a) => a.id === r.engine.ambiance) || {};
    return `<div class="pill" style="--c:${esc(amb.color || "#888")}">
      <button class="pill-icon amb ${r.engine.on ? "on" : ""}" data-act="pop" data-value="ambiances-all" title="Changer d'ambiance"><ha-icon icon="${esc(amb.icon || DEFAULT_ICONS.ambiance)}"></ha-icon></button>
      <div class="pill-text" data-act="pop" data-value="ambiances-all"><b>${this._title(r)}</b><span>${esc(amb.name || "")}</span></div>
      <button class="pill-btn" data-act="pop" data-value="ambiances-all" aria-label="Toutes les ambiances"><ha-icon icon="mdi:chevron-right"></ha-icon></button>
    </div>`;
  }

  _popAmbiances(r, all) {
    const t = this._tiles(r);
    const list = all ? t.list : t.rest;
    const custom = (r.ambiance_order || []).length;
    return [`<ha-icon icon="mdi:creation-outline"></ha-icon>`, all ? "Ambiances" : "Autres ambiances", custom ? "Dans l'ordre choisi pour la pièce" : "Une ambiance choisie rejoint les récentes de la pièce",
      `<div class="tiles">${list.map((a) => this._tile(a, a.id === r.engine.ambiance, r)).join("")}</div>${all ? this._ambianceExtras(r) : ""}`];
  }

  // ----- dimmer: the lighting card (detailed) or a slider pill (compact)
  _dimmerD(r) {
    const en = r.engine;
    const lvl = en.on ? en.level : 0;
    const can = active(r, "light").length;
    const ghost = en.on && en.auto_power === false && en.auto_preview != null;
    return `<div class="panel soft-fill" style="--fill:${lvl}">
      <div class="panel-head">
        <button class="head-icon ${en.on ? "on" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="${esc(this._config.icon || (en.profile === "sommeil" ? "mdi:weather-night" : "mdi:lightbulb-on-outline"))}"></ha-icon></button>
        <div class="head-text" data-act="room-info"><b>${this.block === "room" ? esc(r.name) : this._title(r)}</b><span>${en.on || en.phase === "reveil" ? this._subtitle(r) : en.phase === "sommeil" ? "Sommeil" : "Éteint"}</span></div>
        <span class="big-level" id="lvl">${lvl ? `${lvl} %` : "Off"}</span>
        ${en.auto_power != null ? this._autoPill("toggle-auto-power", en.auto_power) : ""}
        <button class="round" data-act="pop" data-value="lamps" aria-label="Régler chaque lampe"><ha-icon icon="mdi:tune-variant"></ha-icon></button>
      </div>
      <div class="bar ${can ? "" : "disabled"}" ${can ? `data-slide="dimmer" data-out="lvl"` : ""}><div class="fill" style="width:${lvl}%"></div><div class="knob"></div>${ghost ? `<span class="ghost" style="left:${en.auto_preview}%"></span>` : ""}</div>
      ${en.on && en.auto_power != null ? `<div class="card-hint">${en.auto_power
        ? `<ha-icon icon="mdi:auto-fix"></ha-icon>${esc(en.auto_power_how || "Puissance automatique")}`
        : `<ha-icon icon="mdi:hand-back-right-outline"></ha-icon>À la main${en.auto_preview != null ? ` · <span class="ghost-txt">auto ${en.auto_preview} %</span>` : ""}`}</div>` : ""}
    </div>`;
  }

  _dimmerC(r, subs = null) {
    const en = r.engine;
    const lvl = en.on ? en.level : 0;
    const amb = this._store.data.ambiances?.find((a) => a.id === en.ambiance);
    const ghost = en.on && en.auto_power === false && en.auto_preview != null;
    const k = en.kelvin || (en.ambiance === "naturel" ? r.reference_k : en.ambiance === "blanc" ? r.prefs?.white_kelvin : null);
    const phase = en.phase === "endormissement" ? "Endormissement" : en.phase === "reveil" ? "Réveil" : null;
    const sub = !en.on ? (en.phase === "sommeil" ? "Sommeil" : "Éteint")
      : ghost ? `À la main · <span class="ghost-txt">auto ${en.auto_preview} %</span>`
      : [phase, amb?.name && esc(amb.name), k ? `${k} K` : null, en.control === "manuel" && !phase ? "Manuel" : null].filter(Boolean).join(" · ");
    const icon = this._config.icon || (this.block === "room" ? (r.icon || (r.bedroom ? "mdi:bed-outline" : DEFAULT_ICONS.room)) : "mdi:lightbulb-on-outline");
    const tail = subs != null ? subs
      : `${en.on && en.auto_power != null ? this._autoPill("toggle-auto-power", en.auto_power) : ""}
        <button class="pill-btn" data-act="pop" data-value="lamps" aria-label="Régler chaque lampe"><ha-icon icon="mdi:tune-variant"></ha-icon></button>`;
    return `<div class="pill dimmer-pill" data-slide="dimmer">
      <div class="fill" style="width:${lvl}%"></div>
      ${ghost ? `<span class="ghost" style="left:${en.auto_preview}%" title="Niveau que donnerait l'automatique"></span>` : ""}
      <button class="pill-icon ${en.on ? "on" : ""}" data-act="power" title="${en.on ? "Éteindre" : "Allumer"}"><ha-icon icon="${esc(icon)}"></ha-icon></button>
      <div class="pill-text nohit"><b>${this._title(r)}</b><span>${subs != null ? `<span class="pill-state">${lvl ? `${lvl} %` : ""}</span>${lvl ? "· " : ""}` : ""}${sub}</span></div>
      ${subs != null ? "" : `<span class="pill-level pill-state">${lvl ? `${lvl} %` : "Off"}</span>`}
      ${tail}
    </div>`;
  }

  /** Room pill: the dimmer, with Bubble-style sub-buttons (chosen in the editor). */
  _roomC(r) {
    const en = r.engine;
    const want = Array.isArray(this._config.sub_buttons) ? this._config.sub_buttons : SUB_DEFAULT;
    const amb = this._store.data.ambiances?.find((a) => a.id === en.ambiance);
    const btn = (act, value, icon, tone, label, extra = "") => `<button class="sub-btn ${tone}" data-act="${act}" ${value ? `data-value="${value}"` : ""} aria-label="${label}" title="${label}" ${extra}><ha-icon icon="${icon}"></ha-icon></button>`;
    const html = want.map((key) => {
      if (key === "presence") {
        const { p, label } = this._presenceState(r);
        return btn("pop", "presence", p ? "mdi:account" : "mdi:account-off-outline", p ? "amber" : "", `Présence : ${label}`);
      }
      if (key === "covers") {
        const c = en.covers;
        if (!c) return en.screens ? btn("pop", "covers", "mdi:grid", en.screens.position ? "" : "sky", "Moustiquaires") : "";
        const pos = c.position;
        return btn("pop", "covers", pos ? "mdi:window-shutter-open" : "mdi:window-shutter", pos ? "sky" : "", `Volets${pos != null ? ` : ${pos} %` : ""}`);
      }
      if (key === "ambiance") return btn("pop", "ambiances-all", amb?.icon || DEFAULT_ICONS.ambiance, "amb", `Ambiance : ${amb?.name || ""}`, `style="--c:${esc(amb?.color || "#888")}"`);
      if (key === "auto") {
        const on = this._autoItems(r).filter((i) => i.on).length;
        return btn("pop", "automations", "mdi:auto-mode", on ? "green" : "", "Automatismes");
      }
      if (key === "sleep") return r.bedroom ? btn("sleep", en.phase === "standard" || !en.phase ? "on" : "off", "mdi:weather-night", en.phase && en.phase !== "standard" ? "blue" : "", "Sommeil") : "";
      if (key === "lamps") return btn("pop", "lamps", "mdi:tune-variant", "", "Régler chaque lampe");
      return "";
    }).join("");
    const b = r.battery_alert;
    const wet = leaksOf(this._hass, r);
    const leak = wet.length ? `<button class="sub-btn leak" data-act="more-info" data-entity="${esc(wet[0].entity_id)}" title="Fuite d'eau : ${esc(wet.map((l) => l.name).join(", "))}" aria-label="Fuite d'eau"><ha-icon icon="${LEAK_ICON}"></ha-icon></button>` : "";
    const batt = leak + (b ? btn("pop", "batteries", batteryIcon(b), `batt ${b.level}`, b.text) : "") + (r.unreachable?.length ? btn("pop", "unreachable", UNREACH_ICON, "unreach", unreachText(r)) : "");
    const a = airBubble(this._hass, r);
    const airBtn = a && this._config.air !== false
      ? `<button class="sub-btn air-pill ${a.level}" data-act="pop" data-value="air" title="${esc(a.title)}" aria-label="${esc(a.title)}"><ha-icon icon="${a.icon}"></ha-icon><span>${esc(a.value)}</span></button>` : "";
    return this._dimmerC(r, batt + airBtn + html);
  }

  // ----- badges alone: the room card's top bar, for a dashboard or its badges row
  _badgesBar(r) {
    const bits = [this._presenceBits(r), this._powerBits(r, !this._config.marche), this._leakChip(r), this._batteryChip(r), this._unreachChip(r), this._config.air !== false ? this._airChip(r) : ""].join("");
    return `<div class="chipbar">${bits}</div>`;
  }

  /** Detailed: the badges and the line saying why the room is on or off. */
  _badgesD(r) {
    return `${this._badgesBar(r)}<div class="reason-line">${this._reason(r)}</div>`;
  }

  _badgesC(r) {
    return this._badgesBar(r);
  }

  // ----- water leak: a red bubble, only while a detector says wet
  _leakChip(r) {
    const wet = leaksOf(this._hass, r);
    return wet.length ? `<button class="chip leak" data-act="more-info" data-entity="${esc(wet[0].entity_id)}" title="${esc(wet.map((l) => l.name).join(", "))}"><ha-icon icon="${LEAK_ICON}"></ha-icon>Fuite d'eau</button>` : "";
  }

  // ----- batteries: a bubble that only shows when a cell or a battery needs a hand
  _batteryChip(r) {
    const b = r.battery_alert;
    return b ? `<button class="chip batt ${b.level}" data-act="pop" data-value="batteries" title="${esc(b.names.join(", "))}"><ha-icon icon="${batteryIcon(b)}"></ha-icon>${esc(b.text)}</button>` : "";
  }

  // ----- unreachable equipment: a grey bubble, only after 10 min without an answer
  _unreachChip(r) {
    const u = r.unreachable || [];
    return u.length ? `<button class="chip unreach" data-act="pop" data-value="unreachable" title="${esc(u.map((i) => i.name).join(", "))}"><ha-icon icon="${UNREACH_ICON}"></ha-icon>${esc(unreachText(r))}</button>` : "";
  }

  _popUnreachable(r) {
    const u = r.unreachable || [];
    const since = (iso) => { const d = new Date(iso); return `depuis ${d.toLocaleDateString("fr-FR") === new Date().toLocaleDateString("fr-FR") ? "" : `le ${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} `}${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`; };
    return [`<ha-icon icon="${UNREACH_ICON}"></ha-icon>`, "Appareils injoignables", u.length ? esc(unreachText(r)) : "Tout répond",
      u.length ? `<div class="options">${u.map((i) => `<button class="option" data-act="more-info" data-entity="${esc(i.entity_id)}"><ha-icon icon="${UNREACH_ICON}"></ha-icon><span><b>${esc(i.name)}</b><small>${[i.kind, since(i.since)].filter(Boolean).map(esc).join(" · ")}</small></span></button>`).join("")}</div>
        <p class="batt-hint">Ces équipements ne répondent plus depuis au moins 10 minutes : Avantium les saute sans bloquer la pièce. Vérifiez leur alimentation ou leur réseau (Wi-Fi, Zigbee). La pastille disparaît d'elle-même dès qu'ils reviennent.</p>`
        : `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:check-network-outline"></ha-icon></span>Tous les équipements de la pièce répondent.</div>`];
  }

  // ----- air quality: a discreet bubble, green while the air is fine
  _airChip(r) {
    const a = airBubble(this._hass, r);
    return a ? `<button class="chip air ${a.level}" data-act="pop" data-value="air" title="${esc(a.title)}"><ha-icon icon="${a.icon}"></ha-icon>${esc(a.value)}${a.level !== "ok" ? `<span class="air-why">${esc(a.text)}</span>` : ""}</button>` : "";
  }

  /** Rows of the room's air measures: a gauge each, a tap unfolds the last 24 h (9A). */
  _airRows(r) {
    const air = r.air || { sensors: [], summary: null };
    const sum = air.summary;
    const settings = this._store.data?.air_settings;
    return air.sensors.map((s) => {
      const issue = sum?.issues.find((i) => i.metric === s.metric);
      const st = this._hass.states[s.entity_id];
      const live = st && !["unavailable", "unknown"].includes(st.state) ? Number(st.state) : s.value;
      const sc = s.level == null ? null : airScale(s.metric, settings, s.index);
      const open = this._airOpen === s.metric;
      // The gauge says where the value stands; words only when something is wrong.
      const facts = issue ? issue.advice : s.level == null ? "Ne répond pas en ce moment" : sc ? "" : "Dans les recommandations";
      const hist = open ? AIR_HIST.get(s.entity_id) : null;
      return `<div class="option air-row ${s.level || "off"} ${open ? "open" : ""}" data-act="air-expand" data-value="${s.metric}" data-key="air-${s.metric}" role="button" tabindex="0" aria-expanded="${open}"><ha-icon icon="${AIR_ICONS[s.metric]}"></ha-icon><span class="air-main"><b>${esc(AIR_NAMES[s.metric])}</b>${sc ? airGauge(sc, live) : ""}${facts ? `<small>${esc(facts)}</small>` : ""}</span><b class="air-val">${esc(airValue(this._hass, s))}</b><ha-icon class="air-chev" icon="mdi:chevron-down"></ha-icon></div>
        ${open ? `<div class="air-more" data-key="air-more-${s.metric}">${hist ? airChart(sc || { min: 0, max: 1, bands: [] }, hist.points, airFmt(this._hass, s)) : `<div class="air-chart empty">Chargement des dernières 24 h…</div>`}<button class="wide-btn small" data-act="more-info" data-entity="${esc(s.entity_id)}"><ha-icon icon="mdi:chart-line"></ha-icon>Historique complet</button></div>` : ""}`;
    }).join("");
  }

  _popAir(r) {
    const air = r.air || { sensors: [], summary: null };
    const sum = air.summary;
    return [`<ha-icon icon="mdi:air-filter"></ha-icon>`, "Qualité de l'air", sum ? esc(sum.text) : "",
      air.sensors.length ? `<div class="options">${this._airRows(r)}</div><p class="batt-hint">Touchez une mesure pour voir ses dernières 24 heures. ${this._hass.user?.is_admin ? "Les seuils se règlent dans Avantium › Général › Qualité de l'air." : ""}</p>`
        : `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:air-filter"></ha-icon></span>Aucun capteur de qualité de l'air dans cette pièce.</div>`];
  }

  // ----- air quality card (15A): temperature and humidity large, then a gauge per measure
  _airHead(r) {
    const sens = r.air?.sensors || [];
    const read = (m) => { const x = sens.find((y) => y.metric === m); return x ? airValue(this._hass, x) : ""; };
    const level = r.air?.summary?.level || "ok";
    return { level, temp: read("temperature"), hum: read("humidity"), text: r.air?.summary?.text || (sens.length ? "" : "Aucun capteur") };
  }

  _airD(r) {
    const h = this._airHead(r);
    return `<div class="air-card ${h.level}">
      <div class="air-top"><span class="air-ic"><ha-icon icon="mdi:air-filter"></ha-icon></span>
        <div class="air-t"><b>${this._config.name ? esc(this._config.name) : esc(r.name)}</b><span>${esc(h.text)}</span></div>
        ${h.temp ? `<b class="air-big">${esc(h.temp)}</b>` : ""}${h.hum ? `<span class="air-hum">${esc(h.hum)}</span>` : ""}</div>
      ${(r.air?.sensors || []).length ? `<div class="options">${this._airRows(r)}</div>` : `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:air-filter"></ha-icon></span>Aucun capteur de qualité de l'air dans cette pièce.</div>`}
    </div>`;
  }

  _airC(r) {
    const h = this._airHead(r);
    const a = airBubble(this._hass, r);
    return `<div class="pill air-pill-c ${h.level}" data-act="pop" data-value="air" role="button" tabindex="0">
      <span class="pill-icon air-ic"><ha-icon icon="${a?.icon || "mdi:air-filter"}"></ha-icon></span>
      <div class="pill-text"><b>${this._config.name ? esc(this._config.name) : esc(r.name)}</b><span>${esc(h.text)}</span></div>
      <b class="air-val">${esc(a?.value || [h.temp, h.hum].filter(Boolean).join(" "))}</b></div>`;
  }

  /** Air popup: a measure unfolds to its last 24 hours (one at a time). */
  _airExpand(metric) {
    this._airOpen = this._airOpen === metric ? null : metric;
    if (this._pop === "air") this._renderPop();
    else this._render();
    const s = this._airOpen && this._room()?.air?.sensors.find((x) => x.metric === metric);
    if (!s) return;
    const redraw = () => (this._pop === "air" ? this._renderPop() : this._render());
    airHistory(this._hass, s.entity_id).then(redraw).catch(() => {
      AIR_HIST.set(s.entity_id, { at: Date.now(), points: [] });
      redraw();
    });
  }

  _popBatteries(r) {
    const items = (r.batteries || []).filter((i) => i.alert);
    const row = (i) => {
      const todo = i.kind === "batterie" ? "à recharger" : "à changer";
      const facts = [i.level != null ? `${i.level} %` : "Niveau faible", i.ref ? esc(i.ref) : "", todo].filter(Boolean).join(" · ");
      return `<div class="option batt-row ${i.status}"><ha-icon icon="${batteryIcon(i)}"></ha-icon><span><b>${esc(i.name)}</b><small>${facts}</small></span>
        <button class="wide-btn small" data-act="batt-done" data-value="${esc(i.id)}">${i.kind === "batterie" ? "Rechargée" : "Changée"}</button></div>`;
    };
    const b = r.battery_alert;
    return [`<ha-icon icon="${b ? batteryIcon(b) : "mdi:battery-check-outline"}"></ha-icon>`, "Piles et batteries", b ? esc(b.text) : "Tout va bien",
      items.length ? `<div class="options">${items.map(row).join("")}</div><p class="batt-hint">Une fois la pile changée ou la batterie rechargée, touchez le bouton : la pastille disparaît. Elle reviendrait si l'appareil annonçait encore un niveau bas.</p>`
        : `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:battery-check-outline"></ha-icon></span>Rien à faire : toutes les piles et batteries de la pièce vont bien.</div>`];
  }

  // ----- presence: chips (detailed) or one bubble (compact), choices in a popup
  _presenceState(r) {
    const p = presenceOf(this._hass, r);
    const door = r.manual_presence == null && r.prefs?.door_trigger && (r.engine?.door_sensors || []).length;
    const src = r.manual_presence == null ? (active(r, "presence").length || door ? "capteur" : null) : r.manual_presence === "planning" ? "planning" : "manuel";
    // While the absence countdown runs, the sensor is still counted as a detection.
    const held = src === "capteur" && p === false && r.engine?.pending === "off";
    const label = src === "capteur" ? (r.engine?.presence_source === "porte" && p ? "Porte" : p || held ? "Détecté" : p === false ? "Non détecté" : "Capteur indisponible")
      : src === "planning" ? "Planning"
      : src === "manuel" ? (r.manual_presence ? "Présent" : "Pièce vide")
      : "Présence";
    return { p: held ? true : p, src, label };
  }

  /** Since when the sensors say what they say; until when the room stays lit. */
  _presenceTimes(r, p) {
    const en = r.engine;
    if (en.pending === "off" && en.pending_until) {
      const left = new Date(en.pending_until) - Date.now();
      const total = (r.prefs?.absence_delay_s || 300) * 1000;
      return { off: true, text: `Extinction dans ${span(left)}`, left: Math.max(0, Math.min(1, left / total)) };
    }
    const sensors = active(r, "presence").map((e) => this._hass.states[e.entity_id]).filter((st) => st && st.state !== "unavailable");
    const pick = sensors.filter((st) => (st.state === "on") === !!p);
    const at = Math.max(...(pick.length ? pick : sensors).map((st) => new Date(st.last_changed).getTime()), 0);
    return at && r.manual_presence == null ? { text: `depuis ${span(Date.now() - at)}` } : { text: "" };
  }

  _presenceBits(r) {
    const { p, label } = this._presenceState(r);
    const lux = luxOf(this._hass, r);
    const t = this._presenceTimes(r, p);
    return `<button class="chip ${t.off ? "amber-soft" : ""}" data-act="pop" data-value="presence"><ha-icon icon="${p ? "mdi:account" : "mdi:account-off-outline"}" class="${p ? "amber" : ""}"></ha-icon>${t.off ? `Absence · ${esc(t.text.charAt(0).toLowerCase() + t.text.slice(1))}` : `${esc(label)}${t.text ? ` <span class="since">· ${esc(t.text.replace("depuis ", ""))}</span>` : ""}`}</button>
      ${lux !== null ? `<span class="chip static"><ha-icon icon="mdi:brightness-5" class="amber"></ha-icon>${lux} lx</span>` : ""}`;
  }

  _presenceD(r) {
    return `<div class="chipbar">${this._presenceBits(r)}</div>`;
  }

  _presenceC(r) {
    const { p, label } = this._presenceState(r);
    const lux = luxOf(this._hass, r);
    const t = this._presenceTimes(r, p);
    const name = this._config.name || r.name;
    const title = t.off ? "Personne" : label.charAt(0).toUpperCase() + label.slice(1);
    return `<div class="pill" data-act="pop" data-value="presence">
      <span class="pill-icon ${p && !t.off ? "presence-on" : ""}"><ha-icon icon="${p && !t.off ? "mdi:account" : "mdi:account-off-outline"}"></ha-icon></span>
      <div class="pill-text"><b>${esc(title)}</b><span><i class="dot ${p && !t.off ? "on pulse" : ""}"></i>${esc(name)}${t.text ? ` · ${esc(t.text)}` : ""}</span></div>
      ${t.off ? `<span class="countdown" style="--left:${t.left}" title="${esc(t.text)}"></span>` : lux !== null ? `<span class="lux"><ha-icon icon="mdi:brightness-5"></ha-icon>${lux} lx</span>` : ""}
    </div>`;
  }

  _popPresence(r) {
    const { p, src, label } = this._presenceState(r);
    const sensors = [...active(r, "presence"), ...(r.prefs?.door_trigger ? active(r, "security").filter((e) => (r.engine?.door_sensors || []).includes(e.entity_id)) : [])];
    const now = r.schedule_now || {};
    const choice = (key, icon, label, sub, on) => `<button class="option ${on ? "active" : ""}" data-act="presence" data-value="${key}"><ha-icon icon="${icon}"></ha-icon><span><b>${label}</b><small>${sub}</small></span>${on ? `<ha-icon icon="mdi:check"></ha-icon>` : ""}</button>`;
    const planSub = !r.schedule_saved ? "Planning à régler dans les Préférences de la pièce" : now.presence ? `Présence prévue${now.presence_until ? ` jusqu'à ${hhmm(now.presence_until)}` : ""}` : `Absence prévue${now.presence_until ? ` jusqu'à ${hhmm(now.presence_until)}` : ""}`;
    return [`<ha-icon icon="${p ? "mdi:account" : "mdi:account-off-outline"}"></ha-icon>`, "Présence",
      `${src === "planning" ? `Planning · ${p ? "présence prévue" : "absence prévue"}` : label}${r.engine.presence_source === "secours" ? " · capteur indisponible, planning utilisé" : ""}`,
      `<div class="options">
        ${sensors.length ? choice("capteur", "mdi:motion-sensor", "Capteur", esc(sensors.map((e) => e.name).join(", ")), src === "capteur") : ""}
        ${choice("on", "mdi:account", "Présent", "Occupé jusqu'à ce que je change", r.manual_presence === true)}
        ${choice("off", "mdi:account-off-outline", "Pièce vide", "La pièce s'éteint et reste éteinte", r.manual_presence === false)}
        ${choice("planning", "mdi:calendar-clock", "Planning", planSub, r.manual_presence === "planning")}
      </div>`];
  }

  // ----- lights: a summary row (detailed) or lamp pills (compact), each lamp in the popup
  _lightsD(r) {
    const lights = active(r, "light");
    const on = lights.filter((e) => this._hass.states[e.entity_id]?.state === "on").length;
    return `<button class="row" data-act="pop" data-value="lamps">
      <ha-icon icon="${esc(this._config.icon || "mdi:tune-variant")}"></ha-icon>
      <span class="head-text"><b>${this.block === "room" ? "Lampes" : this._title(r)}</b><span>${lights.length ? `${on} allumée${on > 1 ? "s" : ""} sur ${lights.length} · profil ${r.engine.profile === "sommeil" ? "Sommeil" : "Standard"}` : "Aucune lampe confirmée"}</span></span>
      <ha-icon icon="mdi:chevron-right"></ha-icon></button>`;
  }

  _lightsC(r) {
    return `<div class="lamp-pills">${active(r, "light").map((e) => {
      const st = this._hass.states[e.entity_id];
      const on = st?.state === "on";
      return `<button class="lamp-pill ${on ? "on" : ""}" data-act="lamp" data-entity="${esc(e.entity_id)}" style="--bulb:${lampColor(st) || "transparent"}" title="${esc(e.name)}"><ha-icon icon="mdi:lightbulb"></ha-icon>${esc(e.name)}</button>`;
    }).join("")}<button class="lamp-pill" data-act="pop" data-value="lamps" aria-label="Régler chaque lampe"><ha-icon icon="mdi:tune-variant"></ha-icon></button></div>`;
  }

  // ----- shutters: Auto volets / pause, then one row per shutter
  _coversState(r) {
    const c = r.engine.covers;
    if (!c.auto) return ["", "Automatisme désactivé"];
    // Manual pause: the chip looks off; a tap resumes the automation.
    if (c.override_until) return ["", `En pause jusqu'à ${hhmm(c.override_until)}`];
    const next = c.next_event ? `${c.next_event.kind === "open" ? "Ouverture" : "Fermeture"} vers ${hhmm(c.next_event.at)}` : "";
    return ["green", next || "Automatique"];
  }

  _coverStatus(st) {
    if (!st) return "introuvable";
    const pos = st.attributes.current_position;
    const word = { open: "Ouvert", closed: "Fermé", opening: "Ouverture…", closing: "Fermeture…", unavailable: "Indisponible" }[st.state] || st.state;
    return typeof pos === "number" && !["opening", "closing"].includes(st.state) ? (pos === 0 ? "Fermé" : pos === 100 ? "Ouvert · 100 %" : `Ouvert à ${pos} %`) : word;
  }

  /** One grouped card for the shutters and screens? The card's own choice (Sur mesure),
   *  else the room's (Préférences › Volets), else the house style (Auto: from 2 devices). */
  _coversGrouped(r) {
    const own = this._config.apparence === "sur_mesure" ? this._config.volets : null;
    const room = r.prefs?.covers_grouped;
    const mode = own || (room && room !== "maison" ? room : lookOf(this._config, this._store.data).volets);
    return mode === "groupes" || (mode === "auto" && active(r, "cover").length + active(r, "screen").length >= 2);
  }

  /** ↑ ■ ↓ of a shutter or a screen: one capsule (house style) or three round buttons. */
  _coverBtns(act, entity) {
    const capsule = lookOf(this._config, this._store.data).boutons !== "ronds";
    const b = (value, icon, label) => `<button class="round" data-act="${act}" data-value="${value}" data-entity="${esc(entity)}" aria-label="${label}"><ha-icon icon="${icon}"></ha-icon></button>`;
    return `<div class="cover-btns ${capsule ? "capsule" : ""}">${b("open_cover", "mdi:arrow-up", "Ouvrir")}${b("stop_cover", "mdi:stop", "Arrêter")}${b("close_cover", "mdi:arrow-down", "Fermer")}</div>`;
  }

  /** Shutters (with their automation), then the mosquito screens (by hand only).
   *  `inRoom`: inside a popup (no title; the state stays on a line of its own).
   *  `label`: the title to use instead of the card's name (the room card). */
  _coversD(r, inRoom, label = null, opts = {}) {
    const fold = opts.fold || null;
    const c = opts.only === "screens" ? null : r.engine.covers;
    const grouped = this._coversGrouped(r);
    const withScreens = opts.screens ?? true;
    const screenRows = r.engine.screens && withScreens ? this._screenRows(r, grouped && !!c) : "";
    const screensTitle = (name, f = null) => {
      const n = active(r, "screen").filter((e) => this._hass.states[e.entity_id]?.state === "open").length;
      return this._section("mdi:grid", name || "Moustiquaires", f?.folded ? `<span class="mini">${n ? `${n} ouverte${n > 1 ? "s" : ""}` : "Fermées"}</span>` : `<span class="mini">À la main seulement</span>`, f);
    };
    if (!c) {
      if (!screenRows) return opts.only ? "" : `<div class="msg">Aucun volet dans cette pièce.</div>`;
      if (fold?.folded) return screensTitle(null, fold);
      return `${inRoom ? "" : screensTitle(this.block === "room" ? null : this._config.name, fold)}<div class="covers screens ${grouped ? "grouped" : ""}" data-key="screens">${screenRows}</div>`;
    }
    // The next opening or closing is said once, in the head line (not on every shutter).
    const open = openWindows(this._hass, r);
    const rows = active(r, "cover").map((e) => {
      const st = this._hass.states[e.entity_id];
      const win = open.find((w) => w.cover === e.entity_id);
      const pos = st?.attributes.current_position;
      const fillPos = typeof pos === "number" ? pos : st?.state === "open" ? 100 : 0;
      const cls = fillPos >= 100 ? "is-open" : fillPos <= 0 ? "is-closed" : "is-partial";
      return `<div class="cover-row soft-fill cover-fill ${cls} ${st?.state === "unavailable" ? "off-line" : ""}" style="--fill:${fillPos}">
        <button class="cover-ico ${cls}" data-act="more-info" data-entity="${esc(e.entity_id)}" style="--pos:${fillPos}"><ha-icon icon="mdi:window-shutter${fillPos > 0 ? "-open" : ""}"></ha-icon></button>
        <div class="cover-text">${win ? `<b class="has-win"><ha-icon class="win-open" icon="${WINDOW_OPEN_ICON}" title="Fenêtre ouverte (${esc(win.name)})"></ha-icon><em class="nm">${esc(e.name)}</em></b>` : `<b>${esc(e.name)}</b>`}<span>${win ? `<em class="win-open-txt">Fenêtre ouverte</em> · ` : ""}${this._coverStatus(st)}</span></div>
        ${this._coverBtns("cover", e.entity_id)}</div>`;
    }).join("");
    const paused = c.auto && c.override_until;
    const total = (r.prefs?.covers_override_min || 120) * 60000;
    const left = paused ? Math.max(0, Math.min(1, (new Date(c.override_until) - Date.now()) / total)) : 0;
    const info = paused ? `<span class="mini" title="Bougé à la main. Touchez « Reprise » pour reprendre maintenant."><ha-icon icon="mdi:hand-back-right-outline"></ha-icon>À la main</span>`
      : c.auto && c.next_event ? `<span class="mini"><ha-icon icon="${c.next_event.kind === "open" ? "mdi:weather-sunset-up" : "mdi:weather-sunset-down"}"></ha-icon>${c.next_event.kind === "open" ? "Ouverture" : "Fermeture"} ${hhmm(c.next_event.at)}</span>`
      : !c.auto ? `<span class="mini"><ha-icon icon="mdi:hand-back-right-outline"></ha-icon>À la main</span>` : "";
    const win = open.length ? `<span class="win-badge" title="${esc(open.map((w) => w.name).join(", "))}"><ha-icon icon="${WINDOW_OPEN_ICON}"></ha-icon>${open.length > 1 ? `${open.length} fenêtres` : "Fenêtre ouverte"}</span>` : "";
    const pill = this._autoPill("covers-auto", c.auto, paused ? { until: c.override_until, left } : null);
    // The state and the Auto pill ride on the title line (no floating line above the shutters).
    if (fold?.folded) {
      // Folded: how many are open or closed, the open windows and the Auto pill.
      const states = active(r, "cover").map((e) => this._hass.states[e.entity_id]);
      const shut = states.filter((st) => st?.state === "closed").length, opened = states.length - shut;
      const count = [opened ? `${opened} ouvert${opened > 1 ? "s" : ""}` : "", shut ? `${shut} fermé${shut > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
      return this._section("mdi:window-shutter", label || this._config.name || "Volets", `${win || `<span class="mini">${count}</span>`}${pill}`, fold);
    }
    const head = inRoom ? `<div class="covers-head">${info}<span class="grow"></span>${win}${pill}</div>`
      : this._section("mdi:window-shutter", label || this._config.name || "Volets", `${win || info}${pill}`, fold);
    // Grouped: one card, a line per device (the screens say they are by hand only).
    if (grouped) return `${head}<div class="covers grouped">${rows}${screenRows}</div>`;
    const screens = screenRows ? `${screensTitle()}<div class="covers screens" data-key="screens">${screenRows}</div>` : "";
    return `${head}<div class="covers">${rows}</div>${screens}`;
  }

  /** Mosquito screens: one row each, never automated (no Auto, no pause).
   *  `byHand`: say so on each row (when they share the shutters' card). */
  _screenRows(r, byHand = false) {
    return active(r, "screen").map((e) => {
      const st = this._hass.states[e.entity_id];
      const pos = st?.attributes.current_position;
      const fillPos = typeof pos === "number" ? pos : st?.state === "open" ? 100 : 0;
      const cls = fillPos >= 100 ? "is-open" : fillPos <= 0 ? "is-closed" : "is-partial";
      // A screen "closed" (pulled down) is the net in place: grid; rolled up: grid-off.
      return `<div class="cover-row soft-fill cover-fill ${cls} ${st?.state === "unavailable" ? "off-line" : ""}" style="--fill:${fillPos}">
        <button class="cover-ico ${cls}" data-act="more-info" data-entity="${esc(e.entity_id)}" style="--pos:${fillPos}"><ha-icon icon="${fillPos >= 100 ? "mdi:grid-off" : "mdi:grid"}"></ha-icon></button>
        <div class="cover-text"><b>${esc(e.name)}</b><span>${this._coverStatus(st)}${byHand ? " · à la main" : ""}</span></div>
        ${this._coverBtns("screen", e.entity_id)}</div>`;
    }).join("");
  }

  /** "Auto volets" chip for the top bar of the room (off during a manual pause; a tap resumes). */
  _coversChips(r) {
    const c = r.engine.covers;
    const [tone] = this._coversState(r);
    const title = !c.auto ? "Activer l'automatisme des volets"
      : c.override_until ? `Volet bougé à la main : automatisme en pause jusqu'à ${hhmm(c.override_until)}. Touchez pour le reprendre maintenant.`
      : "Désactiver l'automatisme des volets";
    return `<button class="chip ${tone}" data-act="covers-auto" title="${title}"><ha-icon icon="mdi:window-shutter-auto"></ha-icon>Volets</button>`;
  }

  _coversC(r) {
    const c = r.engine.covers;
    if (!c && r.engine.screens) {
      const pos = r.engine.screens.position;
      return `<div class="pill soft-fill cover-fill ${pos == null ? "" : pos >= 100 ? "is-open" : pos <= 0 ? "is-closed" : "is-partial"}" style="--fill:${pos ?? 0}">
      <span class="pill-icon"><ha-icon icon="mdi:grid"></ha-icon></span>
      <div class="pill-text"><b>${this._title(r)}</b><span>${pos != null ? `${pos} % · ` : ""}Moustiquaires, à la main</span></div>
      <button class="pill-btn" data-act="screen" data-value="open_cover" aria-label="Ouvrir"><ha-icon icon="mdi:arrow-up"></ha-icon></button>
      <button class="pill-btn" data-act="screen" data-value="close_cover" aria-label="Fermer"><ha-icon icon="mdi:arrow-down"></ha-icon></button>
    </div>`;
    }
    if (!c) return `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:window-shutter-alert"></ha-icon></span><span>Aucun volet dans cette pièce.</span></div>`;
    const [tone, text] = this._coversState(r);
    const pos = c.position;
    const open = openWindows(this._hass, r);
    return `<div class="pill soft-fill cover-fill ${pos == null ? "" : pos >= 100 ? "is-open" : pos <= 0 ? "is-closed" : "is-partial"}" style="--fill:${pos ?? 0}">
      <button class="pill-icon ${tone ? "on" : ""}" data-act="covers-auto" title="Auto volets"><ha-icon icon="mdi:window-shutter-auto"></ha-icon></button>
      <div class="pill-text">${open.length ? `<b class="has-win"><ha-icon class="win-open" icon="${WINDOW_OPEN_ICON}" title="${esc(open.map((w) => w.name).join(", "))} : ouverte"></ha-icon><em class="nm">${this._title(r)}</em></b>` : `<b>${this._title(r)}</b>`}<span>${pos != null ? `${pos} % · ` : ""}${esc(text)}</span></div>
      <button class="pill-btn" data-act="cover" data-value="open_cover" aria-label="Ouvrir"><ha-icon icon="mdi:arrow-up"></ha-icon></button>
      <button class="pill-btn" data-act="cover" data-value="close_cover" aria-label="Fermer"><ha-icon icon="mdi:arrow-down"></ha-icon></button>
    </div>`;
  }

  _popLamps(r) {
    const en = r.engine;
    const lamps = active(r, "light").map((e, i) => {
      const st = this._hass.states[e.entity_id];
      const a = st?.attributes || {};
      const on = st?.state === "on";
      const modes = a.supported_color_modes || [];
      const pct = on ? Math.round(((a.brightness ?? 255) / 255) * 100) : 0;
      const dims = modes.some((m) => m !== "onoff");
      const status = !st ? "introuvable" : st.state === "unavailable" ? "indisponible" : on ? (dims ? `${pct} %` : "On") : "Off";
      return `<div class="lamp ${on ? "on" : ""} ${!st || st.state === "unavailable" ? "off-line" : ""}" style="--bulb:${lampColor(st) || "transparent"}">
        <div class="lamp-head"><button class="bulb" data-act="lamp" data-entity="${esc(e.entity_id)}" aria-label="Allumer ou éteindre ${esc(e.name)}"><ha-icon icon="mdi:lightbulb"></ha-icon></button>
          <button class="lamp-name" data-act="more-info" data-entity="${esc(e.entity_id)}"><b>${esc(e.name)}</b>${a.effect ? `<span>${esc(a.effect)}</span>` : a.color_temp_kelvin && on ? `<span>${a.color_temp_kelvin} K</span>` : ""}</button>
          <span class="lamp-level" id="lamp${i}">${status}</span></div>
        ${dims ? `<div class="bar thin" data-slide="lamp" data-entity="${esc(e.entity_id)}" data-out="lamp${i}"><div class="fill lampfill" style="width:${pct}%"></div><div class="knob"></div></div>` : ""}
        ${modes.includes("color_temp") ? `<input type="range" min="${a.min_color_temp_kelvin || 2000}" max="${a.max_color_temp_kelvin || 6500}" step="50" value="${a.color_temp_kelvin || 3000}" data-act="lamp-k" data-entity="${esc(e.entity_id)}" style="--track:${kelvinGradient(a.min_color_temp_kelvin || 2000, a.max_color_temp_kelvin || 6500)}" aria-label="Température de ${esc(e.name)}">` : ""}
      </div>`;
    }).join("");
    return [`<ha-icon icon="mdi:tune-variant"></ha-icon>`, "Lampes", "Régler une lampe passe la pièce en Manuel",
      `<div class="seg">${[["standard", "Standard", "mdi:white-balance-sunny"], ["sommeil", "Sommeil", "mdi:weather-night"]].map(([k, l, i]) => `<button data-act="profile" data-value="${k}" class="${en.profile === k ? "active" : ""}"><ha-icon icon="${i}"></ha-icon>${l}</button>`).join("")}</div>
      <div class="lamps">${lamps || `<div class="msg"><span class="msg-icon"><ha-icon icon="mdi:lightbulb-question-outline"></ha-icon></span><span>Pas encore de lampe : un administrateur les confirme dans la Configuration de la pièce.</span></div>`}</div>
      ${en.control === "manuel" ? `<button class="wide-btn" data-act="control" data-value="auto"><ha-icon icon="mdi:robot-outline"></ha-icon>Revenir en Auto</button>` : ""}`];
  }
}

const define = (name, block, title, description) => {
  const cls = class extends AvantiumCard {
    static block = block;
  };
  if (!customElements.get(name)) customElements.define(name, cls);
  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === name)) {
    window.customCards.push({ type: name, name: `Avantium · ${title}`, description, preview: false, documentationURL: "https://github.com/seubi42/ha-avantium" });
  }
};

define("avantium-room-card", "room", "Pièce", "Toute la pièce (détaillé) ou une pilule variateur avec marche (compact).");
define("avantium-power-card", "power", "Marche", "Allumer, éteindre, Auto ou Manuel, et pourquoi.");
define("avantium-ambiance-card", "ambiance", "Ambiance", "Naturel, Blanc et les ambiances Avantium.");
define("avantium-dimmer-card", "dimmer", "Variateur", "Le variateur de la pièce : puissance par lampe et température.");
define("avantium-presence-card", "presence", "Présence", "Présence, luminosité, et choix manuel ou planning sans capteur.");
define("avantium-lights-card", "lights", "Lampes", "Les lampes de la pièce, une par une.");
define("avantium-covers-card", "covers", "Volets", "Auto volets, pause manuelle et commandes de chaque volet, puis les moustiquaires (à la main).");
define("avantium-badges-card", "badges", "Badges", "Les badges de la pièce (présence, luminosité, Auto, air, piles…) et la ligne qui dit pourquoi elle est allumée.");
define("avantium-air-card", "air", "Qualité de l'air", "Température et humidité en grand, puis une jauge par mesure (CO₂, COV…) ; touchez-en une pour ses dernières 24 h.");

// The same badges in a dashboard's badges row (HA badges, at the top of a view).
class AvantiumRoomBadges extends customElements.get("avantium-badges-card") {
  // In HA's badges row the element is a flex item: it must take its content's width.
  static asBadge = true;
}
if (!customElements.get("avantium-room-badges")) customElements.define("avantium-room-badges", AvantiumRoomBadges);
window.customBadges = window.customBadges || [];
if (!window.customBadges.some((b) => b.type === "avantium-room-badges")) {
  window.customBadges.push({ type: "avantium-room-badges", name: "Avantium · Badges de la pièce", description: "Présence, luminosité, Auto, air, piles… et la ligne qui dit pourquoi la pièce est allumée.", preview: false, documentationURL: "https://github.com/seubi42/ha-avantium" });
}
