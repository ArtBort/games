# DUSTLINE

Original 3D 1v1 arena shooter prototype (browser, Three.js).

- Two players, small walled arena, no loot, no storm.
- One life per round, best of 3. Sides swap each round.
- Mode now: vs bot (Easy / Normal / Hard). Online 1v1 is next.

## Play locally

Serve the folder with any static server, then open it:

```
python3 -m http.server 8000
# open http://localhost:8000
```

Controls: WASD move, mouse aim, left click shoot, right click aim down sights,
Shift sprint, C crouch, Space jump, R reload, Esc pause.

Three.js r170 is vendored in `vendor/` (MIT, see `vendor/THREE-LICENSE`).
