# Campnav

Turn a campus's floor-plan PDFs into a navigable indoor map, then publish it for students and visitors.

- **Studio** (`studio.html`): an admin uploads vector floor-plan PDFs. The app drafts each floor (rooms, corridors, doors, stairs), links stairs between floors, and flags problems. The admin fixes the draft with the editor tools, sets the scale and opens it in the viewer.
- **Outdoor map** (studio, "Add outdoor map"): the campus site map as an image or PDF. GPS pins (stand on the spot and use the phone's location, or paste coordinates) line it up with GPS by a straight fit; each pin shows its error. Paths are drawn by hand or walked with GPS ("Walk a path"), and joined to each building's entrance with Link.
- **Walking surveys** (studio, "Measure by walking"): pick two points, walk between them; the step count either sets the route's real length or calibrates your step length.
- **Viewer** (`index.html`): search for rooms, get a route across floors and buildings with step counts and directions, and follow it in live mode (step counting and compass indoors, GPS outdoors, a tap at stairs and entrances). Outdoors there is a GPS dot and a "My location" start.

- **Directory** (`index.html` with no map open): search published campuses, bookmark them, open one (`index.html?c=<link name>`). Maps opened once keep working offline.
- **Super-admin** (`admin.html`): approve admin requests, take maps down.

PDF processing and routing run in the browser. Accounts, drafts, published versions, bookmarks and floor images live in Supabase (setup: `supabase/README.md`). Drafts are also kept on the device and can be exported as `.campnav.json`.

The studio's Import (or dropping files on the studio or viewer) also takes an original Campnav site: `graph.json`, `outdoor.json` and the floor images. Step counts are kept: lengths are stored as steps × 0.7 m and the viewer's default step length is 0.7 m.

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

`campnav-map/1`: `buildings` (`outdoor` for the site map), `floors` (`w`, `h` in image pixels, `mpp` metres per pixel, `level`, `up` compass heading of the image top, `geo` GPS fit), `nodes` (`type`: room, toilet, entrance, stairs, lift, place, passage), `edges` (`kind`: stairs, lift, bridge, steps, entrance; optional `len` in metres and `closed`). See `src/core/map.js` and `src/core/geo.js`.

## Licence

AGPL-3.0-or-later. The PDF engine, [MuPDF.js](https://mupdf.com) (vendored in `vendor/mupdf`), is AGPL.
