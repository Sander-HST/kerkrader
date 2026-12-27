import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import * as zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CONTRACT = path.join(ROOT, 'contract.json');
const TILE_ID = Buffer.from('PMTiles');
const TILE_HEADER_SIZE = 127;

function fail(message) {
  throw new Error(message);
}

function readHeader(archive) {
  if (archive.length < TILE_HEADER_SIZE || !archive.subarray(0, 7).equals(TILE_ID)) {
    fail('Not a PMTiles archive');
  }
  if (archive[7] !== 3) fail(`Unsupported PMTiles version ${archive[7]}`);

  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const number = (offset) => {
    const value = view.getBigUint64(offset, true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) fail('PMTiles archive section is too large');
    return Number(value);
  };
  return {
    rootDirectoryOffset: number(8),
    rootDirectoryLength: number(16),
    metadataOffset: number(24),
    metadataLength: number(32),
    leafDirectoryOffset: number(40),
    leafDirectoryLength: number(48),
    tileDataOffset: number(56),
    tileDataLength: number(64),
    addressedTilesCount: number(72),
    tileEntriesCount: number(80),
    tileContentsCount: number(88),
    internalCompression: archive[97],
    tileCompression: archive[98],
    tileType: archive[99],
    minzoom: archive[100],
    maxzoom: archive[101],
    bounds: [
      view.getInt32(102, true) / 1e7,
      view.getInt32(106, true) / 1e7,
      view.getInt32(110, true) / 1e7,
      view.getInt32(114, true) / 1e7
    ]
  };
}

function validateSections(header, archiveSize) {
  const sections = [
    ['root directory', header.rootDirectoryOffset, header.rootDirectoryLength],
    ['metadata', header.metadataOffset, header.metadataLength],
    ['leaf directory', header.leafDirectoryOffset, header.leafDirectoryLength],
    ['tile data', header.tileDataOffset, header.tileDataLength]
  ];
  const nonempty = [];
  for (const [name, offset, length] of sections) {
    if (!Number.isSafeInteger(offset + length) || offset < 0 || offset + length > archiveSize ||
        (length > 0 && offset < TILE_HEADER_SIZE)) {
      fail(`Invalid ${name} section range`);
    }
    if (length > 0) nonempty.push([name, offset, offset + length]);
  }
  nonempty.sort((a, b) => a[1] - b[1]);
  for (let i = 1; i < nonempty.length; i += 1) {
    if (nonempty[i][1] < nonempty[i - 1][2]) fail(`Overlapping ${nonempty[i][0]} section range`);
  }
  if (!header.rootDirectoryLength || header.rootDirectoryOffset + header.rootDirectoryLength > 16384) {
    fail('Root directory must be contained in the first 16384 bytes');
  }
}

async function range(file, archiveSize, offset, length, description) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length)
    || offset < 0 || length < 0 || !Number.isSafeInteger(offset + length) || offset + length > archiveSize) {
    fail(`${description} is outside the archive`);
  }
  const bytes = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const result = await file.read(bytes, read, length - read, offset + read);
    if (!result.bytesRead) fail(`Truncated ${description}`);
    read += result.bytesRead;
  }
  return bytes;
}

function decompress(bytes, compression, description) {
  try {
    if (compression === 1) return bytes;
    if (compression === 2) return gunzipSync(bytes);
    if (compression === 3) return brotliDecompressSync(bytes);
    if (compression === 4 && zlib.zstdDecompressSync) return zlib.zstdDecompressSync(bytes);
  } catch (error) {
    fail(`Unable to decompress ${description}: ${error.message}`);
  }
  fail(`Unsupported compression ${compression} for ${description}`);
}

function readVarint(bytes, state, allowLarge = false) {
  let value = 0;
  let multiplier = 1;
  for (let index = 0; index < 10; index += 1) {
    if (state.offset >= bytes.length) fail('Truncated PMTiles directory varint');
    const next = bytes[state.offset];
    state.offset += 1;
    value += (next & 0x7f) * multiplier;
    if (next < 0x80) {
      if (!Number.isSafeInteger(value)) {
        if (allowLarge) return null;
        fail('PMTiles directory varint exceeds the safe integer range');
      }
      return value;
    }
    multiplier *= 128;
  }
  fail('Invalid PMTiles directory varint');
}

function readDirectory(bytes) {
  const state = { offset: 0 };
  const count = readVarint(bytes, state);
  if (count === 0 || count > Math.floor((bytes.length - state.offset) / 4)) {
    fail('Invalid PMTiles directory size');
  }
  const tileIds = [];
  const runLengths = [];
  const lengths = [];
  const offsets = [];
  let tileId = 0;
  let previousOffset = 0;
  let previousLength = 0;

  for (let index = 0; index < count; index += 1) {
    tileId += readVarint(bytes, state);
    if (!Number.isSafeInteger(tileId) || (index > 0 && tileId <= tileIds[index - 1])) {
      fail('PMTiles directory tile IDs must be strictly increasing');
    }
    tileIds.push(tileId);
  }
  for (let index = 0; index < count; index += 1) runLengths.push(readVarint(bytes, state));
  for (let index = 0; index < count; index += 1) lengths.push(readVarint(bytes, state));
  for (let index = 0; index < count; index += 1) {
    const encodedOffset = readVarint(bytes, state);
    const offset = encodedOffset === 0 ? previousOffset + previousLength : encodedOffset - 1;
    offsets.push(offset);
    previousOffset = offset;
    previousLength = lengths[index];
  }
  if (state.offset !== bytes.length) fail('Unexpected trailing bytes in PMTiles directory');
  return tileIds.map((id, index) => ({
    id,
    runLength: runLengths[index],
    length: lengths[index],
    offset: offsets[index]
  }));
}

function tileIdFor(z, x, y) {
  let index = 0;
  let currentX = x;
  let currentY = y;
  const side = 2 ** z;
  for (let scale = side / 2; scale >= 1; scale = Math.floor(scale / 2)) {
    const rx = (currentX & scale) > 0 ? 1 : 0;
    const ry = (currentY & scale) > 0 ? 1 : 0;
    index += scale * scale * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        currentX = side - 1 - currentX;
        currentY = side - 1 - currentY;
      }
      [currentX, currentY] = [currentY, currentX];
    }
  }
  return (4 ** z - 1) / 3 + index;
}

export function tileForCoordinate({ lon, lat, zoom }) {
  if (lat <= -85.05112878 || lat >= 85.05112878 || lon < -180 || lon > 180) {
    fail(`Invalid sample coordinate ${lon},${lat}`);
  }
  const side = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * side);
  const radians = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2) * side);
  return { z: zoom, x, y, id: tileIdFor(zoom, x, y) };
}

function protobufFields(bytes) {
  const fields = [];
  const state = { offset: 0 };
  while (state.offset < bytes.length) {
    const tag = readVarint(bytes, state);
    const field = tag >> 3;
    const wire = tag & 7;
    if (wire === 0) {
      fields.push({ field, wire, value: readVarint(bytes, state, true) });
    } else if (wire === 2) {
      const length = readVarint(bytes, state);
      if (length > bytes.length - state.offset) fail('Truncated vector tile protobuf');
      fields.push({ field, wire, value: bytes.subarray(state.offset, state.offset + length) });
      state.offset += length;
    } else if (wire === 1 || wire === 5) {
      const length = wire === 1 ? 8 : 4;
      if (length > bytes.length - state.offset) fail('Truncated vector tile protobuf');
      fields.push({ field, wire, value: bytes.subarray(state.offset, state.offset + length) });
      state.offset += length;
    } else {
      fail(`Unsupported vector tile protobuf wire type ${wire}`);
    }
  }
  return fields;
}

function packedVarints(bytes) {
  const values = [];
  const state = { offset: 0 };
  while (state.offset < bytes.length) values.push(readVarint(bytes, state));
  return values;
}

function hasValidPolygonGeometry(commands) {
  const values = packedVarints(commands);
  let index = 0;
  let openRing = false;
  let ringPoints = 0;
  let closedRing = false;
  while (index < values.length) {
    const command = values[index++];
    const operation = command & 7;
    const count = command >> 3;
    if (!count) return false;
    if (operation === 1) {
      if (openRing && ringPoints < 3) return false;
      openRing = true;
      ringPoints = count;
      closedRing = false;
      index += count * 2;
    } else if (operation === 2) {
      if (!openRing) return false;
      ringPoints += count;
      index += count * 2;
    } else if (operation === 7) {
      if (!openRing || ringPoints < 3 || count !== 1) return false;
      closedRing = true;
      openRing = false;
    } else {
      return false;
    }
    if (index > values.length) return false;
  }
  return closedRing && !openRing;
}

function decodeVectorTile(bytes) {
  const layers = new Map();
  for (const tileField of protobufFields(bytes)) {
    if (tileField.field !== 3 || tileField.wire !== 2) continue;
    const fields = protobufFields(tileField.value);
    const nameField = fields.find((field) => field.field === 1 && field.wire === 2);
    if (!nameField) continue;
    const name = nameField.value.toString('utf8');
    const keys = fields
      .filter((field) => field.field === 3 && field.wire === 2)
      .map((field) => field.value.toString('utf8'));
    const features = fields
      .filter((field) => field.field === 2 && field.wire === 2)
      .map((field) => {
        const featureFields = protobufFields(field.value);
        const type = featureFields.find((entry) => entry.field === 3)?.value;
        const geometry = featureFields.find((entry) => entry.field === 4 && entry.wire === 2)?.value;
        const tagField = featureFields.find((entry) => entry.field === 2 && entry.wire === 2);
        const tags = tagField ? packedVarints(tagField.value) : [];
        const properties = new Set();
        for (let index = 0; index + 1 < tags.length; index += 2) {
          if (keys[tags[index]] !== undefined) properties.add(keys[tags[index]]);
        }
        return { type, geometry, properties };
      });
    layers.set(name, features);
  }
  return layers;
}

function coordinateInside(actual, expected) {
  return actual[0] <= expected[0] && actual[1] <= expected[1]
    && actual[2] >= expected[2] && actual[3] >= expected[3];
}

function percentile(values, percentileValue) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(percentileValue * sorted.length) - 1];
}

function tileLocation(tileId) {
  if (!Number.isSafeInteger(tileId) || tileId < 0) fail(`Invalid PMTiles tile ID ${tileId}`);
  let zoom = 0;
  let firstId = 0;
  while (zoom <= 31) {
    const tileCount = 4 ** zoom;
    if (tileId < firstId + tileCount) break;
    firstId += tileCount;
    zoom += 1;
  }
  if (zoom > 31) fail(`PMTiles tile ID ${tileId} exceeds supported zoom range`);
  const side = 2 ** zoom;
  let remaining = tileId - firstId;
  let x = 0;
  let y = 0;
  for (let scale = 1; scale < side; scale *= 2) {
    const rx = 1 & Math.floor(remaining / 2);
    const ry = 1 & (remaining ^ rx);
    if (ry === 0) {
      if (rx === 1) {
        x = scale - 1 - x;
        y = scale - 1 - y;
      }
      [x, y] = [y, x];
    }
    x += scale * rx;
    y += scale * ry;
    remaining = Math.floor(remaining / 4);
  }
  const longitude = ((x + 0.5) / side) * 360 - 180;
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / side))) * 180 / Math.PI;
  return { tile_id: tileId, zoom, x, y, longitude, latitude };
}

function readJson(bytes, description) {
  try {
    return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    fail(`${description} is not valid JSON`);
  }
}

async function sha256(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

export async function validateArchive(archivePath, manifestPath, contractPath = DEFAULT_CONTRACT) {
  const [manifestText, contractText] = await Promise.all([
    readFile(manifestPath, 'utf8'),
    readFile(contractPath, 'utf8')
  ]);
  const manifest = readJson(Buffer.from(manifestText), 'Build manifest');
  const contract = readJson(Buffer.from(contractText), 'Layer contract');
  const file = await open(archivePath, 'r');
  try {
  const archiveSize = (await file.stat()).size;
  const header = readHeader(await range(file, archiveSize, 0, TILE_HEADER_SIZE, 'PMTiles header'));
  validateSections(header, archiveSize);

  if (manifest.schema_version !== contract.schema_version) fail('Manifest schema version does not match the contract');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(manifest.osm?.source_date ?? '')) fail('Manifest has no valid OSM source date');
  if (!/^[a-f0-9]{64}$/.test(manifest.osm?.sha256 ?? '')) fail('Manifest has no valid OSM SHA-256');
  if (!/^[a-f0-9]{64}$/.test(manifest.water_polygons?.sha256 ?? '')) fail('Manifest has no valid water-polygons SHA-256');
  if (manifest.artifact?.size_bytes !== archiveSize) fail('Manifest archive size does not match the archive');
  if (manifest.artifact?.sha256 !== await sha256(archivePath)) fail('Manifest archive SHA-256 does not match the archive');
  if (header.tileType !== 1) fail('Archive tiles are not Mapbox vector tiles');
  if (header.minzoom !== contract.minzoom || header.maxzoom !== contract.maxzoom) {
    fail(`Archive zoom range ${header.minzoom}-${header.maxzoom} does not match ${contract.minzoom}-${contract.maxzoom}`);
  }
  if (!coordinateInside(header.bounds, contract.bounds)) {
    fail(`Archive bounds ${header.bounds.join(',')} do not cover ${contract.bounds.join(',')}`);
  }

  const metadataRange = await range(file, archiveSize, header.metadataOffset, header.metadataLength, 'PMTiles metadata');
  const metadata = readJson(
    decompress(metadataRange, header.internalCompression, 'PMTiles metadata'),
    'PMTiles metadata'
  );
  if (metadata.version !== contract.schema_version) fail('Archive metadata has the wrong schema version');
  const layerMetadata = new Map((metadata.vector_layers ?? []).map((layer) => [layer.id, layer]));
  for (const layerId of Object.keys(contract.layers)) {
    if (!layerMetadata.has(layerId)) fail(`Archive metadata is missing source layer "${layerId}"`);
  }

  const wantedTiles = new Map();
  for (const sample of contract.sample_tiles) {
    const tile = tileForCoordinate(sample);
    const samples = wantedTiles.get(tile.id) ?? [];
    samples.push({ ...sample, tile });
    wantedTiles.set(tile.id, samples);
  }
  const sampleFeatures = new Map();
  const tileSizes = [];
  const sizesByZoom = new Map();
  const largestTiles = [];
  const visitedDirectories = new Set();
  let tileCount = 0;
  let directoryEntryCount = 0;
  let maxTileBytes = 0;
  let oversizedTileCount = 0;

  async function inspectDirectory(directoryBytes, directoryBase, lower = 0, upper = Infinity, depth = 0) {
    if (depth > 32) fail('PMTiles directory nesting is too deep');
    const directoryKey = `${directoryBase}:${directoryBytes.length}`;
    if (visitedDirectories.has(directoryKey)) fail('Cyclic or duplicate PMTiles directory reference');
    visitedDirectories.add(directoryKey);
    const entries = readDirectory(decompress(directoryBytes, header.internalCompression, 'PMTiles directory'));
    if (depth && entries[0].id !== lower) fail('PMTiles leaf directory starts at an unexpected tile ID');
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const nextId = entries[index + 1]?.id ?? upper;
      if (entry.id < lower || entry.id >= upper || nextId > upper ||
          (entry.runLength && entry.id + entry.runLength > nextId)) {
        fail('PMTiles directory tile IDs are outside their parent range');
      }
      if (entry.length < 1) fail('PMTiles directory entry length must be positive');
      if (entry.runLength === 0) {
          if (entry.offset + entry.length > header.leafDirectoryLength) {
            fail('PMTiles leaf directory pointer is outside the leaf section');
          }
          const leaf = await range(
            file, archiveSize,
            header.leafDirectoryOffset + entry.offset,
            entry.length,
            'PMTiles leaf directory'
          );
          await inspectDirectory(leaf, header.leafDirectoryOffset + entry.offset, entry.id, nextId, depth + 1);
        continue;
      }
      directoryEntryCount += 1;
      if (entry.length < 1 || entry.offset + entry.length > header.tileDataLength) {
        fail(`Invalid tile data range for tile ${entry.id}`);
      }
      tileCount += entry.runLength;
      maxTileBytes = Math.max(maxTileBytes, entry.length);
      for (let runOffset = 0; runOffset < entry.runLength; runOffset += 1) {
        const location = tileLocation(entry.id + runOffset);
        tileSizes.push(entry.length);
        const zoomStats = sizesByZoom.get(location.zoom) ?? { sizes: [], oversized: 0, maximum: 0 };
        zoomStats.sizes.push(entry.length);
        zoomStats.maximum = Math.max(zoomStats.maximum, entry.length);
        if (entry.length > contract.max_tile_bytes) {
          oversizedTileCount += 1;
          zoomStats.oversized += 1;
        }
        sizesByZoom.set(location.zoom, zoomStats);
        if (largestTiles.length < 10 || entry.length > largestTiles.at(-1).compressed_bytes) {
          largestTiles.push({ ...location, compressed_bytes: entry.length });
          largestTiles.sort((a, b) => b.compressed_bytes - a.compressed_bytes || a.tile_id - b.tile_id);
          if (largestTiles.length > 10) largestTiles.pop();
        }
      }
      for (const [id, samples] of wantedTiles) {
        if (id >= entry.id && id < entry.id + entry.runLength) {
          const tileBytes = await range(file, archiveSize, header.tileDataOffset + entry.offset,
            entry.length, 'PMTiles tile data');
          const tile = decompress(tileBytes, header.tileCompression, `tile ${samples[0].name}`);
          const features = decodeVectorTile(tile);
          for (const sample of samples) sampleFeatures.set(sample.name, features);
        }
      }
    }
  }

  const rootDirectory = await range(
    file, archiveSize,
    header.rootDirectoryOffset,
    header.rootDirectoryLength,
    'PMTiles root directory'
  );
  await inspectDirectory(rootDirectory, header.rootDirectoryOffset);
  if (header.addressedTilesCount !== 0 && tileCount !== header.addressedTilesCount) {
    fail(`Directory has ${tileCount} addressed tiles; header declares ${header.addressedTilesCount}`);
  }
  if (header.tileEntriesCount !== 0 && directoryEntryCount !== header.tileEntriesCount) {
    fail(`Directory has ${directoryEntryCount} tile entries; header declares ${header.tileEntriesCount}`);
  }
  if (directoryEntryCount < 1) fail('Archive contains no tile entries');

  for (const sample of contract.sample_tiles) {
    if (!sampleFeatures.has(sample.name)) fail(`Missing sample tile: ${sample.name}`);
  }
  const highZoomFeatures = sampleFeatures.get(contract.high_zoom_sample);
  for (const [layerId, requirement] of Object.entries(contract.required_high_zoom_features)) {
    const matching = (highZoomFeatures.get(layerId) ?? []).filter((feature) => {
      if (feature.type !== ({ point: 1, line: 2, polygon: 3 })[requirement.geometry]) return false;
      if (requirement.property && !feature.properties.has(requirement.property)) return false;
      if (requirement.geometry === 'polygon' && !hasValidPolygonGeometry(feature.geometry ?? Buffer.alloc(0))) {
        return false;
      }
      return Boolean(feature.geometry?.length);
    });
    if (!matching.length) {
      fail(`High-zoom sample is missing ${requirement.geometry} feature in "${layerId}"`);
    }
  }

  return {
    archive: path.basename(archivePath),
    size_bytes: archiveSize,
    addressed_tiles: tileCount,
    zoom: [header.minzoom, header.maxzoom],
    bounds: header.bounds,
    layers: [...layerMetadata.keys()],
    compressed_tile_bytes: {
      p50: percentile(tileSizes, 0.5),
      p95: percentile(tileSizes, 0.95),
      p99: percentile(tileSizes, 0.99),
      maximum: maxTileBytes,
      target: contract.max_tile_bytes,
      oversized_tiles: oversizedTileCount,
      oversized_percent: tileCount ? Number((oversizedTileCount * 100 / tileCount).toFixed(4)) : 0,
      by_zoom: Object.fromEntries([...sizesByZoom.entries()].sort(([a], [b]) => a - b).map(([zoom, stats]) => [
        zoom,
        {
          total_tiles: stats.sizes.length,
          oversized_tiles: stats.oversized,
          oversized_percent: stats.sizes.length
            ? Number((stats.oversized * 100 / stats.sizes.length).toFixed(4))
            : 0,
          p50: percentile(stats.sizes, 0.5),
          p95: percentile(stats.sizes, 0.95),
          p99: percentile(stats.sizes, 0.99),
          maximum: stats.maximum
        }
      ]))
    },
    largest_tiles: largestTiles,
    verified_samples: contract.sample_tiles.map(({ name }) => name)
  };
  } finally {
    await file.close();
  }
}

function parseArguments(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const [key, inlineValue] = args[index].split('=', 2);
    if (!key.startsWith('--')) fail(`Unexpected argument: ${args[index]}`);
    const value = inlineValue ?? args[index + 1];
    if (value === undefined) fail(`Missing value for ${key}`);
    options[key.slice(2)] = value;
    if (inlineValue === undefined) index += 1;
  }
  if (!options.archive || !options.manifest) {
    fail('Usage: node verify-archive.mjs --archive FILE --manifest FILE [--contract FILE]');
  }
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const summary = await validateArchive(options.archive, options.manifest, options.contract ?? DEFAULT_CONTRACT);
    if (summary.compressed_tile_bytes.oversized_tiles > 0) {
      process.stderr.write(
        `Warning: ${summary.compressed_tile_bytes.oversized_tiles} / ${summary.addressed_tiles} tiles ` +
        `(${summary.compressed_tile_bytes.oversized_percent}%) exceed the ${summary.compressed_tile_bytes.target}-byte target.\n`
      );
    }
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`Archive verification failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
