import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ContractError, digest, filename, key, object } from '../contract/values.mjs';

const web = fileURLToPath(new URL('./', import.meta.url));
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/views.mjs', ['views.mjs', 'text/javascript; charset=utf-8']],
  ['/preview.mjs', ['preview.mjs', 'text/javascript; charset=utf-8']],
  ['/actions.mjs', ['actions.mjs', 'text/javascript; charset=utf-8']],
  ['/operations.mjs', ['operations.mjs', 'text/javascript; charset=utf-8']],
  ['/handoff-view.mjs', ['handoff-view.mjs', 'text/javascript; charset=utf-8']]
]);

function send(response, status, type, body) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'"
  });
  response.end(body);
}

function json(response, status, body) {
  send(response, status, 'application/json; charset=utf-8', JSON.stringify(body));
}

async function body(request) {
  if (request.headers['content-type'] !== 'application/json') {
    throw new ContractError('content type', 'expected application/json');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 16384) {
      throw new ContractError('request', 'too large');
    }
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ContractError('request', 'malformed JSON');
  }
  return object(data, 'request');
}

function buildQuery(query) {
  return [
    key(query.get('plan'), 'plan'),
    digest(query.get('build'), 'build')
  ];
}

function readEndpoints(workspace) {
  return new Map([
    ['/api/workspace', () => workspace.describe()],
    ['/api/builds', query => workspace.builds(key(query.get('plan'), 'plan'))],
    ['/api/review', query => workspace.review(...buildQuery(query))],
    ['/api/file', query => workspace.file(...buildQuery(query),
      filename(query.get('file'), 'file', '.mjs'))],
    ['/api/compare', query => workspace.compare(
      key(query.get('beforePlan'), 'beforePlan'), digest(query.get('beforeBuild'), 'beforeBuild'),
      key(query.get('afterPlan'), 'afterPlan'), digest(query.get('afterBuild'), 'afterBuild')
    )],
    ['/api/history', query => workspace.history(key(query.get('channel'), 'channel'))],
    ['/api/board', query => workspace.board(key(query.get('channel'), 'channel'))]
  ]);
}

function writeEndpoints(workspace) {
  return new Map([
    ['/api/build', data => workspace.build(key(data.plan, 'plan'))],
    ['/api/issue', data => workspace.issue(
      key(data.plan, 'plan'), digest(data.build, 'build'), digest(data.stamp, 'stamp')
    )],
    ['/api/assign', data => workspace.assign(
      key(data.plan, 'plan'), digest(data.build, 'build'), digest(data.stamp, 'stamp'),
      data.team ? key(data.team, 'team') : null
    )],
    ['/api/handoff', data => workspace.handoff({
      beforePlan: key(data.beforePlan, 'beforePlan'),
      beforeBuild: digest(data.beforeBuild, 'beforeBuild'),
      afterPlan: key(data.afterPlan, 'afterPlan'),
      afterBuild: digest(data.afterBuild, 'afterBuild'),
      beforeReview: digest(data.beforeReview, 'beforeReview'),
      afterReview: digest(data.afterReview, 'afterReview'),
      head: data.head === null ? null : digest(data.head, 'head')
    })],
    ['/api/activate', data => workspace.activate(
      key(data.channel, 'channel'), digest(data.receipt, 'receipt')
    )]
  ]);
}

function errorStatus(error) {
  if (error instanceof ContractError) {
    return 400;
  }
  if (error.code === 'MISSING') {
    return 404;
  }
  if (['STALE', 'DENIED'].includes(error.code)) {
    return 409;
  }
  return 500;
}

async function respond(request, response, workspace, readers, writers, origin) {
  if (request.headers.host !== origin.host) {
    json(response, 421, { error: 'Use the loopback address shown at startup' });
    return;
  }
  const url = new URL(request.url, origin);
  if (url.origin !== origin.origin) {
    json(response, 400, { error: 'Expected a local route' });
    return;
  }
  if (request.method === 'GET') {
    if (assets.has(url.pathname)) {
      const [file, type] = assets.get(url.pathname);
      send(response, 200, type, await readFile(path.join(web, file)));
      return;
    }
    if (readers.has(url.pathname)) {
      json(response, 200, await readers.get(url.pathname)(url.searchParams));
      return;
    }
    const chunk = /^\/preview\/([a-z][a-z0-9-]*)\/([0-9a-f]{64})\/([a-z][a-z0-9-]*\.mjs)$/.exec(url.pathname);
    if (chunk) {
      const bytes = await workspace.demoAsset(...chunk.slice(1));
      send(response, 200, 'text/javascript; charset=utf-8', bytes);
      return;
    }
  }
  if (request.method === 'POST' && writers.has(url.pathname)) {
    if (request.headers.origin && request.headers.origin !== origin.origin) {
      json(response, 403, { error: 'Use this workbench to run local operations' });
      return;
    }
    json(response, 200, await writers.get(url.pathname)(await body(request)));
    return;
  }
  json(response, 404, { error: 'Unknown route' });
}

export async function serve(workspace, port = 4173) {
  const readers = readEndpoints(workspace);
  const writers = writeEndpoints(workspace);
  let origin;
  const server = createServer(async (request, response) => {
    try {
      await respond(request, response, workspace, readers, writers, origin);
    } catch (error) {
      const status = errorStatus(error);
      const payload = status === 500 ? { error: 'Local workspace operation failed' } :
        { error: error.message, code: error.code || 'INPUT' };
      if (status === 500) {
        console.error(error);
      }
      if (!response.headersSent && !response.destroyed) {
        json(response, status, payload);
      }
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  origin = new URL('http://127.0.0.1:' + server.address().port);
  return { server, url: origin.href };
}
