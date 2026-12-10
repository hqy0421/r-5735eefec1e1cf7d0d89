import {
  bytes, element, line, query, request, shortId, target
} from './actions.mjs';
import { handoffControls } from './handoff-view.mjs';
import { runEntry } from './preview.mjs';
import { showAssignment, showComparison, showFile, showHistory } from './views.mjs';

export function attachOperations(state, run) {
  let detailRequest = 0;
  let historyRequest = 0;
  let previewRequest = 0;
  const handoff = handoffControls(query, request, run, state.matches);

  async function file(name, batch) {
    const serial = ++detailRequest;
    const data = await query('/api/file', { ...batch, file: name });
    if (serial === detailRequest && state.matches(batch)) {
      showFile(data);
    }
  }

  async function history() {
    const channel = target('channel').value;
    if (!channel) {
      return;
    }
    const serial = ++historyRequest;
    const data = await query('/api/history', { channel });
    if (serial !== historyRequest || target('channel').value !== channel) {
      return;
    }
    showHistory(data, receipt => run(async () => {
      if (target('channel').value !== channel) {
        return;
      }
      await request('/api/activate', { channel, receipt });
      await history();
      return '已更新当前交付';
    }));
  }

  async function issue() {
    const batch = state.requireReview();
    const receipt = await request('/api/issue', {
      plan: batch.plan, build: batch.build, stamp: batch.report.gate.stamp
    });
    target('channel').value = receipt.channel;
    await history();
    return '已签发 ' + shortId(receipt.id);
  }

  async function assign() {
    const batch = state.requireReview();
    const result = await request('/api/assign', {
      plan: batch.plan, build: batch.build, stamp: batch.report.gate.stamp,
      team: target('team').value
    });
    if (state.matches(batch)) {
      showAssignment(result);
    }
    return '首办单已核对';
  }

  async function compare() {
    const batch = state.requireReview();
    const beforeBuild = target('older-build').value;
    if (!beforeBuild) {
      throw new Error('请选择已有的前一批次');
    }
    const fields = {
      beforePlan: target('older-plan').value, beforeBuild,
      afterPlan: batch.plan, afterBuild: batch.build
    };
    const result = await query('/api/compare', fields);
    if (state.matches(batch)) {
      showComparison(result);
      await handoff.preview(fields, batch, result);
    }
    return '比较已完成';
  }

  async function preview() {
    const serial = ++previewRequest;
    const batch = state.requireReview();
    const id = target('preview-entry').value;
    const result = await runEntry(batch.report, batch, id, target('preview-input').value);
    if (serial !== previewRequest || !state.matches(batch)) {
      return;
    }
    const node = target('preview-output');
    const trace = performance.getEntriesByType('resource').filter(item =>
      result.files.some(file => item.name.endsWith('/' + batch.build + '/' + file))
    );
    const measuredBytes = trace.reduce((sum, entry) => sum + entry.decodedBodySize, 0);
    node.replaceChildren(
      line('实际结果', result.result),
      line('已载入模块', String(result.factories)),
      line('浏览器资源', trace.length + ' 个 · ' + bytes(measuredBytes)),
      line('调用耗时', result.duration.toFixed(2) + ' ms')
    );
    node.dataset.complete = 'true';
    return '样例运行完成';
  }

  target('issue').addEventListener('click', () => run(issue));
  target('assign').addEventListener('click', () => run(assign));
  target('reload-history').addEventListener('click', () => run(history));
  target('channel').addEventListener('change', () => run(history));
  target('compare-form').addEventListener('submit', event => {
    event.preventDefault();
    run(compare);
  });
  target('preview-form').addEventListener('submit', event => {
    event.preventDefault();
    delete target('preview-output').dataset.complete;
    target('preview-output').replaceChildren(element('p', '正在载入成品包…'));
    run(preview);
  });
  return { file, history, clearHandoff: handoff.clear };
}
