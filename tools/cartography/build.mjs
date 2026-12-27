import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, stat, statfs, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { validateArchive } from './verify-archive.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PROFILE = path.join(ROOT, 'profile.yml');
const CONTRACT_PATH = path.join(ROOT, 'contract.json');
const PLANETILER_VERSION = '0.12.0';
const PLANETILER_SHA256 = 'ac28bc89eeca0067519fcb98996a6b4ed662e1c0cd3afdb2952e7174c19f6352';
const PLANETILER_URL = `https://github.com/onthegomap/planetiler/releases/download/v${PLANETILER_VERSION}/planetiler.jar`;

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
  for (const key of ['osm', 'osm-date', 'water-polygons', 'water-date']) {
    if (!options[key]) fail(`Missing --${key}`);
  }
  for (const key of ['osm-date', 'water-date']) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options[key])
      || new Date(`${options[key]}T00:00:00Z`).toISOString().slice(0, 10) !== options[key]) {
      fail(`--${key} must be a valid YYYY-MM-DD date`);
    }
  }
  return options;
}

async function hashFile(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function fileRecord(filePath, expectedHash, name) {
  const details = await stat(filePath);
  if (!details.isFile()) fail(`${name} is not a regular file: ${filePath}`);
  const sha256 = await hashFile(filePath);
  if (expectedHash && sha256 !== expectedHash.toLowerCase()) {
    const option = name === 'OSM' ? 'osm-sha256' : 'water-sha256';
    fail(`${name} SHA-256 does not match --${option}`);
  }
  return {
    file: path.basename(filePath),
    size_bytes: details.size,
    sha256
  };
}

function checkJava() {
  const result = spawnSync(process.env.JAVA ?? 'java', ['-version'], { encoding: 'utf8' });
  if (result.error) fail('Java is required (Planetiler v0.12.0 requires Java 25 or newer)');
  const version = `${result.stderr ?? ''}\n${result.stdout ?? ''}`.match(/version "(\d+)/);
  const major = version ? Number(version[1]) : 0;
  if (major < 25) fail(`Java 25 or newer is required; found ${major || 'unknown'}`);
}

async function ensurePlanetiler(jarPath) {
  try {
    if (await hashFile(jarPath) === PLANETILER_SHA256) return;
  } catch {
    // Download the pinned release when it is not cached.
  }
  await mkdir(path.dirname(jarPath), { recursive: true });
  const temporaryPath = `${jarPath}.download`;
  const download = spawnSync('curl', [
    '--fail',
    '--location',
    '--retry', '3',
    '--output', temporaryPath,
    PLANETILER_URL
  ], { stdio: 'inherit' });
  if (download.error || download.status !== 0) fail(`Unable to download Planetiler ${PLANETILER_VERSION}`);
  if (await hashFile(temporaryPath) !== PLANETILER_SHA256) {
    fail(`Planetiler ${PLANETILER_VERSION} JAR checksum verification failed`);
  }
  const { rename } = await import('node:fs/promises');
  await rename(temporaryPath, jarPath);
}

async function directorySize(directory) {
  let size = 0;
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) size += await directorySize(entryPath);
    else if (entry.isFile()) size += (await stat(entryPath)).size;
  }
  return size;
}

async function peakResidentSet(pid) {
  try {
    const status = await readFile(`/proc/${pid}/status`, 'utf8');
    const match = status.match(/^VmHWM:\s+(\d+)\s+kB$/m);
    return match ? Number(match[1]) : 0;
  } catch {
    return 0;
  }
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${signal ?? `status ${code}`}`));
    });
  });
}

function runBuild(java, jar, output, osm, water, tempDir, heap, bounds) {
  return new Promise((resolve, reject) => {
    const args = [
      `-Xmx${heap}`,
      `-Djava.io.tmpdir=${tempDir}`,
      '-jar', jar,
      'generate-custom',
      `--schema=${PROFILE}`,
      `--output=${output}`,
      `--osm_path=${osm}`,
      `--water_polygons_path=${water}`,
      `--bounds=${bounds.join(',')}`,
      `--tmpdir=${tempDir}`,
      '--minzoom=0',
      '--maxzoom=16',
      '--tile_warning_size_mb=0.5',
      '--force'
    ];
    const start = process.hrtime.bigint();
    const child = spawn(java, args, { stdio: 'inherit' });
    let maxRss = 0;
    let maxTempBytes = 0;
    const sampleResources = async () => {
      maxRss = Math.max(maxRss, await peakResidentSet(child.pid));
      maxTempBytes = Math.max(maxTempBytes, await directorySize(tempDir));
    };
    const timer = setInterval(() => {
      sampleResources().catch(() => {});
    }, 30_000);
    child.once('error', (error) => {
      clearInterval(timer);
      reject(error);
    });
    child.once('exit', async (code, signal) => {
      clearInterval(timer);
      try {
        await sampleResources();
        if (code !== 0) throw new Error(`Planetiler exited with ${signal ?? `status ${code}`}`);
        resolve({
          runtime_seconds: Number(process.hrtime.bigint() - start) / 1e9,
          peak_rss_kib: maxRss || null,
          peak_temp_disk_bytes: maxTempBytes
        });
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  checkJava();
  const osm = path.resolve(options.osm);
  const water = path.resolve(options['water-polygons']);
  const osmVersion = options['osm-date'].slice(2).replaceAll('-', '');
  if (path.basename(osm) !== `netherlands-${osmVersion}.osm.pbf`) {
    fail(`OSM input must use the dated Geofabrik filename netherlands-${osmVersion}.osm.pbf`);
  }
  const output = path.resolve(options.output ?? path.join(ROOT, '../../data/cartography/netherlands.pmtiles'));
  const heap = options.heap ?? process.env.CARTOGRAPHY_JAVA_HEAP ?? '8g';
  const inputRecords = await Promise.all([
    fileRecord(osm, options['osm-sha256'], 'OSM'),
    fileRecord(water, options['water-sha256'], 'water-polygons')
  ]);
  const dataDir = path.join(ROOT, '../../data/cartography');
  const contract = JSON.parse(await readFile(CONTRACT_PATH, 'utf8'));
  const jarPath = path.resolve(options.cache ?? path.join(dataDir, 'cache'), `planetiler-${PLANETILER_VERSION}.jar`);
  const tempDir = path.resolve(options.temp ?? path.join(dataDir, 'tmp'));
  await mkdir(path.dirname(output), { recursive: true });
  await mkdir(tempDir, { recursive: true });
  await ensurePlanetiler(jarPath);

  const filesystem = await statfs(path.dirname(output));
  const availableDiskBefore = Number(filesystem.bavail * filesystem.bsize);
  const java = process.env.JAVA ?? 'java';
  await run(java, ['-jar', jarPath, 'verify', PROFILE]);
  const resources = await runBuild(java, jarPath, output, osm, water, tempDir, heap, contract.bounds);
  await run(java, ['-jar', jarPath, 'check', output]);

  const profileHash = await hashFile(PROFILE);
  const jarHash = await hashFile(jarPath);
  const archiveRecord = await fileRecord(output, undefined, 'archive');
  const outputManifest = output.endsWith('.pmtiles')
    ? `${output.slice(0, -'.pmtiles'.length)}.manifest.json`
    : `${output}.manifest.json`;
  const manifest = {
    schema_version: contract.schema_version,
    created_at: new Date().toISOString(),
    profile_sha256: profileHash,
    planetiler: { version: PLANETILER_VERSION, jar_sha256: jarHash },
    osm: {
      source: 'Geofabrik Netherlands dated OSM extract',
      source_url: `https://download.geofabrik.de/europe/netherlands-${osmVersion}.osm.pbf`,
      source_date: options['osm-date'],
      ...inputRecords[0]
    },
    water_polygons: {
      source: 'OSM Data water polygons, EPSG:3857',
      source_url: 'https://osmdata.openstreetmap.de/data/water-polygons.html',
      source_date: options['water-date'],
      ...inputRecords[1]
    },
    bounds: contract.bounds,
    minzoom: contract.minzoom,
    maxzoom: contract.maxzoom,
    runtime_seconds: resources.runtime_seconds,
    peak_rss_kib: resources.peak_rss_kib,
    peak_temp_disk_bytes: resources.peak_temp_disk_bytes,
    available_disk_before_bytes: availableDiskBefore,
    artifact: { ...archiveRecord, path: path.basename(output) }
  };
  await writeFile(outputManifest, `${JSON.stringify(manifest, null, 2)}\n`);
  const summary = await validateArchive(output, outputManifest, CONTRACT_PATH);
  manifest.validation = summary;
  await writeFile(outputManifest, `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`\nArchive and manifest written:\n${output}\n${outputManifest}\n`);
}

try {
  await main();
} catch (error) {
  process.stderr.write(`Cartography build failed: ${error.message}\n`);
  process.exitCode = 1;
}
