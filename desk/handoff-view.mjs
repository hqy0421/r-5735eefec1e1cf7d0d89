import { badge, element, grid, line, list, shortId, target } from './actions.mjs';

function renderBoard(value) {
  const container = target('handoff-board');
  const position = value.head ? value.head.plan + ' / ' + shortId(value.head.after) : '尚未交接';
  container.replaceChildren(line('整改登记簿', position));
  if (value.open.length) {
    const open = value.open.map(item => [
      item.team,
      item.kind === 'restricted' ? badge('remove') : badge('investigate'),
      item.file,
      item.module,
      list(item.witnesses.map(witness => witness.entry)),
      shortId(item.firstBuild)
    ]);
    container.append(grid('仍在办理', ['团队', '状态', '构建包', '模块', '入口', '起始批次'], open));
  }
  if (value.closed.length) {
    const closed = value.closed.map(item => [
      item.team, item.file, item.module, shortId(item.closedAt)
    ]);
    container.append(grid('已办结事项', ['团队', '构建包', '模块', '办结批次'], closed));
  }
  if (value.actions.length) {
    const history = value.actions.slice().reverse().map(item => [
      shortId(item.id),
      item.beforePlan + ' / ' + shortId(item.before),
      item.afterPlan + ' / ' + shortId(item.after),
      String(item.counts.open),
      String(item.counts.continue),
      String(item.counts.close)
    ]);
    container.append(grid('交接记录', ['记录', '从', '到', '立单', '续办', '结单'], history));
  }
}

export function handoffControls(query, request, run, matches) {
  let comparison;
  const button = target('record-handoff');

  function clear() {
    comparison = null;
    button.hidden = true;
    target('handoff-board').replaceChildren();
  }

  async function preview(fields, batch, data) {
    clear();
    const board = await query('/api/board', { channel: data.channel });
    if (!matches(batch)) {
      return;
    }
    renderBoard(board);
    comparison = {
      batch,
      fields,
      head: board.head?.id || null,
      beforeReview: data.beforeReview,
      afterReview: data.afterReview
    };
    const sameSource = !board.head ||
      (board.head.after === fields.beforeBuild && board.head.plan === fields.beforePlan);
    button.hidden = !sameSource || fields.beforeBuild === fields.afterBuild;
    if (!sameSource) {
      target('handoff-board').append(element('p', '请从登记簿当前批次继续交接。', 'quiet'));
    }
  }

  async function record() {
    const selection = comparison;
    if (!selection || !matches(selection.batch) ||
        target('older-plan').value !== selection.fields.beforePlan ||
        target('older-build').value !== selection.fields.beforeBuild) {
      throw new Error('请重新核对要交接的两个批次');
    }
    button.disabled = true;
    try {
      const value = await request('/api/handoff', {
        ...selection.fields,
        head: selection.head,
        beforeReview: selection.beforeReview,
        afterReview: selection.afterReview
      });
      if (comparison === selection && matches(selection.batch)) {
        renderBoard(value);
        button.hidden = true;
      }
      return '已登记整改交接';
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener('click', () => run(record));
  for (const id of ['plan', 'build', 'older-plan', 'older-build']) {
    target(id).addEventListener('change', clear);
  }
  return { clear, preview };
}
