/** Module-wide constants. */

export const MODULE_ID = "better-fogwar";

/** Scene flag keys (all under scope MODULE_ID). */
export const FLAGS = {
  enabled: "enabled",
  blur: "blur",
  saturation: "saturation",
  darkness: "darkness",
  /** Record<levelId, string> hash of the inputs that produced the current baked file. */
  srcHashes: "srcHashes",
  /** Record<levelId, string> path of the file this module generated and assigned. */
  generatedPaths: "generatedPaths",
  /** Record<levelId, string> the user's own fog.src that we replaced (restored on "Remove"). */
  userFogSrc: "userFogSrc"
};

/** World setting keys (scope MODULE_ID). */
export const SETTINGS = {
  webpQuality: "webpQuality",
  enableByDefault: "enableByDefault",
  orphans: "orphans"
};

/** Per-parameter slider config, mirrored by the panel and clamping logic. */
export const PARAMS = {
  blur: { min: 0, max: 100, step: 5, default: 20 },
  saturation: { min: 0, max: 1, step: 0.1, default: 0.4 },
  darkness: { min: 0, max: 1, step: 0.1, default: 0.5 }
};

export const DEFAULT_QUALITY = 0.85;

/**
 * Filename prefix on every overlay this module generates. Kept obvious on purpose:
 * overlays are written next to their scene's background art, so the prefix is what
 * tells the user (and the purge tool) "this file is ours, safe to delete".
 */
export const OVERLAY_PREFIX = "bfw-fog_";

/** Query-string key appended to fog.src to bust the texture cache after a re-bake. */
export const CACHE_BUST_KEY = "bfw";
