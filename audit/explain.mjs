import { sorted } from '../contract/values.mjs';

export function summarizeAudit(audit) {
  const categories = {
    approved: { modules: 0, bytes: 0 },
    shared: { modules: 0, bytes: 0 },
    restricted: { modules: 0, bytes: 0 }
  };
  const distinct = new Set();
  for (const row of audit.rows) {
    const category = categories[row.disposition];
    category.modules += 1;
    category.bytes += row.size;
    distinct.add(row.module);
  }
  const totalBytes = audit.files.reduce((sum, row) => sum + row.size, 0);
  const attributed = Object.values(categories).reduce((sum, item) => sum + item.bytes, 0);
  return {
    chunks: audit.files.length,
    orphanChunks: audit.files.filter(row => row.orphan).length,
    sourceModules: distinct.size,
    occurrences: audit.rows.length,
    totalBytes,
    attributed,
    framingAndUnproved: totalBytes - attributed,
    evidenceGaps: audit.issues.filter(issue => issue.kind === 'evidence').length,
    categories
  };
}

export function entryImpact(audit) {
  const global = audit.issues.filter(issue => !issue.file);
  return audit.entries.map(entry => {
    const files = audit.files.filter(file => file.witnesses.some(w => w.entry === entry.id));
    const names = new Set(files.map(file => file.file));
    const issues = audit.issues.filter(issue => names.has(issue.file));
    const blocking = [...global, ...issues];
    const restricted = blocking.filter(issue => issue.kind === 'restricted');
    const unknown = blocking.filter(issue => issue.kind === 'evidence');
    let state = 'clear';
    if (restricted.length) {
      state = 'remove';
    } else if (unknown.length || !names.has(entry.file)) {
      state = 'investigate';
    }
    return {
      entry: entry.id,
      root: entry.root,
      state,
      files: sorted(names),
      features: sorted(new Set(restricted.map(issue => issue.feature))),
      issues: blocking.map(issue => issue.id),
      bytes: files.reduce((sum, file) => sum + file.size, 0)
    };
  });
}

export function explainFile(audit, name, catalog) {
  const file = audit.files.find(item => item.file === name);
  if (!file) {
    return null;
  }
  const occurrences = audit.rows.filter(row => row.file === name);
  const issues = audit.issues.filter(issue => issue.file === name);
  const importers = audit.files.filter(row => row.imports.includes(name));
  const modules = occurrences.map(row => {
    const source = catalog.modules.get(row.module);
    const parents = audit.rows.filter(other =>
      catalog.modules.get(other.module).dependencies.includes(row.module)
    );
    return {
      id: row.module,
      source: source.source,
      fragment: row.fragment || null,
      kind: row.disposition,
      owner: row.team,
      range: [row.start, row.end],
      sha256: row.sha256,
      dependencies: source.dependencies,
      declaredBy: sorted(new Set(parents.map(parent => parent.module)))
    };
  });
  return {
    ...file,
    importers: importers.map(row => row.file),
    modules,
    issues,
    provedBytes: occurrences.reduce((sum, row) => sum + row.size, 0)
  };
}

export function featureCoverage(audit, catalog) {
  return [...catalog.features.values()].map(feature => {
    const rows = audit.rows.filter(row => row.feature === feature.id);
    const bytes = rows.reduce((sum, row) => sum + row.size, 0);
    let condition = 'absent';
    if (rows.length) {
      condition = audit.approved.includes(feature.id) ? 'delivered' : 'restricted';
    } else if (audit.issues.some(issue => issue.kind === 'evidence')) {
      condition = 'unproved';
    }
    return {
      feature: feature.id,
      name: feature.name,
      approved: audit.approved.includes(feature.id),
      condition,
      files: sorted(new Set(rows.map(row => row.file))),
      modules: sorted(new Set(rows.map(row => row.module))),
      bytes
    };
  });
}
