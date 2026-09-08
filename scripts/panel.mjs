import { MODULE_ID, PARAMS } from "./constants.mjs";
import { readParams, bakeableLevels, warn } from "./util.mjs";
import { renderPreview } from "./baker.mjs";
import { regenerateScene, removeOverlays } from "./lifecycle.mjs";

const L = (k) => game.i18n.localize(`BETTERFOGWAR.panel.${k}`);

/** Register the SceneConfig injection. */
export function registerPanel() {
  Hooks.on("renderSceneConfig", onRenderSceneConfig);
}

function onRenderSceneConfig(app, element) {
  const root = element instanceof HTMLElement ? element : element?.[0];
  if (!root) return;

  const fogInput = root.querySelector('[name="fog.overlay"]');
  const fieldset = fogInput?.closest("fieldset");
  const anchor = fogInput?.closest(".form-group");
  if (!fieldset || !anchor || fieldset.querySelector(".better-fogwar-controls")) return;

  const scene = app.document;
  const p = readParams(scene);
  const enabled = !!scene.getFlag(MODULE_ID, "enabled");
  const hasBg = bakeableLevels(scene).length > 0;

  const block = document.createElement("div");
  block.className = "better-fogwar-controls";
  block.innerHTML = `
    <div class="form-group">
      <label class="checkbox">
        <input type="checkbox" name="flags.${MODULE_ID}.enabled" ${enabled ? "checked" : ""}>
        ${L("enable")}
      </label>
      <p class="hint">${L("enableHint")}</p>
    </div>
    <div class="bfw-top">
      <div class="bfw-sliders">
        ${slider("blur", p.blur)}
        ${slider("saturation", p.saturation)}
        ${slider("darkness", p.darkness)}
      </div>
      <div class="form-group bfw-preview-group">
        <div class="bfw-preview">
          <div class="bfw-preview-viewport" title="${L("zoomHint")}">
            <canvas width="512" height="512"></canvas>
          </div>
          <div class="bfw-preview-zoom">
            <button type="button" data-zoom="out" tabindex="-1"><i class="fa-solid fa-magnifying-glass-minus"></i></button>
            <button type="button" data-zoom="reset" tabindex="-1"><span class="bfw-zoom-val">1.0&times;</span></button>
            <button type="button" data-zoom="in" tabindex="-1"><i class="fa-solid fa-magnifying-glass-plus"></i></button>
          </div>
          <span class="bfw-preview-msg"></span>
        </div>
      </div>
    </div>
    <div class="form-group bfw-buttons">
      <button type="button" data-bfw="apply"><i class="fa-solid fa-wand-magic-sparkles"></i> ${L("apply")}</button>
      <button type="button" data-bfw="regen"><i class="fa-solid fa-arrows-rotate"></i> ${L("regen")}</button>
      <button type="button" data-bfw="remove"><i class="fa-solid fa-eraser"></i> ${L("remove")}</button>
    </div>
    <p class="hint bfw-tint-hint">${L("tintHint")}</p>
  `;
  anchor.after(block);

  if (!hasBg) {
    block.querySelectorAll("input,button").forEach(el => { el.disabled = true; });
    block.querySelector(".bfw-preview-msg").textContent = L("noBackground");
  }

  wire(app, root, block);
}

function slider(name, value) {
  const d = PARAMS[name];
  return `
    <div class="form-group bfw-slider" data-param="${name}">
      <label>${L(name)}</label>
      <div class="form-fields">
        <input type="range" name="flags.${MODULE_ID}.${name}" data-dtype="Number"
               min="${d.min}" max="${d.max}" step="${d.step}" value="${value}">
        <span class="bfw-val">${value}</span>
      </div>
    </div>`;
}

/**
 * Add zoom (ctrl+scroll and the hover button strip) plus click-drag pan to a
 * preview viewport. Pure CSS transform on the canvas; the render pipeline is
 * untouched.
 * @param {HTMLElement} viewport  overflow-clipped box
 * @param {HTMLCanvasElement} canvasEl
 * @param {HTMLElement|null} controls  the .bfw-preview-zoom button strip
 */
function wireZoomPan(viewport, canvasEl, controls) {
  if (!viewport || !canvasEl) return;

  const MIN = 1, MAX = 8, STEP = 1.3;
  const valEl = controls?.querySelector(".bfw-zoom-val");
  let scale = 1, x = 0, y = 0;

  const apply = () => {
    canvasEl.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    if (valEl) valEl.textContent = `${scale.toFixed(1)}×`;
    viewport.classList.toggle("zoomed", scale > MIN);
  };
  const clamp = () => {
    const r = viewport.getBoundingClientRect();
    const mx = Math.max(0, (r.width * (scale - 1)) / 2);
    const my = Math.max(0, (r.height * (scale - 1)) / 2);
    x = Math.min(mx, Math.max(-mx, x));
    y = Math.min(my, Math.max(-my, y));
  };
  const reset = () => { scale = 1; x = 0; y = 0; apply(); };

  // Zoom keeping the point (px,py) - given relative to the viewport centre - fixed.
  const zoomAbout = (px, py, factor) => {
    const prev = scale;
    scale = Math.min(MAX, Math.max(MIN, prev * factor));
    const k = scale / prev;
    x = px - k * (px - x);
    y = py - k * (py - y);
    if (scale === MIN) { x = 0; y = 0; }
    clamp();
    apply();
  };

  viewport.addEventListener("wheel", (ev) => {
    if (!ev.ctrlKey) return;
    ev.preventDefault();
    const r = viewport.getBoundingClientRect();
    zoomAbout(
      ev.clientX - r.left - r.width / 2,
      ev.clientY - r.top - r.height / 2,
      ev.deltaY < 0 ? STEP : 1 / STEP
    );
  }, { passive: false });

  controls?.querySelector('[data-zoom="in"]')?.addEventListener("click", () => zoomAbout(0, 0, STEP));
  controls?.querySelector('[data-zoom="out"]')?.addEventListener("click", () => zoomAbout(0, 0, 1 / STEP));
  controls?.querySelector('[data-zoom="reset"]')?.addEventListener("click", reset);

  let dragging = false, lastX = 0, lastY = 0;
  viewport.addEventListener("pointerdown", (ev) => {
    if (scale <= MIN) return;
    dragging = true;
    lastX = ev.clientX;
    lastY = ev.clientY;
    viewport.classList.add("panning");
    viewport.setPointerCapture(ev.pointerId);
  });
  viewport.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    x += ev.clientX - lastX;
    y += ev.clientY - lastY;
    lastX = ev.clientX;
    lastY = ev.clientY;
    clamp();
    apply();
  });
  const end = (ev) => {
    if (!dragging) return;
    dragging = false;
    viewport.classList.remove("panning");
    try { viewport.releasePointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
  };
  viewport.addEventListener("pointerup", end);
  viewport.addEventListener("pointercancel", end);
  viewport.addEventListener("dblclick", reset);

  apply(); // seed the transform + zoom readout
}

function wire(app, root, block) {
  const scene = app.document;
  const canvasEl = block.querySelector("canvas");
  const msgEl = block.querySelector(".bfw-preview-msg");

  const currentParams = () => ({
    blur: Number(block.querySelector('[name$=".blur"]').value),
    saturation: Number(block.querySelector('[name$=".saturation"]').value),
    darkness: Number(block.querySelector('[name$=".darkness"]').value)
  });
  const currentSrc = () =>
    root.querySelector('[name="background.src"]')?.value
    || scene.initialLevel?.background?.src
    || bakeableLevels(scene)[0]?.background?.src
    || null;
  const currentTint = () => {
    const raw = root.querySelector('[name="fog.colors.unexplored"]')?.value;
    if (!raw) return null;
    try { return foundry.utils.Color.from(raw); } catch (e) { return null; }
  };

  const doPreview = foundry.utils.debounce(async () => {
    const src = currentSrc();
    if (!src) { msgEl.textContent = L("noBackground"); return; }
    if (!canvas?.app?.renderer) { msgEl.textContent = L("previewUnavailable"); return; }
    msgEl.textContent = "";
    const ok = await renderPreview(canvasEl, {
      src, previewEdge: 512, params: currentParams(), tint: currentTint()
    });
    if (!ok) msgEl.textContent = L("previewUnavailable");
  }, 200);

  block.querySelectorAll('input[type="range"]').forEach(input => {
    input.addEventListener("input", () => {
      block.querySelector(`[data-param="${input.name.split(".").pop()}"] .bfw-val`).textContent = input.value;
      doPreview();
    });
  });
  root.querySelector('[name="fog.colors.unexplored"]')?.addEventListener("input", doPreview);
  doPreview();

  wireZoomPan(
    block.querySelector(".bfw-preview-viewport"),
    canvasEl,
    block.querySelector(".bfw-preview-zoom")
  );

  block.querySelector('[data-bfw="apply"]').addEventListener("click", async () => {
    block.querySelector(`[name="flags.${MODULE_ID}.enabled"]`).checked = true;
    try {
      await app.submit({ preventClose: true });
    } catch (e) {
      warn("apply submit failed:", e.message);
    }
  });

  block.querySelector('[data-bfw="regen"]').addEventListener("click", async () => {
    try { await app.submit({ preventClose: true }); } catch (e) { /* keep going */ }
    await regenerateScene(scene, { force: true });
  });

  block.querySelector('[data-bfw="remove"]').addEventListener("click", async () => {
    block.querySelector(`[name="flags.${MODULE_ID}.enabled"]`).checked = false;
    await removeOverlays(scene);
  });
}
