import { warn, log, getQuality, OVERLAY_NAME_RE } from "./util.mjs";

/**
 * Low-level image pipeline. Everything here is pure PIXI + canvas; no document writes.
 * PIXI is 7.4.3 in Foundry v14 -> positional filter constructors.
 */

/**
 * Load a texture for a scene asset. Uses Foundry's loader so video sources and the
 * texture cache are handled consistently.
 * @param {string} src
 * @returns {Promise<PIXI.Texture|null>}
 */
async function resolveTexture(src) {
  try {
    const tex = await foundry.canvas.loadTexture(src);
    if (tex && tex.valid !== false) return tex;
  } catch (e) {
    warn("loadTexture failed:", src, e.message);
  }
  return null;
}

/**
 * Build a PIXI container holding an opaque, blurred, colour-adjusted, tinted copy of
 * the source texture scaled to (width x height).
 *
 * @param {object} o
 * @param {PIXI.Texture} o.texture
 * @param {number} o.width           output width (px)
 * @param {number} o.height          output height (px)
 * @param {number} o.bakeScale       output size / source size, to keep blur radius resolution-independent
 * @param {number} o.blur            raw slider value 0..100 (source-resolution px)
 * @param {number} o.saturation      0..1  (0 = greyscale, 1 = untouched)
 * @param {number} o.darkness        0..1  (0 = untouched, 1 = black)
 * @param {foundry.utils.Color|null} o.tint  multiply tint, or null
 * @returns {{container: PIXI.Container, cleanup: () => void}}
 */
function buildContainer({ texture, width, height, bakeScale, blur, saturation, darkness, tint }) {
  const container = new PIXI.Container();

  // Opaque backdrop so blurred edges never fade to transparent.
  const bg = new PIXI.Graphics();
  bg.beginFill(tint ? tint.valueOf() : 0x000000, 1);
  bg.drawRect(0, 0, width, height);
  bg.endFill();
  container.addChild(bg);

  const sprite = new PIXI.Sprite(texture);
  sprite.width = width;
  sprite.height = height;
  if (tint) sprite.tint = tint.valueOf();

  const filters = [];

  const blurPx = Math.max(0, blur) * bakeScale;
  if (blurPx > 0.1) {
    // new PIXI.BlurFilter(strength, quality, resolution, kernelSize)
    const bf = new PIXI.BlurFilter(blurPx, 4);
    bf.repeatEdgePixels = true; // reduces dark halo at the frame edge
    filters.push(bf);
  }

  const needColor = saturation !== 1 || darkness > 0;
  if (needColor) {
    const cm = new PIXI.ColorMatrixFilter();
    cm.reset();
    if (saturation !== 1) cm.saturate(saturation - 1, false); // -1 => greyscale, 0 => normal
    if (darkness > 0) {
      // A flat brightness multiply just fades the whole image toward grey/black and
      // kills tonal separation. Instead: raise contrast as darkness rises so shadows
      // crush while structure survives, then pull the level down on a curve that is
      // gentle at low settings and bites hard near the top (darkness == 1 => black).
      cm.contrast(darkness * 0.5, true);                       // 0 .. +0.5, multiply
      const level = 1 - darkness * (0.55 + 0.45 * darkness);   // 1 -> ~0.61 @0.5 -> 0 @1
      cm.brightness(level, true);                              // multiply onto current matrix
    }
    filters.push(cm);
  }

  sprite.filters = filters.length ? filters : null;
  container.addChild(sprite);

  const cleanup = () => {
    sprite.filters?.forEach(f => f.destroy());
    sprite.destroy({ children: false, texture: false, baseTexture: false });
    bg.destroy();
    container.destroy({ children: false });
  };

  return { container, cleanup };
}

/**
 * Render a container to an exact-size RenderTexture and extract a WebP blob.
 * @returns {Promise<Blob|null>}
 */
async function extractWebp(container, width, height, quality) {
  const renderer = canvas?.app?.renderer;
  if (!renderer) {
    warn("no renderer available (canvas not ready) - cannot bake");
    return null;
  }

  let rt = null;
  try {
    rt = PIXI.RenderTexture.create({ width, height, resolution: 1 });
    renderer.render(container, { renderTexture: rt, clear: true });

    const out = renderer.extract.canvas(rt); // HTMLCanvasElement | OffscreenCanvas
    const blob = out.convertToBlob
      ? await out.convertToBlob({ type: "image/webp", quality })
      : await new Promise(res => out.toBlob(res, "image/webp", quality));

    // extract.canvas may hand back a pooled canvas; drop our reference
    if (out.width && out.getContext) {
      try { out.width = out.height = 0; } catch (e) { /* pooled canvas, ignore */ }
    }
    return blob ?? null;
  } catch (e) {
    warn("extract failed (tainted canvas / CORS?):", e.message);
    return null;
  } finally {
    rt?.destroy(true);
  }
}

/**
 * Full pipeline: source src -> processed WebP blob.
 * Returns null on any failure (missing texture, no renderer, CORS taint).
 *
 * The output is baked at the *exact intrinsic pixel size* of the source image.
 * Foundry's fog overlay only aligns 1:1 with the background when the overlay
 * texture's baseTexture.realWidth/realHeight match the background's exactly
 * (see CanvasVisibility##drawVisibilityOverlay); any other size makes Foundry
 * fall back to REPEAT-wrapping the overlay across the padded scene rect, which
 * shows up as the image tiling around the map. So: no downscaling here.
 *
 * @param {object} o
 * @param {string} o.src
 * @param {{blur:number,saturation:number,darkness:number}} o.params
 * @param {foundry.utils.Color|null} o.tint
 * @returns {Promise<{blob: Blob, width: number, height: number}|null>}
 */
export async function bakeBlob({ src, params, tint }) {
  const texture = await resolveTexture(src);
  if (!texture) return null;

  // Match exactly what Foundry compares against the background baseTexture.
  const base = texture.baseTexture;
  const width = Math.max(1, base?.realWidth || texture.width);
  const height = Math.max(1, base?.realHeight || texture.height);

  const { container, cleanup } = buildContainer({
    texture, width, height, bakeScale: 1,
    blur: params.blur, saturation: params.saturation, darkness: params.darkness, tint
  });

  try {
    const blob = await extractWebp(container, width, height, getQuality());
    if (!blob) return null;
    return { blob, width, height };
  } finally {
    cleanup();
  }
}

/**
 * Lightweight preview render straight to a caller-supplied 2D canvas.
 * Shares the pipeline but never touches the filesystem.
 *
 * @param {HTMLCanvasElement} target
 * @param {object} o  same shape as bakeBlob; previewEdge controls size
 */
export async function renderPreview(target, { src, previewEdge = 256, params, tint }) {
  const texture = await resolveTexture(src);
  const ctx = target.getContext("2d");
  if (!texture) {
    ctx.clearRect(0, 0, target.width, target.height);
    return false;
  }

  const ar = texture.width / texture.height;
  const width = ar >= 1 ? previewEdge : Math.round(previewEdge * ar);
  const height = ar >= 1 ? Math.round(previewEdge / ar) : previewEdge;
  const bakeScale = previewEdge / Math.max(texture.width, texture.height);

  const { container, cleanup } = buildContainer({
    texture, width, height, bakeScale,
    blur: params.blur, saturation: params.saturation, darkness: params.darkness, tint
  });

  try {
    const renderer = canvas?.app?.renderer;
    if (!renderer) return false;
    const rt = PIXI.RenderTexture.create({ width, height, resolution: 1 });
    renderer.render(container, { renderTexture: rt, clear: true });
    const out = renderer.extract.canvas(rt);
    target.width = width;
    target.height = height;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(out, 0, 0, width, height);
    rt.destroy(true);
    return true;
  } catch (e) {
    warn("preview render failed:", e.message);
    return false;
  } finally {
    cleanup();
  }
}

/**
 * Upload a baked blob to the module storage directory, overwriting in place.
 * @param {Blob} blob
 * @param {string} dir     data-relative directory
 * @param {string} filename
 * @returns {Promise<string|null>} the stored path, or null on failure
 */
export async function uploadOverlay(blob, dir, filename) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  const file = new File([blob], filename, { type: "image/webp" });
  try {
    const res = await FP.upload("data", dir, file, {}, { notify: false });
    if (res?.path) {
      log("uploaded overlay", res.path);
      return res.path;
    }
    warn("upload returned no path", res);
    return null;
  } catch (e) {
    warn("upload failed:", e.message);
    return null;
  }
}

/**
 * Smallest legal WebP: a 1x1 fully transparent pixel, ~50 bytes.
 * Foundry has no file-delete API, so "purging" an unused overlay means overwriting
 * it with this - the filename stays but the disk footprint goes to nothing.
 * @returns {Promise<Blob>}
 */
export async function stubWebpBlob() {
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const blob = await new Promise(res => c.toBlob(res, "image/webp", 0.1));
  return blob ?? new Blob([], { type: "image/webp" });
}

/**
 * Overwrite an existing data-relative file path with the transparent stub.
 * @param {string} barePath   data-relative path, no cache-buster
 * @returns {Promise<boolean>} true if the write landed
 */
export async function stubOutFile(barePath) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  const parts = barePath.split("/");
  const filename = parts.pop();
  const dir = parts.join("/");
  if (!OVERLAY_NAME_RE.test(filename ?? "")) {
    warn("refusing to stub non-overlay path:", barePath);
    return false;
  }
  try {
    const file = new File([await stubWebpBlob()], filename, { type: "image/webp" });
    const res = await FP.upload("data", dir, file, {}, { notify: false });
    if (res?.path) {
      log("purged (stubbed) overlay", res.path);
      return true;
    }
    warn("stub upload returned no path", res);
    return false;
  } catch (e) {
    warn("stub upload failed:", barePath, e.message);
    return false;
  }
}
