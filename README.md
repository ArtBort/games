# DEAD AIR

Original 3D 1v1 arena shooter prototype (browser, Three.js).

- Two players, small walled arena, no loot, no storm.
- One life per round, best of 3. Sides swap each round.
- Mode now: vs bot (Easy / Normal / Hard). Online 1v1 is next.
- Art direction: early-2000s street cel-shading (see project brief). 3-band toon ramp; characters get bright self-illumination, a hard rim light and hand-inked outlines of varied weight; the backdrop has no heavy ink so fighters pop. Faceted low/mid-poly characters: lanky, thin waist, big gloved hands, chunky inline skates, cargo pants, cropped jackets, oversized headphones, painted anime faces. Zone palette: neon orange + twilight purple. No graffiti (Bort's call).
- Motion & VFX: rhythmic idle bob, squash & stretch jumps, landing dust, boost rings, star muzzle flash, angular sparks, spiky blood splats, speed lines when sprinting.
- Scoreboard (Tab / ☰): rounds, kills, damage, accuracy, headshots; shown at match end. Win/loss record per difficulty is saved in the browser.
- Camera: 1st or 3rd person (menu, V key, CAM button).
- Health: 150 HP each, big HUD bar with numbers, floating bar over VOLT.
- Fight night: crowd in the stands reacts to hits, headshots and kills; announcer MC DECIBEL introduces fighters and calls rounds with pre-generated voice clips (`audio/mc`, see its README for the voice licence).
- Indoor stadium: roof trusses, lighting rig with sweeping colored spotlights and haze beams, jumbotron with live score, LED ribbons.
- Urban street arena (no graffiti): brick shopfronts, doors, windows, signs, lamps, hydrants, dumpsters, trash bags, puddles, pipes, vents, cameras, painted-metal containers.
- Reload animation: gun rolls, mag drops out, new mag slapped in, rack; sounds per step.
- Blood spray and splats, knock-back death animation with a blood pool.
- Phones: on-screen touch controls (joystick, drag to look, fire/aim/jump/duck/reload). Starting a match goes fullscreen and locks landscape where the browser allows it. Add `?touch` to the URL to force them on desktop.

## Play locally

Serve the folder with any static server, then open it:

```
python3 -m http.server 8000
# open http://localhost:8000
```

Controls: WASD move, mouse aim, left click shoot, right click aim down sights,
Shift sprint, C crouch, Space jump, R reload, Esc pause.

Three.js r170 is vendored in `vendor/` (MIT, see `vendor/THREE-LICENSE`).

### Art pass 2 (Dec 9)
- Calm stadium lights: slow steady spotlight sweep, no flashing or color cycling.
- Characters: chunky platform boots (no skates), chest tech strap, glowing wrist gadget, snappy pose-to-pose walk.
- World: indigo-tinted shadows, flat painted textures, strict purple/indigo/orange palette, toy cars, vending machines, CRT stacks, power lines, SECTOR 4 stencils, chrome monoliths, glass dome skylight, watching-eye monument.
- Camera: FOV 70, dutch tilt during fighter intros.

### Smarter bot (Dec 9)
- VOLT keeps a fighting range, strafes unpredictably, dodges (and sometimes hops) when hit.
- Has its own ammo: falls back to cover to reload or when losing, then peeks out again.
- Pushes when you're reloading or hurt, hunts your last spot, flanks, and hears your shots.
- Aim settles the longer it tracks you; harder levels track moving targets better and land more headshots.

### Fighters & signature weapons (Dec 9)
From the asset & character doc. Pick a fighter on the menu; VOLT keeps his blaster.
- MOCHI DROP + 45 SLINGER: vinyl discs that bounce once; on-beat shots +25%, 3 on-beat hits fire a free bonus disc.
- GASKET + SPLATTERJET: lobbed paint with splash damage, slowing puddles, and a TAG that shows VOLT through walls.
- SHUTTER + FLASHBULB: close-range flash cone that blinds VOLT for 1.5 s.
- PIXIE TAPE + CAPSULE CANNON: random GLUE / SMOKE / BOUNCY BOMB / HEAL capsules; the hopper shows the next one.
- Japanese signage uses Dela Gothic One (OFL 1.1, Google Fonts).
- Kenney / Quaternius CC0 packs could not be downloaded from the build machine, so VFX are hand-made flat shapes following the doc's recolor guide.

### DEAD AIR: loadout menu + death-row broadcast (Dec 9)
- Title is now DEAD AIR (デッド・エアー): start screen, loadout, billboards, jumbotron.
- GEAR button opens the Weapon Select & Loadout screen, styled as a prisoner-intake broadcast: weapon carousel, 3D turntable preview with callouts, segmented stats, crowd hype rating, perk stickers, Human/Humanoid/Robot synergy, sponsor stickers, CLEARED FOR ARENA stamp, scratch/click sounds.
- 6 playable weapons (adds BOOMBLOCK and JUMPSTART). Any fighter can use any weapon; signature pairings get +10% damage.
- Death-row perks: ENCORE, COLLAR OVERLOAD, PAPARAZZI, SPONSOR GIFT, RATINGS SPIKE, COMMUTED SENTENCE.
- Fighters are framed as convicts (inmate number, crime, sentence) and wear glowing restraint collars and ankle cuffs.
- 90 s round clock. At 0:20, DEAD AIR sudden death: the arena closes in (outside it your collar shocks you) and all damage overloads +25%. At 0:00 the fighter with more health wins.
- The jumbotron shows whichever convict is leading the duel. Camera drones, LIVE BROADCAST / sponsor banners, prisoner barcodes, CONVICT ZONE and NO PARDON BEYOND THIS LINE stencils, hazard blast walls. Graffiti stays off for now.

### Mode select → loadout → go live
- **PLAY ▶ GO LIVE** opens CHANNEL SELECT: 1V1 PARDON DUEL (150 HP, 90 s, best of 3), DEAD AIR SUDDEN DEATH (one hit kills, 30 s rounds) and BOT TRIALS (practice, no clock, no record). Pick VOLT's threat level there.
- Screens change with a CRT channel switch and a spray wipe. A `LIVE // MODE` bug shows the mode in the loadout and HUD.
- The intake screen has a convict bar by class (Human, Humanoid, Robot). Class passives: STREET SMART (Human, faster reload), BIO-MOD (Humanoid, regen), RIOT PLATING (Robot, -15% damage taken).
- LOCK IN // GO LIVE stamps CLEARED FOR ARENA and starts the match.

### Convict Creator (CONVICT INTAKE // BUILD YOUR CONTENDER)
- Sits between mode select and the weapon loadout. Quick-pick a preset convict, or build your own.
- Dossier: alias with RANDOMIZE CALLSIGN, species (Human / Humanoid / Robot), crime tag with a small perk: SIGNAL JAMMER (zone shocks -25%), SKIMMED MAGS (+2 mag), OVERCLOCKED STRIDE (+6% speed), THICK HIDE (+10 HP).
- Mods per species: head, torso, limbs, skin/tint/finish, 8 three-color street palettes, sticker stamps. All parts are built in code (`MODS`, `buildMods`).
- Live turntable: drag to spin, preset angles, beat bounce, MUGSHOT CARD view.
- Your alias, species, colors and mods carry into the loadout, the HUD score bug, the scoreboard and your 3rd-person model. Saved in localStorage (`deadair.custom`).

### After dark: deserted broadcast ruins
- The arena is now empty and dark: no crowd, just rows of faded empty seats (a few knocked over), with only quiet canned applause.
- Darkness is colored, not black: indigo/violet fog and ambient light, cold moonlight from the roof opening.
- Six fixed floodlights cast sharp pools of light in the night palettes (acid lime, cyan, magenta, amber, hazard yellow, crimson). A few of them flicker gently, at most one change every ~1.5 s, never strobing.
- Set dressing: dead wall monitors (NO SIGNAL, color bars, static, OFF AIR) that change slowly, faded wall stencils (NO SIGNAL, SECTOR LOCKDOWN, DEAD AIR, CONVICT ZONE) with neon edge strips, dead windows and street lamps (one or two still buzz), slow-pulsing hazard beacons, rusted scaffolding, and five small original spray tags.
- DEAD AIR blackouts: every 35–55 s of play the lights fade out for ~3 s (SIGNAL LOST), then surge back (BACK ON AIR). VOLT's aim drops 40% while it's dark.
- Tuning lives in `updateDark` and the `dark` object.

### Sleek + dark refinement
- Characters are smooth mid-poly now: boxes become rounded boxes, curved parts get more segments, smooth normals (no facets). See `facet()` in `makeRival`.
- Outfit colors are muted (`mute()`), while stripes, visors and glows stay at full strength (`MA()`), so accents pop.
- The arena is darker and desaturated (slate/charcoal) through the environment toon shader; big glowing billboards are dimmed. UI screens use charcoal panels with bright accents.

### Escape block (grimy, brutal tone)
- Arena: board-formed concrete hall, razor wire on every wall, two BLOCK D blast doors, leaking steam pipes with rust runs, drain grates, scorch marks, grated catwalks with fluorescent tubes, caged wall floodlights, two slow security searchlights.
- Grime: ink hatching in the shadows (environment shader), torn stencils (EXECUTION SECTOR, ESCAPE ATTEMPT = LETHAL FORCE, LOCKDOWN), tally marks and a smeared spray streak. Flicker stays slow, never strobing.
- Convicts: painted grime on outfits (`grimeTex`), bolted collars with a severed chain and cut wires, taped knuckles, a scavenged shoulder pad; Humanoids get welds and a glowing coolant line, Robots get welded scrap plates and exposed wiring.
- Weapons: salvaged bits on every gun (glowing HV coil, pressure tank with gauge, rivets) via `salvage()`.
- Hits: cel-shaded sparks, screen shake and a metallic clang when you land or take a hit.
- Code lives in the `block` object / `updateBlock`, `hitSparks`, `addShake`.

### Convict Creator expansion
- Mod panel is tabbed: BUILD, HEAD, TORSO, LIMBS (arms + legs), SCARS, COLORS (skin/finish, grimy palette, grime level), FLAIR (stencils/tags + idle pose).
- 12 body builds (4 per species) change proportions and add silhouette parts; 22 head/face/optic mods; 13 torsos; 7 arm and 7 leg augments; 6 collar/scar options; 8 grimy base + accent palettes; 3 grime levels (Fresh Intake, Block Survivor, Escaped & Scraped); 12 stencils/tattoos/stickers; 4 idle poses (Neck-Crack, Camera Glare, Weapon Rest, Static Twitch).
- RANDOMIZE FULL BUILD rolls a whole convict. The dossier shows an intake record; the mugshot card lists the build.
- Data lives in `MODS`, `BUILDS`, `PALETTES` and `buildMods()`; poses in `crPose()`.

### Type system
- Russo One (display: logo, titles, names, big buttons), Chakra Petch italic (labels, body, buttons), Share Tech Mono (IDs, stats, timers, serials), Noto Sans JP 900 (katakana/kanji sub-labels). Loaded from Google Fonts in index.html; CSS variables `--disp`, `--lab`, `--mono`, `--jp`.
- Screen titles sit in slanted charcoal slash-banners with an accent edge; hard drop shadows, no glows. Arena stencils and the jumbotron use Russo One too (slanted).

## Arsenal pass: six projectile types, one power budget
Stats follow the design doc's arsenal table (Damage / Fire rate / Range / Control, 1-5).
- 45 SLINGER = ENERGY ORB: pulsing orb with ink rings, ricochets twice, bank shots +20%.
- SPLATTERJET = CORROSIVE GLOB: gravity arc with drips; acid puddle slows and burns 16 HP/s.
- FLASHBULB = FLAK BURST: red-hot shard cone, 80 point blank to 25 at 10 m, blinds 1 s.
- CAPSULE CANNON = HEAVY SLUG: rebar slug with smoke trail, 80 body / 120 head, carries a glue, smoke or heal payload.
- BOOMBLOCK = SONIC WAVE: flat distortion ring with waveform outline; knockback, WALL SLAM +20.
- JUMPSTART = ARC TETHER: lingering jagged lightning lock-on (9 m), two clamps in one beat stun.
Loadout shows a projectile-type badge and a looping live preview of each projectile.

## The Warden (broadcast voice)
The Warden replaces MC DECIBEL as the voice of the show (the old MC clips are no longer loaded).
- 32 voice lines in audio/warden/ (ids from the design doc). Voice: Piper, LibriTTS speaker 92 (CC BY 4.0, commercial use OK with credit; see audio/warden/CREDITS.txt).
- ON AIR // WARDEN FEED: face + live waveform only, no caption text (Bort's call). Shows in the HUD and menus while he talks.
- Jumbotrons hard-cut to his face + crimson waveform during lines; he holds a detonator through sudden death.
- Triggers: creator open / species / randomize, weapon picks, round starts, first blood, ARC TETHER stun, orb bank shot, two slugs in a row, wall slam, flak blind, low HP, stalling (12 s no damage), sudden death start / 10 s / 3 s, comeback, PARDON GRANTED / DEAD AIR (loser's feed cuts to static), timeout.

## Street-art pass (dark, inspired by Bort's 2002 reference sheets; all original)
- Hand-painted pixel signs (pixelTex, NearestFilter): shop signs with pixel icons, vertical kanji banners, number and pictogram posters, lettering bands. Original JP/EN words only.
- Dense sign collages on the hall walls, kept dim so they read in the dark without glowing.
- Big rooftop pole sign (恩赦 / PARDON) with a steady neon-tube frame in one corner.
- Street props placed only in free spots by the walls: NEKOCOLA vending machines, newsstand kiosks, nobori shop flags.
- Characters: oversized gloves, striped arm warmers, printed back graphic (glyph + inmate number).
- Fighters (pass 2): lanky proportions (taller and slimmer, smaller head), flared pant cuffs, applied to every convict incl. custom builds.
- Weapons: pixel stickers (bolt icon, number) and hazard tape on both sides of every gun, first and third person.

## Wardrobe (Convict Creator)
Tabs: BUILD | HAIR | HATS | SHIRTS | PANTS | SHOES | PROPS | FACE | MODS, with icon tabs and RANDOMIZE FIT.
- HAIR: 12 styles + 9 natural/faded dye colors. HATS: 7 headwear, 4 eyewear, 4 neck/ear options + wash.
- SHIRTS: 14 tops, PANTS: 10, SHOES: 10, each with 9 washes (washed black, faded denim, olive drab, prison orange, ash grey, burgundy, navy, khaki, bone white). Patterns (twill, plaid, waffle, rib, mesh, checks, leather) are grey pixel textures tinted by the wash.
- PROPS: 10 carry-ons, pick any. FACE: facial hair, markings (pick any), collar LED color, restraint collar/escape scars.
- MODS: the older cyber/uniform mods now layer over the clothes and default to NONE. Robots skip hair/hats/eyewear/beards.
- All generic and brand-free. Code: WARD/WASHES/HAIRCOLS/LEDS, buildWardrobe() (runs before buildMods), randomFit().

## Cellblock roster (saved convicts)
- Creator footer: **SAVE CONVICT // LOCK DOSSIER** (囚人データ保存). Editing a filed convict offers **OVERWRITE DOSSIER** or **SAVE AS NEW INMATE**. Saving plays a stamp and a Warden voice line (waveform only).
- **SAVED ROSTER [n]** in Mode Select, Creator and Loadout opens mugshot cards (up to 10): LOAD / EDIT, EQUIP FOR 1V1, DUPLICATE, COPY CODE, EXPUNGE FILE (click twice).
- Saved per convict: full look, wardrobe, washes and preferred weapon (updated on LOCK IN). Stored in localStorage `deadair.roster`.
- Convict codes (`DA1-...`) share a convict; paste into IMPORT CODE. Three starter convicts: STATIC-9, MOTH QUEEN, RUST-BYTE.

## Arsenal rework (no music or beat mechanics)
Six weapons on one 12-point budget (Damage / Fire rate / Range / Handling), each with its own recoil, sound and handling:
- **THIRD RAIL** (PRECISION RAIL, replaces BOOMBLOCK): 0.3 s coil charge, hitscan 50 m, 67 body / 100 head, pierces one thin surface, afterimage line, marks target 2 s. Moves 30% slower while busy; deep ADS zoom.
- **CAPSULE CANNON** (HEAVY SLUG): hand-cranked rebar slug, 120 m/s, 82 / 123, staggers, freeze-frame on hit, crater decals.
- **45 SLINGER** (ENERGY ORB): 30 m/s, banks twice (+20%), shockwave pop 15 in 2.5 m, 3 hits in a row split the next orb.
- **SPLATTERJET** (CORROSIVE GLOB): gravity arc, 22 direct, puddle 30/s for 3 s, corroded targets take +15%.
- **FLASHBULB** (FLAK BURST): 9 hitscan shards in a 25° cone, 14 each, falls to 0 at 10 m, 5+ shards blind 0.8 s.
- **JUMPSTART** (ARC TETHER): hold fire, 12 m sticky tether, 90 dmg/s, 1.5 s unbroken = 0.6 s stun, 3 s heat then 1.5 s vent.

## Body motion and random rivals
- `animateBody()` drives both fighters: distance-based gait, hips shifting over the planted foot, lean into speed (with lag), strafe steps, airborne tuck, gun at the shoulder when aiming, carried lower on a run, recoil kick, breathing at rest, and a flinch on every hit.
- Every match rolls a new rival (`rollRival()`): usually a freshly generated convict with a random callsign, sometimes a preset fighter, with a random weapon model. Name shows on the scoreboard, intro and board.

## Modes, post-match, stats
- Modes: **1V1 PARDON DUEL** (best of 3), **ENDLESS WAVES** (one life, new random rival each wave, +50 HP between waves, difficulty steps up every 3 waves, best wave saved), **PARDON TOURNAMENT** (quarterfinal → semifinal → grand final, best of 3 each, rising difficulty; lose once and you're out).
- Post-match panel: REMATCH / NEXT BOUT / RUN IT BACK, CHANGE WEAPONS (back to loadout), MAIN MENU.
- Full-auto guns: YARD RIFLE, CELL BUZZER (SMG), ION SPITTER (plasma). Light aim assist, floating damage numbers.
- Weapon stats are tracked in the background per player preset (saved convict or preset fighter) in localStorage `deadair.wstats`; toggle on the main menu. PLAYER PROFILE (main menu, or PROFILE on a roster card) shows per-weapon rounds, W–L, win %, accuracy, damage per round, headshots, kills.

## Smarter rivals + continuous waves
- Bots read your weapon (stay out of reach of FLASHBULB/SMG/tether, crowd long guns), punish reloads, rail charges and slug cooldowns, re-peek from new angles after 1.5–3.5 s exposed, sidestep incoming projectiles, step out of acid, and flank when you camp. Knobs: `expose`, `read` in DIFF.
- ENDLESS WAVES has no round breaks: each downed rival drops a med kit (+50 HP, lasts 25 s, walk over it) and the next rival spawns out of sight ~1.6 s later.
