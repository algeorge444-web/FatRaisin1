# FatRaisin

A single-page web app (index.html) listing wineries, breweries, cideries and distilleries in Canada and the US.
Published with GitHub Pages from `main`: https://algeorge444-web.github.io/FatRaisin1/ — a push to `main` is live in a minute or two.
The owner is not a programmer: explain changes in plain language, and push finished work here rather than asking them to upload files.

## Files
- `index.html` — the whole app.
- `places-us.js`, `places-ca.js` — one row per place: `[name, address, region, phone, website, lat, lng, source, approx pin 0/1, type, id]`. Keep ids.
- `place-lists.js` — shared lists keyed by place name (INSTAGRAM, CONTACT_OK, SEED_REMOVED, …) and `SEED_VERSION`.
- `place-media.js` — photos, logos and hours keyed by place name (`window.FR_MEDIA`).
- `data-version.js` — `window.FR_DV`; must equal `SEED_VERSION`. **Bump both on every data change** or phones keep old data.
- `events-data.js` — events found on places' websites; rebuilt weekly by `.github/workflows/events.yml` running `tools/crawl-events.mjs`.
- Opening hours (`FR_MEDIA.HOURS`) come from places' websites (`tools/hours-crawl.py` + `tools/hours-parse.py`) and, for places still without any, from OpenStreetMap once a month (`.github/workflows/osm-hours.yml` downloads each province/state from Geofabrik, filters with osmium, `tools/osm-extract.mjs` turns that into the file `tools/osm-hours.mjs --file` matches; it bumps the data version itself and logs to `tools/osm-hours-last-run.txt`). OpenStreetMap can't be reached from Claude's workspace, only from GitHub.
- `wine-barcodes.js` — `window.FR_BC`: wine barcodes from BC's open liquor price list (wine only), built by `tools/bc-wine-barcodes.py`; loaded only when a barcode is scanned and checked before the shared Firebase catalogue (then Open Food Facts).
- `wine-names.js` — `window.FR_WN`: wine names for the cellar's "Find this wine" box (loaded only when someone types there). Built by `tools/build-wine-names.py` (`.github/workflows/wine-names.yml`, runs automatically) from `tools/cola/<year>.json.gz` (US TTB COLA label approvals, public data, downloaded by `.github/workflows/cola-wines.yml` + `tools/cola-fetch.py`; ttbonline.gov needs its intermediate certificate added) and `tools/lwin/lwin.csv.gz` (Liv-ex LWIN, CC BY 4.0, live wines trimmed from LWINdatabase.xlsx; the file link appears after the form on liv-ex.com/lwin-database-download/, currently https://s3-eu-west-1.amazonaws.com/lwin-dictionary/latest/LWINdatabase.xlsx). Capped at 380k rows; loaded without ?v so phones revalidate by ETag instead of re-downloading on every data bump. The box also shows BC list wines and asks VinoFYI's free API live (owner's choice; VinoFYI has no descriptions, only body/acidity/ABV/region).
- `tools/label-worker.js` — the label reader: a separate small Cloudflare Worker (Workers AI vision, free daily allowance) the owner deploys; its address goes in `LABEL_HELPER` in index.html (live: worker `nameless-recipe-bdf8`, set up Nov 29 with the AI binding and ALLOWED_ORIGIN). Snapped label photos go there first; if it isn't set up, the app falls back to Tesseract on the phone.
- `tools/helper-lib.mjs` — copy of the Cloudflare Worker ("helper") code, used by the event search. The live worker is deployed by the owner in Cloudflare, not from this repo. The event search here has extra sources the live worker lacks (Squarespace event JSON, Commerce7 event tickets, public Google Calendar feeds, single event pages); the app doesn't need the worker's 15-minute cron any more.

## Features worth knowing
- Web search for a wine's own page (helper `/find`) uses Tavily since Nov 29 2026 (live helper has SEARCH_PROVIDER=tavily and the owner's Tavily key in SEARCH_KEY; free 1,000 searches/month, resets monthly). Serper's one-time free searches had run out. `var WEB_SEARCH=true` in index.html; set it to false to hide web search if the service stops working.
- Flight Challenge votes are saved in the `reviews` collection as `place: "flight-<category>"`, `text: <place id>`, doc id `flight-<category>_<uid>` (chosen so it should fit the existing reviews rules; not yet confirmed with a real signed-in vote). Review lists and counts skip `flight-` entries.
- `privacy.html` and `terms.html` copy the text of `LEGAL_PRIVACY` / `LEGAL_TERMS` and `LEGAL_DATE` in index.html. When the policy changes, update index.html first, then rebuild those two pages from it.
- Side menu style: `var MENU_STYLE='solid'` in index.html. The owner chose solid but wants the see-through frosted-glass version kept; set it to `'glass'` to switch.
- The wine catalogue (Firestore `catalog`) is wines only (owner, Nov 29): `catIsWine()` in index.html hides non-wines, blocks them from being shared/imported, and the owner's "Remove everything that isn't a wine" button deletes them. Backup of the non-wine items (about 3,250): `tools/catalog-nonwine-backup.json.gz`.
- The cellar's catalogue list loads from `catalog-snapshot.js` (`window.FR_CAT` = {at, w: wines, x: ids of non-wines}), rebuilt nightly by `.github/workflows/catalog-snapshot.yml` (`tools/catalog-snapshot.mjs`, uses `catIsWine()` from index.html; `node tools/catalog-snapshot.mjs saved.json` builds from a saved copy). Only entries newer than the copy are asked from Firestore; search runs on the phone. Firestore's free 50k reads/day ran out on Nov 29 from phones paging the catalogue; avoid whole-collection reads from the app.
- Stamp photos (Firestore `stampPhotos`, owner + sender can read) and the opt-in leaderboard (`leaders`, public) — rules published Nov 30. A stamp with a photo counts on the leaderboard; Been here works without one. Owner tools > Stamp photos > "Use for this place" saves `shared/photo_<place id>`; `.github/workflows/place-photos.yml` (`tools/place-photos.mjs`, every 3 h) copies it to `img/places/<id>.jpg` + WEB_PHOTOS and bumps the data version.
- Badges, the Secret Sip and the passport are worked out on the phone from the visitor's stamps; nothing extra is stored online.


## Rules the owner has set
- No paid Google services (maps, places, search). Firebase stays; Google Maps *links* for directions on non-Apple devices are fine.
- A place should have a street address and a working website; phone where one can be found (places without a phone are kept, and marked as checked in `CONTACT_OK`).
- **New** places (added by Claude to the data files, or by the owner in the app) must have all three: street address, phone and website. The app's add-place forms enforce this.
- **Removing a place = delete its row from `places-us.js` / `places-ca.js` AND add its name to `SEED_REMOVED`** (and drop its name-keyed list/media entries). Then run `node tools/data-guard.mjs` before committing: it removes any leftover rows/entries for names on `SEED_REMOVED` and bumps `SEED_VERSION`/`FR_DV` together. Leaving a row in the file made removed places show to brand-new visitors (658 had piled up by Nov 23).
- `.github/workflows/data-guard.yml` runs the same check on GitHub after every data change and daily, with `--shared`: places marked closed in the shared Firebase data (including built-in places the owner deletes in the app, which are published as closed for everyone) are taken out of the files automatically. It may push its own commit, so `git pull --rebase` before pushing.
- No grape or juice sellers, grape growers or u-pick vineyards that don't make and pour their own wine (owner, Nov 29).
- Renaming a place means renaming its keys in `place-lists.js` and `place-media.js` too.
