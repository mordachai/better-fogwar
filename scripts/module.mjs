import { MODULE_ID, SETTINGS } from "./constants.mjs";
import { registerSettings } from "./settings.mjs";
import { registerPanel } from "./panel.mjs";
import { registerLifecycleHooks, scheduleRegen, regenerateScene, removeOverlays } from "./lifecycle.mjs";
import { isActingGM, bakeableLevels, looksLikeGeneratedOverlay, log } from "./util.mjs";

// Fresh object per call - Foundry mutates the operation options object.
const own = () => ({ [MODULE_ID]: { bake: true } });

Hooks.once("init", () => {
  registerSettings();
  registerPanel();
  registerLifecycleHooks();
  log("initialised");
});

Hooks.on("createScene", async (scene, options) => {
  if (!isActingGM()) return;
  const imported = !!(options?.fromCompendium || options?.keepId);

  // Imported scenes can carry stale better-fogwar flags and a fog.src that points at
  // generated files from another world / a previous import. Scrub both so this world
  // starts clean; never delete the referenced file (may belong elsewhere).
  if (imported) {
    const stale = scene.getFlag(MODULE_ID, "enabled") !== undefined
      || scene.getFlag(MODULE_ID, "generatedPaths")
      || scene.levels.some(l => looksLikeGeneratedOverlay(l.fog?.src));
    if (stale) {
      const levelUpdates = scene.levels
        .filter(l => looksLikeGeneratedOverlay(l.fog?.src))
        .map(l => ({ _id: l.id, fog: { src: null } }));
      if (levelUpdates.length) await scene.updateEmbeddedDocuments("Level", levelUpdates, own());
      await scene.update({ flags: { [MODULE_ID]: {
        "-=enabled": null, "-=srcHashes": null, "-=generatedPaths": null, "-=userFogSrc": null
      } } }, own());
      log(`scrubbed stale flags/overlay refs from imported scene "${scene.name}"`);
    }
    return; // don't auto-bake during an import
  }

  // Opt-in auto-enable for genuinely new scenes.
  if (!game.settings.get(MODULE_ID, SETTINGS.enableByDefault)) return;
  if (!bakeableLevels(scene).length) return;
  await scene.setFlag(MODULE_ID, "enabled", true);
  scheduleRegen(scene, { force: true });
});

// Expose a tiny API for macros / debugging.
Hooks.once("ready", () => {
  game.modules.get(MODULE_ID).api = {
    regenerate: (scene, opts) => regenerateScene(scene ?? canvas.scene, opts),
    remove: (scene) => removeOverlays(scene ?? canvas.scene)
  };
});
