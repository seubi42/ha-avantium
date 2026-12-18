/** Usage view of the "Pièces" tab: room cards, plan, Pilotage (live cards), YAML popup. Methods mixed into AvantiumTabRooms. */
const V = new URL(import.meta.url).search;
const { emptyState, closeOnBackdrop } = await import(`../components/theme.js${V}`);
const { airBubble, leaksOf, LEAK_ICON } = await import(`../cards/avantium-cards.js${V}`);
const { copyText, cardStyles, kelvinToHex, kelvinGradient, roomStore, cardYaml, loadPlan, planState, roomGlow, MODULE, REFRESH_MS, esc, CMD_ACTIONS, GESTURE_NAMES, gestureName, KIND_ORDER, KIND_ICONS, KIND_HELP, CONFIDENCE, VALIDATION, STEPS, DAYS, SLOTS, DAY_NAMES, slotTime, hhmm, untilText, toSlots, toRanges, PALETTE, formatPref } = await import(`./rooms-shared.js${V}`);

export class UsageMethods {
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
    // A percentage: shorter than a word, so the room name keeps the room on the card.
    const label = pos == null ? (open ? "Ouverts" : "Fermés") : `${pos} %`;
    const p = pos ?? (open ? 100 : 0);
    return `<button class="ucover ${p >= 100 ? "open" : p <= 0 ? "" : "open partial"}" data-do="cover-toggle" data-area="${esc(r.area_id)}" data-value="${open ? "close_cover" : "open_cover"}" title="Volets : ${label}. ${open ? "Fermer" : "Ouvrir"}"><ha-icon icon="${open ? "mdi:window-shutter-open" : "mdi:window-shutter"}"></ha-icon><span>${label}</span></button>`;
  }

  /** Open shutters of a room (entities), from their live states. */
  _openCovers(r) {
    const ids = r.engine?.covers?.entities || [];
    return ids.filter((id) => {
      const st = this._hass.states[id];
      if (!st) return false;
      const pos = st.attributes.current_position;
      return pos != null ? pos > 0 : ["open", "opening"].includes(st.state);
    });
  }

  /** Top of the usage screen: what is on or open in the house, and a way to switch it all off. */
  _houseSummary(rooms) {
    const lit = rooms.filter((r) => r.engine?.on);
    const occupied = rooms.filter((r) => this._presenceOf(r)).length;
    const covers = rooms.reduce((n, r) => n + this._openCovers(r).length, 0);
    const secured = rooms.filter((r) => this._active(r, "security").length);
    const openings = secured.reduce((n, r) => n + (this._lockBadge(r).includes("ulock open") ? 1 : 0), 0);
    const title = lit.length ? `${lit.length} pièce${lit.length > 1 ? "s" : ""} allumée${lit.length > 1 ? "s" : ""}` : "Tout est éteint";
    const facts = [
      occupied ? `${occupied} pièce${occupied > 1 ? "s" : ""} occupée${occupied > 1 ? "s" : ""}` : "aucune présence",
      covers ? `${covers} volet${covers > 1 ? "s" : ""} ouvert${covers > 1 ? "s" : ""}` : rooms.some((r) => r.engine?.covers?.entities?.length) ? "volets fermés" : "",
      this._batteryFact(rooms),
      secured.length ? (openings ? `${openings} pièce${openings > 1 ? "s" : ""} pas fermée${openings > 1 ? "s" : ""} à clé` : "tout est fermé à clé") : "",
    ].filter(Boolean).join(" · ");
    const armed = this._allOffArmed;
    return `<div class="house-sum ${lit.length ? "lit" : ""}">
      <div class="hs-text"><b>${title}</b><span>${esc(facts)}</span></div>
      ${lit.length ? `<button class="btn ${armed ? "primary" : ""}" data-do="all-off" title="Éteindre toutes les pièces allumées"><ha-icon icon="mdi:power"></ha-icon>${armed ? "Toucher pour confirmer" : "Tout éteindre"}</button>` : ""}
    </div>`;
  }

  /** House summary: cells and batteries to look after, only when there are some. */
  _batteryFact(rooms) {
    const alerts = rooms.flatMap((r) => (r.batteries || []).filter((i) => i.alert));
    if (!alerts.length) return "";
    const piles = alerts.filter((i) => i.kind === "pile").length;
    const n = alerts.length;
    return piles === n ? `${n} pile${n > 1 ? "s" : ""} à changer` : piles === 0 ? `${n} batterie${n > 1 ? "s" : ""} à recharger` : `${n} piles ou batteries à voir`;
  }

  /** "Tout éteindre": first tap arms the button, the second switches every lit room off. */
  async _allOff() {
    if (!this._allOffArmed) {
      this._allOffArmed = true;
      clearTimeout(this._allOffTimer);
      this._allOffTimer = setTimeout(() => { this._allOffArmed = false; this._render(); }, 4000);
      this._render();
      return;
    }
    clearTimeout(this._allOffTimer);
    this._allOffArmed = false;
    const lit = this._data.rooms.filter((r) => r.managed && r.engine?.on);
    this._busy = true;
    this._render();
    try {
      for (const r of lit) this._data = await this._hass.callWS({ type: "avantium/module/update", module: MODULE, changes: { action: "power", area_id: r.area_id, on: false } });
      this._store?.set(this._data);
      this._error = null;
      this._flash = lit.length > 1 ? `${lit.length} pièces éteintes` : "Pièce éteinte";
    } catch (err) {
      this._error = err.message || String(err);
    }
    this._busy = false;
    this._render();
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
      return emptyState("mdi:home-lightbulb-outline", "Aucune pièce pour l'instant", this._isAdmin() ? "Touchez l'engrenage en haut à droite (Configuration) pour ajouter des pièces avec l'assistant." : "Un administrateur doit d'abord configurer les pièces.");
    }
    const floors = planState.data?.plan?.floors || [];
    const hasPlan = floors.some((f) => f.rooms.length);
    if (!planState.data && !this._planAsked) {
      this._planAsked = true;
      loadPlan(this._hass).then(() => this._render()).catch(() => {});
    }
    const view = hasPlan ? this._usageView : "cards";
    const switcher = hasPlan ? `<div class="view-switch"><div class="seg">
        <button data-do="usage-view" data-value="cards" class="${view === "cards" ? "active" : ""}" title="Cartes" aria-label="Cartes"><ha-icon icon="mdi:view-grid-outline"></ha-icon></button>
        <button data-do="usage-view" data-value="plan" class="${view === "plan" ? "active" : ""}" title="Plan" aria-label="Plan"><ha-icon icon="mdi:floor-plan"></ha-icon></button></div></div>` : "";
    const top = `<div class="usage-top">${this._houseSummary(rooms)}${switcher}</div>`;
    if (view === "plan") return `${top}<div class="plan-slot" data-key="plan" data-keep></div>`;
    return `${top}<div class="usage" data-key="cards">${rooms.map((r) => this._usageCard(r)).join("")}</div>`;
  }

  /** Room card of the usage screen: occupied, shutters, light (see and act). */
  _usageCard(r) {
    const lights = r.equipment.filter((e) => e.source === "etiquette" && !e.excluded && e.kind === "light");
    const presence = this._presenceOf(r);
    const en = r.engine;
    const glow = roomGlow(r, this._data);
    const lvl = glow ? Math.round(glow.level) : 0;
    const amb = en?.on ? this._data.ambiances?.find((a) => a.id === en.ambiance)?.name : "";
    const status = glow ? `${amb ? `${esc(amb)} · ` : ""}<b>${lvl} %</b>` : en?.phase === "sommeil" ? "Sommeil" : "Éteint";
    const who = presence ? "Occupée" : presence === false ? "Vide" : "Présence inconnue";
    return `<div class="ucard ${glow ? "lit" : ""}" style="--glow:${glow?.color || "var(--avantium-bulb, #ffd54f)"};--lvl:${lvl}" data-do="open" data-area="${esc(r.area_id)}" role="button" tabindex="0">
      ${en ? `<button class="upower ${en.on ? "on" : ""}" data-do="power" data-area="${esc(r.area_id)}" data-value="${en.on ? "off" : "on"}" title="${en.on ? "Éteindre" : "Allumer"} · ${who}" ${lights.length ? "" : "disabled"}><ha-icon icon="${esc(r.icon || (r.bedroom ? "mdi:bed-outline" : en.on ? "mdi:lightbulb-on" : "mdi:lightbulb-outline"))}"></ha-icon>${presence != null ? `<i class="pbadge ${presence ? "on" : ""}" title="${who}"></i>` : ""}</button>` : ""}
      <div class="uinfo"><b>${esc(r.name)}</b><span>${status}</span></div>
      ${leaksOf(this._hass, r).length ? `<span class="ubatt leak" title="Fuite d'eau : ${esc(leaksOf(this._hass, r).map((l) => l.name).join(", "))}"><ha-icon icon="${LEAK_ICON}"></ha-icon></span>` : ""}
      ${r.battery_alert ? `<span class="ubatt ${r.battery_alert.level}" title="${esc(r.battery_alert.text)} : ${esc(r.battery_alert.names.join(", "))}"><ha-icon icon="${r.battery_alert.level === "vide" ? "mdi:battery-alert-variant-outline" : r.battery_alert.kind === "batterie" ? "mdi:battery-charging-low" : "mdi:battery-low"}"></ha-icon>${r.battery_alert.count > 1 ? `<b>${r.battery_alert.count}</b>` : ""}</span>` : ""}
      ${r.unreachable?.length ? `<span class="ubatt unreach" title="Injoignable : ${esc(r.unreachable.map((i) => i.name).join(", "))}"><ha-icon icon="mdi:lan-disconnect"></ha-icon>${r.unreachable.length > 1 ? `<b>${r.unreachable.length}</b>` : ""}</span>` : ""}
      ${this._airBadge(r)}
      ${this._lockBadge(r)}
      ${en ? this._coverBtn(r) : ""}
    </div>`;
  }

  /** Air quality of the room, discreet: a green dot while all is well (values on hover), the measure that needs attention otherwise. */
  _airBadge(r) {
    const a = airBubble(this._hass, r);
    if (!a) return "";
    if (a.level === "ok") return `<span class="uair dot" title="${esc(`${a.value}\n${a.title}`)}" aria-label="${esc(a.title)}"></span>`;
    return `<span class="uair ${a.level}" title="${esc(a.title)}"><ha-icon icon="${a.icon}"></ha-icon>${esc(a.value)}</span>`;
  }

  _renderPilot(r) {
    if (!r.managed) return emptyState("mdi:home-plus-outline", "Pièce pas encore gérée", "Ajoutez la pièce à Avantium et confirmez ses équipements pour la piloter ici.", this._isConfig() ? `<button class="btn primary" data-do="manage" data-area="${esc(r.area_id)}"><ha-icon icon="mdi:plus"></ha-icon>Ajouter à Avantium</button>` : "");
    return `<div class="pilot-main"><avantium-room-card data-card='${esc(JSON.stringify({ area: r.area_id, mode: "detaille" }))}'></avantium-room-card></div>`;
  }

  /** Admin, configuration mode: every card of the room, detailed and compact, to copy. */
  _renderCards(r) {
    const cards = [
      ["avantium-room-card", "Pièce entière", "Pastilles, éclairage et ambiances. En compact : une pilule variateur."],
      ["avantium-presence-card", "Présence", "Pastille de présence ; un appui ouvre les choix Capteur, Présent, Pièce vide, Planning."],
      ["avantium-power-card", "Marche", "Éclairage et Puissance automatiques, Sommeil. En compact : bulle Auto avec interrupteur."],
      ["avantium-dimmer-card", "Variateur", "Barre à glisser et bouton vers la popup des lampes."],
      ["avantium-lights-card", "Lampes", "Ligne de résumé, ou une pastille par lampe en compact."],
      ["avantium-ambiance-card", "Ambiances", "Naturel, Blanc, ambiances récentes et « Autres ». En compact : une bulle."],
      ...(r.engine?.covers || r.engine?.screens ? [["avantium-covers-card", "Volets", "Auto volets, pause manuelle et commandes, puis les moustiquaires. En compact : une pilule ↑ ↓."]] : []),
      ...(r.air?.sensors?.length ? [["avantium-air-card", "Qualité de l'air", "Température et humidité en grand, une jauge par mesure. En compact : une pilule qui ouvre le détail."]] : []),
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
    const cur = this._view.name === "room" && this._room(this._view.area);
    const line = cur && root.querySelector(".rh-line");
    if (line) {
      const html = this._roomLine(cur, true);
      if (line.innerHTML !== html) line.innerHTML = html;
      const glow = roomGlow(cur, this._data);
      const icon = root.querySelector(".rh-icon");
      icon?.classList.toggle("lit", !!glow);
      if (glow) icon?.style.setProperty("--glow", glow.color);
    }
    if (!root.querySelector(".pilot-main")) return;
    const states = this._hass.states;
    const focused = root.activeElement;
    const setRange = (input, value) => {
      if (input && input !== focused && value != null && !Number.isNaN(value)) { input.value = value; input.dispatchEvent(new Event("input")); }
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
          el.querySelector(".bulb").style.setProperty("--bulb", on ? (k ? kelvinToHex(k) : a.rgb_color ? `rgb(${a.rgb_color.join(",")})` : "var(--avantium-bulb, #ffd54f)") : "");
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
    return this._view.name === "room" && ["pilotage", "cartes", "diagnostic", "historique"].includes(this._roomTab);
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
    closeOnBackdrop(dlg, () => dlg.close());
    dlg.addEventListener("click", async (ev) => {
      if (ev.target === dlg) return; // backdrop: see closeOnBackdrop above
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
}
