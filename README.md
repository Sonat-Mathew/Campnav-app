# Campnav

Turn a campus's floor-plan PDFs into a navigable indoor map, then publish it for students and visitors.

- **Studio** (`studio.html`): an admin uploads vector floor-plan PDFs. The app drafts each floor (rooms, corridors, doors, stairs), links stairs between floors, and flags problems. The admin fixes the draft with the editor tools, sets the scale and opens it in the viewer.
- **Outdoor map** (studio, "Add outdoor map"): the campus site map as an image or PDF. GPS pins (stand on the spot and use the phone's location, or paste coordinates) line it up with GPS by a straight fit; each pin shows its error. Paths are drawn by hand or walked with GPS ("Walk a path"), and joined to each building's entrance with Link.
- **Walking surveys** (studio, "Measure by walking"): pick two points, walk between them; the step count either sets the route's real length or calibrates your step length.
- **Viewer** (`index.html`): search for rooms, get a route across floors and buildings with step counts and directions, and follow it in live mode (step counting and compass indoors, GPS outdoors, a tap at stairs and entrances). Outdoors there is a GPS dot and a "My location" start.

- **Directory** (`index.html` with no map open): search published campuses, bookmark them, open one (`index.html?c=<link name>`). Maps opened once keep working offline.
- **Super-admin** (`admin.html`): approve admin requests, take maps down.
- **Live location sharing** (viewer, 👥 on a published map, signed in): share your position with people you choose (by their account email) or with everyone signed in on that campus, only while the app or site is open. Positions go over Supabase Realtime broadcast and are never stored (`supabase/sharing.sql`).

PDF processing and routing run in the browser. Accounts, drafts, published versions, bookmarks and floor images live in Supabase (setup: `supabase/README.md`). Drafts are also kept on the device and can be exported as `.campnav.json`.

The studio's Import (or dropping files on the studio or viewer) also takes an original Campnav site: `graph.json`, `outdoor.json` and the floor images. Step counts are kept: lengths are stored as steps × 0.7 m and the viewer's default step length is 0.7 m.

## Android app

`android/` is a small app that opens the site in a WebView and adds what a web page can't do: the phone's hardware step sensor (live mode and walking surveys), WiFi scans, and keeping the screen on. Each push that changes `android/` builds an APK and publishes it as a GitHub release (`.github/workflows/android.yml`); the latest is always at `releases/latest/download/Campnav.apk`.

Releases are signed with the key in the `ANDROID_KEYSTORE_B64` and `ANDROID_KEYSTORE_PASSWORD` repository secrets (a PKCS12 keystore, alias `campnav`). Without them each build gets a throwaway key and installing a newer build needs an uninstall first.

**WiFi positioning** (app only): in the studio, "WiFi survey" records the access points heard at a spot (stand still, about 3 scans). Survey every 5 to 10 m. In the viewer, "Find me (WiFi)" picks the start point from the nearest survey spots. Android allows 4 WiFi scans per 2 minutes; turn off "Wi-Fi scan throttling" in Developer options while surveying. Survey points store access point MAC addresses and signal levels in the published map.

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
2. Split the free space into regions. Regions labelled PASSAGE, CORRIDOR, LOBBY, VERANDAH, PORCH and similar are corridors; regions with a room number or name are rooms. Plans that label things differently (corridor codes such as `C201`, other room-number styles, stair or lift codes) get their own patterns under "Label rules" in the studio, applied to PDFs added after saving. Pages with no floor that has both rooms and a corridor (covers, roof, room lists) start unticked when other pages of the PDF have one. Where a door gap joins a room to a corridor, walls are thickened inside that region until the room separates.
3. The corridor's centre line (thinning plus pruning of short branches) becomes the walking graph.
4. Each room gets a door on the wall it shares with a corridor, nearest its printed number or "D" door mark.
5. Clusters of thin parallel strips are stairs. Stairs on consecutive floors are matched after lining up the two floors.
6. Scale comes from printed sizes such as `640 X 743` or `280 CM WIDE`, otherwise from an assumed 2.5 m corridor (marked as estimated).

## Map format

`campnav-map/1`: `buildings` (`outdoor` for the site map), `floors` (`w`, `h` in image pixels, `mpp` metres per pixel, `level`, `up` compass heading of the image top, `geo` GPS fit), `nodes` (`type`: room, toilet, entrance, stairs, lift, place, passage), `edges` (`kind`: stairs, lift, bridge, steps, entrance; optional `len` in metres and `closed`). See `src/core/map.js` and `src/core/geo.js`.

## Licence

AGPL-3.0-or-later. The PDF engine, [MuPDF.js](https://mupdf.com) (vendored in `vendor/mupdf`), is AGPL.
