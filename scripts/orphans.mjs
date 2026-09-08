import { MODULE_ID, SETTINGS, OVERLAY_PREFIX } from "./constants.mjs";
import { storageDir, overlayDir, stripCacheBust, warn } from "./util.mjs";
import { stubOutFile } from "./baker.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

/**
 * Lists generated overlay files that no longer belong to a live scene/level and
 * purges them. Foundry exposes no file-delete API, so "purge" means overwriting
 * each file with a ~50-byte transparent stub: the name stays, the bytes go.
 */
export class OrphanCleanup extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "better-fogwar-orphans",
    tag: "div",
    window: { title: "BETTERFOGWAR.orphans.title", icon: "fa-solid fa-broom", resizable: true },
    position: { width: 640, height: "auto" },
    actions: {
      purge: OrphanCleanup.#onPurge,
      rescan: OrphanCleanup.#onRescan
    }
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/templates/orphans.hbs` }
  };

  #rows = [];

  async _prepareContext() {
    if (!this.#rows.length) this.#rows = await this.#scan();
    return {
      dir: storageDir(),
      rows: this.#rows,
      hasRows: this.#rows.length > 0
    };
  }

  /**
   * Overlays now live next to each scene's background art, so scan every folder one
   * could be in: the central fallback, the folder beside every level's background,
   * and the folder of every recorded / flagged path. Then classify by scene/level.
   */
  async #scan() {
    const FP = foundry.applications.apps.FilePicker.implementation;
    const central = storageDir();
    const found = new Map(); // bare path -> row
    const dirOf = (p) => stripCacheBust(p).split("/").slice(0, -1).join("/");

    const dirs = new Set([central]);
    for (const scene of game.scenes) {
      for (const level of scene.levels) dirs.add(overlayDir(scene, level));
      for (const p of Object.values(scene.getFlag(MODULE_ID, "generatedPaths") ?? {})) {
        const d = dirOf(p);
        if (d) dirs.add(d);
      }
    }
    for (const rec of game.settings.get(MODULE_ID, SETTINGS.orphans) ?? []) {
      const d = dirOf(rec.path);
      if (d) dirs.add(d);
    }

    // Outside our own central folder, ONLY the prefixed name is safe to treat as ours -
    // a bare "<id>_<id>.webp" there could be the user's real art.
    const prefixed = new RegExp(`^${OVERLAY_PREFIX}([A-Za-z0-9]{16})_([A-Za-z0-9]{16})\\.webp$`);
    const legacy = /^([A-Za-z0-9]{16})_([A-Za-z0-9]{16})\.webp$/;

    for (const dir of dirs) {
      let res;
      try {
        res = await FP.browse("data", dir);
      } catch (e) {
        warn("orphan scan browse failed:", dir, e.message);
        continue;
      }
      const re = dir === central ? [prefixed, legacy] : [prefixed];
      for (const file of res?.files ?? []) {
        const bare = stripCacheBust(file);
        if (found.has(bare)) continue;
        const name = bare.split("/").pop();
        const m = re.map(r => name.match(r)).find(Boolean);
        if (!m) continue;

        const [, sceneId, levelId] = m;
        const scene = game.scenes.get(sceneId);
        let reason;
        if (!scene) reason = "scene deleted";
        else if (!scene.levels.get(levelId)) reason = "level deleted";
        else {
          const gp = scene.getFlag(MODULE_ID, "generatedPaths")?.[levelId];
          const inUse = gp && stripCacheBust(gp) === bare && scene.getFlag(MODULE_ID, "enabled");
          if (inUse) continue; // still the live overlay for an enabled scene
          reason = "not referenced";
        }
        found.set(bare, { path: bare, reason });
      }
    }

    // Recorded orphans the browse may have missed (folder gone, other world, etc).
    for (const rec of game.settings.get(MODULE_ID, SETTINGS.orphans) ?? []) {
      const bare = stripCacheBust(rec.path);
      if (!found.has(bare)) found.set(bare, { path: bare, reason: "recorded on delete" });
    }

    return Array.from(found.values());
  }

  static async #onRescan() {
    this.#rows = [];
    await this.render();
  }

  static async #onPurge() {
    const rows = this.#rows;
    if (!rows.length) return;

    const ok = await DialogV2.confirm({
      window: { title: "BETTERFOGWAR.orphans.title" },
      content: `<p>${game.i18n.format("BETTERFOGWAR.orphans.purgeConfirm", { count: rows.length })}</p>`,
      rejectClose: false,
      modal: true
    });
    if (!ok) return;

    let purged = 0;
    let failed = 0;
    for (const row of rows) {
      if (await stubOutFile(row.path)) purged++;
      else failed++;
    }

    // The stubbed files are dealt with; drop the recorded list too.
    try {
      await game.settings.set(MODULE_ID, SETTINGS.orphans, []);
    } catch (e) {
      warn("clearing recorded orphans failed:", e.message);
    }

    this.#rows = [];
    await this.render();

    if (failed) {
      ui.notifications.warn(game.i18n.format("BETTERFOGWAR.orphans.purgedPartial", { purged, failed }));
    } else {
      ui.notifications.info(game.i18n.format("BETTERFOGWAR.orphans.purged", { count: purged }));
    }
  }
}
