import { ContractError, sorted } from '../contract/values.mjs';
import { selectedEntries } from '../contract/profile.mjs';

function collectModules(roots, catalog) {
  const wanted = new Set();
  const pending = [...roots];
  while (pending.length) {
    const id = pending.pop();
    if (wanted.has(id)) {
      continue;
    }
    wanted.add(id);
    const record = catalog.modules.get(id);
    for (const next of record.dependencies) {
      pending.push(next);
    }
  }
  return wanted;
}

function makeGroups(wanted, catalog) {
  const groups = new Map();
  for (const id of sorted(wanted)) {
    const record = catalog.modules.get(id);
    let group = groups.get(record.chunk);
    if (!group) {
      group = {
        id: record.chunk,
        file: record.chunk + '.mjs',
        modules: [],
        imports: new Set()
      };
      groups.set(group.id, group);
    }
    group.modules.push(record);
    for (const dependency of record.dependencies) {
      const other = catalog.modules.get(dependency);
      if (other.chunk !== record.chunk) {
        group.imports.add(other.chunk);
      }
    }
  }
  return groups;
}

export function linkPlan(plan, catalog) {
  const entries = selectedEntries(plan, catalog);
  const roots = entries.active.map(entry => entry.root);
  const included = collectModules([...roots, ...plan.bundled], catalog);
  const groups = makeGroups(included, catalog);
  const linkedEntries = entries.active.map(entry => {
    const record = catalog.modules.get(entry.root);
    return {
      id: entry.id,
      root: entry.root,
      file: groups.get(record.chunk).file
    };
  });
  const chunks = sorted(groups.keys()).map(id => {
    const group = groups.get(id);
    return {
      id: group.id,
      file: group.file,
      modules: group.modules,
      imports: sorted(group.imports).map(next => groups.get(next).file)
    };
  });
  return {
    entries: linkedEntries,
    inactive: entries.inactive.map(entry => entry.id),
    chunks
  };
}

export function validateFactory(bytes, record) {
  const source = bytes.toString('utf8').trim();
  if (!source.startsWith('function ') || !source.endsWith('}')) {
    throw new ContractError(record.source, 'expected a function expression');
  }
  if (source.includes('\u0000')) {
    throw new ContractError(record.source, 'unexpected binary content');
  }
}
