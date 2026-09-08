import { MODULE_ID, SETTINGS, DEFAULT_QUALITY } from "./constants.mjs";
import { OrphanCleanup } from "./orphans.mjs";

export function registerSettings() {
  game.settings.register(MODULE_ID, SETTINGS.webpQuality, {
    name: "BETTERFOGWAR.settings.webpQuality.name",
    hint: "BETTERFOGWAR.settings.webpQuality.hint",
    scope: "world",
    config: true,
    type: Number,
    default: DEFAULT_QUALITY,
    range: { min: 0.3, max: 1, step: 0.05 }
  });

  game.settings.register(MODULE_ID, SETTINGS.enableByDefault, {
    name: "BETTERFOGWAR.settings.enableByDefault.name",
    hint: "BETTERFOGWAR.settings.enableByDefault.hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  // Internal: list of generated files we can no longer reach (Foundry has no delete API).
  game.settings.register(MODULE_ID, SETTINGS.orphans, {
    scope: "world",
    config: false,
    type: Array,
    default: []
  });

  game.settings.registerMenu(MODULE_ID, "orphanCleanup", {
    name: "BETTERFOGWAR.settings.orphanMenu.name",
    label: "BETTERFOGWAR.settings.orphanMenu.label",
    hint: "BETTERFOGWAR.settings.orphanMenu.hint",
    icon: "fa-solid fa-broom",
    type: OrphanCleanup,
    restricted: true
  });
}
