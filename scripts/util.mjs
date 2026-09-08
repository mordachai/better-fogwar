import { MODULE_ID, PARAMS, SETTINGS, DEFAULT_QUALITY, CACHE_BUST_KEY, OVERLAY_PREFIX } from "./constants.mjs";

/** True only on the one client that is the acting GM (does all writes/uploads). */
export function isActingGM() {
  return game.users?.activeGM?.isSelf === true;
}

/** console helper */
export function log(...args) {
  console.log(`${MODULE_ID} |`, ...args);
}
export function warn(...args) {
  console.warn(`${MODULE_ID} |`, ...args);
}

/** Clamp + snap a raw param value to its slider definition. */
export function clampParam(name, value) {
  const def = PARAMS[name];
  if (!def) return value;
  let v = Number(value);
  if (!Number.isFinite(v)) v = def.default;
  v = Math.min(def.max, Math.max(def.min, v));
  // snap to step
  const steps = Math.round((v - def.min) / def.step);
  return Number((def.min + steps * def.step).toFixed(4));
}

/** Read the three effect params for a scene, falling back to defaults. */
export function readParams(scene) {
  return {
    blur: clampParam("blur", scene.getFlag(MODULE_ID, "blur") ?? PARAMS.blur.default),
    saturation: clampParam("saturation", scene.getFlag(MODULE_ID, "saturation") ?? PARAMS.saturation.default),
    darkness: clampParam("darkness", scene.getFlag(MODULE_ID, "darkness") ?? PARAMS.darkness.default)
  };
}

/** The scene-level unexplored colour, used as the multiply tint. Null => no tint. */
export function readTint(scene) {
  const raw = scene.fog?.colors?.unexplored ?? scene._source?.fog?.colors?.unexplored ?? null;
  if (!raw) return null;
  try {
    return foundry.utils.Color.from(raw);
  } catch (e) {
    return null;
  }
}

export function getQuality() {
  try {
    const v = Number(game.settings.get(MODULE_ID, SETTINGS.webpQuality));
    if (Number.isFinite(v) && v > 0 && v <= 1) return v;
  } catch (e) { /* noop */ }
  return DEFAULT_QUALITY;
}

/** Stable, cheap string hash (djb2). Used only for change detection, not security. */
export function hashString(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * The signature of everything that affects a level's baked overlay. If this changes
 * we must re-bake.
 */
export function computeInputHash({ src, params, tintHex, quality }) {
  return hashString([
    src ?? "",
    params.blur, params.saturation, params.darkness,
    tintHex ?? "none",
    quality
  ].join("|"));
}

/** Central fallback directory, used when we can't write next to the background. */
export function storageDir() {
  const sub = game.modules.get(MODULE_ID)?.flags?.[MODULE_ID]?.storageSubdir ?? "better-fogwar";
  return `worlds/${game.world.id}/${sub}`;
}

/** A 16-char Foundry document id. */
export function isFoundryId(s) {
  return /^[A-Za-z0-9]{16}$/.test(s ?? "");
}

/** Match a generated overlay filename. Prefix optional so legacy central files still resolve. */
export const OVERLAY_NAME_RE = /^(?:bfw-fog_)?([A-Za-z0-9]{16})_([A-Za-z0-9]{16})\.webp$/;

/** Folders we never litter into: core-readonly and other packages. Everything else
 *  (worlds/, an asset library, the user-data root) gets the overlay beside the bg. */
const NON_WORLD_DIR_RE = /^(modules|systems|icons|cards|sounds|ui|fonts)\//i;

/**
 * Where the overlay for this level should live: the same folder as the level's
 * background image when that folder is a writable world/asset path, else the
 * central fallback dir. Deterministic - scan + isOurOverlay rely on it.
 */
export function overlayDir(scene, level) {
  const src = stripCacheBust(level?.background?.src || "");
  if (src
    && src.includes("/")
    && !/^https?:\/\//i.test(src)
    && !src.startsWith("/")
    && !NON_WORLD_DIR_RE.test(src)) {
    return src.slice(0, src.lastIndexOf("/"));
  }
  return storageDir();
}

/** Filename for a given scene + level overlay. Stable => re-bake overwrites in place. */
export function overlayFilename(sceneId, levelId) {
  return `${OVERLAY_PREFIX}${sceneId}_${levelId}.webp`;
}

/** Full data-relative path for a level's overlay (dir depends on the background). */
export function overlayPath(scene, level) {
  return `${overlayDir(scene, level)}/${overlayFilename(scene.id, level.id)}`;
}

/** Strip any ?bfw=... cache-buster to compare a stored fog.src against a bare path. */
export function stripCacheBust(path) {
  if (!path) return path;
  return path.split("?")[0];
}

export function withCacheBust(path, hash) {
  return `${stripCacheBust(path)}?${CACHE_BUST_KEY}=${hash}`;
}

/**
 * Does this path look like ANY better-fogwar generated overlay (this world's, or one
 * dragged in from another world)? Prefixed name anywhere, or the legacy unprefixed
 * "<id>_<id>.webp" sitting inside the module's central folder.
 */
export function looksLikeGeneratedOverlay(src) {
  if (!src) return false;
  const bare = stripCacheBust(src);
  const name = bare.split("/").pop() || "";
  if (new RegExp(`^${OVERLAY_PREFIX}[A-Za-z0-9]{16}_[A-Za-z0-9]{16}\\.webp$`).test(name)) return true;
  const sub = game.modules.get(MODULE_ID)?.flags?.[MODULE_ID]?.storageSubdir ?? "better-fogwar";
  return bare.includes(`/${sub}/`) && /^[A-Za-z0-9]{16}_[A-Za-z0-9]{16}\.webp$/.test(name);
}

/** Is this fog.src one that we generated for this scene/level (ignoring cache-buster)? */
export function isOurOverlay(scene, levelId, fogSrc) {
  if (!fogSrc) return false;
  const bare = stripCacheBust(fogSrc);
  const known = scene.getFlag(MODULE_ID, "generatedPaths")?.[levelId];
  if (known && stripCacheBust(known) === bare) return true;
  // match by filename convention (any folder) in case flags were lost
  const name = bare.split("/").pop() || "";
  if (name === overlayFilename(scene.id, levelId)) return true;
  if (name === `${scene.id}_${levelId}.webp`) return true; // legacy unprefixed
  return false;
}

/** Levels on a scene that have a usable background image. */
export function bakeableLevels(scene) {
  return scene.levels.filter(l => !!l.background?.src);
}

/** Ensure the storage directory exists (idempotent; swallows "already exists"). */
export async function ensureStorageDir() {
  const FP = foundry.applications.apps.FilePicker.implementation;
  try {
    await FP.createDirectory("data", storageDir());
  } catch (e) {
    // "EEXIST" / "already exists" is expected and fine
    if (!/exist/i.test(e.message)) warn("createDirectory failed:", e.message);
  }
}
