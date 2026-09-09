# Better Fog of War

![Foundry v14](https://img.shields.io/badge/foundry-v14-blue?style=for-the-badge)
![GitHub Release](https://img.shields.io/github/v/release/mordachai/better-fogwar?display_name=tag&style=for-the-badge&label=Current%20version)
![GitHub All Releases](https://img.shields.io/github/downloads/mordachai/better-fogwar/total.svg?style=for-the-badge)

**Better Fog of War** replaces the flat black "unexplored" area of a scene with a
blurred, desaturated, darkened, optionally tinted copy of that scene's own
background. Players still can't read the map through the fog, but the unexplored
region now looks like misterious unknown terrain instead of a black void.

The effect is **baked once** to a WebP file and wired into Foundry's per-Level
*Fog of War → Unexplored Image* slot. There is no per-frame shader cost at the
table &mdash; once the overlay is generated it is just a static texture.

<img width="950" height="1079" alt="better-fog-results" src="https://github.com/user-attachments/assets/88c06805-4d13-48f7-a342-c4e4bd8f4d58" />

## Features

* **Background-aware fog** &mdash; unexplored area is a processed version of the
  actual scene art, not solid black.

<img width="626" alt="Captura de pantalla 2026-09-09 211810" src="https://github.com/user-attachments/assets/edf44daf-32c7-4eed-b5c9-036ea455237a" />
  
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

## How to Use

Edit the scene, turn the Better Fog of War check box in the Visibility tab, Config the sliders and colors as you prefer. Use **Apply** to see the update in realtime while you edit.
It will also work with Levels, if you generate the Levels after just click **Regenerate**.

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

## License

[MIT](LICENSE) &copy; Mordachai
