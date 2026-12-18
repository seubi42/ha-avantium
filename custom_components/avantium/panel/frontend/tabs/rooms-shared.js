/** Shared helpers and constants of the "Pièces" tab and its parts. */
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
const REFRESH_MS = 120_000; // safety net: the server push reloads the store on every change

const { esc } = await import(`../components/shared.js${V}`);

// Actions a gesture of a physical control can run (same ids as core/commands.py).
const CMD_ACTIONS = [
  ["none", "Rien"], ["toggle", "Allumer / éteindre"], ["on", "Allumer"], ["off", "Éteindre"],
  ["brighter_5", "Plus fort (+5 %)"], ["dimmer_5", "Moins fort (−5 %)"],
  ["brighter", "Plus fort (+10 %)"], ["dimmer", "Moins fort (−10 %)"], ["ambiance_next", "Ambiance suivante"],
  ["naturel", "Ambiance Naturel"], ["sleep", "Sommeil (marche / arrêt)"], ["auto", "Auto / Manuel"], ["reevaluate", "Réévaluer (présence et puissance)"],
  ["covers_toggle", "Volets : ouvrir / fermer"], ["covers_open", "Volets : ouvrir"], ["covers_close", "Volets : fermer"],
  ["screens_toggle", "Moustiquaires : ouvrir / fermer"], ["screens_open", "Moustiquaires : ouvrir"], ["screens_close", "Moustiquaires : fermer"],
  ["house_toggle", "Maison : Absent / Présent"], ["house_absent", "Maison : mode Absent"], ["house_present", "Maison : mode Présent"], ["all_off", "Tout éteindre (maison)"],
];
const GESTURE_NAMES = {
  press: "Appui", initial_press: "Appui", single: "Appui", single_press: "Appui", short_press: "Appui court", click: "Clic",
  double: "Double appui", double_press: "Double appui", multi_press_2: "Double appui", triple_press: "Triple appui", multi_press_3: "Triple appui",
  long: "Appui long", long_press: "Appui long", hold: "Maintien", short_release: "Relâché (court)", long_release: "Relâché (long)", release: "Relâché",
  rotate_left: "Rotation à gauche", rotate_right: "Rotation à droite",
};
const gestureName = (t) => GESTURE_NAMES[t] || t.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const KIND_ORDER = ["light", "presence", "illuminance", "cover", "screen", "security", "alert", "command"];
const KIND_ICONS = { light: "mdi:lightbulb-group-outline", presence: "mdi:motion-sensor", illuminance: "mdi:brightness-5", cover: "mdi:window-shutter", screen: "mdi:grid", command: "mdi:knob", security: "mdi:shield-lock-outline", alert: "mdi:water-alert-outline" };
const KIND_HELP = {
  light: "Les lampes que la pièce pilotera, chacune avec son rôle (plafonnier, chevet…).",
  presence: "Ce qui dit si quelqu'un est là. Un radar (mmWave) voit aussi une personne immobile.",
  illuminance: "Mesure de lumière (lux), pour ne pas allumer quand il fait déjà clair.",
  cover: "Volets et stores, utilisés pour le réveil naturel et la nuit.",
  screen: "Commandées à la main seulement (fiche, cartes, boutons physiques). Jamais bougées par le soleil, le Sommeil, le réveil ni les modes Maison.",
  command: "Variateurs et boutons physiques de la pièce.",
  security: "Capteurs d'ouverture et serrures : la pièce affiche un cadenas fermé quand tout est clos et verrouillé. Témoins seulement, rien n'est piloté. Un capteur de porte peut aussi allumer la pièce (Préférences).",
  alert: "Détecteurs de fuite d'eau : en cas de fuite, la pièce passe en rouge (cartes, fiche, plan) et Home Assistant affiche une notification.",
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
  if (key === "absence_delay_s" || key === "door_hold_s") return v < 60 ? `${v} s` : `${Math.floor(v / 60)} min${v % 60 ? ` ${v % 60} s` : ""}`;
  if (key.endsWith("_s")) return v === 0 ? "immédiat" : `${v} s`;
  if (key === "lux_threshold" || key === "auto_power_lux_bright") return `${v} lx`;
  return `${v} %`;
};

/** Saved priority order completed with the sources added since (at the end). */
const AUTO_SOURCES = ["last", "time", "lux", "both"];
const autoOrder = (order) => { const known = (order || []).filter((k) => AUTO_SOURCES.includes(k)); return [...known, ...AUTO_SOURCES.filter((k) => !known.includes(k))]; };

export { autoOrder, copyText, V, cardStyles, kelvinToHex, kelvinGradient, roomStore, cardYaml, loadPlan, planState, roomGlow, MODULE, REFRESH_MS, esc, CMD_ACTIONS, GESTURE_NAMES, gestureName, KIND_ORDER, KIND_ICONS, KIND_HELP, CONFIDENCE, VALIDATION, STEPS, DAYS, SLOTS, DAY_NAMES, slotTime, hhmm, untilText, toSlots, toRanges, PALETTE, formatPref };
