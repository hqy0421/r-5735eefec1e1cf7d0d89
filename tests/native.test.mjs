import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Workspace } from '../desk/workspace.mjs';
import { serve } from '../desk/http.mjs';
import { hash } from '../contract/values.mjs';
import { pathsFrom } from '../evidence/graph.mjs';

const source = fileURLToPath(new URL('../demo', import.meta.url));
const scratch = fileURLToPath(new URL('../.local-checks', import.meta.url));

async function fixture(t, copy = false) {
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(path.join(scratch, 'native-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let materials = source;
  if (copy) {
    materials = path.join(root, 'demo');
    await cp(source, materials, { recursive: true });
  }
  return Workspace.open(materials, path.join(root, 'work'));
}

async function reportFor(build) {
  return JSON.parse(await readFile(path.join(build.directory, 'report.json'), 'utf8'));
}

test('builds are deterministic, byte ranges locate UTF-8 material exactly', async t => {
  const desk = await fixture(t);
  const first = await desk.build('catalog');
  const again = await desk.build('catalog');
  assert.deepEqual(first, again);
  const report = await reportFor(first);
  const paper = report.chunks.find(item => item.id === 'paper');
  const bytes = await readFile(path.join(first.directory, 'chunks', paper.file));
  const span = paper.spans[0];
  const sourceBytes = await readFile(path.join(source, 'modules', span.source));
  assert.deepEqual(bytes.subarray(span.start, span.end), sourceBytes);
  assert.equal(hash(bytes), paper.sha256);
  assert.equal(hash(sourceBytes), span.sha256);
  assert.ok(sourceBytes.length > sourceBytes.toString('utf8').length);
});

test('catalog build distinguishes shared items from approved features and excludes a disabled entry', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('catalog');
  const verdict = await desk.review(artifact.plan, artifact.build);
  assert.equal(verdict.gate.decision, 'ready');
  assert.deepEqual(verdict.audit.entries.map(row => row.id), ['book', 'shelf']);
  assert.deepEqual(verdict.audit.rows.filter(row => row.disposition === 'shared').map(row => row.module),
    ['bullet', 'normalize']);
  assert.equal(verdict.features.find(row => row.feature === 'swatches').condition, 'absent');
  assert.equal(verdict.summary.categories.restricted.bytes, 0);
  const file = await desk.file(artifact.plan, artifact.build, 'foundation.mjs');
  assert.deepEqual(file.witnesses.map(w => w.chain), [
    ['paper.mjs', 'foundation.mjs'],
    ['shelf.mjs', 'foundation.mjs']
  ]);
});

test('curated profile exposes a switched-off feature via physical cross-chunk dependencies', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('curated');
  const verdict = await desk.review(artifact.plan, artifact.build);
  assert.equal(verdict.gate.decision, 'blocked');
  assert.deepEqual(verdict.gate.papers.map(paper => paper.action), ['remove-feature']);
  assert.deepEqual(verdict.tickets.map(row => row.subject).sort(), ['specimens', 'swatches']);
  assert.deepEqual(verdict.entries.find(row => row.entry === 'curated').features, ['specimens', 'swatches']);
  assert.equal(verdict.entries.find(row => row.entry === 'book').state, 'clear');
  const result = await desk.assign(artifact.plan, artifact.build, verdict.gate.stamp, 'color');
  assert.equal(result.subject, 'swatches');
  assert.deepEqual(result.files, ['palette.mjs']);
  assert.deepEqual(JSON.parse(await readFile(path.join(desk.output, 'orders', 'public', result.id + '.json'))).entries,
    ['curated']);
  await assert.rejects(desk.issue(artifact.plan, artifact.build, verdict.gate.stamp), { code: 'DENIED' });
});

test('an orphan restricted chunk still prevents delivery', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('leftover');
  const verdict = await desk.review(artifact.plan, artifact.build);
  assert.equal(verdict.audit.files.find(row => row.file === 'palette.mjs').orphan, true);
  assert.equal(verdict.gate.decision, 'blocked');
  assert.ok(verdict.entries.every(row => row.state === 'clear'));
  assert.equal(verdict.tickets[0].subject, 'swatches');
  assert.deepEqual(verdict.tickets[0].entries, []);
});

test('matching factory bytes are authorized differently by channel', async t => {
  const desk = await fixture(t);
  const preview = await desk.build('studio-preview');
  const curated = await desk.build('curated');
  const [left, right] = await Promise.all([
    desk.review(preview.plan, preview.build),
    desk.review(curated.plan, curated.build)
  ]);
  assert.deepEqual(left.gate.files, right.gate.files);
  assert.equal(left.gate.decision, 'ready');
  assert.equal(right.gate.decision, 'blocked');
  await assert.rejects(desk.compare(preview.plan, preview.build, curated.plan, curated.build),
    /same channel/);
});

test('a missing report material becomes a hold, retaining inventory and a build assignment', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('catalog');
  await rm(path.join(artifact.directory, 'report.json'));
  const review = await desk.review(artifact.plan, artifact.build);
  assert.equal(review.audit.files.length, 3);
  assert.equal(review.audit.rows.length, 0);
  assert.equal(review.gate.decision, 'hold');
  assert.equal(review.audit.issues[0].code, 'report-unavailable');
  assert.equal(review.next.team, 'build');
});

test('confirmed restriction and missing proof produce separate operational actions', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('curated');
  await rm(path.join(artifact.directory, 'chunks', 'notes.mjs'));
  const review = await desk.review(artifact.plan, artifact.build);
  assert.equal(review.gate.decision, 'blocked');
  assert.deepEqual(review.gate.papers.map(item => item.action), ['remove-feature', 'collect-evidence']);
  assert.ok(review.audit.issues.some(item => item.code === 'missing-chunk' && item.file === 'notes.mjs'));
  assert.ok(review.audit.issues.some(item => item.kind === 'restricted' && item.feature === 'swatches'));
});

test('extra bytes change review identity, stop signing, and leave no current release', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('catalog');
  const original = await desk.review(artifact.plan, artifact.build);
  await writeFile(path.join(artifact.directory, 'chunks', 'spare.mjs'), 'export const sample = "paper";\n');
  const review = await desk.review(artifact.plan, artifact.build);
  assert.equal(review.gate.decision, 'hold');
  assert.ok(review.audit.issues.some(issue => issue.code === 'unreported-chunk'));
  await assert.rejects(desk.issue(artifact.plan, artifact.build, original.gate.stamp), { code: 'STALE' });
  assert.equal((await desk.history('public')).current, null);
});

test('source edit distinguishes a missing proof from a proved restriction', async t => {
  const desk = await fixture(t, true);
  const artifact = await desk.build('curated');
  const edited = path.join(desk.source, 'modules', 'color-label.js');
  await writeFile(edited, (await readFile(edited, 'utf8')).replace('海蓝', '湖蓝'));
  const review = await desk.review(artifact.plan, artifact.build);
  assert.ok(review.audit.issues.some(issue => issue.code === 'source-changed' && issue.module === 'color-label'));
  assert.ok(!review.audit.issues.some(issue => issue.kind === 'restricted' && issue.feature === 'swatches'));
  assert.equal(review.features.find(row => row.feature === 'swatches').condition, 'unproved');
});

test('issue seals and copies approved bytes without including staged inputs', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('catalog');
  const review = await desk.review(artifact.plan, artifact.build);
  const receipt = await desk.issue(artifact.plan, artifact.build, review.gate.stamp);
  const again = await desk.issue(artifact.plan, artifact.build, review.gate.stamp);
  assert.equal(again.id, receipt.id);
  const directory = path.join(desk.output, 'issued', 'public', receipt.id);
  const footprint = (await readdir(path.join(directory, 'chunks'))).sort();
  assert.deepEqual(footprint, receipt.files.map(row => row.file).sort());
  for (const row of receipt.files) {
    assert.equal(hash(await readFile(path.join(directory, 'chunks', row.file))), row.sha256);
  }
  const releases = await desk.history('public');
  assert.equal(releases.current.state, 'available');
  assert.equal(releases.history.length, 1);
});

test('activating an unverifiable receipt leaves the currently selected delivery intact', async t => {
  const desk = await fixture(t);
  const older = await desk.build('catalog');
  const newer = await desk.build('shelf-only');
  const one = await desk.review(older.plan, older.build);
  const two = await desk.review(newer.plan, newer.build);
  const oldReceipt = await desk.issue(older.plan, older.build, one.gate.stamp);
  const newReceipt = await desk.issue(newer.plan, newer.build, two.gate.stamp);
  await desk.activate('public', oldReceipt.id);
  assert.equal((await desk.history('public')).current.receipt.id, oldReceipt.id);
  await rm(path.join(desk.output, 'issued', 'public', newReceipt.id, 'chunks', 'shelf.mjs'));
  await assert.rejects(desk.activate('public', newReceipt.id), { code: 'DENIED' });
  const history = await desk.history('public');
  assert.equal(history.current.receipt.id, oldReceipt.id);
  assert.equal(history.history.find(item => item.id === newReceipt.id).problems[0].code, 'lost-file');
});

test('follow-up applies close, continue, and open to the persistent channel board', async t => {
  const desk = await fixture(t);
  const older = await desk.build('curated');
  const orphan = await desk.build('leftover');
  const clean = await desk.build('catalog');
  async function transition(from, to, board) {
    const comparison = await desk.compare(from.plan, from.build, to.plan, to.build);
    return {
      beforePlan: from.plan, beforeBuild: from.build, beforeReview: comparison.beforeReview,
      afterPlan: to.plan, afterBuild: to.build, afterReview: comparison.afterReview,
      head: board?.head.id || null
    };
  }
  const first = await transition(older, orphan);
  const next = await desk.handoff(first);
  assert.deepEqual(next.actions[0].counts, { open: 0, continue: 1, close: 1 });
  assert.deepEqual(next.open.map(item => item.feature), ['swatches']);
  assert.equal(next.open[0].firstBuild, older.build);
  await assert.rejects(desk.handoff(first), { code: 'STALE' });
  const finish = await desk.handoff(await transition(orphan, clean, next));
  assert.equal(finish.open.length, 0);
  assert.equal(finish.closed.length, 2);
  assert.deepEqual(await desk.board('public'), finish);
});

test('concurrent hand-offs cannot install two different decisions at the same position', async t => {
  const desk = await fixture(t);
  const from = await desk.build('curated');
  const options = await Promise.all(['leftover', 'catalog'].map(id => desk.build(id)));
  const commands = await Promise.all(options.map(async to => {
    const comparison = await desk.compare(from.plan, from.build, to.plan, to.build);
    return {
      beforePlan: from.plan, beforeBuild: from.build, beforeReview: comparison.beforeReview,
      afterPlan: to.plan, afterBuild: to.build, afterReview: comparison.afterReview,
      head: null
    };
  }));
  const results = await Promise.allSettled(commands.map(command => desk.handoff(command)));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'STALE');
  assert.equal((await desk.board('public')).actions.length, 1);
});

test('reachable paths terminate on a cycle and report shortest witnesses', () => {
  const graph = new Map([
    ['root', ['alt', 'leaf']],
    ['alt', ['root', 'leaf']],
    ['leaf', ['alt']]
  ]);
  assert.deepEqual([...pathsFrom(graph, 'root').values()], [
    ['root'],
    ['root', 'alt'],
    ['root', 'leaf']
  ]);
  assert.equal(pathsFrom(graph, 'absent').size, 0);
});

test('HTTP serves reviewed assets, and held or unknown build material stays offline', async t => {
  const desk = await fixture(t);
  const passed = await desk.build('catalog');
  const held = await desk.build('curated');
  const { server, url } = await serve(desk, 0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /FeatureClosure/);
  const get = (build, file) => fetch(url + ['preview', build.plan, build.build, file].join('/'));
  const allowed = await get(passed, 'paper.mjs');
  assert.equal(allowed.status, 200);
  assert.match(await allowed.text(), /展册/);
  assert.equal((await get(held, 'palette.mjs')).status, 404);
  assert.equal((await get(passed, 'spare.mjs')).status, 404);
});

test('a named factory fragment is delivered and verified independently of its unused source sibling', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('sections-standard');
  const report = await reportFor(artifact);
  const span = report.chunks.find(item => item.id === 'sections').spans[0];
  assert.equal(span.fragment, 'paper-standard');
  assert.ok(span.sourceStart > 0 && span.sourceEnd > span.sourceStart);
  // 成品字节严格等于源码中标记界定的片段区间，而不是整份源码文件。
  const sourceBytes = await readFile(path.join(source, 'modules', span.source));
  const built = await readFile(path.join(artifact.directory, 'chunks', 'sections.mjs'));
  assert.deepEqual(built.subarray(span.start, span.end),
    sourceBytes.subarray(span.sourceStart, span.sourceEnd));
  assert.ok(!built.includes(Buffer.from('内部附页', 'utf8')));
  const verdict = await desk.review(artifact.plan, artifact.build);
  assert.equal(verdict.gate.decision, 'ready');
  const row = verdict.audit.rows.find(item => item.module === 'paper-standard');
  assert.equal(row.fragment, 'paper-standard');
  assert.equal(row.disposition, 'approved');
  // 未交付的内部片段既不出现在成品，也不产生受限事项。
  assert.ok(!verdict.audit.rows.some(item => item.module === 'paper-insert'));
  assert.ok(!verdict.audit.issues.some(item => item.feature === 'insert'));
  assert.equal(verdict.features.find(item => item.feature === 'insert').condition, 'absent');
});

test('an internal fragment physically present in a shared-source delivery routes to its owning team', async t => {
  const desk = await fixture(t);
  const artifact = await desk.build('sections-mixed');
  const built = await readFile(path.join(artifact.directory, 'chunks', 'sections.mjs'));
  assert.ok(built.includes(Buffer.from('内部附页', 'utf8')));
  const verdict = await desk.review(artifact.plan, artifact.build);
  assert.equal(verdict.gate.decision, 'blocked');
  const restricted = verdict.audit.issues.filter(item => item.kind === 'restricted');
  assert.deepEqual(restricted.map(item => [item.feature, item.team, item.module]),
    [['insert', 'studio', 'paper-insert']]);
  // 同源的标准片段仍然获准；只有实际出现的内部片段被开单。
  assert.ok(verdict.audit.rows.some(item => item.module === 'paper-standard'
    && item.disposition === 'approved'));
  const ticket = verdict.tickets.find(item => item.subject === 'insert');
  assert.equal(ticket.team, 'studio');
  assert.deepEqual(ticket.modules, ['paper-insert']);
  await assert.rejects(desk.issue(artifact.plan, artifact.build, verdict.gate.stamp), { code: 'DENIED' });
});

test('a fragment boundary that can no longer be checked holds the build without blaming unused bytes', async t => {
  const desk = await fixture(t, true);
  const artifact = await desk.build('sections-standard');
  const sourceFile = path.join(desk.source, 'modules', 'paper-sections.js');
  await writeFile(sourceFile,
    (await readFile(sourceFile, 'utf8')).replace('// @fragment-start paper-standard\n', ''));
  const verdict = await desk.review(artifact.plan, artifact.build);
  assert.equal(verdict.gate.decision, 'hold');
  // 无法核对的是证据缺口，指向构建取证团队，而不是受限功能。
  assert.ok(verdict.audit.issues.some(item => item.code === 'fragment-end-unmatched'));
  assert.ok(verdict.audit.issues.some(item => item.code === 'fragment-unverified'
    && item.module === 'paper-standard'));
  assert.ok(!verdict.audit.issues.some(item => item.kind === 'restricted'));
  assert.equal(verdict.features.find(item => item.feature === 'insert').condition, 'unproved');
  assert.equal(verdict.next.team, 'build');
});

test('a catalog cannot mix named fragment modules with whole-file modules in one source', async t => {
  const desk = await fixture(t, true);
  const catalogPath = path.join(desk.source, 'catalog.json');
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8'));
  catalog.modules.find(item => item.id === 'paper-insert').fragment = null;
  await writeFile(catalogPath, JSON.stringify(catalog, null, 2));
  await assert.rejects(Workspace.open(desk.source, desk.output), /fragment modules with whole-file/);
});

test('a fragment source interval that disagrees with the delivered span becomes an evidence hold', async t => {
  const desk = await fixture(t, true);
  const artifact = await desk.build('sections-standard');
  const reportPath = path.join(artifact.directory, 'report.json');
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  const span = report.chunks.find(item => item.id === 'sections').spans[0];
  span.sourceEnd += 1;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  const verdict = await desk.review(artifact.plan, artifact.build);
  assert.equal(verdict.gate.decision, 'hold');
  assert.ok(verdict.audit.issues.some(item => item.code === 'report-unavailable'
    && /source interval/.test(item.message)));
  assert.ok(!verdict.audit.issues.some(item => item.kind === 'restricted'));
});
