import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

function parseArguments(args) {
  const options = { host: '127.0.0.1', port: '8088' };
  for (let index = 0; index < args.length; index += 1) {
    const [key, inlineValue] = args[index].split('=', 2);
    if (!key.startsWith('--')) throw new Error(`Unexpected argument: ${args[index]}`);
    const value = inlineValue ?? args[index + 1];
    if (!value) throw new Error(`Missing value for ${key}`);
    options[key.slice(2)] = value;
    if (inlineValue === undefined) index += 1;
  }
  if (!options.archive) throw new Error('Usage: node serve.mjs --archive FILE [--host HOST] [--port PORT]');
  const port = Number(options.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be between 0 and 65535');
  return { ...options, port, archive: path.resolve(options.archive) };
}

function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return false;
  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!suffixLength) return false;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) {
    return false;
  }
  return { start, end: Math.min(end, size - 1) };
}

try {
  const options = parseArguments(process.argv.slice(2));
  const details = await stat(options.archive);
  if (!details.isFile()) throw new Error(`Not a regular archive file: ${options.archive}`);
  const server = createServer((request, response) => {
    response.setHeader('Accept-Ranges', 'bytes');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Range');
    response.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length');
    response.setHeader('Content-Type', 'application/vnd.pmtiles');
    response.setHeader('Cache-Control', 'public, max-age=3600');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' }).end();
      return;
    }
    const selectedRange = parseRange(request.headers.range, details.size);
    if (selectedRange === false) {
      response.writeHead(416, { 'Content-Range': `bytes */${details.size}` }).end();
      return;
    }
    const start = selectedRange?.start ?? 0;
    const end = selectedRange?.end ?? details.size - 1;
    const headers = { 'Content-Length': end - start + 1 };
    if (selectedRange) headers['Content-Range'] = `bytes ${start}-${end}/${details.size}`;
    response.writeHead(selectedRange ? 206 : 200, headers);
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    createReadStream(options.archive, { start, end }).pipe(response);
  });
  server.listen(options.port, options.host, () => {
    const address = server.address();
    process.stdout.write(`Serving ${options.archive} at http://${options.host}:${address.port}\n`);
  });
} catch (error) {
  process.stderr.write(`PMTiles range server failed: ${error.message}\n`);
  process.exitCode = 1;
}
