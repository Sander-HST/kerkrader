# Netherlands vector tile foundation

The isolated toolchain in `tools/cartography/` builds one PMTiles archive from a dated Geofabrik Netherlands OSM PBF and OSM water polygons. It does not use the private church catalog, daily challenge data, an online tile server, or the frontend build. `data/cartography/` is ignored by Git; keep source extracts, temporary data, and generated archives there or elsewhere outside tracked/app assets.

The user reports a completed full Netherlands generation on Windows: **3m43s elapsed**, **20m38s CPU time**, **5.5 average CPU cores**, **1.9 GB archive**, and **650,496 tiles**, using a **12 GB Docker memory limit** and **8 GB Java heap**. These are user-reported generation results, not independently verified archive measurements. Peak memory/disk use and compressed tile-size distributions remain unmeasured. National archive validation and range access are pending; the z16 native maximum remains provisional until those checks pass.

## Inputs and reproducible build

Requirements: Node.js 22+, Docker Desktop, PowerShell 5.1 or later, and enough local SSD/RAM. The Windows workflow uses the existing Planetiler v0.12.0 container pinned by digest (`ghcr.io/onthegomap/planetiler@sha256:299c15ae274958c668d5b8fce4c162582becf7c944e7639865dc44006c996e2c`); it does not require Java installed on Windows. The Linux/macOS Node wrapper remains available and requires Java 25+, downloading the pinned v0.12.0 JAR and checking its SHA-256 (`ac28bc89eeca0067519fcb98996a6b4ed662e1c0cd3afdb2952e7174c19f6352`). The profile itself is versioned `1.0.0`; its contract is in `tools/cartography/contract.json`.

### Windows PowerShell: download and generate

Start Docker Desktop in Linux-container mode first. These commands download a **dated whole-Netherlands extract**, not a province or regional extract. Replace the sample date with a published Geofabrik snapshot date; set `OsmDate` to the same snapshot day. If you already downloaded the country PBF yourself, set `$OsmPbf` to that file and enter its known source date instead. The script hashes the input file; it cannot independently prove the date or country coverage asserted by a manually supplied file.

```powershell
$ErrorActionPreference = 'Stop'
$OsmVersion = 'YYMMDD'
$OsmDate = '20YY-MM-DD'
$SourceDirectory = Join-Path $PWD 'data\cartography\source'
New-Item -ItemType Directory -Force -Path $SourceDirectory | Out-Null
$OsmPbf = Join-Path $SourceDirectory "netherlands-$OsmVersion.osm.pbf"
Invoke-WebRequest `
  -Uri "https://download.geofabrik.de/europe/netherlands-$OsmVersion.osm.pbf" `
  -OutFile $OsmPbf

$WaterPolygons = Join-Path $SourceDirectory 'water-polygons-split-3857.zip'
Invoke-WebRequest `
  -Uri 'https://osmdata.openstreetmap.de/download/water-polygons-split-3857.zip' `
  -OutFile $WaterPolygons
$WaterDate = (Get-Date).ToString('yyyy-MM-dd')

.\tools\cartography\build.ps1 `
  -OsmPbfPath $OsmPbf `
  -OsmDate $OsmDate `
  -WaterPolygonsPath $WaterPolygons `
  -WaterPolygonsDate $WaterDate `
  -OsmSourceUrl "https://download.geofabrik.de/europe/netherlands-$OsmVersion.osm.pbf" `
  -DockerMemoryLimit 12g `
  -JavaHeap 8g
```

For an already downloaded PBF at another path, use that exact path in `-OsmPbfPath`; `-OsmDate` is the snapshot date you know for that file, and `-OsmSourceUrl` is optional (supply it if known). The script hashes the input file; it cannot independently prove the date or country coverage asserted by a manually supplied file. Keep the source files and generated manifest so the recorded hashes identify the exact inputs used. You may set `-OutputPath` to a different `.pmtiles` file; outputs inside the repository are restricted to `data/cartography/`, which is Git-ignored.

Example using a previously downloaded PBF without copying or renaming it:

```powershell
.\tools\cartography\build.ps1 `
  -OsmPbfPath 'E:\maps\netherlands.osm.pbf' `
  -OsmDate '20YY-MM-DD' `
  -WaterPolygonsPath $WaterPolygons `
  -WaterPolygonsDate $WaterDate `
  -DockerMemoryLimit 12g `
  -JavaHeap 8g
```

`build.ps1` pulls the immutable image digest above, verifies all schema examples inside it, runs Planetiler `generate-custom` at the full Netherlands bounds `3.2,50.7,7.3,53.7` with z0–16 and offline source resolution, and runs the local PMTiles validator on the output. The pinned image was tested here: its `verify` command passed all six profile examples and its CLI accepted the custom-generation options through source resolution; the probe stopped at intentionally missing fixture paths. The image does **not** provide the `check` subcommand (`check --help` returns “unknown profile or command”); archive checks therefore use the repository's PMTiles/MVT validator instead. A national build was reported by the user; its acceptance remains unverified.

### Windows PowerShell: validate and serve

The build command validates automatically. To validate an existing archive and manifest independently, **without regenerating**, run from the repository root (replace the paths if needed):

```powershell
node .\tools\cartography\verify-archive.mjs `
  --archive .\data\cartography\netherlands.pmtiles `
  --manifest .\data\cartography\netherlands.manifest.json `
  --contract .\tools\cartography\contract.json
```

In one PowerShell window, serve the archive locally; in another, verify HTTP byte-range access without downloading the archive:

```powershell
node .\tools\cartography\serve.mjs `
  --archive .\data\cartography\netherlands.pmtiles `
  --host 127.0.0.1 `
  --port 8088
```

```powershell
curl.exe -sS -D - -o NUL -H 'Range: bytes=0-126' `
  http://127.0.0.1:8088/netherlands.pmtiles
```

Expect `206 Partial Content`, `Accept-Ranges: bytes`, and `Content-Range: bytes 0-126/<archive-size>`. This last smoke test must be run against the generated national archive before reporting the acceptance criterion complete.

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

**Resource planning guidance is an estimate**, distinct from the user-reported run above. Planetiler's upstream planning guidance is to reserve at least 1 GB plus 5–10 times the PBF size in disk and free RAM of at least half the PBF size. Also allow room for the water polygons, retained inputs, the archive, and operating-system headroom. The Windows script defaults to a Docker memory cap of 12 GB and a Java heap of 8 GB; configure Docker Desktop with at least the selected container limit and adjust `-DockerMemoryLimit` and `-JavaHeap` to available RAM. Keep the working/temp data on local SSD. The Windows manifest records elapsed time, configured limits, and input/output sizes but does not measure container peak RSS or peak temp disk; the Linux wrapper records its host-observed peak process RSS and temp directory size.

The build is limited to `3.2,50.7,7.3,53.7` (west,south,east,north), a rectangle covering the European Netherlands, including the Wadden sample locations and all twelve provinces. The global water-polygons input is clipped to these output bounds. Geofabrik's Netherlands PBF supplies OSM features; the profile does not promise an intentional cross-border buffer, and features may be cut at the extract edge. Caribbean Netherlands is outside the extent and is excluded. The boundary layer contains OSM administrative boundary geometry; it does not infer borders from the rectangle.

The exact PBF checksum, snapshot date, and supplied source URL (when known) in the generated manifest identify the source used. Keep the local PBF and water-polygons archive for repeat builds; source hosts may not retain old extracts or water datasets indefinitely.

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

Zoom 16 is the planned native maximum, not a measured optimum. The profile preserves church geometry with a finer simplification tolerance and small minimum size at the maximum zoom. Consumer maps can overzoom the z16 tiles; the archive contains no native tiles above 16. `tile_warning_size_mb=0.5` enables Planetiler warnings; the validator reports tiles above 512 KiB as performance warnings and continues validation. Actual dense-tile measurements must guide any future tuning.

## Validation and local range access

The build runs Planetiler's schema examples (`verify`) in the pinned container and runs the repository validator on the archive. Run the focused tests without building the national extract:

```sh
node --test tests/cartography.test.mjs
```

Validate a completed archive and its generated manifest directly:

```sh
node tools/cartography/verify-archive.mjs \
  --archive data/cartography/netherlands.pmtiles \
  --manifest data/cartography/netherlands.manifest.json
```

The validator checks the PMTiles v3 header, internal directories and tile ranges, metadata/schema version, bounds, zoom range, declared layers, and sample tiles at z11 across all twelve provincial capitals, Texel, Terschelling, Schiermonnikoog, the Zeeland coast, and rural Friesland. At z16 it requires a closed church polygon plus named church, place, and street features at the Utrecht Dom Church sample. These checks are templates until run against the full archive.

The 512 KiB `max_tile_bytes` value is a performance target, not a PMTiles validity limit. Tiles larger than the target generate a warning, but do not stop structural or geographic validation. The result reports exact p50/p95/p99 and maximum compressed sizes, the target-exceeding count and percentage overall and by zoom, and the ten largest tile locations (`zoom`, `x`, `y`, longitude, and latitude). Counts and percentiles are over addressed tile IDs; a run-length directory entry contributes its compressed size once for each tile ID it addresses.

Archive verification streams the checksum and reads directory, metadata, and sample-tile ranges instead of loading the complete archive. It follows the [PMTiles v3 specification](https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md). An official PMTiles reader was considered, but its tile-lookup API does not provide the full directory traversal and per-tile size checks required here; keeping this standalone also avoids adding a runtime dependency to the application. Unknown compression is rejected. Zstandard-compressed archives require a Node.js release with `zstdDecompressSync` support.

Serve the actual archive locally with byte-range support:

```sh
node tools/cartography/serve.mjs --archive data/cartography/netherlands.pmtiles
curl -sS -D - -o /dev/null -H 'Range: bytes=0-126' \
  http://127.0.0.1:8088/netherlands.pmtiles
```

The response should be `206 Partial Content` with `Accept-Ranges: bytes` and `Content-Range: bytes 0-126/<archive-size>`. The server supports single byte ranges and CORS for local client testing; do not expose it as an internet-facing service. This proves range handling only when run against the actual generated archive. The automated test uses a synthetic PMTiles fixture, not a national archive.

## Manual generation, publication, and rollback

`.github/workflows/publish-maps.yml` is a manually dispatched, independent map release path. Choose a dated OSM extract (`osm_date`) and a unique immutable version such as `nl-20261227` or `nl-20261227-profile2`. The version prefix must match the OSM snapshot date. Leave `publish` false for generation/validation only: that job has read-only repository permissions, downloads public inputs, computes and records their SHA-256 checksums, runs Planetiler and the archive/schema/coverage validator, checks local byte-range access, then retains the archive and build manifest as a one-day Actions artifact. It does not request AWS credentials or an OIDC token.

Publishing is a separate job and only runs when `publish` is explicitly true. Configure the GitHub `map-publishing` environment with required human reviewers, restrict its deployment branches to protected `main`/release branches, and set these environment variables after the authorized Terraform apply:

- `AWS_REGION` (normally `eu-west-1`)
- `AWS_MAP_PUBLISH_ROLE_ARN` (Terraform output `github_map_publisher_role_arn`)
- `MAP_BUCKET_NAME` (Terraform output `maps_bucket_name`)
- `MAP_PUBLIC_BASE_URL` (normally `https://kerkrader.nl`)

The map publisher's OIDC trust is restricted to the exact `map-publishing` environment subject, and its S3 object permissions are limited to `maps/tiles/*`, `maps/manifests/*`, and `maps/active.json`. It has no delete permission. Versioned keys are uploaded with an S3 conditional create, full-object SHA-256 verification, and immutable cache metadata. The job rejects existing version keys, confirms remote object size/checksum/content type and lack of content encoding, and verifies a CloudFront `206` range response and `HEAD` headers before it writes `maps/active.json`. Publishing runs serialize; the one-day artifact is temporary handoff only, not a map backup.

### Publish an existing archive from Windows PowerShell

For infrequent updates, `tools/cartography/publish-existing.ps1` accepts an already generated PMTiles archive and its build manifest; it never runs Planetiler or regenerates data. It uses the same archive validator, `prepare-release.mjs`, SHA-256/size checks, `verify-range.mjs`, immutable S3 key layout, and active-pointer schema as the Actions workflow. The GitHub Actions workflow remains available as an alternative.

First perform the local validation-only run. No AWS identity or AWS CLI configuration is needed:

```powershell
pwsh -NoProfile -File .\tools\cartography\publish-existing.ps1 `
  -ArchivePath .\data\cartography\netherlands.pmtiles `
  -BuildManifestPath .\data\cartography\netherlands.manifest.json `
  -Version nl-YYYYMMDD
```

Replace `YYYYMMDD` with the build manifest's OSM source date in `YYYYMMDD` form. The script checks all archive/schema/coverage/source/checksum data and prepares the version manifest and pointer in a temporary directory, then exits without running any AWS commands. It also supports the normal rollback shape only through the GitHub workflow; use that workflow's separate `rollback_version` input for rollback.

For publication, have an authorized AWS administrator grant an operator-specific IAM Identity Center permission set or role the following policy scoped to the map bucket. Do not reuse the frontend deployment role, the GitHub OIDC role, a broad admin profile, or long-lived access keys. The policy intentionally has no bucket-level access, `ListBucket`, delete, ACL, or bucket-configuration actions. `s3:GetObject` is needed for `HeadObject` checksum/metadata verification and to conditionally replace the active pointer; `s3:PutObject` is needed for immutable uploads and activation.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["s3:GetObject", "s3:PutObject"],
    "Resource": [
      "arn:aws:s3:::<maps-bucket>/maps/tiles/*",
      "arn:aws:s3:::<maps-bucket>/maps/manifests/*",
      "arn:aws:s3:::<maps-bucket>/maps/active.json"
    ]
  }]
}
```

After the administrator authorizes the profile, sign in and verify the identity first. The profile must resolve through AWS CLI configuration (for example, IAM Identity Center); `--profile` is passed explicitly on every AWS CLI request:

```powershell
aws sso login --profile kerkrader-map-publisher
aws sts get-caller-identity --profile kerkrader-map-publisher --region eu-west-1
```

Then run the same command with `-Publish` and the exact Terraform map bucket output. The first interactive challenge must be answered exactly with `PUBLISH nl-YYYYMMDD` before archive or manifest uploads. The script rejects existing immutable keys and uses `If-None-Match: *` on uploads, verifies the returned and remote full-object SHA-256/size/content metadata, and checks CloudFront range GET/HEAD responses before activation. It then asks for a second exact confirmation, `ACTIVATE nl-YYYYMMDD`; activation uses the active pointer's current ETag with `If-Match` (or `If-None-Match: *` if no pointer exists), so a concurrent activation is rejected rather than overwritten.

```powershell
$mapBucket = "<maps_bucket_name Terraform output>"
pwsh -NoProfile -File .\tools\cartography\publish-existing.ps1 `
  -ArchivePath .\data\cartography\netherlands.pmtiles `
  -BuildManifestPath .\data\cartography\netherlands.manifest.json `
  -Version nl-YYYYMMDD `
  -Publish `
  -Profile kerkrader-map-publisher `
  -BucketName $mapBucket `
  -Region eu-west-1 `
  -CloudFrontBaseUrl https://kerkrader.nl
```

The version must be unused and match the source date in the build manifest. Never retry an incomplete upload by replacing an immutable object: if an archive or manifest was uploaded but a later step failed, choose a new version or ask an administrator to inspect and deliberately clean up the orphaned object. If upload and range validation succeed but the second confirmation is declined, the versioned archive and manifest remain available and the active pointer is unchanged. The script removes its temporary prepared manifests on exit. Use the Actions rollback job for a compatible prior release. Do not run this publication command until the scoped identity and production origin are authorized and configured.

The private map bucket is a separate CloudFront OAC origin, independent of the static frontend and church-media buckets:

| Key | Purpose | Cache policy |
| --- | --- | --- |
| `/maps/tiles/nl-<version>.pmtiles` | Immutable archive | 1 year, immutable |
| `/maps/manifests/nl-<version>.json` | Immutable versioned schema/provenance/validation manifest | 1 year, immutable |
| `/maps/active.json` | Small active-version pointer | 60 seconds; maximum 5 minutes |

Both manifest schemas currently use `schema_version: 1`; the embedded `tile_schema.version` is the cartography contract version (currently `1.0.0`). Consumers must reject unknown manifest schema versions and only use a tile schema whose layer/zoom contract they support. Additive fields can be introduced without changing the schema version; incompatible pointer or version-manifest shape changes require a schema bump and consumer update. The active pointer contains the version, manifest path, archive path, SHA-256, and size. Do not put mutable active state on a long-cache URL.

CloudFront routes `GET`, `HEAD`, and `OPTIONS` under `/maps/` to the private map origin over HTTPS only, with compression disabled and no HTTP redirect. S3 CORS is restricted to the configured site origin, allows non-credentialed `GET`/`HEAD` range reads, and exposes byte-range headers; ordinary same-origin application reads do not depend on CORS. The publication check compares the CDN's first 127 bytes with the local verified archive. Use the same check against an authorized staging origin before production publication; the workflow's production CDN check runs only after a human approves the protected environment. It does not deploy or apply Terraform.

Rollback is available through the same dispatch form: leave `osm_date`, `version`, and `publish` empty/false and set `rollback_version` to a previously published compatible version. The approved rollback job downloads that version's manifest and archive, verifies its S3 SHA-256 and size, reruns the full archive/schema/coverage validation, checks CDN byte-range access, then writes a new version of `maps/active.json`. Bucket versioning also retains prior pointer versions. Never overwrite or delete a versioned archive; do not enable automatic cleanup by default. Keep earlier working versions until an operator has validated the new release and explicitly approved retention cleanup. Cleanup is a separate administrator operation: first confirm the object is neither active nor within the agreed rollback-retention window, then delete exact object versions (including noncurrent versions) rather than using `aws s3 rm`, which only creates a delete marker in a versioned bucket. The publisher role deliberately has no delete permission.

### Runner and cost model

The only national-run measurements currently available are user-reported: 3m43s elapsed, 20m38s aggregate CPU, 5.5 average CPU cores, 1.9 GB archive, 650,496 tiles, 12 GB Docker memory limit, and 8 GB Java heap. Peak RAM/disk and tile-size distribution have not been independently measured. The workflow therefore uses an organization-configured GitHub-hosted [`ubuntu-latest-8-cores` larger runner](https://docs.github.com/actions/reference/runners/larger-runners) (32 GB RAM, 300 GB disk) with an 8 GB Java heap: it accommodates the reported 5.5-core run and leaves room above the unmeasured temporary-disk footprint. The larger-runner label requires a GitHub Team/Enterprise organization that has enabled and granted the repository access to that runner; configure it before dispatch. If the measured peak disk or RAM changes, revisit runner sizing.

At the published [Linux 8-core larger-runner rate](https://docs.github.com/billing/reference/actions-runner-pricing) checked 2026-12-27 ($0.022/minute), the reported 3m43s generation step rounds to four billable minutes, about $0.088 for that step alone. The total generation job also includes setup, two source downloads, validation, and artifact upload; its actual billable duration is not yet measured. Publishing and rollback use separate standard Linux jobs and are billed according to the repository's plan/runner rates. An occasional manual run has no idle-runner charge. The existing 1.9 GB archive costs approximately `1.9 × the eu-west-1 S3 Standard $/GB-month rate` for each retained version; manifests are negligible by comparison. S3 request charges include archive/manifest writes and verification reads. CloudFront transfer/request costs depend on actual visitor range-request volume and cache hits, which are not yet measured; the single 127-byte smoke range is negligible. Review current [AWS S3](https://aws.amazon.com/s3/pricing/) and GitHub prices before budgeting; these are usage formulas, not a quote or spending cap.

Production/staging smoke-check command (run only against an authorized origin and a locally retained archive):

```powershell
node tools/cartography/verify-range.mjs `
  --url https://kerkrader.nl/maps/tiles/nl-YYYYMMDD.pmtiles `
  --archive data/cartography/nl-YYYYMMDD.pmtiles
```

Inspect the active pointer and its referenced version manifest without fetching the archive:

```powershell
curl.exe -fsS https://kerkrader.nl/maps/active.json
curl.exe -fsS https://kerkrader.nl/maps/manifests/nl-YYYYMMDD.json
```

The workflow downloads dated Geofabrik OSM PBFs and the current OSM water-polygons file, and records the source dates, URLs and computed checksums in the build/version manifests. The workflow does not claim that a manually supplied date proves upstream authenticity; only the dated OSM URL is fixed by the workflow. Preserve these manifests with the map release for provenance. No PMTiles or source data is committed to Git or included in frontend artifacts.

## Attribution and ODbL

Display “© OpenStreetMap contributors” with a link to <https://www.openstreetmap.org/copyright> whenever the archive is presented. Both the Geofabrik extract and OSM-derived water polygons originate from OpenStreetMap; retain their source dates, checksums, and source URLs when known in the build manifest. OSM data is available under the Open Database License (ODbL) 1.0: <https://opendatacommons.org/licenses/odbl/1-0/>. Distribution of an adapted database may trigger ODbL share-alike obligations; comply with the license's attribution and notice requirements and obtain legal review for the final publication model. The public map layers are display choices, not a security boundary.

## Current evidence and remaining work

- Confirmed by the maintainer: the existing full Netherlands archive passed the repository's archive/schema/coverage validation, and its local HTTP range test returned `206 Partial Content` for bytes `0-126` with the expected `Content-Range` and archive bytes. This task did not independently rerun those checks because the ignored national archive was not present in this workspace.
- The confirmed generation measurements are 3m43s elapsed, 20m38s CPU time, 5.5 average CPU cores, 1.9 GB archive, 650,496 tiles, 12 GB Docker memory limit, and 8 GB Java heap. The national tile-size percentile/oversized-tile report and peak RAM/disk measurements are not recorded here.
- Production CloudFront range retrieval, active-pointer behavior, Terraform apply, and production publication remain unverified and require separate authorization.
