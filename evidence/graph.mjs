import { sorted } from '../contract/values.mjs';
import { selectedEntries } from '../contract/profile.mjs';
import { gap } from './inventory.mjs';

export function buildGraph(report, files) {
  const edges = new Map();
  const gaps = [];
  for (const file of files.keys()) {
    edges.set(file, []);
  }
  for (const chunk of report.chunks) {
    if (!edges.has(chunk.file)) {
      continue;
    }
    const live = [];
    for (const imported of chunk.imports) {
      if (edges.has(imported)) {
        live.push(imported);
      } else {
        gaps.push(gap('import-unavailable', 'Import is absent: ' + imported, chunk.file));
      }
    }
    edges.set(chunk.file, sorted(live));
  }
  return { edges, gaps };
}

export function pathsFrom(edges, start) {
  const paths = new Map();
  if (!edges.has(start)) {
    return paths;
  }
  const parents = new Map([[start, null]]);
  const queue = [start];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const file = queue[cursor];
    for (const next of edges.get(file) || []) {
      if (!parents.has(next)) {
        parents.set(next, file);
        queue.push(next);
      }
    }
  }
  for (const file of parents.keys()) {
    const chain = [];
    let current = file;
    while (current !== null) {
      chain.push(current);
      current = parents.get(current);
    }
    paths.set(file, chain.reverse());
  }
  return paths;
}

export function entryWitnesses(report, graph, occurrences, catalog, plan) {
  const gaps = [];
  const entries = selectedEntries(plan, catalog);
  const wanted = new Map(entries.active.map(entry => [entry.id, entry]));
  const reported = new Set();
  const byFile = new Map();
  for (const file of graph.edges.keys()) {
    byFile.set(file, []);
  }
  for (const entry of report.entries) {
    reported.add(entry.id);
    const expected = wanted.get(entry.id);
    if (!expected || expected.root !== entry.root) {
      gaps.push(gap('entry-disagrees', 'Unexpected entry root: ' + entry.id, entry.file));
      continue;
    }
    if (!occurrences.some(row => row.file === entry.file && row.module === entry.root)) {
      gaps.push(gap('root-unproved', 'Cannot locate the entry root: ' + entry.id, entry.file));
      continue;
    }
    for (const [file, chain] of pathsFrom(graph.edges, entry.file)) {
      byFile.get(file).push({ entry: entry.id, chain });
    }
  }
  for (const id of wanted.keys()) {
    if (!reported.has(id)) {
      gaps.push(gap('entry-absent', 'Missing active entry: ' + id));
    }
  }
  if (sorted(entries.inactive.map(item => item.id)).join() !== sorted(report.inactive).join()) {
    gaps.push(gap('inactive-disagrees', 'Disabled entry list differs from build plan'));
  }
  return { byFile, gaps };
}

export function checkDependencies(graph, occurrences, catalog) {
  const gaps = [];
  const contents = new Map();
  for (const row of occurrences) {
    if (!contents.has(row.file)) {
      contents.set(row.file, new Set());
    }
    contents.get(row.file).add(row.module);
  }
  for (const row of occurrences) {
    const available = [row.file, ...(graph.edges.get(row.file) || [])];
    const record = catalog.modules.get(row.module);
    for (const id of record.dependencies) {
      if (!available.some(file => contents.get(file)?.has(id))) {
        gaps.push(gap('dependency-unproved', 'Missing direct dependency: ' + id, row.file, row.module));
      }
    }
  }
  return gaps;
}
