/** Shared styles of the AVANTIUM panel, built on Home Assistant theme variables. */
export const cardStyles = `
  .card { background: var(--card-background-color); border-radius: var(--ha-card-border-radius, 12px); box-shadow: var(--ha-card-box-shadow, none); border: 1px solid var(--divider-color); padding: 20px; margin-bottom: 16px; }
  .card h2 { margin: 0 0 4px; font-size: 18px; font-weight: 500; }
  .card .subtitle { margin: 0 0 16px; color: var(--secondary-text-color); font-size: 13px; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 500; }
  .badge.actif { background: color-mix(in srgb, var(--avantium-ok, #4caf50) 18%, transparent); color: var(--avantium-ok, #66bb6a); }
  .badge.fige { background: color-mix(in srgb, var(--avantium-manual, #2196f3) 18%, transparent); color: var(--avantium-manual, #64b5f6); }
  .badge.degrade { background: color-mix(in srgb, var(--avantium-danger, #f44336) 18%, transparent); color: var(--avantium-danger, #ef5350); }
  .muted { color: var(--secondary-text-color); }
  .error { color: var(--avantium-danger, var(--error-color, #ef5350)); font-size: 13px; min-height: 18px; }
`;

export const formatMinute = (minute) => {
  const h = Math.floor(minute / 60) % 24;
  const m = Math.round(minute % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

export const minuteOfDay = (iso) => {
  if (!iso) return null;
  // The server sends local times with their offset: read the wall clock part.
  const [, time] = iso.split("T");
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/** Approximate colour of a black body (same fit as core/color.py), for UI only. */
export const kelvinToHex = (kelvin) => {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  let r;
  let g;
  let b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * (t - 60) ** -0.1332047592;
    g = 288.1221695283 * (t - 60) ** -0.0755148492;
    b = 255;
  }
  const c = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
};

/** CSS gradient going from `from` K to `to` K. */
export const kelvinGradient = (from, to, steps = 12) => {
  const stops = [];
  for (let i = 0; i <= steps; i++) stops.push(kelvinToHex(from + ((to - from) * i) / steps));
  return `linear-gradient(90deg, ${stops.join(", ")})`;
};
