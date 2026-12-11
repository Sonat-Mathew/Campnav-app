# Campnav

Turn a campus's floor-plan PDFs into a navigable indoor map, then publish it for students and visitors.

- **Studio** (`studio.html`): an admin uploads vector floor-plan PDFs. The app drafts each floor (rooms, corridors, doors, stairs), links stairs between floors, and flags problems. The admin fixes the draft with the editor tools, sets the scale and opens it in the viewer.
- **Viewer** (`index.html`): search for rooms, get a route across floors and buildings with step counts and directions, and follow it in live mode (step counting and compass, a tap at stairs).

Everything runs in the browser; no server is needed yet. Drafts are saved on the device (IndexedDB) and can be exported as a `.campnav.json` file.

## Run locally

```
python3 -m http.server 8000
```

Open `http://localhost:8000/studio.html`. `localhost` counts as a secure origin, so phone sensors work when testing through a tunnel or USB port forwarding.

## Tests

```
npm test                       # routing, directions, checks
PLANS_DIR=/path/to/pdfs npm test   # also runs the draft pipeline on real plans
```

## How the draft is made

1. Render only the dark vector lines of each PDF page (no text) and find the large drawings: each one is a floor. The nearest "... FLOOR" title gives its name and level.
2. Split the free space into regions. Regions labelled PASSAGE, CORRIDOR, LOBBY, VERANDAH, PORCH and similar are corridors; regions with a room number or name are rooms. Where a door gap joins a room to a corridor, walls are thickened inside that region until the room separates.
3. The corridor's centre line (thinning plus pruning of short branches) becomes the walking graph.
4. Each room gets a door on the wall it shares with a corridor, nearest its printed number or "D" door mark.
5. Clusters of thin parallel strips are stairs. Stairs on consecutive floors are matched after lining up the two floors.
6. Scale comes from printed sizes such as `640 X 743` or `280 CM WIDE`, otherwise from an assumed 2.5 m corridor (marked as estimated).

## Map format

`campnav-map/1`: `buildings`, `floors` (`w`, `h` in image pixels, `mpp` metres per pixel, `level`), `nodes` (`type`: room, toilet, entrance, stairs, lift, place, passage), `edges` (`kind`: stairs, lift, bridge, steps; optional `len` in metres and `closed`). See `src/core/map.js`.

## Licence

AGPL-3.0-or-later. The PDF engine, [MuPDF.js](https://mupdf.com) (vendored in `vendor/mupdf`), is AGPL.
