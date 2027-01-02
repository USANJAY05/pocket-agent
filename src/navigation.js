// Small native route registry for Pocket Chat. React Native has no browser DOM,
// so screens are selected by this explicit app route map instead of React Router DOM.
export const APP_ROUTES = Object.freeze({
  HOME: "Home",
  IMAGES: "Images",
  MORE: "More",
  SETTINGS: "Settings",
  CUSTOM_AGENTS: "Custom Agent",
  AGENT_CHAT: "Agent chat",
  CONNECTORS: "Connectors",
  DECISION: "Decision",
  RECENT: "Recent",
});

const routeNames = Object.keys(APP_ROUTES).map((key) => APP_ROUTES[key]);

export function resolveRoute(target) {
  return target === "Custom bots" ? APP_ROUTES.CUSTOM_AGENTS : routeNames.includes(target) ? target : APP_ROUTES.HOME;
}

export function routeTransition(current, target) {
  const next = resolveRoute(target);
  return {
    name: next,
    changed: next !== current,
    isConversation: next === APP_ROUTES.HOME || next === APP_ROUTES.IMAGES || next === APP_ROUTES.AGENT_CHAT,
  };
}
