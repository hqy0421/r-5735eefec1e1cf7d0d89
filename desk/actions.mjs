export function element(tag, content, className) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (content !== undefined && content !== null) {
    node.textContent = content;
  }
  return node;
}

export function target(id) {
  return document.getElementById(id);
}

export async function request(path, payload) {
  const options = payload === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  };
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || '本地操作失败');
    error.code = data.code;
    throw error;
  }
  return data;
}

export function query(path, fields) {
  return request(path + '?' + new URLSearchParams(fields));
}

export function fillSelect(node, items, placeholder) {
  const former = node.value;
  const choices = [];
  if (placeholder) {
    const option = element('option', placeholder);
    option.value = '';
    choices.push(option);
  }
  for (const item of items) {
    const option = element('option', item.name);
    option.value = item.id;
    choices.push(option);
  }
  node.replaceChildren(...choices);
  if (items.some(item => item.id === former)) {
    node.value = former;
  }
}

export function batchSelection() {
  return {
    plan: target('plan').value,
    build: target('build').value
  };
}

export function setStatus(text, error = false) {
  const status = target('status');
  status.textContent = text;
  status.dataset.error = String(error);
}

export function shortId(value) {
  return value?.slice(0, 12) || '—';
}

export function list(values) {
  return values.length ? values.join('、') : '—';
}

export function bytes(value) {
  return new Intl.NumberFormat('zh-CN').format(value) + ' B';
}

const names = {
  approved: '获准功能',
  shared: '合法共享',
  restricted: '受限',
  absent: '未交付',
  unproved: '待取证',
  delivered: '已交付',
  ready: '可签发',
  clear: '可用',
  available: '可用',
  hold: '待补证',
  blocked: '阻止签发',
  remove: '需移除',
  investigate: '待核查',
  'remove-feature': '移除受限功能',
  'collect-evidence': '补充构建证据',
  open: '立单',
  close: '结单',
  continue: '续办',
  new: '新增',
  changed: '有变化',
  removed: '移除',
  unchanged: '一致'
};

export function stateName(value) {
  return names[value] || value;
}

export function badge(kind) {
  const node = element('span', stateName(kind), 'badge');
  node.dataset.kind = kind;
  return node;
}

export function grid(caption, headings, rows) {
  const box = element('div', null, 'table-scroll');
  const heading = element('h3', caption);
  const table = element('table');
  table.setAttribute('aria-label', caption);
  const header = element('tr');
  for (const title of headings) {
    const cell = element('th', title);
    cell.scope = 'col';
    header.append(cell);
  }
  const thead = element('thead');
  thead.append(header);
  const tbody = element('tbody');
  for (const data of rows) {
    const row = element('tr');
    for (const value of data) {
      const cell = element('td');
      if (value instanceof Node) {
        cell.append(value);
      } else {
        cell.textContent = value ?? '—';
      }
      row.append(cell);
    }
    tbody.append(row);
  }
  table.append(thead, tbody);
  box.append(heading, table);
  return box;
}

export function line(label, value, className = '') {
  const node = element('p', null, className);
  node.append(element('strong', label + ' '), document.createTextNode(value));
  return node;
}
