import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { validateArchive } from './verify-archive.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_PATH = path.join(ROOT, 'contract.json');

function fail(message) {
  throw new Error(message);
}

function parseArguments(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 1) {
    const [key, inlineValue] = args[index].split('=', 2);
    if (!key.startsWith('--')) fail(`Unexpected argument: ${args[index]}`);
    const value = inlineValue ?? args[index + 1];
    if (!value) fail(`Missing value for ${key}`);
    options[key.slice(2)] = value;
    if (inlineValue === undefined) index += 1;
  }
  for (const key of ['archive', 'version', 'output-dir']) {
    if (!options[key]) fail(`Missing --${key}`);
  }
  if (!options['build-manifest'] && !options['rollback-manifest']) {
    fail('Provide --build-manifest or --rollback-manifest');
  }
  if (!/^nl-\d{8}(?:-[a-z0-9][a-z0-9-]{0,15})?$/.test(options.version)) {
    fail('--version must use the format nl-YYYYMMDD with an optional lowercase suffix');
  }
  return options;
}

async function sha256(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

export async function prepareRelease({ archivePath, buildManifestPath, version, outputDirectory }) {
  if (!/^nl-\d{8}(?:-[a-z0-9][a-z0-9-]{0,15})?$/.test(version)) {
    fail('Version must use nl-YYYYMMDD with an optional lowercase suffix');
  }
  const [manifestText, contractText, archiveStat] = await Promise.all([
    readFile(buildManifestPath, 'utf8'),
    readFile(CONTRACT_PATH, 'utf8'),
    stat(archivePath)
  ]);
  const manifest = JSON.parse(manifestText);
  const contract = JSON.parse(contractText);
  const sourceDate = manifest.osm?.source_date;
  const expectedVersionPrefix = `nl-${sourceDate?.replaceAll('-', '')}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate ?? '')
    || !version.startsWith(`${expectedVersionPrefix}`)) {
    fail('Version does not match the OSM source date in the build manifest');
  }
  for (const [source, name] of [[manifest.osm, 'OSM'], [manifest.water_polygons, 'water-polygons']]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(source?.source_date ?? '')
      || typeof source.source_url !== 'string'
      || new URL(source.source_url).protocol !== 'https:') {
      fail(`Build manifest has invalid ${name} source provenance`);
    }
  }
  if (manifest.schema_version !== contract.schema_version) fail('Build manifest schema does not match the tile contract');
  if (!/^[a-f0-9]{64}$/.test(manifest.osm?.sha256 ?? '')
    || !/^[a-f0-9]{64}$/.test(manifest.water_polygons?.sha256 ?? '')) {
    fail('Build manifest is missing an input SHA-256 checksum');
  }
  if (!manifest.validation || !Array.isArray(manifest.validation.verified_samples)
    || manifest.validation.verified_samples.length !== contract.sample_tiles.length
    || !Array.isArray(manifest.validation.layers)
    || contract.sample_tiles.some(({ name }) => !manifest.validation.verified_samples.includes(name))
    || Object.keys(contract.layers).some((layer) => !manifest.validation.layers.includes(layer))
    || manifest.minzoom !== contract.minzoom
    || manifest.maxzoom !== contract.maxzoom) {
    fail('Build manifest does not contain successful full-coverage validation results');
  }
  if (!archiveStat.isFile() || manifest.artifact?.size_bytes !== archiveStat.size
    || manifest.artifact?.sha256 !== await sha256(archivePath)) {
    fail('Build manifest archive size or SHA-256 does not match the archive');
  }

  const archiveName = `${version}.pmtiles`;
  const manifestName = `${version}.json`;
  const archiveKey = `/maps/tiles/${archiveName}`;
  const versionedManifestKey = `/maps/manifests/${manifestName}`;
  const versionedManifest = {
    schema_version: 1,
    version,
    created_at: manifest.created_at,
    archive: {
      path: archiveKey,
      content_type: 'application/vnd.pmtiles',
      size_bytes: archiveStat.size,
      sha256: manifest.artifact.sha256
    },
    tile_schema: {
      version: manifest.schema_version,
      profile_sha256: manifest.profile_sha256,
      minzoom: manifest.minzoom,
      maxzoom: manifest.maxzoom,
      bounds: manifest.bounds,
      layers: manifest.validation.layers
    },
    sources: {
      osm: {
        source_url: manifest.osm.source_url,
        source_date: manifest.osm.source_date,
        sha256: manifest.osm.sha256
      },
      water_polygons: {
        source_url: manifest.water_polygons.source_url,
        source_date: manifest.water_polygons.source_date,
        sha256: manifest.water_polygons.sha256
      }
    },
    validation: {
      addressed_tiles: manifest.validation.addressed_tiles,
      verified_samples: manifest.validation.verified_samples,
      compressed_tile_bytes: manifest.validation.compressed_tile_bytes
    },
    attribution: {
      text: '© OpenStreetMap contributors',
      url: 'https://www.openstreetmap.org/copyright',
      license: 'Open Database License (ODbL) 1.0',
      license_url: 'https://opendatacommons.org/licenses/odbl/1-0/'
    }
  };
  const activePointer = {
    schema_version: 1,
    version,
    manifest: versionedManifestKey,
    archive: archiveKey,
    sha256: manifest.artifact.sha256,
    size_bytes: archiveStat.size
  };

  await mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    writeFile(path.join(outputDirectory, manifestName), `${JSON.stringify(versionedManifest, null, 2)}\n`),
    writeFile(path.join(outputDirectory, 'active.json'), `${JSON.stringify(activePointer, null, 2)}\n`)
  ]);
  return { archiveName, manifestName, archiveKey, versionedManifestKey, activePointer };
}

export async function prepareRollback({ archivePath, versionedManifestPath, version, outputDirectory }) {
  if (!/^nl-\d{8}(?:-[a-z0-9][a-z0-9-]{0,15})?$/.test(version)) {
    fail('Version must use nl-YYYYMMDD with an optional lowercase suffix');
  }
  const [versionedText, contractText, archiveStat] = await Promise.all([
    readFile(versionedManifestPath, 'utf8'),
    readFile(CONTRACT_PATH, 'utf8'),
    stat(archivePath)
  ]);
  const versionedManifest = JSON.parse(versionedText);
  const contract = JSON.parse(contractText);
  if (versionedManifest.schema_version !== 1 || versionedManifest.version !== version) {
    fail('Versioned map manifest does not match the rollback version or schema');
  }
  const archiveName = `${version}.pmtiles`;
  const archiveKey = `/maps/tiles/${archiveName}`;
  const versionedManifestKey = `/maps/manifests/${version}.json`;
  if (versionedManifest.archive?.path !== archiveKey
    || versionedManifest.archive?.content_type !== 'application/vnd.pmtiles'
    || !/^[a-f0-9]{64}$/.test(versionedManifest.archive?.sha256 ?? '')
    || versionedManifest.archive?.size_bytes !== archiveStat.size
    || versionedManifest.tile_schema?.version !== contract.schema_version
    || typeof versionedManifest.sources?.osm?.sha256 !== 'string'
    || typeof versionedManifest.sources?.water_polygons?.sha256 !== 'string') {
    fail('Versioned map manifest is incomplete or incompatible with the current tile contract');
  }
  const osmHash = versionedManifest.sources.osm.sha256;
  const waterHash = versionedManifest.sources.water_polygons.sha256;
  if (!/^[a-f0-9]{64}$/.test(osmHash) || !/^[a-f0-9]{64}$/.test(waterHash)) {
    fail('Versioned map manifest is missing valid source checksums');
  }
  const sourceDate = versionedManifest.sources.osm.source_date;
  const versionPrefix = `nl-${sourceDate?.replaceAll('-', '')}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate ?? '') || !version.startsWith(versionPrefix)) {
    fail('Rollback version does not match the retained OSM source date');
  }
  const buildManifest = {
    schema_version: versionedManifest.tile_schema.version,
    osm: {
      source_date: versionedManifest.sources.osm.source_date,
      sha256: osmHash
    },
    water_polygons: {
      sha256: waterHash
    },
    artifact: {
      size_bytes: archiveStat.size,
      sha256: versionedManifest.archive.sha256
    }
  };
  const temporaryManifestPath = path.join(outputDirectory, '.rollback-validation-manifest.json');
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(temporaryManifestPath, JSON.stringify(buildManifest));
  let summary;
  try {
    summary = await validateArchive(archivePath, temporaryManifestPath, CONTRACT_PATH);
  } finally {
    await rm(temporaryManifestPath, { force: true });
  }
  if (versionedManifest.validation?.verified_samples?.length !== contract.sample_tiles.length
    || contract.sample_tiles.some(({ name }) => !versionedManifest.validation.verified_samples.includes(name))) {
    fail('Versioned map manifest does not declare the required validated coverage');
  }
  if (versionedManifest.tile_schema?.minzoom !== summary.zoom[0]
    || versionedManifest.tile_schema?.maxzoom !== summary.zoom[1]
    || JSON.stringify(versionedManifest.tile_schema?.bounds) !== JSON.stringify(summary.bounds)
    || contract.layers && Object.keys(contract.layers).some((layer) => !versionedManifest.tile_schema?.layers?.includes(layer))) {
    fail('Versioned map manifest tile schema does not match the archive');
  }
  const activePointer = {
    schema_version: 1,
    version,
    manifest: versionedManifestKey,
    archive: archiveKey,
    sha256: versionedManifest.archive.sha256,
    size_bytes: archiveStat.size
  };
  await writeFile(path.join(outputDirectory, 'active.json'), `${JSON.stringify(activePointer, null, 2)}\n`);
  return { version, archiveKey, versionedManifestKey, activePointer };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const result = options['rollback-manifest']
      ? await prepareRollback({
        archivePath: path.resolve(options.archive),
        versionedManifestPath: path.resolve(options['rollback-manifest']),
        version: options.version,
        outputDirectory: path.resolve(options['output-dir'])
      })
      : await prepareRelease({
        archivePath: path.resolve(options.archive),
        buildManifestPath: path.resolve(options['build-manifest']),
        version: options.version,
        outputDirectory: path.resolve(options['output-dir'])
      });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`Map release preparation failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
