function chunkUrl(context, file) {
  return '/preview/' + context.plan + '/' + context.build + '/' + file;
}

async function loadFactories(context, files) {
  const factories = new Map();
  for (const file of files) {
    const module = await import(chunkUrl(context, file));
    for (const [id, factory] of Object.entries(module.factories)) {
      if (factories.has(id)) {
        throw new Error('多个可达包声明了同一模块 ' + id);
      }
      factories.set(id, factory);
    }
  }
  return factories;
}

function makeResolver(factories) {
  const resolving = new Set();
  const cache = new Map();
  function resolve(id) {
    if (resolving.has(id)) {
      throw new Error('样例模块存在循环求值 ' + id);
    }
    if (cache.has(id)) {
      return cache.get(id);
    }
    if (!factories.has(id)) {
      throw new Error('未在可达成品包中找到 ' + id);
    }
    resolving.add(id);
    try {
      const operation = factories.get(id)(resolve);
      if (typeof operation !== 'function') {
        throw new Error('模块没有返回可用操作 ' + id);
      }
      cache.set(id, operation);
      return operation;
    } finally {
      resolving.delete(id);
    }
  }
  return resolve;
}

export async function runEntry(report, context, entryId, input) {
  const entry = report.audit.entries.find(row => row.id === entryId);
  const impact = report.entries.find(row => row.entry === entryId);
  if (!report.gate.canIssue || !entry || impact?.state !== 'clear') {
    throw new Error('入口尚未通过交付审核');
  }
  const started = performance.now();
  const factories = await loadFactories(context, impact.files);
  const resolve = makeResolver(factories);
  const operation = resolve(entry.root);
  const result = operation(input);
  const duration = performance.now() - started;
  return { result, duration, files: impact.files, factories: factories.size };
}
