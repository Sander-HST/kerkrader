import { open, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const RANGE_BYTES = 127;
const CONTENT_TYPE = 'application/vnd.pmtiles';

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
  if (!options.url || !options.archive) {
    fail('Usage: node verify-range.mjs --url URL --archive FILE');
  }
  return { ...options, archive: path.resolve(options.archive) };
}

function verifyHeaders(response, size, method) {
  if (response.status !== (method === 'GET' ? 206 : 200)) {
    fail(`${method} returned HTTP ${response.status}; expected ${method === 'GET' ? 206 : 200}`);
  }
  if (response.headers.get('content-type')?.split(';', 1)[0].trim() !== CONTENT_TYPE) {
    fail(`${method} returned the wrong content type`);
  }
  const encoding = response.headers.get('content-encoding');
  if (encoding && encoding.toLowerCase() !== 'identity') fail(`${method} returned encoded archive bytes`);
  if (response.headers.get('accept-ranges')?.toLowerCase() !== 'bytes') {
    fail(`${method} response does not advertise byte ranges`);
  }
  if (response.headers.get('content-length') !== String(method === 'GET' ? RANGE_BYTES : size)) {
    fail(`${method} returned the wrong content length`);
  }
  if (method === 'GET' && response.headers.get('content-range') !== `bytes 0-${RANGE_BYTES - 1}/${size}`) {
    fail('GET returned the wrong Content-Range');
  }
}

export async function verifyRange(url, archivePath) {
  const archiveStat = await stat(archivePath);
  if (!archiveStat.isFile() || archiveStat.size < RANGE_BYTES) fail('Archive is not a valid range-test file');
  const archive = await open(archivePath, 'r');
  let expected;
  try {
    expected = Buffer.alloc(RANGE_BYTES);
    const { bytesRead } = await archive.read(expected, 0, RANGE_BYTES, 0);
    if (bytesRead !== RANGE_BYTES) fail('Unable to read the archive header');
  } finally {
    await archive.close();
  }

  const requestUrl = new URL(url);
  const getResponse = await fetch(requestUrl, {
    headers: { Range: `bytes=0-${RANGE_BYTES - 1}` },
    redirect: 'manual',
    signal: AbortSignal.timeout(30000)
  });
  verifyHeaders(getResponse, archiveStat.size, 'GET');
  const actual = Buffer.from(await getResponse.arrayBuffer());
  if (!actual.equals(expected)) fail('GET returned bytes that do not match the local archive');

  const headResponse = await fetch(requestUrl, {
    method: 'HEAD',
    redirect: 'manual',
    signal: AbortSignal.timeout(30000)
  });
  verifyHeaders(headResponse, archiveStat.size, 'HEAD');
  return { status: 206, content_range: `bytes 0-${RANGE_BYTES - 1}/${archiveStat.size}`, size_bytes: archiveStat.size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArguments(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(await verifyRange(options.url, options.archive), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`PMTiles range verification failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
