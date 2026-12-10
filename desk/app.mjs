import {
  batchSelection, fillSelect, query, request, setStatus, shortId, target
} from './actions.mjs';
import { attachOperations } from './operations.mjs';
import { clearReview, showPlan, showReview } from './views.mjs';

let workspace;
let active = null;
let serial = 0;
let alternateSerial = 0;
let activity = 0;

function matches(batch) {
  const current = batchSelection();
  return current.plan === batch.plan && current.build === batch.build && active === batch;
}

function requireReview() {
  if (!active || !matches(active)) {
    throw new Error('请先审计当前批次');
  }
  return active;
}

async function run(operation) {
  const identity = ++activity;
  setStatus('处理中…');
  try {
    const note = await operation();
    if (identity === activity) {
      setStatus(note || '工作区就绪');
    }
  } catch (error) {
    if (identity === activity) {
      setStatus(error.message, true);
    }
  }
}

const operations = attachOperations({ matches, requireReview }, run);

function buildChoices(builds) {
  return builds.map(row => ({
    id: row.id,
    name: shortId(row.id) + ' · ' + new Date(row.builtAt).toLocaleString('zh-CN')
  }));
}

async function review() {
  const batch = batchSelection();
  const requestId = ++serial;
  active = null;
  clearReview();
  operations.clearHandoff();
  if (!batch.build) {
    return '请选择已产出的批次，或先构建';
  }
  const report = await query('/api/review', batch);
  if (requestId !== serial) {
    return;
  }
  active = { ...batch, report };
  const context = active;
  showReview(report, name => run(() => operations.file(name, context)));
  return '已审计 ' + shortId(batch.build);
}

async function loadBatches(preferred) {
  const plan = target('plan').value;
  const requestId = ++serial;
  active = null;
  clearReview();
  operations.clearHandoff();
  showPlan(workspace.plans.find(row => row.id === plan));
  const builds = await query('/api/builds', { plan });
  if (requestId !== serial) {
    return;
  }
  const control = target('build');
  fillSelect(control, buildChoices(builds), '选择批次');
  if (preferred && builds.some(row => row.id === preferred)) {
    control.value = preferred;
  } else if (builds.length && !control.value) {
    control.value = builds[0].id;
  }
  return review();
}

async function loadOlderBatches() {
  const plan = target('older-plan').value;
  const requestId = ++alternateSerial;
  const builds = await query('/api/builds', { plan });
  if (requestId === alternateSerial) {
    fillSelect(target('older-build'), buildChoices(builds), '选择批次');
  }
}

async function initialize() {
  workspace = await request('/api/workspace');
  fillSelect(target('plan'), workspace.plans);
  fillSelect(target('older-plan'), workspace.plans);
  fillSelect(target('channel'), workspace.channels);
  fillSelect(target('team'), workspace.teams, '所有团队');
  target('plan').addEventListener('change', () => run(() => loadBatches()));
  target('build').addEventListener('change', () => run(review));
  target('older-plan').addEventListener('change', () => run(loadOlderBatches));
  target('batch-form').addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const plan = target('plan').value;
      const result = await request('/api/build', { plan });
      await loadOlderBatches();
      if (target('plan').value === plan) {
        return loadBatches(result.build);
      }
    });
  });
  const [note] = await Promise.all([loadBatches(), loadOlderBatches(), operations.history()]);
  return note;
}

run(initialize);
