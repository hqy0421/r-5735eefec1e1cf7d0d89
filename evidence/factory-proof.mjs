import { sorted } from '../contract/values.mjs';
import { gap } from './inventory.mjs';

function duplicateFactories(files, occurrences, witnesses) {
  const byEntry = new Map();
  for (const row of occurrences) {
    for (const witness of witnesses.get(row.file) || []) {
      if (!byEntry.has(witness.entry)) {
        byEntry.set(witness.entry, new Map());
      }
      const known = byEntry.get(witness.entry);
      if (!known.has(row.module)) {
        known.set(row.module, new Set());
      }
      known.get(row.module).add(row.file);
    }
  }
  const gaps = [];
  for (const [entry, modules] of byEntry) {
    for (const [module, matches] of modules) {
      if (matches.size > 1) {
        const names = sorted(matches);
        const root = files.get(entry);
        gaps.push(gap('ambiguous-factory',
          entry + ' reaches more than one definition: ' + names.join(', '), root, module));
      }
    }
  }
  return gaps;
}

function dependencyCycles(catalog, included) {
  const stack = [];
  const visiting = new Set();
  const done = new Set();
  const cycles = new Map();
  function walk(id) {
    if (visiting.has(id)) {
      const group = stack.slice(stack.indexOf(id));
      const pivot = group.indexOf(sorted(group)[0]);
      const normalized = [...group.slice(pivot), ...group.slice(0, pivot)];
      cycles.set(normalized.join(','), normalized);
      return;
    }
    if (done.has(id)) {
      return;
    }
    stack.push(id);
    visiting.add(id);
    for (const next of catalog.modules.get(id).dependencies) {
      if (included.has(next)) {
        walk(next);
      }
    }
    stack.pop();
    visiting.delete(id);
    done.add(id);
  }
  for (const id of sorted(included)) {
    walk(id);
  }
  return [...cycles.values()];
}

export function proveExecutableEntries(report, occurrences, witnesses, catalog) {
  const byEntry = new Map(report.entries.map(entry => [entry.id, entry]));
  const entryFiles = new Map(report.entries.map(entry => [entry.id, entry.file]));
  const gaps = duplicateFactories(entryFiles, occurrences, witnesses);
  const byModule = new Map();
  for (const row of occurrences) {
    if (!byModule.has(row.module)) {
      byModule.set(row.module, []);
    }
    byModule.get(row.module).push(row);
  }
  for (const [id, entry] of byEntry) {
    const included = new Set();
    for (const [module, rows] of byModule) {
      const reaches = rows.some(row => (witnesses.get(row.file) || []).some(w => w.entry === id));
      if (reaches) {
        included.add(module);
      }
    }
    if (!included.has(entry.root)) {
      continue;
    }
    const used = new Set();
    const outstanding = [entry.root];
    while (outstanding.length) {
      const next = outstanding.pop();
      if (!used.has(next) && included.has(next)) {
        used.add(next);
        outstanding.push(...catalog.modules.get(next).dependencies);
      }
    }
    for (const cycle of dependencyCycles(catalog, used)) {
      gaps.push(gap('cyclic-factories',
        id + ' has a factory cycle: ' + [...cycle, cycle[0]].join(' → '), entry.file, cycle[0]));
    }
  }
  return gaps;
}
