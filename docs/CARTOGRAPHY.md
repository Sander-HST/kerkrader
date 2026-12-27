# Netherlands vector tile foundation

The isolated toolchain in `tools/cartography/` builds one PMTiles archive from a dated Geofabrik Netherlands OSM PBF and OSM water polygons. It does not use the private church catalog, daily challenge data, an online tile server, or the frontend build. `data/cartography/` is ignored by Git; keep source extracts, temporary data, and generated archives there or elsewhere outside tracked/app assets.

This is a build foundation, not a verified national deliverable. The full Netherlands build has not yet been run, so national runtime, peak resource use, archive size, and actual tile-size distributions remain unmeasured. The initial native-zoom target of 16 is provisional pending review of the full-build validation metrics.

## Inputs and reproducible build

Requirements: Node.js 22+, Java 25+, `curl`, and Linux/macOS with enough local SSD/RAM. The build wrapper downloads the pinned Planetiler v0.12.0 JAR on first use and checks its SHA-256 (`ac28bc89eeca0067519fcb98996a6b4ed662e1c0cd3afdb2952e7174c19f6352`) before running it. The profile itself is versioned `1.0.0`; its contract is in `tools/cartography/contract.json`.

Download a dated Netherlands extract and the land/sea polygons to the ignored data directory. Geofabrik's directory index links to older snapshots using a `YYMMDD` suffix; use the same day as the required ISO `--osm-date`. The build manifest records the exact dated extract URL.

```sh
mkdir -p data/cartography/source
OSM_VERSION=YYMMDD
OSM_DATE=20YY-MM-DD
curl -fL "https://download.geofabrik.de/europe/netherlands-${OSM_VERSION}.osm.pbf" \
  -o "data/cartography/source/netherlands-${OSM_VERSION}.osm.pbf"
curl -fL https://osmdata.openstreetmap.de/download/water-polygons-split-3857.zip \
  -o data/cartography/source/water-polygons-split-3857.zip

node tools/cartography/build.mjs \
  --osm "data/cartography/source/netherlands-${OSM_VERSION}.osm.pbf" \
  --osm-date "$OSM_DATE" \
  --water-polygons data/cartography/source/water-polygons-split-3857.zip \
  --water-date YYYY-MM-DD \
  --output data/cartography/netherlands.pmtiles \
  --heap 8g
```

Replace `OSM_VERSION` and `OSM_DATE` with the same selected snapshot date (`YYMMDD` and `20YY-MM-DD`), and replace the water date with its download date. The wrapper requires the PBF filename to match that dated Geofabrik snapshot, and the manifest records the corresponding dated URL. For a subsequent build, retain the exact input files and manifest; pass `--osm-sha256` and `--water-sha256` with the recorded hashes to reject changed inputs. The wrapper records input hashes and sizes, source dates and URLs, the profile hash, Planetiler version/JAR hash, requested bounds/zoom, elapsed time, available disk before the run, observed peak Java RSS (Linux `/proc`), observed temporary-directory size, archive hash/size, and the archive validation summary. Peak temporary disk excludes input files and the final archive. Generated source and output files are not committed.

Planetiler's upstream planning guidance is to reserve at least 1 GB plus 5–10 times the PBF size in disk and free RAM of at least half the PBF size. Those are upstream minimum estimates, not measured Netherlands requirements; allow additional space for the water polygons, retained inputs, output, and system headroom. The wrapper defaults to an 8 GB Java heap; adjust `--heap` for available memory. Keep the working/temp directory on local SSD.

The build is limited to `3.2,50.7,7.3,53.7` (west,south,east,north), a rectangle covering the European Netherlands, including the Wadden sample locations and all twelve provinces. The global water-polygons input is clipped to these output bounds. Geofabrik's Netherlands PBF supplies OSM features; the profile does not promise an intentional cross-border buffer, and features may be cut at the extract edge. Caribbean Netherlands is outside the extent and is excluded. The boundary layer contains OSM administrative boundary geometry; it does not infer borders from the rectangle.

The exact PBF checksum, snapshot date, and dated Geofabrik URL in the generated manifest identify the source used. Keep the local PBF and water-polygons archive for repeat builds; source hosts may not retain old extracts or water datasets indefinitely.

## Source-layer contract

The YAML profile is the executable contract. Every row is a source-layer ID in the PMTiles metadata. Attributes are intentionally limited to OSM tags used for rendering/hints; OSM element IDs, game records, church catalog IDs, challenge answers, and answer coordinates are not copied into tiles.

| Source layer | OSM selection and geometry | Native zoom availability | Emitted attributes |
| --- | --- | --- | --- |
| `water` | OSM `natural=water`, `waterway=riverbank`, `landuse=reservoir`; water-polygons ocean geometry | OSM water from z0; ocean polygons from z0 | `class`, `name` (z12+) |
| `coastline` | `natural=coastline` ways | z4–16 | `class` |
| `waterways` | `waterway=river,stream,canal,ditch,drain` lines | z7–16 | `class`, `name` (z12+), `intermittent` |
| `landuse` | Forest/woodland, grass, meadow, farmland, orchard, vineyard, cemetery, quarry, recreation, allotments, scrub, heath, grassland polygons | z7–16 | `class`, `name` (z12+) |
| `roads` | Major and local `highway` lines; later zoom thresholds for residential/service/path classes | z7–16; local classes from z10/z12 | `class`, `ref`, `oneway`, `bridge`, `tunnel` |
| `rail` | Rail, light rail, tram, subway, narrow gauge | z8–16 | `class`, `service` |
| `settlements` | Residential/commercial/industrial/retail land-use polygons, merged and generalized within tiles | z7–16 | `class` |
| `buildings` | Building polygons except `building=no` and church/place-of-worship footprints | z14–16 | `class`, `height` (z15+), `name` (z15+) |
| `churches` | `building=church/cathedral/chapel` or Christian `amenity=place_of_worship`; point, line, or polygon OSM features | z12–16 | `class=church`, `building`, `religion`, `denomination`, `name`, `ref` |
| `religious_sites` | Other `amenity=place_of_worship` features, mosque/synagogue/temple/shrine buildings, and wayside shrines/crosses; excludes church-classified sites | z12–16 | `class=other_worship_site`, `religion`, `denomination`, `building`, `name` |
| `boundaries` | `boundary=administrative` lines for OSM admin levels 2, 4, 6, and 8 | country z4, province z5, municipality z7, local z8–16 | `admin_level`, `name` (z5+), `ref` |
| `place_labels` | City, town, village, hamlet, suburb, neighbourhood, isolated dwelling, locality points | city z5, town z7, village z9, other places z12–16 | `name`, `name_en` (z10+), `place`, `population` (z8+) |
| `street_labels` | Named `highway` lines | z13–16 | `name`, `class`, `ref` |
| `church_labels` | Named church-class OSM elements, converted to centroids and collision-filtered on a 16 px grid | z13–16 | `name`, `building`, `religion`, `denomination` |

Ordinary built-up areas are merged/generalized at lower zooms in `settlements`; individual church and detailed non-church building geometry is retained at higher zooms. The building layer excludes church and worship-site footprints so one OSM feature is not emitted both as a generic building and as a religious building. Church classification takes precedence over the generic worship-site layer. The church label grid limits overlapping node/area labels, but cannot deduplicate unrelated OSM elements whose mapped locations are farther apart than the grid cell; inspect the national sample and refine if needed.

Zoom 16 is the planned native maximum, not a measured optimum. The profile preserves church geometry with a finer simplification tolerance and small minimum size at the maximum zoom. Consumer maps can overzoom the z16 tiles; the archive contains no native tiles above 16. `tile_warning_size_mb=0.5` enables Planetiler warnings and the verifier rejects any stored compressed tile larger than 512 KiB. Actual dense-tile measurements must guide any future tuning.

## Validation and local range access

The build runs both Planetiler's schema examples (`verify`) and archive checks (`check`), then runs the repository validator. Run the focused tests without building the national extract:

```sh
node --test tests/cartography.test.mjs
```

Validate a completed archive and its generated manifest directly:

```sh
node tools/cartography/verify-archive.mjs \
  --archive data/cartography/netherlands.pmtiles \
  --manifest data/cartography/netherlands.manifest.json
```

The validator checks the PMTiles v3 header, internal directories and tile ranges, metadata/schema version, bounds, zoom range, declared layers, compressed tile-size budget, and sample tiles at z11 across all twelve provincial capitals, Texel, Terschelling, Schiermonnikoog, the Zeeland coast, and rural Friesland. At z16 it requires a closed church polygon plus named church, place, and street features at the Utrecht Dom Church sample. These checks are templates until run against the full archive.

Serve the actual archive locally with byte-range support:

```sh
node tools/cartography/serve.mjs --archive data/cartography/netherlands.pmtiles
curl -sS -D - -o /dev/null -H 'Range: bytes=0-126' \
  http://127.0.0.1:8088/netherlands.pmtiles
```

The response should be `206 Partial Content` with `Accept-Ranges: bytes` and `Content-Range: bytes 0-126/<archive-size>`. The server supports single byte ranges and CORS for local client testing; do not expose it as an internet-facing service. This proves range handling only when run against the actual generated archive. The automated test uses a synthetic PMTiles fixture, not a national archive.

## Attribution and ODbL

Display “© OpenStreetMap contributors” with a link to <https://www.openstreetmap.org/copyright> whenever the archive is presented. Both the Geofabrik extract and OSM-derived water polygons originate from OpenStreetMap; retain their exact source URLs, dates, and checksums in the build manifest. OSM data is available under the Open Database License (ODbL) 1.0: <https://opendatacommons.org/licenses/odbl/1-0/>. Distribution of an adapted database may trigger ODbL share-alike obligations; comply with the license's attribution and notice requirements and obtain legal review for the final publication model. The public map layers are display choices, not a security boundary.

## Current evidence and remaining work

- Verified in this repository: three fixture-based cartography tests and repository lint. Planetiler v0.12.0's `verify` passed all six profile examples in its pinned container.
- Not verified: full Netherlands PBF generation, Planetiler `check` on a national artifact, actual archive layer/sample validation, national runtime/peak resources/tile sizes, and HTTP range requests against the national archive.
- The current runner could not resolve `download.geofabrik.de`, so it could not fetch the national input. The host build wrapper also requires Java 25+ while the host provides Java 17; the pinned v0.12.0 container was available for profile verification only. Run the complete build and range smoke test when the dated source and a suitable build environment are available.
