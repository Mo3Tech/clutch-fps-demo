# Clutch

**Clutch** is an original, self-contained browser FPS built around competitive 5v5 bomb-defusal gameplay. Fight alongside—or against—AI-controlled squads across **Medina**, a sunlit Mediterranean town designed specifically for the game.

The project combines tactical gunplay, round-based strategy, an economy system, reactive bot opponents, and a complete bomb-defusal ruleset in a single standalone HTML file. No server, installer, account, or runtime network connection is required.

## Highlights

- **5v5 bomb-defusal matches** with attackers, defenders, round transitions, and match scoring
- **AI squad opponents** with route planning, positioning, combat awareness, objective play, and coordinated pushes
- **Tactical economy** with buy phases, weapon purchases, armor, defuse kits, loss bonuses, and saved equipment
- **Full combat sandbox** featuring pistols, SMGs, rifles, shotguns, sniper rifles, recoil, hit locations, armor, wall penetration, and weapon handling
- **Utility-based gameplay** with high-explosive, flash, smoke, incendiary, and Molotov grenades
- **Original Medina environment** with handcrafted architecture, gameplay lanes, bomb sites, props, lighting, minimap, and collision
- **Polished presentation** with first-person weapon models, animated hands, third-person soldiers, ragdolls, muzzle flashes, tracers, impact effects, smoke volumes, audio, and HUD feedback
- **Offline-first delivery** bundled into one portable HTML file for easy sharing and testing

## Play

Open `Clutch.html` directly in a recent version of Chrome, Edge, or Firefox with hardware acceleration enabled. Double-clicking the file is enough; no local web server is needed.

## Controls

| Input | Action |
| --- | --- |
| `WASD` | Move |
| Mouse | Aim and fire |
| `1–5` | Select weapon slot |
| `B` | Open the buy menu |
| `R` | Reload |
| `E` | Use, plant, or defuse |
| `G` | Drop the current weapon |
| `Ctrl` / `C` | Crouch |
| `Shift` | Walk |
| `Space` | Jump; switch to third-person view while dead |

## Repository

- `Clutch.html` — bundled, playable release build
- `source/src/` — gameplay, rendering, UI, audio, art, and simulation source
- `source/assets/` — baked level, character, prop, texture, and audio data
- `source/tools/` — build, baking, preview, and simulation utilities

## Build and Development

The repository includes the editable source and build pipeline. The release build is generated from `source/src/main.js` using the bundler in `source/tools/build.mjs`. The resulting HTML embeds the application code and runtime assets so it can be distributed as a single file.

## Project Status

Clutch is a playable independent demo focused on offline bot matches and tactical FPS fundamentals. It is an original project and does not include or require assets from commercial game franchises.
