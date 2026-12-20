/** Préférences of a room (and house defaults): blocks, automatic switch-on, shutters, ambiance order, schedule, lamp distribution. Methods mixed into AvantiumTabRooms. */
const V = new URL(import.meta.url).search;
const { helpText, emptyState } = await import(`../components/theme.js${V}`);
const { autoOrder, copyText, cardStyles, kelvinToHex, kelvinGradient, roomStore, cardYaml, loadPlan, planState, roomGlow, MODULE, REFRESH_MS, esc, CMD_ACTIONS, GESTURE_NAMES, gestureName, KIND_ORDER, KIND_ICONS, KIND_HELP, CONFIDENCE, VALIDATION, STEPS, DAYS, SLOTS, DAY_NAMES, slotTime, hhmm, untilText, toSlots, toRanges, PALETTE, formatPref } = await import(`./rooms-shared.js${V}`);

/** Families of a room's preferences (8B folded blocks, grouped like Général). */
const PREF_FAMILIES = [
  ["lumiere", "mdi:lightbulb-on-outline", "Lumière", ["variateur", "repartition", "ordre"]],
  ["nuit", "mdi:weather-night", "Sommeil et réveil", ["sommeil", "reveil"]],
  ["presence", "mdi:motion-sensor", "Présence", ["presence", "porte", "allumage", "habitudes"]],
  ["volets", "mdi:window-shutter-auto", "Volets", ["volets"]],
  ["affichage", "mdi:view-dashboard-outline", "Affichage", ["affichage"]],
];
/** Sections of the room page (Pilotage), as named in Préférences › Affichage. */
const SECTION_NAMES = { eclairage: ["mdi:lightbulb-outline", "Éclairage"], volets: ["mdi:window-shutter", "Volets"], moustiquaires: ["mdi:grid", "Moustiquaires"], ambiances: ["mdi:creation-outline", "Ambiances"], a_venir: ["mdi:clock-outline", "À venir"] };

export class PrefsMethods {
  /** One preference, for the house defaults or the room being shown. */
  _savePref(key, value) {
    if (this._house) this._act({ action: "set_house_prefs", changes: { [key]: value } }, "Réglage par défaut enregistré");
    else this._act({ action: "set_prefs", area_id: this._view.area, changes: { [key]: value } }, "Préférence enregistrée");
  }

  /** Wake-up time: same every day, weekdays + weekend, or one per day. */
  _wakeTimes(r) {
    const p = r.prefs;
    const mode = p.wakeup_schedule || "same";
    const days = p.wakeup_days || Array(7).fill(p.wakeup_time);
    const NAMES = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
    const time = (key, value, label) => `<div class="wake-time"><label>${label}</label><input type="time" class="time" value="${value}" data-do="pref" data-key="${key}" aria-label="${label}"></div>`;
    let body;
    if (mode === "week") body = `<div class="wake-times">${time("wakeup_time", p.wakeup_time, "Semaine · lun. → ven.")}${time("wakeup_weekend_time", p.wakeup_weekend_time || p.wakeup_time, "Week-end · sam., dim.")}</div>`;
    else if (mode === "days") body = `<div class="wake-days">${NAMES.map((n, i) => `<div class="wake-day ${days[i] ? "" : "off"}">
        <label class="wd-name"><input type="checkbox" data-do="wake-day" data-i="${i}" ${days[i] ? "checked" : ""}>${n}</label>
        <input type="time" class="time" value="${days[i] || p.wakeup_time}" data-do="wake-day" data-i="${i}" ${days[i] ? "" : "disabled"} aria-label="Réveil du ${n}"></div>`).join("")}</div>
        <p class="hint">Décochez un jour pour ne pas être réveillé ce jour-là.</p>`;
    else body = time("wakeup_time", p.wakeup_time, "Heure du réveil");
    return `<div class="pref ${p.wakeup_enabled ? "" : "dim"}">
      <div class="pref-head"><label>Horaires</label></div>
      <select class="pref-select" data-do="pref" data-key="wakeup_schedule" aria-label="Horaires du réveil">
        ${[["same", "Même heure tous les jours"], ["week", "Semaine et week-end"], ["days", "Un horaire par jour"]].map(([k, l]) => `<option value="${k}" ${mode === k ? "selected" : ""}>${l}</option>`).join("")}
      </select>
      ${body}
    </div>`;
  }

  _prefSlider(r, key, label, hint, min, max, step = 1) {
    const value = r.prefs[key];
    return `<div class="pref" data-out>
      <div class="pref-head"><label>${label}</label><output>${formatPref(key, value)}</output></div>
      <input type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-do="pref" data-key="${key}" aria-label="${esc(label)}"${/kelvin$|_k$/.test(key) ? ` style="--track:${kelvinGradient(min, max)}"` : ""}>
      <div class="hint">${helpText(hint)}</div>
    </div>`;
  }

  /** Automatic switch-on: lux threshold, priorities, follow-up and the power curves in use. */
  _autoPowerCard(r) {
    const p = r.prefs;
    const names = { last: ["mdi:history", "Dernière valeur", "Le dernier niveau réglé au variateur. Toujours disponible : les sources en dessous ne servent jamais."],
      time: ["mdi:clock-outline", "Selon l'heure", "La courbe « heure → puissance »."],
      lux: ["mdi:brightness-6", "Selon la luminosité", "La courbe « luminosité → puissance ». Seulement si la pièce a un capteur de luminosité."],
      both: ["mdi:clock-plus-outline", "Heure × luminosité", "L'heure fixe la puissance maximale, la luminosité dit quelle part en prendre. Il faut un capteur de luminosité."] };
    const order = autoOrder(p.auto_power_order);
    const lastAt = order.indexOf("last");
    const used = order.slice(0, lastAt < 0 ? order.length : lastAt);
    const minute = this._data?.clock_minute;
    const lux = r.house ? null : r.engine?.lux;
    const curve = (key, kind, marker, label) => `<avantium-curve-edit data-key="${key}" kind="${kind}" points='${JSON.stringify(p[key])}'
      ${marker != null ? `marker="${marker}" marker-label="${label}"` : ""} ${kind === "lux" ? `threshold="${p.lux_threshold}"` : ""}></avantium-curve-edit>`;
    const luxAbs = used.includes("lux"), luxShare = used.includes("both");
    const blocks = {
      time: `<h3 class="pref-title">Courbe heure → puissance ${this._curveReset(r, "auto_power_time_curve")}</h3>
        <div class="hint">${luxShare ? "La puissance selon l'heure. Avec « Heure × luminosité », c'est la puissance maximale à cette heure-là." : "La puissance selon l'heure de la journée."}</div>
        ${curve("auto_power_time_curve", "time", minute, "Maintenant")}`,
      lux: `<h3 class="pref-title">Courbe luminosité → ${luxShare && !luxAbs ? "part de la puissance horaire" : "puissance"} ${this._curveReset(r, "auto_power_lux_curve")}</h3>
        <div class="hint">${luxShare && luxAbs
          ? "Lue comme une puissance pour « Selon la luminosité », et comme une part de la courbe horaire pour « Heure × luminosité » (100 % = toute la puissance de l'heure)."
          : luxShare ? "100 % = toute la puissance donnée par l'heure. Plus il fait sombre, plus la part est grande." : "Plus il fait sombre, plus la puissance est forte."}</div>
        ${curve("auto_power_lux_curve", "lux", lux != null ? Math.round(lux) : null, `${lux != null ? Math.round(lux) : ""} lx`)}`,
    };
    const curves = [];
    for (const k of used) for (const c of k === "both" ? ["time", "lux"] : [k]) if (!curves.includes(c)) curves.push(c);
    return `<div class="card wide ${this._inherited(r, "allumage") ? "inherited" : ""}">
      ${this._blockHead(r, "allumage", "mdi:lightbulb-auto", "Allumage automatique", ["lux_threshold", "auto_power_follow", "auto_power_order", "auto_power_time_curve", "auto_power_lux_curve"])}
      <p class="subtitle">Quand une présence allume la pièce (profil Standard). Toucher au variateur reste prioritaire jusqu'à l'extinction.</p>
      ${this._prefSlider(r, "lux_threshold", "Seuil de luminosité", "Au-dessus, il fait assez clair : la présence n'allume pas.", 0, 1000, 5)}
      <h3 class="pref-title">Puissance à l'allumage : par ordre de priorité</h3>
      <div class="hint">La première source disponible décide. Celles qui ne peuvent jamais servir sont grisées.</div>
      <div class="order-list prio">${order.map((k, i) => `
        <div class="order-row ${lastAt >= 0 && i > lastAt ? "unused" : ""}">
          <span class="prio-n">${i + 1}</span>
          <span class="order-icon" style="--c:var(--avantium-accent, #ffb74d)"><ha-icon icon="${names[k][0]}"></ha-icon></span>
          <span class="order-name">${names[k][1]}<small>${lastAt >= 0 && i > lastAt ? "Jamais utilisé : « Dernière valeur » passe avant." : names[k][2]}</small></span>
          <button class="order-btn" data-do="prio-move" data-k="${k}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Monter"><ha-icon icon="mdi:chevron-up"></ha-icon></button>
          <button class="order-btn" data-do="prio-move" data-k="${k}" data-dir="1" ${i === order.length - 1 ? "disabled" : ""} aria-label="Descendre"><ha-icon icon="mdi:chevron-down"></ha-icon></button>
        </div>`).join("")}</div>
      ${used.length ? this._prefToggle(r, "auto_power_follow", "Ajuster pendant l'allumage",
        "Tant que la pièce reste allumée, la puissance suit l'heure en douceur. Avec la luminosité, elle peut seulement monter quand la pièce s'assombrit : le capteur voit aussi la lampe, donc la lumière ne baisse jamais à cause d'elle-même. S'arrête dès qu'on touche au variateur, jusqu'à l'extinction.") : ""}
      ${curves.map((c) => blocks[c]).join("")}
      ${curves.length ? `<div class="hint">Glissez un point pour le déplacer, cliquez sur la courbe pour en ajouter un, double-cliquez sur un point pour le retirer. Le point bleu montre la valeur actuelle${r.house ? " (heure)" : ""}.</div>`
        : `<div class="hint">« Dernière valeur » est en premier : aucune courbe n'est utilisée.</div>`}
      <div class="reeval-row">
        <button class="reeval-btn" data-do="reevaluate"><ha-icon icon="mdi:refresh-auto"></ha-icon>${r.house ? "Réévaluer toute la maison" : "Réévaluer la pièce"}</button>
        <span class="hint">${helpText(`Décide à nouveau, comme si quelqu'un venait d'entrer : allume ou éteint, avec la puissance calculée. Oublie un réglage au variateur ou une extinction à la main.${r.house ? " Pièces en Auto seulement." : ""}`)}</span>
      </div>
    </div>`;
  }

  /** Small "Par défaut" link on a curve: the house value (room) or the original one (house). */
  _curveReset(r, key) {
    const d = (r.house ? this._data.factory_defaults : this._data.pref_defaults) || {};
    const same = JSON.stringify(d[key]) === JSON.stringify(r.prefs[key]);
    return `<button class="reset-btn curve-reset" data-do="curve-reset" data-key="${key}" ${same || d[key] === undefined ? "disabled" : ""} title="${same ? "Déjà aux valeurs par défaut" : r.house ? "Remettre la courbe d'origine" : "Remettre la courbe de la maison"}"><ha-icon icon="mdi:restore"></ha-icon>Par défaut</button>`;
  }

  _prefToggle(r, key, label, hint) {
    const id = `pt-${key}`;
    return `<div class="pref-toggle toggle-row"><div class="tr-text"><label class="tr-title" for="${id}">${label}</label><small>${helpText(hint)}</small></div>
      <label class="toggle"><input type="checkbox" id="${id}" data-do="pref" data-key="${key}" ${r.prefs[key] ? "checked" : ""}></label></div>`;
  }

  /** Door trigger: a door contact of the room switches it on (room only, never a house default). */
  _doorCard(r) {
    const p = r.prefs;
    const ids = r.engine?.door_sensors || [];
    const doors = (r.equipment || []).filter((e) => ids.includes(e.entity_id));
    const hasPresence = (r.equipment || []).some((e) => e.source === "etiquette" && !e.excluded && e.kind === "presence");
    const list = doors.length
      ? `<p class="hint">Capteur${doors.length > 1 ? "s" : ""} utilisé${doors.length > 1 ? "s" : ""} : <b>${doors.map((e) => esc(e.name)).join(", ")}</b>.</p>`
      : `<p class="hint">Aucun capteur de porte confirmé dans cette pièce. Ajoutez-le dans la Configuration de la pièce avec le rôle « Ouverture » (les capteurs de fenêtre ne comptent pas).</p>`;
    return `<div class="card">
      <div class="kind-head"><ha-icon icon="mdi:door-open"></ha-icon><h2>Capteur de porte</h2></div>
      <p class="subtitle">Pratique dans une pièce difficile à viser avec un détecteur, comme des WC : ouvrir ou fermer la porte compte comme une présence.</p>
      ${this._prefToggle(r, "door_trigger", "La porte allume la pièce", hasPresence
        ? "Un déclencheur de plus : la lumière s'allume dès la porte, puis le capteur de présence prend le relais pour la maintenir. Si quelqu'un est déjà détecté (vous sortez), la porte ne prolonge rien."
        : "Sans capteur de présence, la porte décide seule : allumé à chaque ouverture ou fermeture, éteint quand elle n'a plus bougé pendant la durée ci-dessous.")}
      <div class="${p.door_trigger && doors.length ? "" : "dim"}">
        ${this._prefSlider(r, "door_hold_s", "Durée d'occupation", hasPresence ? "Temps pendant lequel la porte tient la pièce allumée si le capteur de présence ne voit encore personne." : "Temps pendant lequel la pièce reste allumée après le dernier mouvement de la porte. Chaque ouverture ou fermeture relance le compte.", 30, 3600, 30)}
      </div>
      ${list}
    </div>`;
  }

  /** A block that follows the house defaults (not "sur mesure") in this room. */
  _inherited(r, group) {
    return !r.house && !(r.custom_groups || []).includes(group);
  }

  _houseNote() {
    return `<div class="notice"><ha-icon icon="mdi:home-outline"></ha-icon><span>Un bloc sur <b>Maison</b> suit les réglages par défaut (onglet Général), ses valeurs s'affichent en gris. Choisissez <b>Sur mesure</b> pour le régler pour cette pièce seulement ; toucher un réglage le fait aussi.</span></div>`;
  }

  /** Header of a preferences block: house defaults (reset) or room (Maison / Sur mesure). */
  _blockHead(r, group, icon, title, keys) {
    if (r.house) return `<div class="kind-head" data-block="${group}"><ha-icon icon="${icon}"></ha-icon><h2>${title}</h2>${this._resetBtn(r, keys)}</div>`;
    const custom = !this._inherited(r, group);
    return `<div class="kind-head"><ha-icon icon="${icon}"></ha-icon><h2>${title}</h2>
      <div class="segmented custom-seg" role="radiogroup" aria-label="Réglages de ${esc(title)}">
        <button role="radio" aria-checked="${!custom}" data-do="custom-set" data-group="${group}" data-value="0" class="${custom ? "" : "active"}" title="Suit les réglages par défaut de la maison (onglet Général)"><ha-icon icon="mdi:home-outline"></ha-icon>Maison</button>
        <button role="radio" aria-checked="${custom}" data-do="custom-set" data-group="${group}" data-value="1" class="${custom ? "active custom" : ""}" title="Réglé pour cette pièce seulement"><ha-icon icon="mdi:pencil-outline"></ha-icon>Sur mesure</button></div></div>`;
  }

  /** "Par défaut" button of a preferences block: active only when something differs. */
  _resetBtn(r, keys, zones = false) {
    const d = (r.house ? this._data.factory_defaults : this._data.pref_defaults) || {};
    const changed = keys.some((k) => d[k] !== undefined && r.prefs[k] !== d[k])
      || (zones && r.equipment.some((e) => e.zone && Object.values(e.zone).some((z) => z.custom)));
    return `<button class="reset-btn" data-do="reset-prefs" data-keys="${keys.join(",")}" data-zones="${zones ? "1" : ""}" ${changed ? "" : "disabled"} title="${changed ? "Remettre les valeurs par défaut de ce bloc" : "Déjà aux valeurs par défaut"}"><ha-icon icon="mdi:restore"></ha-icon>Par défaut</button>`;
  }

  _renderPrefs(r) {
    if (!r.managed) return emptyState("mdi:tune-variant", "Pas encore de préférences", "Ajoutez la pièce à Avantium pour régler ses préférences.");
    const p = r.prefs;
    const G = r.reference_k;
    const warmEnd = G - p.warm_offset_k;
    const coolEnd = G + p.cool_offset_k;
    const lights = r.house ? [] : this._active(r, "light");
    const variateur = `<div class="card ${this._inherited(r, "variateur") ? "inherited" : ""}">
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
      </div>`;
    const repartition = r.house ? "" : `<div class="card">
        <div class="kind-head"><ha-icon icon="mdi:chart-bell-curve-cumulative"></ha-icon><h2>Répartition des lampes</h2>${this._resetBtn(r, [], true)}${this._profileSwitch()}</div>
        <p class="subtitle">Chaque lampe a une <b>part</b> (sa puissance quand le variateur est à fond${this._profile === "sommeil" ? `, dans la limite du plafond Sommeil de ${p.sleep_ceiling} %` : ""}) et un <b>seuil</b> (la position du variateur où elle s'allume). Le graphique montre qui s'allume, et à quel niveau.</p>
        ${lights.length ? this._distributionChart(r, lights) : `<div class="empty">Aucune lampe confirmée dans la pièce.</div>`}
        <div class="zones">${lights.map((e, i) => this._zoneRow(e, i)).join("")}</div>
      </div>`;
    const sommeil = `<div class="card ${this._inherited(r, "sommeil") ? "inherited" : ""}">
          ${this._blockHead(r, "sommeil", "mdi:weather-night", "Sommeil", ["sleep_ceiling", "sleep_kelvin", "sleep_duration_min"])}
          <p class="subtitle">${r.house ? "Profil de nuit des chambres et coucher naturel." : r.bedroom ? "Profil de nuit de la chambre et coucher naturel." : "Activez le profil chambre (en haut) pour le coucher et le réveil naturels."}</p>
          ${this._prefSlider(r, "sleep_ceiling", "Plafond de puissance", "Puissance maximale de chaque lampe en Sommeil, variateur à fond.", 1, 100)}
          ${this._prefSlider(r, "sleep_kelvin", "Température", "Blanc très chaud conseillé la nuit.", 1500, 6500, 50)}
          ${this._prefSlider(r, "sleep_duration_min", "Durée du coucher naturel", "Temps pour descendre doucement jusqu'à l'extinction.", 1, 60)}
        </div>`;
    const reveil = `<div class="card ${this._inherited(r, "reveil") ? "inherited" : ""}">
          ${this._blockHead(r, "reveil", "mdi:weather-sunset-up", "Réveil", ["wakeup_enabled", "wakeup_time", "wakeup_schedule", "wakeup_weekend_time", "wakeup_days", "wakeup_duration_min", "wakeup_power"])}
          <p class="subtitle">Désactivé par défaut, pour ne réveiller personne sans le vouloir.</p>
          ${this._prefToggle(r, "wakeup_enabled", "Réveil programmé", "Lumière (et volets) qui montent progressivement avant l'heure.")}
          ${this._wakeTimes(r)}
          <div class="${p.wakeup_enabled ? "" : "dim"}">
            ${this._prefSlider(r, "wakeup_duration_min", "Durée de la montée", "La lumière commence à monter cette durée avant l'heure.", 1, 120)}
            ${this._prefSlider(r, "wakeup_power", "Puissance à l'heure du réveil", "Niveau atteint à la fin de la montée.", 1, 100)}
          </div>
        </div>`;
    const presence = `<div class="card ${this._inherited(r, "presence") ? "inherited" : ""}">
          ${this._blockHead(r, "presence", "mdi:motion-sensor", "Présence", ["presence_delay_s", "absence_delay_s"])}
          <p class="subtitle">Quand allumer et éteindre automatiquement.</p>
          ${this._prefSlider(r, "presence_delay_s", "Délai avant allumage", "0 = immédiat dès qu'une présence est détectée.", 0, 60)}
          ${this._prefSlider(r, "absence_delay_s", "Délai d'absence", "Temps sans détection avant que le capteur passe à « Non détecté » et que la pièce s'éteigne.", 0, 3600, 10)}
        </div>`;
    const foot = `<p class="hint center">${r.house ? "Les réglages sont enregistrés dès que vous relâchez un curseur, et s'appliquent aux pièces qui ne sont pas « sur mesure »." : "Les préférences sont enregistrées dès que vous relâchez un curseur ; le planning, avec son bouton Enregistrer."}</p>`;
    if (r.house) {
      return `${variateur}
      <div class="prefs-cols">${sommeil}${reveil}${presence}${this._autoPowerCard(r)}</div>
      ${this._coversCard(r)}${this._sectionsCard(r)}${foot}`;
    }
    // A room (8B): every block folded on one line with what it does; one open at a time.
    const S = this._prefSummaries(r, lights);
    const blocks = [["variateur", variateur], ["repartition", repartition], ["sommeil", sommeil], ["reveil", reveil], ["presence", presence],
      ["porte", this._doorCard(r)], ["allumage", this._autoPowerCard(r)], ["volets", this._coversCard(r)], ["ordre", this._orderCard(r)], ["habitudes", this._scheduleCard(r)], ["affichage", this._sectionsCard(r)]];
    // Grouped in a few families, like Général: one family shown at a time.
    const present = blocks.filter(([, html]) => html);
    const families = PREF_FAMILIES.filter(([, , , keys]) => present.some(([k]) => keys.includes(k)));
    this._prefFamily ??= localStorage.getItem("avantium.prefFamily") || families[0]?.[0];
    if (!families.some(([k]) => k === this._prefFamily)) this._prefFamily = families[0]?.[0];
    const [, , , shown] = families.find(([k]) => k === this._prefFamily) || [null, null, null, []];
    return `${this._houseNote()}
      <div class="pref-families" role="tablist" aria-label="Familles de préférences">${families.map(([key, icon, label]) => `<button data-do="pref-family" data-family="${key}" role="tab" aria-selected="${key === this._prefFamily}" class="${key === this._prefFamily ? "active" : ""}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`).join("")}</div>
      <div class="prefs-fold" data-key="fold-${this._prefFamily}">${present.filter(([k]) => shown.includes(k)).map(([key, html]) => this._fold(html, key, S[key] || "")).join("")}</div>
      ${foot}`;
  }

  /** A folded block: the head (title, one-line summary, Maison / Sur mesure) opens it. */
  _fold(html, key, summary) {
    const open = this._openPref === key;
    return html
      .replace('<div class="card', `<div data-key="fold-${key}" class="fold ${open ? "open" : ""} card`)
      .replace("<h2>", `<h2 data-do="pref-fold" data-fold="${key}" role="button" tabindex="0" aria-expanded="${open}">`)
      .replace("</h2>", `<small class="fold-sum">${summary}</small></h2><button class="fold-btn" data-do="pref-fold" data-fold="${key}" aria-label="${open ? "Replier" : "Déplier"}" aria-expanded="${open}"><ha-icon icon="mdi:chevron-down"></ha-icon></button>`);
  }

  /** One line per block, in plain words: what it does in this room right now. */
  _prefSummaries(r, lights) {
    const p = r.prefs;
    const f = formatPref;
    const names = { last: "dernière valeur", time: "selon l'heure", lux: "selon la luminosité", both: "heure × luminosité" };
    const order = autoOrder(p.auto_power_order);
    const days = p.wakeup_days || [];
    const wake = !p.wakeup_enabled ? "Désactivé"
      : p.wakeup_schedule === "week" ? `Semaine ${p.wakeup_time} · week-end ${p.wakeup_weekend_time || p.wakeup_time}`
      : p.wakeup_schedule === "days" ? `Un horaire par jour · ${days.filter(Boolean).length} jour${days.filter(Boolean).length > 1 ? "s" : ""}`
      : `Tous les jours à ${p.wakeup_time}`;
    const hidden = (r.ambiance_hidden || []).length;
    return {
      variateur: p.dimmer_temperature ? `Point neutre ${p.neutral_pct} % · chaud −${p.warm_offset_k} K · froid +${p.cool_offset_k} K` : "Le variateur ne règle que la puissance",
      repartition: `${lights.length} lampe${lights.length > 1 ? "s" : ""} · profil ${this._profile === "sommeil" ? "Sommeil" : "Standard"}`,
      sommeil: r.bedroom ? `Plafond ${p.sleep_ceiling} % · ${p.sleep_kelvin} K · coucher en ${p.sleep_duration_min} min` : "Pièce sans profil chambre",
      reveil: wake,
      presence: `Allumage ${f("presence_delay_s", p.presence_delay_s)} · extinction après ${f("absence_delay_s", p.absence_delay_s)}`,
      porte: p.door_trigger ? `La porte allume · ${f("door_hold_s", p.door_hold_s)}` : "Désactivé",
      allumage: `Sous ${p.lux_threshold} lx · ${names[order[0]] || ""}`,
      volets: p.covers_auto ? `Auto · ouverture ${f("covers_open_offset_min", p.covers_open_offset_min)} · fermeture ${f("covers_close_offset_min", p.covers_close_offset_min)}` : "À la main",
      affichage: (() => {
        const list = p.pilot_sections || [];
        const hidden = list.filter((x) => !x.show).length, folds = list.filter((x) => x.show && x.fold).length;
        return [list.filter((x) => x.show).map((x) => SECTION_NAMES[x.id]?.[1]).join(", "), hidden ? `${hidden} masquée${hidden > 1 ? "s" : ""}` : "", folds ? `${folds} repliable${folds > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
      })(),
      ordre: `${(r.ambiance_order || []).length ? "Ordre choisi" : "Naturel, Blanc et récentes"}${hidden ? ` · ${hidden} masquée${hidden > 1 ? "s" : ""}` : ""}`,
      habitudes: r.schedule_saved ? "Grille enregistrée" : "Modèle par défaut",
    };
  }

  // ----- white range
  /** White range of each lamp, as Home Assistant reports it. */
  _lampRanges(lights) {
    return lights.map((e, i) => {
      const a = this._hass.states[e.entity_id]?.attributes || {};
      if (e.white_sim !== null && e.white_sim !== undefined) return { e, i, min: 1800, max: 6500, sim: true };
      const ok = (a.supported_color_modes || []).includes("color_temp") && a.min_color_temp_kelvin && a.max_color_temp_kelvin;
      return { e, i, min: ok ? a.min_color_temp_kelvin : null, max: ok ? a.max_color_temp_kelvin : null };
    });
  }

  /** Room white range: min / max for every lamp, with the common and full ranges one click away. */
  _whiteRangeCard(r, lights) {
    const SCALE = [1500, 6500];
    const p = r.prefs;
    const pos = (k) => ((Math.max(SCALE[0], Math.min(SCALE[1], k)) - SCALE[0]) * 100) / (SCALE[1] - SCALE[0]);
    const ranges = this._lampRanges(lights);
    const known = ranges.filter((x) => x.min);
    const common = r.white_common || null; // computed by the server, same rule as the engine
    const isFull = p.range_min_k === SCALE[0] && p.range_max_k === SCALE[1];
    const isCommon = common && p.range_min_k === common[0] && p.range_max_k === common[1];
    const commonHint = !known.length ? "Aucune lampe de la pièce ne donne sa plage de blanc."
      : !common ? "Les plages des lampes ne se recouvrent pas : pas de blanc commun à toutes."
      : `${common[0]} – ${common[1]} K : toutes les lampes donnent le même blanc.`;
    const span = (min, max, color) => `<span class="wr-span" style="left:${pos(min)}%;width:${Math.max(0.8, pos(max) - pos(min))}%;--c:${color}"></span>`;
    return `<div class="card">
      <div class="kind-head"><ha-icon icon="mdi:thermometer-lines"></ha-icon><h2>Plage de blanc</h2></div>
      <p class="subtitle">Les températures envoyées aux lampes de la pièce restent dans cette plage, quelle que soit l'ambiance (Naturel, Blanc, Sommeil, réveil). Chaque lampe reste aussi bornée à ses propres limites.</p>
      <div class="wr-chart">
        <div class="wr-row"><span class="wr-name"><b>Pièce</b></span><div class="wr-track" style="background:${kelvinGradient(SCALE[0], SCALE[1])}"><span class="wr-room" style="left:${pos(p.range_min_k)}%;width:${Math.max(0.8, pos(p.range_max_k) - pos(p.range_min_k))}%"></span></div><span class="wr-val">${p.range_min_k} – ${p.range_max_k} K</span></div>
        ${ranges.map((x) => `<div class="wr-row"><span class="wr-name"><i style="background:${PALETTE[x.i % PALETTE.length]}"></i>${esc(x.e.name)}</span><div class="wr-track">${x.min ? span(x.min, x.max, PALETTE[x.i % PALETTE.length]) : ""}</div><span class="wr-val">${x.e.white_sim_capable ? this._whiteSimInline(x) : x.min ? `${x.min} – ${x.max} K` : "pas de blanc réglable"}</span></div>${this._whiteSimLed(x)}`).join("")}
      </div>
      <div class="wr-presets">
        <button class="wr-btn ${isCommon ? "on" : ""}" data-do="white-range-set" ${common ? `data-min="${common[0]}" data-max="${common[1]}"` : "disabled"} title="${esc(commonHint)}"><ha-icon icon="mdi:set-center"></ha-icon><span><b>Plage commune</b><small>Conseillée · ${esc(commonHint)}</small></span></button>
        <button class="wr-btn ${isFull ? "on" : ""}" data-do="white-range-set" data-min="${SCALE[0]}" data-max="${SCALE[1]}"><ha-icon icon="mdi:arrow-expand-horizontal"></ha-icon><span><b>Plage complète</b><small>Par défaut · chaque lampe va jusqu'à ses propres limites.</small></span></button>
      </div>
      <div class="prefs-grid">
        ${this._rangeSlider(p, "range_min_k", "Minimum (le plus chaud)")}
        ${this._rangeSlider(p, "range_max_k", "Maximum (le plus froid)")}
      </div>
    </div>`;
  }

  /** Colour lamp without adjustable white: inline "simulated white" tick, details in the (i). */
  _whiteSimInline(x) {
    const e = x.e;
    const info = x.sim
      ? (e.rgbw ? "Blanc simulé : la LED blanche du ruban donne l'essentiel de la lumière, le rouge, le vert et le bleu corrigent vers la température voulue (1800 à 6500 K)." : "Blanc simulé : la température est reproduite avec le rouge, le vert et le bleu, le blanc le plus juste que la lampe peut donner (1800 à 6500 K).")
      : "Pas de blanc réglable. Cochez « Blanc simulé » pour que la lampe suive quand même les blancs de la pièce (Naturel, Blanc, Sommeil, réveil) en mélangeant ses couleurs.";
    return `<label class="wsim-inline" title="${esc(info)}"><input type="checkbox" data-do="white-sim" data-entity="${esc(e.entity_id)}" ${x.sim ? "checked" : ""}>${x.sim ? `${x.min} – ${x.max} K` : "Blanc simulé"}<ha-icon icon="mdi:information-outline"></ha-icon></label>`;
  }

  /** RGBW lamp in simulated white: which white LED it has (compact line under the lamp). */
  _whiteSimLed(x) {
    const e = x.e;
    if (!x.sim || !e.rgbw) return "";
    const leds = [[0, "aucune (RGB seul)"], [2700, "chaude 2700 K"], [3000, "chaude 3000 K (WW)"], [4000, "neutre 4000 K (NW)"], [5000, "neutre 5000 K"], [6500, "froide 6500 K (CW)"]];
    return `<div class="wsim-led"><span>LED blanche du ruban</span><select data-do="white-sim-led" data-entity="${esc(e.entity_id)}">${leds.map(([k, label]) => `<option value="${k}" ${e.white_sim === k ? "selected" : ""}>${label}</option>`).join("")}</select></div>`;
  }

  _rangeSlider(p, key, label) {
    return `<div class="pref" data-out>
      <div class="pref-head"><label>${label}</label><output>${formatPref(key, p[key])}</output></div>
      <input type="range" min="1500" max="6500" step="50" value="${p[key]}" data-do="white-range" data-key="${key}" style="--track:${kelvinGradient(1500, 6500)}">
    </div>`;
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
      ${this._coversDisplay(r)}
    </div>`;
  }

  /** Sections of the room page: order, shown or hidden, foldable (house default or room). */
  _sectionsCard(r) {
    const list = r.prefs.pilot_sections || [];
    const missing = (id) => !r.house && ((id === "volets" && !r.engine?.covers) || (id === "moustiquaires" && !r.engine?.screens));
    const rows = list.map((x, i) => {
      const [icon, name] = SECTION_NAMES[x.id] || ["mdi:help", x.id];
      return `<div class="sec-row ${x.show ? "" : "off"}">
        <div class="sec-move">
          <button class="mini-round" data-do="sec-move" data-id="${x.id}" data-dir="-1" ${i ? "" : "disabled"} aria-label="Monter ${name}"><ha-icon icon="mdi:chevron-up"></ha-icon></button>
          <button class="mini-round" data-do="sec-move" data-id="${x.id}" data-dir="1" ${i < list.length - 1 ? "" : "disabled"} aria-label="Descendre ${name}"><ha-icon icon="mdi:chevron-down"></ha-icon></button>
        </div>
        <ha-icon icon="${icon}"></ha-icon><span class="sec-name">${name}${missing(x.id) ? ` <small>· aucun dans cette pièce</small>` : ""}</span>
        <label class="sec-opt">Afficher<span class="toggle"><input type="checkbox" data-do="sec-toggle" data-id="${x.id}" data-field="show" ${x.show ? "checked" : ""}></span></label>
        <label class="sec-opt ${x.show ? "" : "dim"}">Repliable<span class="toggle"><input type="checkbox" data-do="sec-toggle" data-id="${x.id}" data-field="fold" ${x.fold ? "checked" : ""}></span></label>
      </div>`;
    }).join("");
    return `<div class="card ${this._inherited(r, "affichage") ? "inherited" : ""}">
      ${this._blockHead(r, "affichage", "mdi:view-dashboard-outline", "Sections du Pilotage", ["pilot_sections"])}
      <p class="subtitle">L'ordre des sections de la page de la pièce et de sa carte détaillée dans vos tableaux. Une section repliable a une flèche sur son titre : repliée, elle n'affiche qu'un résumé (par exemple « 2 fermés » pour les volets). Ce qui est replié est retenu sur chaque appareil.</p>
      <div class="sec-list">${rows}</div>
      <p class="hint">La page de la pièce suit toujours cet ordre, sur une seule colonne. Une carte de tableau très large passe sur deux colonnes : à gauche Éclairage, Volets et Moustiquaires, à droite Ambiances et À venir, chacune dans cet ordre.</p>
    </div>`;
  }

  /** Room only: shutters and screens in one grouped card, or one card each. */
  _coversDisplay(r) {
    const houseLook = (this._data.appearance_house || this._data.appearance || {}).volets || "auto";
    if (r.house) {
      // The house default is the "Volets d'une pièce" setting of the house style (Général › Apparence).
      return `<div class="pref">
        <div class="pref-head"><label for="pc-grouped">Affichage des volets</label></div>
        <select id="pc-grouped" class="pref-select" data-do="house-look" data-key="volets">
          ${[["auto", "Groupés dès 2 volets ou moustiquaires"], ["groupes", "Toujours groupés dans une seule carte"], ["separes", "Une carte par volet"]].map(([k, l]) => `<option value="${k}" ${houseLook === k ? "selected" : ""}>${l}</option>`).join("")}
        </select>
        <div class="hint">${helpText("Dans le Pilotage et sur les cartes de vos tableaux. Groupés : une seule carte, une ligne par volet ou moustiquaire, avec un seul bouton Auto. Une pièce peut avoir son propre choix (Préférences › Volets), une carte aussi (Sur mesure dans son éditeur). Même réglage que « Volets d'une pièce » dans Général › Apparence.")}</div>
      </div>`;
    }
    const v = r.prefs.covers_grouped || "maison";
    const house = { auto: "groupés dès 2 appareils", groupes: "toujours groupés", separes: "séparés" }[houseLook];
    return `<div class="pref">
      <div class="pref-head"><label for="pc-grouped">Affichage des volets</label></div>
      <select id="pc-grouped" class="pref-select" data-do="pref" data-key="covers_grouped">
        ${[["maison", `Comme la maison (${house})`], ["groupes", "Groupés dans une seule carte"], ["separes", "Une carte par volet"]].map(([k, l]) => `<option value="${k}" ${v === k ? "selected" : ""}>${l}</option>`).join("")}
      </select>
      <div class="hint">${helpText("Dans le Pilotage et sur les cartes de vos tableaux. Groupés : une seule carte, une ligne par volet ou moustiquaire, avec un seul bouton Auto. Ce choix est propre à la pièce, que le bloc soit sur Maison ou Sur mesure. Le choix de la maison se règle dans Général › Maison › Volets ; une carte peut aussi avoir le sien (Sur mesure).")}</div>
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
    const hidden = new Set(r.ambiance_hidden || []);
    let shownIndex = 0;
    const rank = list.map((a) => (hidden.has(a.id) ? -1 : shownIndex++));
    return `<div class="card">
      <div class="kind-head"><ha-icon icon="mdi:sort"></ha-icon><h2>Ordre des ambiances</h2><button class="reset-btn" data-do="reset-order" ${custom ? "" : "disabled"} title="${custom ? "Revenir à l'ordre du catalogue et aux ambiances récentes" : "Déjà l'ordre par défaut"}"><ha-icon icon="mdi:restore"></ha-icon>Par défaut</button></div>
      <p class="subtitle">${custom
        ? "Glissez pour réordonner. Les 5 premières s'affichent sur la carte de la pièce, les autres sont dans « Autres »."
        : "Par défaut, la carte montre Naturel, Blanc et vos ambiances récentes. Glissez une ambiance pour fixer votre propre ordre : les 5 premières s'afficheront sur la carte."}
        L'œil masque une ambiance pour cette pièce : elle n'apparaît plus dans ses cartes ni dans « ambiance suivante ».</p>
      <div class="order-list">${list.map((a, i) => `
        <div class="order-row ${custom && rank[i] >= 0 && rank[i] < 5 ? "fav" : ""} ${hidden.has(a.id) ? "hidden-amb" : ""}" data-id="${esc(a.id)}" style="--c:${esc(a.color || "#888")}">
          <span class="grip" title="Glisser pour déplacer"><ha-icon icon="mdi:drag-vertical"></ha-icon></span>
          <span class="order-icon"><ha-icon icon="${esc(a.icon || "mdi:creation-outline")}"></ha-icon></span>
          <span class="order-name">${esc(a.name)}</span>
          ${hidden.has(a.id) ? `<span class="order-tag">Masquée</span>` : custom && rank[i] < 5 ? `<span class="order-tag">Sur la carte</span>` : ""}
          <button class="order-btn eye" data-do="amb-hide" data-id="${esc(a.id)}" aria-pressed="${hidden.has(a.id)}" title="${hidden.has(a.id) ? "Proposer cette ambiance dans la pièce" : "Masquer cette ambiance pour la pièce"}" aria-label="${hidden.has(a.id) ? "Afficher" : "Masquer"} ${esc(a.name)}"><ha-icon icon="${hidden.has(a.id) ? "mdi:eye-off-outline" : "mdi:eye-outline"}"></ha-icon></button>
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
}
