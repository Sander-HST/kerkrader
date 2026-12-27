import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { tileForCoordinate, validateArchive } from '../tools/cartography/verify-archive.mjs';
import { prepareRelease, prepareRollback } from '../tools/cartography/prepare-release.mjs';
import { verifyRange } from '../tools/cartography/verify-range.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACT_PATH = path.join(ROOT, 'tools/cartography/contract.json');
const PROFILE_PATH = path.join(ROOT, 'tools/cartography/profile.yml');
const CONTRACT = JSON.parse(await readFile(CONTRACT_PATH, 'utf8'));

function varint(value) {
  const bytes = [];
  let remaining = value;
  while (remaining > 0x7f) {
    bytes.push((remaining & 0x7f) | 0x80);
    remaining = Math.floor(remaining / 128);
  }
  bytes.push(remaining);
  return Buffer.from(bytes);
}

function fieldBytes(field, value) {
  return Buffer.concat([varint((field << 3) | 2), varint(value.length), value]);
}

function fieldNumber(field, value) {
  return Buffer.concat([varint(field << 3), varint(value)]);
}

function packed(values) {
  return Buffer.concat(values.map(varint));
}

function geometryCommands(type) {
  if (type === 3) return [9, 200, 200, 18, 200, 0, 0, 200, 15];
  if (type === 2) return [9, 200, 200, 10, 200, 0];
  return [9, 200, 200];
}

function makeFeature(type) {
  return Buffer.concat([
    fieldBytes(2, packed([0, 0])),
    fieldNumber(3, type),
    fieldBytes(4, packed(geometryCommands(type)))
  ]);
}

function makeLayer(name, type) {
  const feature = makeFeature(type);
  const value = fieldBytes(1, Buffer.from('Sample name'));
  return Buffer.concat([
    fieldBytes(1, Buffer.from(name)),
    fieldBytes(2, feature),
    fieldBytes(3, Buffer.from('name')),
    fieldBytes(4, value),
    fieldNumber(5, 4096),
    fieldNumber(15, 2)
  ]);
}

function makeVectorTile() {
  const geometry = { point: 1, line: 2, polygon: 3 };
  const layers = Object.entries(CONTRACT.layers).map(([name, type]) => {
    const tileGeometry = type === 'mixed' ? 'polygon' : type;
    return fieldBytes(3, makeLayer(name, geometry[tileGeometry]));
  });
  return Buffer.concat(layers);
}

function encodeDirectory(entries) {
  const ids = [];
  const runs = [];
  const lengths = [];
  const offsets = [];
  let previousId = 0;
  for (const entry of entries) {
    ids.push(entry.id - previousId);
    previousId = entry.id;
    runs.push(entry.runLength ?? 1);
    lengths.push(entry.bytes.length);
    offsets.push(entry.offset === undefined ? 0 : entry.offset + 1);
  }
  return Buffer.concat([
    varint(entries.length),
    packed(ids),
    packed(runs),
    packed(lengths),
    packed(offsets)
  ]);
}

function writeHeader(tiles, root, metadata, tileDataOffset) {
  const header = Buffer.alloc(127);
  header.write('PMTiles', 0, 'ascii');
  header[7] = 3;
  const writeOffset = (offset, value) => header.writeBigUInt64LE(BigInt(value), offset);
  writeOffset(8, 127);
  writeOffset(16, root.length);
  writeOffset(24, 127 + root.length);
  writeOffset(32, metadata.length);
  writeOffset(40, tileDataOffset);
  writeOffset(48, 0);
  writeOffset(56, tileDataOffset);
  writeOffset(64, tiles.reduce((sum, tile) => sum + tile.bytes.length, 0));
  writeOffset(72, tiles.length);
  writeOffset(80, tiles.length);
  writeOffset(88, tiles.length);
  header[97] = 2;
  header[98] = 2;
  header[99] = 1;
  header[100] = CONTRACT.minzoom;
  header[101] = CONTRACT.maxzoom;
  const bounds = CONTRACT.bounds;
  header.writeInt32LE(Math.round(bounds[0] * 1e7), 102);
  header.writeInt32LE(Math.round(bounds[1] * 1e7), 106);
  header.writeInt32LE(Math.round(bounds[2] * 1e7), 110);
  header.writeInt32LE(Math.round(bounds[3] * 1e7), 114);
  return header;
}

async function makeArchive(directory, { reorder = false, compression = 'gzip', tileCompression = 'gzip', leaf = false } = {}) {
  const ids = new Set(CONTRACT.sample_tiles.map((sample) => tileForCoordinate(sample).id));
  const compress = compression === 'brotli' ? brotliCompressSync : compression === 'none' ? (bytes) => bytes : gzipSync;
  const compressTile = tileCompression === 'brotli' ? brotliCompressSync
    : tileCompression === 'none' ? (bytes) => bytes : gzipSync;
  const tiles = [...ids].sort((a, b) => a - b).map((id) => ({ id, bytes: compressTile(makeVectorTile()) }));
  const leafBytes = leaf ? compress(encodeDirectory(tiles)) : Buffer.alloc(0);
  const root = compress(leaf ? encodeDirectory([{ id: tiles[0].id, bytes: leafBytes, runLength: 0, offset: 0 }]) : encodeDirectory(tiles));
  const metadata = compress(Buffer.from(JSON.stringify({
    name: 'Cartography validator fixture',
    version: CONTRACT.schema_version,
    vector_layers: Object.keys(CONTRACT.layers).map((id) => ({ id, fields: {} }))
  })));
  const tileData = Buffer.concat(tiles.map((tile) => tile.bytes));
  const rootOffset = 127;
  const tileDataOffset = rootOffset + root.length + (reorder ? 0 : metadata.length + leafBytes.length);
  const metadataOffset = reorder ? tileDataOffset + tileData.length : rootOffset + root.length;
  const leafOffset = metadataOffset + metadata.length;
  const header = writeHeader(tiles, root, metadata, tileDataOffset);
  header.writeBigUInt64LE(BigInt(metadataOffset), 24);
  header.writeBigUInt64LE(BigInt(leafOffset), 40);
  header.writeBigUInt64LE(BigInt(leafBytes.length), 48);
  header[97] = compression === 'brotli' ? 3 : compression === 'none' ? 1 : 2;
  header[98] = tileCompression === 'brotli' ? 3 : tileCompression === 'none' ? 1 : 2;
  const archive = Buffer.concat(reorder
    ? [header, root, tileData, metadata, leafBytes]
    : [header, root, metadata, leafBytes, tileData]);
  const archivePath = path.join(directory, 'fixture.pmtiles');
  const manifestPath = path.join(directory, 'fixture.manifest.json');
  await writeFile(archivePath, archive);
  await writeFile(manifestPath, JSON.stringify({
    schema_version: CONTRACT.schema_version,
    osm: { source_date: '2026-12-26', sha256: 'a'.repeat(64) },
    water_polygons: { sha256: 'b'.repeat(64) },
    artifact: {
      size_bytes: archive.length,
      sha256: createHash('sha256').update(archive).digest('hex')
    }
  }));
  return { archivePath, manifestPath, archive };
}

test('accepts relocated sections and compressed leaf directories', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-layout-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const compression of ['none', 'gzip', 'brotli']) {
    const fixture = await makeArchive(directory, { reorder: true, compression, tileCompression: compression, leaf: true });
    const result = await validateArchive(fixture.archivePath, fixture.manifestPath, CONTRACT_PATH);
    assert.deepEqual(result.bounds, CONTRACT.bounds);
  }
});

test('rejects unknown compression and permits unknown optional counts', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-compression-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = await makeArchive(directory);
  fixture.archive[97] = 0;
  await writeFile(fixture.archivePath, fixture.archive);
  const manifest = JSON.parse(await readFile(fixture.manifestPath, 'utf8'));
  manifest.artifact.sha256 = createHash('sha256').update(fixture.archive).digest('hex');
  await writeFile(fixture.manifestPath, JSON.stringify(manifest));
  await assert.rejects(validateArchive(fixture.archivePath, fixture.manifestPath, CONTRACT_PATH), /Unsupported compression 0/);

  const valid = await makeArchive(directory);
  valid.archive.fill(0, 72, 96);
  await writeFile(valid.archivePath, valid.archive);
  manifest.artifact.sha256 = createHash('sha256').update(valid.archive).digest('hex');
  await writeFile(valid.manifestPath, JSON.stringify(manifest));
  await validateArchive(valid.archivePath, valid.manifestPath, CONTRACT_PATH);
});

test('tile ID matches the published PMTiles v3 example', () => {
  const z = 12;
  const lon = ((3423.5 / 2 ** z) * 360) - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * 1763.5 / 2 ** z))) * 180 / Math.PI;
  assert.equal(tileForCoordinate({ lon, lat, zoom: z }).id, 19078479);
});

test('reports oversized tile metrics and locations without aborting validation', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-tile-metrics-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = await makeArchive(directory);
  const contract = { ...CONTRACT, max_tile_bytes: 1 };
  const contractPath = path.join(directory, 'contract.json');
  await writeFile(contractPath, JSON.stringify(contract));

  const result = await validateArchive(fixture.archivePath, fixture.manifestPath, contractPath);
  const metrics = result.compressed_tile_bytes;
  assert.ok(metrics.oversized_tiles > 0);
  assert.equal(metrics.oversized_tiles, result.addressed_tiles);
  assert.equal(metrics.oversized_percent, 100);
  assert.ok(metrics.p50 > 1);
  assert.ok(metrics.p95 >= metrics.p50);
  assert.ok(metrics.p99 >= metrics.p95);
  assert.equal(metrics.maximum, result.largest_tiles[0].compressed_bytes);
  assert.ok(Object.values(metrics.by_zoom).some((zoom) => zoom.oversized_tiles > 0));
  assert.ok(result.largest_tiles.length > 0);
  for (const tile of result.largest_tiles) {
    assert.ok(Number.isInteger(tile.zoom));
    assert.ok(tile.longitude >= -180 && tile.longitude <= 180);
    assert.ok(tile.latitude >= -85.05112878 && tile.latitude <= 85.05112878);
    assert.deepEqual(tileForCoordinate({
      lon: tile.longitude,
      lat: tile.latitude,
      zoom: tile.zoom
    }), { z: tile.zoom, x: tile.x, y: tile.y, id: tile.tile_id });
  }
});

test('PowerShell bounds use invariant decimal separators', async (t) => {
  const available = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
  if (available.error?.code === 'ENOENT') return t.skip('PowerShell is not installed');
  assert.equal(available.status, 0, available.stderr);
  const script = await readFile(path.join(ROOT, 'tools/cartography/build.ps1'), 'utf8');
  const match = script.match(/"--bounds=\$\(\(([\s\S]*?)\) -join ','\)"/);
  assert.ok(match, 'bounds serialization exists in the build script');
  const command = `[System.Threading.Thread]::CurrentThread.CurrentCulture = 'nl-NL'; $contract = Get-Content -Raw -LiteralPath '${CONTRACT_PATH.replaceAll("'", "''")}' | ConvertFrom-Json; ((${match[1]}) -join ',')`;
  const result = spawnSync('pwsh', ['-NoProfile', '-Command', command], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '3.2,50.7,7.3,53.7');
});
test('rejects overlapping and out-of-file section ranges', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-invalid-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const offset of [127n, 100000000n]) {
    const fixture = await makeArchive(directory);
    fixture.archive.writeBigUInt64LE(offset, 56);
    await writeFile(fixture.archivePath, fixture.archive);
    await assert.rejects(validateArchive(fixture.archivePath, fixture.manifestPath, CONTRACT_PATH),
      /(?:Overlapping|Invalid).*section range/);
  }
});
test('cartography profile declares every documented contract layer', async () => {
  const profile = await readFile(PROFILE_PATH, 'utf8');
  const ids = [...profile.matchAll(/^\s+- id: ([a-z_]+)$/gm)].map((match) => match[1]);
  assert.deepEqual(ids, Object.keys(CONTRACT.layers));
  assert.match(profile, new RegExp(`^version: ${CONTRACT.schema_version.replaceAll('.', '\\.')}$`, 'm'));
  const regionalSamples = CONTRACT.sample_tiles.slice(0, 17);
  assert.equal(new Set(regionalSamples.map((sample) => tileForCoordinate(sample).id)).size, regionalSamples.length);
});

test('rejects tile data references outside the declared tile data section', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-tile-range-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = await makeArchive(directory);
  fixture.archive.writeBigUInt64LE(1n, 64);
  await writeFile(fixture.archivePath, fixture.archive);
  const manifest = JSON.parse(await readFile(fixture.manifestPath, 'utf8'));
  manifest.artifact.sha256 = createHash('sha256').update(fixture.archive).digest('hex');
  await writeFile(fixture.manifestPath, JSON.stringify(manifest));
  await assert.rejects(validateArchive(fixture.archivePath, fixture.manifestPath, CONTRACT_PATH), /Invalid tile data range/);
});

test('validates PMTiles metadata, full sample coverage, and high-zoom church features', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = await makeArchive(directory);

  const result = await validateArchive(fixture.archivePath, fixture.manifestPath, CONTRACT_PATH);
  assert.equal(result.addressed_tiles, new Set(CONTRACT.sample_tiles.map((sample) => tileForCoordinate(sample).id)).size);
  assert.equal(result.zoom[0], CONTRACT.minzoom);
  assert.equal(result.zoom[1], CONTRACT.maxzoom);
  assert.deepEqual(result.bounds, CONTRACT.bounds);
  assert.equal(result.verified_samples.length, CONTRACT.sample_tiles.length);
  assert.ok(result.compressed_tile_bytes.maximum <= CONTRACT.max_tile_bytes);
});

test('range server returns bounded byte ranges without sending the archive', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-range-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = await makeArchive(directory);
  const server = spawn(process.execPath, [
    path.join(ROOT, 'tools/cartography/serve.mjs'),
    '--archive', fixture.archivePath,
    '--port', '0'
  ]);
  t.after(() => server.kill('SIGTERM'));
  let output = '';
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', (chunk) => { output += chunk; });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Range server did not start')), 5000);
    const check = () => {
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timeout);
        resolve(Number(match[1]));
      }
    };
    server.stdout.on('data', check);
    check();
    server.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Range server exited with status ${code}: ${output}`));
    });
  }).then(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/archive.pmtiles`, {
      headers: { Range: 'bytes=0-126' }
    });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes 0-126/${fixture.archive.length}`);
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.equal(response.headers.get('content-length'), '127');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture.archive.subarray(0, 127));
    const result = await verifyRange(`http://127.0.0.1:${port}/archive.pmtiles`, fixture.archivePath);
    assert.equal(result.status, 206);
    assert.equal(result.size_bytes, fixture.archive.length);
  });
});

test('prepares a versioned publication manifest only for validated immutable archive metadata', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-publish-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = await makeArchive(directory);
  const buildManifestPath = path.join(directory, 'build-manifest.json');
  const outputDirectory = path.join(directory, 'release');
  const buildManifest = JSON.parse(await readFile(fixture.manifestPath, 'utf8'));
  Object.assign(buildManifest, {
    created_at: '2026-12-27T00:00:00.000Z',
    profile_sha256: 'c'.repeat(64),
    minzoom: CONTRACT.minzoom,
    maxzoom: CONTRACT.maxzoom,
    bounds: CONTRACT.bounds,
    osm: {
      ...buildManifest.osm,
      source_url: 'https://download.geofabrik.de/europe/netherlands-261226.osm.pbf'
    },
    water_polygons: {
      ...buildManifest.water_polygons,
      source_date: '2026-12-27',
      source_url: 'https://osmdata.openstreetmap.de/data/water-polygons.html'
    },
    validation: {
      addressed_tiles: 1,
      verified_samples: CONTRACT.sample_tiles.map(({ name }) => name),
      layers: Object.keys(CONTRACT.layers),
      compressed_tile_bytes: { p50: 10, p95: 20, p99: 30, maximum: 30 }
    }
  });
  await writeFile(buildManifestPath, JSON.stringify(buildManifest));

  const result = await prepareRelease({
    archivePath: fixture.archivePath,
    buildManifestPath,
    version: 'nl-20261226',
    outputDirectory
  });
  const versionedManifest = JSON.parse(await readFile(path.join(outputDirectory, result.manifestName), 'utf8'));
  const active = JSON.parse(await readFile(path.join(outputDirectory, 'active.json'), 'utf8'));
  assert.equal(versionedManifest.schema_version, 1);
  assert.equal(versionedManifest.archive.path, '/maps/tiles/nl-20261226.pmtiles');
  assert.equal(versionedManifest.archive.sha256, buildManifest.artifact.sha256);
  assert.equal(active.manifest, '/maps/manifests/nl-20261226.json');
  assert.equal(active.archive, versionedManifest.archive.path);
  assert.equal(active.size_bytes, fixture.archive.length);
  const rollbackDirectory = path.join(directory, 'rollback');
  await prepareRollback({
    archivePath: fixture.archivePath,
    versionedManifestPath: path.join(outputDirectory, result.manifestName),
    version: 'nl-20261226',
    outputDirectory: rollbackDirectory
  });
  const rollbackPointer = JSON.parse(await readFile(path.join(rollbackDirectory, 'active.json'), 'utf8'));
  assert.equal(rollbackPointer.version, 'nl-20261226');
  const corruptManifestPath = path.join(directory, 'corrupt-manifest.json');
  await writeFile(corruptManifestPath, JSON.stringify({
    ...buildManifest,
    artifact: { ...buildManifest.artifact, sha256: 'f'.repeat(64) }
  }));
  await assert.rejects(prepareRelease({
    archivePath: fixture.archivePath,
    buildManifestPath: corruptManifestPath,
    version: 'nl-20261226',
    outputDirectory: path.join(directory, 'corrupt-release')
  }), /Build manifest archive size or SHA-256 does not match the archive/);
  await assert.rejects(prepareRelease({
    archivePath: fixture.archivePath,
    buildManifestPath,
    version: 'nl-20261227',
    outputDirectory
  }), /Version does not match the OSM source date/);
});

test('PowerShell existing-archive publisher validates without invoking AWS', {
  skip: spawnSync('pwsh', ['--version'], { encoding: 'utf8' }).status !== 0
}, async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'kerkrader-cartography-powershell-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = await makeArchive(directory);
  const buildManifestPath = path.join(directory, 'build-manifest.json');
  const buildManifest = JSON.parse(await readFile(fixture.manifestPath, 'utf8'));
  Object.assign(buildManifest, {
    created_at: '2026-12-27T00:00:00.000Z',
    profile_sha256: 'c'.repeat(64),
    minzoom: CONTRACT.minzoom,
    maxzoom: CONTRACT.maxzoom,
    bounds: CONTRACT.bounds,
    osm: {
      ...buildManifest.osm,
      source_url: 'https://download.geofabrik.de/europe/netherlands-261226.osm.pbf'
    },
    water_polygons: {
      ...buildManifest.water_polygons,
      source_date: '2026-12-27',
      source_url: 'https://osmdata.openstreetmap.de/data/water-polygons.html'
    },
    validation: {
      addressed_tiles: 1,
      verified_samples: CONTRACT.sample_tiles.map(({ name }) => name),
      layers: Object.keys(CONTRACT.layers),
      compressed_tile_bytes: { p50: 10, p95: 20, p99: 30, maximum: 30 }
    }
  });
  await writeFile(buildManifestPath, JSON.stringify(buildManifest));

  const script = path.join(ROOT, 'tools/cartography/publish-existing.ps1');
  const result = spawnSync('pwsh', [
    '-NoProfile',
    '-File', script,
    '-ArchivePath', fixture.archivePath,
    '-BuildManifestPath', buildManifestPath,
    '-Version', 'nl-20261226'
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /Validation-only complete\. No AWS commands were run/);
});
