/**
 * Avantium's URLs, so every tab can be bookmarked, reloaded or opened in a new
 * browser tab (middle click, Ctrl+click):
 *   /<panel>/pieces[/<area_id>[/<sub-tab>]] · /<panel>/general[/<sub-tab>] · /<panel>/ambiances · /<panel>/plan
 */
const base = () => `/${location.pathname.split("/")[1] || "avantium"}`;

/** Path segments after the panel's own (decoded). */
export const routeParts = () =>
  location.pathname.slice(base().length).split("/").filter(Boolean).map((p) => decodeURIComponent(p));

export const routeUrl = (...parts) =>
  [base(), ...parts.filter((p) => p != null && p !== "").map((p) => encodeURIComponent(p))].join("/");

/** Same as Home Assistant's own navigation: history entry, then "location-changed". */
export function navigate(url, replace = false) {
  if (location.pathname === url) return;
  history[replace ? "replaceState" : "pushState"](history.state, "", url);
  window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace } }));
}

/** A click that asks for a new browser tab rather than in-page navigation. */
export const wantsNewTab = (ev) => ev.button === 1 || ev.ctrlKey || ev.metaKey || ev.shiftKey;
