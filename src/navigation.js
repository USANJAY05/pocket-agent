// Small native route registry for Pocket Chat. React Native has no browser DOM,
// so screens are selected by this explicit app route map instead of React Router DOM.
export const APP_ROUTES = Object.freeze({
  HOME: "Home",
  IMAGES: "Images",
  MORE: "More",
  SETTINGS: "Settings",
  CUSTOM_BOTS: "Custom bots",
  CONNECTORS: "Connectors",
  DECISION: "Decision",
  RECENT: "Recent",
});

const routeNames = Object.keys(APP_ROUTES).map((key) => APP_ROUTES[key]);

export function resolveRoute(target) {
  return routeNames.includes(target) ? target : APP_ROUTES.HOME;
}

export function routeTransition(current, target) {
  const next = resolveRoute(target);
  return {
    name: next,
    changed: next !== current,
    isConversation: next === APP_ROUTES.HOME || next === APP_ROUTES.IMAGES,
  };
}
