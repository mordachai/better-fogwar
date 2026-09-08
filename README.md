# Better Fog of War

![Foundry v14](https://img.shields.io/badge/foundry-v14-blue?style=for-the-badge)
![GitHub Release](https://img.shields.io/github/v/release/mordachai/better-fogwar?display_name=tag&style=for-the-badge&label=Current%20version)
![GitHub All Releases](https://img.shields.io/github/downloads/mordachai/better-fogwar/total.svg?style=for-the-badge)

**Better Fog of War** replaces the flat black "unexplored" area of a scene with a
blurred, desaturated, darkened, optionally tinted copy of that scene's own
background. Players still can't read the map through the fog, but the unexplored
region now looks like fog rolling over terrain instead of a void.

The effect is **baked once** to a WebP file and wired into Foundry's per-Level
*Fog of War → Unexplored Image* slot. There is no per-frame shader cost at the
table &mdash; once the overlay is generated it is just a static texture.

![preview](https://github.com/user-attachments/assets/placeholder)

## Features

* **Background-aware fog** &mdash; unexplored area is a processed version of the
  actual scene art, not solid black.
* **Three tunable parameters**, each with a live zoom/pan preview in the Scene
  Configuration dialog:
  * **Blur** &mdash; how strongly the art is smeared (resolution-independent).
  * **Saturation** &mdash; `0` = greyscale, `1` = full colour.
  * **Darkness** &mdash; contrast-preserving curve; `1` = black.
* **Tint** &mdash; reuses the scene's own *Unexplored Color* field as a multiply
  tint. Leave it blank for none.
* **Per-Level** &mdash; every level of the scene that has a background image gets
  its own baked overlay.
* **Automatic upkeep** &mdash; while enabled, the overlay re-bakes on its own when
  the background, a parameter, the tint, the scene dimensions or the WebP quality
  setting changes.
* **Files land next to your art** &mdash; each overlay is written into the same
  folder as that level's background image, named `bfw-fog_<sceneId>_<levelId>.webp`.
  The prefix makes them obvious in your file browser and tells you which ones are
  safe to delete.
* **Non-destructive** &mdash; if you had a custom Unexplored Image, it is
  remembered and restored when you disable the module. Generated files are never
  auto-deleted (Foundry has no delete API); a **purge tool** in the module
  settings zeroes out stale overlays so they stop taking up space.
* **Import-safe** &mdash; stale better-fogwar data on scenes imported from
  compendiums or other worlds is scrubbed on import.
* **GM-only, single-writer** &mdash; only the acting GM client bakes and uploads;
  players just receive the finished texture.
* **Tiny macro API** for scripting (see below).

## Installation

In Foundry: **Add-on Modules → Install Module**, then paste this manifest URL:

```
https://github.com/mordachai/better-fogwar/releases/latest/download/module.json
```

Enable **Better Fog of War** in **Manage Modules** for your world.

Requires **Foundry VTT v14**.

## How to Use

### Per scene

1. Open a scene's **Configuration** (right-click the scene in the sidebar →
   *Configure*, or the gear on the nav bar).
2. Go to the **Ambience / Lighting** area where **Fog of War** lives. The module
   adds a **Better Fog of War** block right under the *Unexplored Image* field.
3. Tick **Better Fog of War** and adjust **Blur**, **Saturation** and
   **Darkness**. The preview updates as you drag; `Ctrl`+scroll to zoom, drag to
   pan, double-click to reset.
4. (Optional) set the scene's **Unexplored Color** to tint the fog.
5. Click **Apply**. The overlay is baked next to the level's background image as
   `bfw-fog_<sceneId>_<levelId>.webp` and assigned to the level's fog image slot.
   (If the background can't be written next to &mdash; a remote URL, or art inside
   `modules/` / `systems/` / core folders &mdash; it falls back to
   `worlds/<world>/better-fogwar/`.)

Buttons in the panel:

| Button | Action |
| --- | --- |
| **Apply** | Enable + save + bake. |
| **Regenerate** | Force a re-bake with current settings (use after replacing art at the same path). |
| **Remove** | Disable for this scene and restore your original Unexplored Image. The `bfw-fog_*` file is kept on disk. |

Once enabled, you can forget about it &mdash; changing the background, sliders,
tint or scene size triggers an automatic re-bake, overwriting the same
`bfw-fog_*` file in place (no build-up). Setting your own custom Unexplored Image
disables the module for that scene.

### Settings

**Game Settings → Configure Settings → Better Fog of War**:

* **Baked overlay WebP quality** (`0.3`&ndash;`1.0`, default `0.85`) &mdash;
  blurred images compress very well, so the default is usually plenty.
* **Enable on new scenes** &mdash; auto-enable the module on newly created scenes
  that have a background image.
* **Purge unused overlays** &mdash; opens a tool that scans every folder overlays
  live in, lists the `bfw-fog_*` files no longer tied to a live scene/level
  (scene deleted, level deleted, module disabled), and purges them. Foundry has no
  file-delete API, so each is overwritten in place with a ~50-byte transparent
  stub: the prefixed name stays so you can spot and delete the husks from disk
  whenever you want. Normal use never needs this &mdash; re-bakes overwrite one
  file per level, in place.

### Macro API

```js
const api = game.modules.get("better-fogwar").api;

// Re-bake the current (or a given) scene, ignoring the up-to-date check.
await api.regenerate();                 // canvas.scene
await api.regenerate(someScene, { force: true });

// Disable for a scene and restore the original Unexplored Image.
await api.remove();                     // canvas.scene
await api.remove(someScene);
```

## License

[MIT](LICENSE) &copy; Mordachai
