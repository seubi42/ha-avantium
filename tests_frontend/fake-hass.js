/**
 * A fake `hass` for the browser tests: answers Avantium's websocket calls from
 * the snapshots written by tests/test_frontend_fixtures.py, records every call
 * and lets the test fire the server push.
 */
export async function fakeHass() {
  const fx = await (await fetch("/fixtures.json")).json();
  const subs = new Map();
  const calls = [];
  const hass = {
    user: { id: "test-admin", name: "Test", is_admin: true, is_owner: true },
    language: "fr",
    locale: { language: "fr", number_format: "language", time_format: "24" },
    themes: { darkMode: true, theme: "default" },
    selectedTheme: null,
    states: fx.states,
    entities: {},
    devices: {},
    areas: {},
    services: { light: { turn_on: {}, turn_off: {} }, avantium: { set_mode_maison: {} } },
    panels: {},
    config: { time_zone: "Europe/Paris", unit_system: { temperature: "°C" } },
    localize: (k) => k,
    formatEntityState: (s) => s?.state ?? "",
    callService: async (domain, service, data) => { calls.push({ type: "service", domain, service, data }); },
    callWS: async (msg) => {
      calls.push(msg);
      if (msg.type === "avantium/info") return fx.info;
      if (msg.type === "avantium/diagnostic/client_error") { window.__test.clientErrors.push(msg); return null; }
      if (msg.type === "avantium/module/update" && msg.changes?.action === "report") return structuredClone(fx.report);
      if (msg.type === "avantium/module/get" || msg.type === "avantium/module/update" || msg.type === "avantium/module/preview") {
        const data = fx.modules[msg.module];
        if (data === undefined) throw Object.assign(new Error("Module inconnu"), { code: "unknown_module" });
        return structuredClone(data);
      }
      if (msg.type === "avantium/room/history") return structuredClone(fx.history[msg.area_id] || { area_id: msg.area_id, entries: [] });
      if (msg.type === "history/history_during_period") return {};
      if (msg.type === "lovelace/dashboards/list") return [];
      throw new Error(`Appel non simulé : ${msg.type}`);
    },
    connection: {
      subscribeMessage: async (cb, msg) => {
        const key = msg.module || msg.type;
        if (!subs.has(key)) subs.set(key, new Set());
        subs.get(key).add(cb);
        calls.push({ ...msg, sub: true });
        return () => subs.get(key)?.delete(cb);
      },
      subscribeEvents: async () => () => {},
    },
  };
  window.__test = {
    hass, fx, calls, clientErrors: [],
    push: (module) => subs.get(module)?.forEach((cb) => cb({ changed: true })),
    subscribers: (module) => subs.get(module)?.size || 0,
  };
  return hass;
}
