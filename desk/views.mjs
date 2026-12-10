import {
  badge, bytes, element, fillSelect, grid, line, list, shortId, stateName, target
} from './actions.mjs';

function metric(name, value) {
  const block = element('div', null, 'metric');
  block.append(element('span', value, 'value'), element('span', name, 'name'));
  return block;
}

function smallButton(label, click) {
  const button = element('button', label, 'link');
  button.type = 'button';
  button.addEventListener('click', click);
  return button;
}

function witnesses(paths) {
  const node = element('ul', null, 'path-list');
  for (const item of paths) {
    node.append(element('li', item.entry + ' → ' + item.chain.join(' → ')));
  }
  return node;
}

export function showPlan(plan) {
  target('profile').replaceChildren(
    line('渠道', plan.channel, 'profile-line'),
    line('构建开关', list(plan.switches), 'profile-line'),
    line('渠道批准', list(plan.approved), 'profile-line'),
    line('启用 / 关闭入口', list(plan.active) + ' / ' + list(plan.inactive), 'profile-line')
  );
}

export function clearReview() {
  for (const id of ['summary', 'entries', 'features', 'files', 'file-detail', 'tickets',
    'order', 'preview-output', 'comparison']) {
    target(id).replaceChildren();
  }
  for (const id of ['release-actions', 'scope', 'routing', 'runtime']) {
    target(id).hidden = true;
  }
  delete target('summary').dataset.decision;
  delete target('preview-output').dataset.complete;
}

export function showReview(result, inspect) {
  const { audit, gate, entries, features, summary, tickets } = result;
  target('summary').replaceChildren(
    metric('发布门禁', stateName(gate.decision)),
    metric('交付范围', summary.chunks + ' 包 · ' + bytes(summary.totalBytes)),
    metric('受限模块出现', summary.categories.restricted.modules),
    metric('合法共享出现', summary.categories.shared.modules),
    metric('待补证事项', summary.evidenceGaps)
  );
  target('summary').dataset.decision = gate.decision;
  target('release-actions').hidden = false;
  target('issue').disabled = !gate.canIssue;
  target('assign').disabled = !tickets.length;
  target('scope').hidden = false;
  target('routing').hidden = false;
  target('entries').replaceChildren(entries.length ? grid('入口影响', ['入口', '状态', '可达包', '受限功能'],
    entries.map(row => [row.entry, badge(row.state), list(row.files), list(row.features)])
  ) : element('p', '入口证据尚不可读。', 'quiet'));
  target('features').replaceChildren(grid('功能交付', ['功能', '渠道批准', '实际状态', '核验字节'],
    features.map(row => [row.name, row.approved ? '已批准' : '未批准', badge(row.condition), bytes(row.bytes)])
  ));
  target('files').replaceChildren(audit.files.length ? grid('磁盘盘点', ['构建包', '大小', '证明入口'],
    audit.files.map(row => [
      smallButton(row.file, () => inspect(row.file)),
      bytes(row.size),
      row.orphan ? '无入口见证' : list(row.witnesses.map(item => item.entry))
    ])
  ) : element('p', '构建目录中没有可读包。', 'quiet'));
  target('tickets').replaceChildren(tickets.length ? grid('待处理事项', ['团队', '动作', '对象', '证明入口', '构建包'],
    tickets.map(row => [
      row.teamName, stateName(row.action), row.subject, list(row.entries), list(row.files)
    ])
  ) : element('p', '当前没有待处理事项。', 'quiet'));
  target('runtime').hidden = !gate.canIssue || !audit.entries.length;
  fillSelect(target('preview-entry'), audit.entries.map(row => ({ id: row.id, name: row.id })));
}

export function showFile(details) {
  const node = target('file-detail');
  const children = [
    element('h3', details.file),
    line('证明覆盖', bytes(details.provedBytes) + ' / ' + bytes(details.size)),
    line('依赖包', list(details.imports)),
    line('被引用于', list(details.importers))
  ];
  if (details.witnesses.length) {
    children.push(witnesses(details.witnesses));
  }
  if (details.modules.length) {
    children.push(grid('已核验模块', ['源码', '具名片段', '归属', '字节区间', '依赖'],
      details.modules.map(row => [
        row.source, row.fragment || '整文件', badge(row.kind), row.range.join('–'), list(row.dependencies)
      ])));
  }
  if (details.issues.length) {
    const items = details.issues.map(row => element('li', row.message));
    const issues = element('ul', null, 'path-list');
    issues.append(...items);
    children.push(issues);
  }
  node.replaceChildren(...children);
  node.focus();
}

export function showComparison(result) {
  const node = target('comparison');
  const { counts, followup, occurrences } = result;
  node.replaceChildren(
    line('整改动作', '立单 ' + counts.open + ' · 续办 ' + counts.continue + ' · 结单 ' + counts.close)
  );
  if (followup.length) {
    node.append(grid('事项交接', ['动作', '团队', '构建包', '模块', '原因'],
      followup.map(row => [stateName(row.action), row.team, row.file, row.module, row.code])));
  }
  if (occurrences.length) {
    node.append(grid('已核验模块变化', ['构建包', '模块', '变化', '字节差'],
      occurrences.map(row => [row.file, row.module, row.change, String(row.byteDelta)])));
  }
}

export function showHistory(data, activate) {
  const node = target('history-result');
  const current = data.current;
  const text = current?.receipt ? shortId(current.receipt.id) + ' · ' + stateName(current.state) :
    current ? stateName(current.state) : '尚无当前交付';
  node.replaceChildren(line('当前指向', text));
  if (current?.problems.length) {
    const problems = element('ul', null, 'path-list');
    problems.append(...current.problems.map(row => element('li', row.message)));
    node.append(problems);
  }
  if (!data.history.length) {
    node.append(element('p', '此渠道尚无签发记录。', 'quiet'));
    return;
  }
  node.append(grid('已签发收据', ['收据', '批次', '文件', '复核', '操作'],
    data.history.map(row => [
      shortId(row.id), shortId(row.receipt?.build), row.receipt?.files.length ?? '—', badge(row.state),
      row.state === 'available' && row.id !== current?.receipt?.id ?
        smallButton('设为当前交付', () => activate(row.id)) : '—'
    ])
  ));
}

export function showAssignment(result) {
  const node = target('order');
  if (result.action === 'idle') {
    node.replaceChildren(element('p', '该团队当前没有待处理事项。'));
    return;
  }
  node.replaceChildren(
    line('首办单', shortId(result.id) + ' · ' + stateName(result.action)),
    line('工作对象', result.team + ' / ' + result.subject),
    line('交付包', list(result.files))
  );
}
