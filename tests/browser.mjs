import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Workspace } from '../desk/workspace.mjs';
import { serve } from '../desk/http.mjs';

const scratch = fileURLToPath(new URL('../.local-checks', import.meta.url));
const materials = fileURLToPath(new URL('../demo', import.meta.url));

async function eventually(description, read, timeout = 12000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const answer = await read();
      if (answer) {
        return answer;
      }
    } catch (error) {
      last = error.message;
    }
    await delay(70);
  }
  throw new Error(description + ' timed out' + (last ? ': ' + last : ''));
}

async function chromium() {
  const candidates = [
    process.env.CHROME_BIN,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
  ].filter(Boolean);
  for (const browser of candidates) {
    try {
      await access(browser);
      return browser;
    } catch {
      continue;
    }
  }
  throw new Error('Set CHROME_BIN to an installed Chrome or Edge executable');
}

async function attach(url) {
  const socket = new WebSocket(url);
  const queue = new Map();
  let next = 0;
  socket.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    const pending = queue.get(data.id);
    if (!pending) {
      return;
    }
    queue.delete(data.id);
    clearTimeout(pending.timer);
    if (data.error) {
      pending.reject(new Error(data.error.message));
    } else {
      pending.resolve(data.result);
    }
  });
  socket.addEventListener('close', () => {
    for (const pending of queue.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Chrome debugger disconnected'));
    }
    queue.clear();
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => {
        queue.delete(id);
        reject(new Error('Chrome debugger request timed out: ' + method));
      }, 8000);
      queue.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression, ...args) {
    const code = '(' + expression.toString() + ')(...' + JSON.stringify(args) + ')';
    const result = await send('Runtime.evaluate', {
      expression: code, awaitPromise: true, returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  }
  return { send, evaluate, close: () => socket.close() };
}

async function provision(workspace) {
  const clean = await workspace.build('catalog');
  const restricted = await workspace.build('curated');
  const unknown = await workspace.build('shelf-only');
  await rm(path.join(unknown.directory, 'report.json'));
  return { clean, restricted, unknown };
}

async function observe(cdp, address, samples) {
  await cdp.send('Page.enable');
  await cdp.send('Page.navigate', { url: address });
  const select = (id, value) => cdp.evaluate((control, selected) => {
    const node = document.getElementById(control);
    node.value = selected;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, id, value);
  const click = id => cdp.evaluate(control => document.getElementById(control).click(), id);
  const decision = expected => eventually('Review ' + expected, () => cdp.evaluate(
    state => document.querySelector('#summary')?.dataset.decision === state, expected
  ));
  const visibleText = (id, text) => eventually(text, () => cdp.evaluate((control, expected) =>
    document.getElementById(control)?.textContent.includes(expected), id, text
  ));

  await decision('ready');
  await click('preview');
  await visibleText('preview-output', '展册《纸样展册》');
  const runtime = await cdp.evaluate(build => {
    const navigation = performance.getEntriesByType('navigation')[0];
    const resources = performance.getEntriesByType('resource')
      .filter(item => item.name.includes('/' + build + '/'))
      .map(item => ({
        file: new URL(item.name).pathname.split('/').at(-1),
        initiator: item.initiatorType,
        start_ms: item.startTime,
        duration_ms: item.duration,
        decoded_bytes: item.decodedBodySize,
        transfer_bytes: item.transferSize,
        response_end_ms: item.responseEnd
      }));
    return {
      user_agent: navigator.userAgent,
      navigation: {
        dom_content_loaded_ms: navigation.domContentLoadedEventEnd,
        load_event_ms: navigation.loadEventEnd,
        response_end_ms: navigation.responseEnd
      },
      resources,
      output: document.getElementById('preview-output').textContent
    };
  }, samples.clean.build);
  assert.deepEqual(runtime.resources.map(row => row.file).sort(), ['foundation.mjs', 'paper.mjs']);
  assert.ok(runtime.resources.every(row => row.decoded_bytes > 0 && row.transfer_bytes >= row.decoded_bytes));
  assert.ok(runtime.resources.every(row => row.response_end_ms >= row.start_ms));
  assert.ok(runtime.navigation.dom_content_loaded_ms > 0);
  assert.equal(runtime.resources.reduce((sum, row) => sum + row.decoded_bytes, 0),
    samples.clean.files.filter(row => row.file !== 'shelf.mjs').reduce((sum, row) => sum + row.size, 0));

  await click('issue');
  await visibleText('status', '已签发');
  await visibleText('history-result', '可用');
  const receipt = await cdp.evaluate(() => document.getElementById('history-result').textContent);

  await select('plan', 'curated');
  await decision('blocked');
  assert.ok(await cdp.evaluate(() => document.getElementById('issue').disabled));
  await select('team', 'color');
  await click('assign');
  await visibleText('order', 'color / swatches');
  const assigned = await cdp.evaluate(() => document.getElementById('order').textContent);

  await select('plan', 'shelf-only');
  await decision('hold');
  assert.ok(await cdp.evaluate(() => document.getElementById('issue').disabled));
  await select('team', 'build');
  await click('assign');
  await visibleText('order', 'build / delivery');
  const pending = await cdp.evaluate(() => document.getElementById('order').textContent);

  await select('plan', 'catalog');
  await decision('ready');
  await select('older-plan', 'curated');
  await eventually('Earlier batch options', () => cdp.evaluate(build =>
    Array.from(document.getElementById('older-build').options).some(option => option.value === build),
  samples.restricted.build));
  await select('older-build', samples.restricted.build);
  await cdp.evaluate(() => document.getElementById('compare-form').requestSubmit());
  await eventually('Comparison permits hand-off', () => cdp.evaluate(
    () => !document.getElementById('record-handoff').hidden
  ));
  await click('record-handoff');
  await visibleText('handoff-board', '已办结事项');
  const handoff = await cdp.evaluate(() => document.getElementById('handoff-board').textContent);
  return {
    ...runtime,
    ready: { plan: samples.clean.plan, build: samples.clean.build, receipt },
    blocked: { plan: samples.restricted.plan, build: samples.restricted.build, assigned },
    hold: { plan: samples.unknown.plan, build: samples.unknown.build, pending },
    handoff
  };
}

async function main() {
  const executable = await chromium();
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(path.join(scratch, 'browser-'));
  let server;
  let processHandle;
  let cdp;
  const failures = [];
  try {
    const workspace = await Workspace.open(materials, path.join(root, 'workspace'));
    const samples = await provision(workspace);
    const service = await serve(workspace, 0);
    server = service.server;
    const profile = path.join(root, 'profile');
    processHandle = spawn(executable, [
      '--headless=new', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--disable-component-update', '--disable-sync',
      '--disable-extensions', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--user-data-dir=' + profile, 'about:blank'
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    processHandle.on('error', error => failures.push(error.message));
    processHandle.stderr.on('data', data => {
      if (failures.length < 12) {
        failures.push(data.toString('utf8').trim());
      }
    });
    const port = await eventually('Local Chrome debugger port', async () => {
      const data = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8');
      return data.split(/\r?\n/)[0];
    });
    const debuggerAddress = 'http://127.0.0.1:' + port;
    const version = await (await fetch(debuggerAddress + '/json/version')).json();
    const pages = await (await fetch(debuggerAddress + '/json/list')).json();
    cdp = await attach(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
    const measures = await observe(cdp, service.url, samples);
    const history = await workspace.history('public');
    assert.equal(history.current.state, 'available');
    assert.equal((await workspace.board('public')).closed.length, 2);
    console.log(JSON.stringify({
      captured_at: new Date().toISOString(),
      executable,
      browser_version: version.Browser,
      address: service.url,
      ...measures
    }, null, 2));
  } catch (error) {
    if (failures.length) {
      console.error(failures.join('\n'));
    }
    throw error;
  } finally {
    cdp?.close();
    if (processHandle?.exitCode === null) {
      const exited = new Promise(resolve => processHandle.once('exit', resolve));
      processHandle.kill();
      await Promise.race([exited, delay(1500)]);
    }
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
  }
}

await main();
