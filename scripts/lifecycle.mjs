import { MODULE_ID, SETTINGS } from "./constants.mjs";
import {
  isActingGM, log, warn, readParams, readTint, getQuality,
  computeInputHash, storageDir, overlayDir, overlayFilename, overlayPath, withCacheBust,
  stripCacheBust, isOurOverlay, bakeableLevels, ensureStorageDir
} from "./util.mjs";
import { bakeBlob, uploadOverlay } from "./baker.mjs";

/** scene ids with a bake in flight (reentrancy guard). */
const baking = new Set();
/** per-scene debounced regen triggers. */
const debouncers = new Map();

/**
 * Mark our own document writes so the hooks can ignore them.
 * Fresh object per call: Foundry mutates the passed operation options (it sets
 * `parent`/`pack` on it), so a shared const would leak a stale `parent` into the
 * next write and blow up with "Scene is not a valid embedded Document".
 */
const own = () => ({ [MODULE_ID]: { bake: true } });
const isOwnWrite = options => options?.[MODULE_ID]?.bake === true;

/* -------------------------------------------- */
/*  Public entry points                          */
/* -------------------------------------------- */

export function scheduleRegen(scene, { force = false } = {}) {
  const id = typeof scene === "string" ? scene : scene?.id;
  if (!id) return;
  let d = debouncers.get(id);
  if (!d) {
    // Re-resolve the canonical world Scene at fire time. Never close over the
    // document instance handed to us by a hook/sheet - it can be a transient
    // copy whose `.parent` is set, which breaks `scene.update()`.
    d = foundry.utils.debounce((f) => {
      const doc = game.scenes.get(id);
      if (doc) regenerateScene(doc, { force: f });
    }, 400);
    debouncers.set(id, d);
  }
  d(force);
}

/**
 * Bake every bakeable level of a scene whose inputs changed, upload, and wire the
 * results into each level's fog.src. GM-only; needs a live renderer.
 */
export async function regenerateScene(scene, { force = false } = {}) {
  if (!isActingGM()) return;
  // Always operate on the canonical world Scene, never a transient copy.
  scene = game.scenes?.get(scene?.id) ?? scene;
  if (!scene?.getFlag(MODULE_ID, "enabled") && !force) return;
  if (!canvas?.app?.renderer) { warn("renderer not ready; deferring bake for", scene?.name); return; }
  if (baking.has(scene.id)) return;

  const levels = bakeableLevels(scene);
  if (!levels.length) return;

  baking.add(scene.id);
  try {
    const params = readParams(scene);
    const tint = readTint(scene);
    const tintHex = tint ? tint.toString() : null;
    const quality = getQuality();

    const srcHashes = { ...(scene.getFlag(MODULE_ID, "srcHashes") ?? {}) };
    const generatedPaths = { ...(scene.getFlag(MODULE_ID, "generatedPaths") ?? {}) };
    const userFogSrc = { ...(scene.getFlag(MODULE_ID, "userFogSrc") ?? {}) };

    const levelUpdates = [];
    let failures = 0;

    for (const level of levels) {
      const src = level.background.src;
      const hash = computeInputHash({ src, params, tintHex, quality });
      const current = level.fog?.src ?? "";
      const ours = isOurOverlay(scene, level.id, current);

      if (!force && ours && srcHashes[level.id] === hash) continue; // up to date

      // Remember a user-assigned overlay before we overwrite it.
      if (current && !ours && userFogSrc[level.id] === undefined) {
        userFogSrc[level.id] = current;
      }

      const res = await bakeBlob({ src, params, tint });
      if (!res) { failures++; continue; }

      const dir = overlayDir(scene, level);
      if (dir === storageDir()) await ensureStorageDir();
      const path = await uploadOverlay(res.blob, dir, overlayFilename(scene.id, level.id));
      if (!path) { failures++; continue; }

      srcHashes[level.id] = hash;
      generatedPaths[level.id] = path;
      levelUpdates.push({ _id: level.id, fog: { src: withCacheBust(path, hash) } });
    }

    if (levelUpdates.length) {
      await scene.updateEmbeddedDocuments("Level", levelUpdates, own());
    }
    await scene.update(
      { flags: { [MODULE_ID]: { srcHashes, generatedPaths, userFogSrc } } },
      own()
    );

    if (failures) {
      ui.notifications.warn(game.i18n.format("BETTERFOGWAR.notify.bakeFailed", { count: failures }));
    } else if (levelUpdates.length) {
      log(`baked ${levelUpdates.length} overlay(s) for scene "${scene.name}"`);
    }
  } catch (e) {
    warn("regenerateScene error:", e);
    ui.notifications.error(game.i18n.localize("BETTERFOGWAR.notify.bakeError"));
  } finally {
    baking.delete(scene.id);
  }
}

/**
 * Disable the module for a scene: restore each level's original fog.src, keep files.
 */
export async function removeOverlays(scene) {
  if (!isActingGM()) return;
  const userFogSrc = scene.getFlag(MODULE_ID, "userFogSrc") ?? {};
  const updates = [];
  for (const level of scene.levels) {
    if (isOurOverlay(scene, level.id, level.fog?.src)) {
      updates.push({ _id: level.id, fog: { src: userFogSrc[level.id] ?? null } });
    }
  }
  const wasEnabled = scene.getFlag(MODULE_ID, "enabled") === true;
  if (!updates.length && !wasEnabled) return; // nothing this module manages here

  if (updates.length) await scene.updateEmbeddedDocuments("Level", updates, own());
  if (wasEnabled) await scene.update({ flags: { [MODULE_ID]: { enabled: false } } }, own());
  if (updates.length) log(`removed overlays for scene "${scene.name}" (files kept)`);
}

/**
 * Record generated files we can no longer reach so the purge tool can find them
 * even if a directory browse misses them (e.g. after a compendium import).
 */
async function recordOrphans(entries) {
  if (!isActingGM() || !entries.length) return;
  try {
    const list = game.settings.get(MODULE_ID, SETTINGS.orphans) ?? [];
    const seen = new Set(list.map(o => o.path));
    for (const e of entries) {
      if (e.path && !seen.has(stripCacheBust(e.path))) {
        list.push({ path: stripCacheBust(e.path), sceneId: e.sceneId, recordedAt: Date.now() });
      }
    }
    await game.settings.set(MODULE_ID, SETTINGS.orphans, list);
  } catch (e) {
    warn("recordOrphans failed:", e.message);
  }
}

/* -------------------------------------------- */
/*  Hook wiring                                  */
/* -------------------------------------------- */

export function registerLifecycleHooks() {
  Hooks.on("updateScene", (scene, changed, options) => {
    if (isOwnWrite(options) || options?.fromCompendium || !isActingGM()) return;

    const flagsChanged = foundry.utils.hasProperty(changed, `flags.${MODULE_ID}`);
    const enabledChanged = foundry.utils.hasProperty(changed, `flags.${MODULE_ID}.enabled`);
    const paramChanged = ["blur", "saturation", "darkness"].some(k =>
      foundry.utils.hasProperty(changed, `flags.${MODULE_ID}.${k}`));
    const tintChanged = foundry.utils.hasProperty(changed, "fog.colors.unexplored");
    const dimsChanged = ("width" in changed) || ("height" in changed);

    if (enabledChanged && changed.flags[MODULE_ID].enabled === false) {
      // Only react if we actually manage something here (avoids acting on stale
      // imported flags).
      const managed = scene.getFlag(MODULE_ID, "enabled") === true
        || scene.levels.some(l => isOurOverlay(scene, l.id, l.fog?.src));
      if (managed) removeOverlays(scene);
      return;
    }

    if (!scene.getFlag(MODULE_ID, "enabled")) return;
    if (enabledChanged || paramChanged || tintChanged || dimsChanged) {
      scheduleRegen(scene, { force: dimsChanged });
    } else if (flagsChanged) {
      // bookkeeping-only flag write from us via another client - ignore
    }
  });

  Hooks.on("updateLevel", (level, changed, options) => {
    if (isOwnWrite(options) || options?.fromCompendium || !isActingGM()) return;
    const scene = level.parent;
    if (!scene) return;

    if (changed.background?.src !== undefined && scene.getFlag(MODULE_ID, "enabled")) {
      scheduleRegen(scene);
      return;
    }

    if (changed.fog?.src !== undefined) {
      const newSrc = changed.fog.src;
      if (isOurOverlay(scene, level.id, newSrc)) return; // our own write echoed back
      // User picked their own overlay (or cleared it) -> stop managing this scene.
      const userFogSrc = { ...(scene.getFlag(MODULE_ID, "userFogSrc") ?? {}) };
      userFogSrc[level.id] = newSrc ?? null;
      const srcHashes = { ...(scene.getFlag(MODULE_ID, "srcHashes") ?? {}) };
      delete srcHashes[level.id];
      scene.update(
        { flags: { [MODULE_ID]: { enabled: false, userFogSrc, srcHashes } } },
        own()
      );
      ui.notifications.info(game.i18n.localize("BETTERFOGWAR.notify.userOverride"));
    }
  });

  Hooks.on("createLevel", (level, options) => {
    if (isOwnWrite(options) || options?.fromCompendium || !isActingGM()) return;
    const scene = level.parent;
    if (scene?.getFlag(MODULE_ID, "enabled") && level.background?.src) scheduleRegen(scene);
  });

  Hooks.on("deleteLevel", (level) => {
    if (!isActingGM()) return;
    const scene = level.parent;
    const p = scene?.getFlag(MODULE_ID, "generatedPaths")?.[level.id]
      ?? (scene ? overlayPath(scene, level) : null);
    if (p) recordOrphans([{ path: p, sceneId: scene?.id }]);
  });

  Hooks.on("deleteScene", (scene) => {
    if (!isActingGM()) return;
    const paths = Object.values(scene.getFlag(MODULE_ID, "generatedPaths") ?? {});
    recordOrphans(paths.map(p => ({ path: p, sceneId: scene.id })));
  });

  // Drift check when a scene becomes the active canvas: catches background edits made
  // while the module was disabled, or a param/quality change.
  Hooks.on("canvasReady", () => {
    const scene = canvas.scene;
    if (!scene || !isActingGM() || !scene.getFlag(MODULE_ID, "enabled")) return;
    const params = readParams(scene);
    const tintHex = readTint(scene)?.toString() ?? null;
    const quality = getQuality();
    const srcHashes = scene.getFlag(MODULE_ID, "srcHashes") ?? {};
    const stale = bakeableLevels(scene).some(level => {
      const hash = computeInputHash({ src: level.background.src, params, tintHex, quality });
      return srcHashes[level.id] !== hash || !isOurOverlay(scene, level.id, level.fog?.src);
    });
    if (stale) scheduleRegen(scene);
  });
}
