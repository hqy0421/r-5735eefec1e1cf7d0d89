import { hash, sorted } from '../contract/values.mjs';

function classifyOccurrence(row, catalog, approved, witnesses) {
  const module = catalog.modules.get(row.module);
  const feature = module.feature && catalog.features.get(module.feature);
  let disposition;
  let explanation;
  if (module.kind === 'shared') {
    disposition = 'shared';
    explanation = 'Catalogued shared production dependency';
  } else if (approved.has(feature.id)) {
    disposition = 'approved';
    explanation = 'Feature is approved for this channel';
  } else {
    disposition = 'restricted';
    explanation = 'Physical delivery includes an unapproved feature';
  }
  return {
    ...row,
    disposition,
    feature: feature?.id || null,
    team: module.team,
    name: module.name,
    explanation,
    witnesses: witnesses.get(row.file) || []
  };
}

function issueKey(parts) {
  return hash(JSON.stringify(parts)).slice(0, 24);
}

function restrictedIssue(row) {
  return {
    id: issueKey(['restricted', row.file, row.module]),
    kind: 'restricted',
    code: 'feature-in-delivery',
    message: row.explanation,
    file: row.file,
    module: row.module,
    feature: row.feature,
    team: row.team,
    bytes: row.size,
    witnesses: row.witnesses
  };
}

function evidenceIssue(gap, witnesses) {
  return {
    id: issueKey(['evidence', gap.code, gap.file, gap.module, gap.message]),
    kind: 'evidence',
    code: gap.code,
    message: gap.message,
    file: gap.file,
    module: gap.module,
    feature: null,
    team: 'build',
    bytes: null,
    witnesses: witnesses.get(gap.file) || []
  };
}

export function classifyEvidence(evidence, catalog, channel) {
  const approved = new Set(channel.approved);
  const rows = evidence.occurrences.map(row =>
    classifyOccurrence(row, catalog, approved, evidence.witnesses)
  );
  const issues = new Map();
  for (const row of rows) {
    if (row.disposition === 'restricted') {
      const issue = restrictedIssue(row);
      issues.set(issue.id, issue);
    }
  }
  for (const gap of evidence.gaps) {
    const issue = evidenceIssue(gap, evidence.witnesses);
    issues.set(issue.id, issue);
  }
  const files = sorted(evidence.files.keys()).map(file => {
    const actual = evidence.files.get(file);
    const witnesses = evidence.witnesses.get(file) || [];
    return {
      file,
      size: actual.size,
      sha256: actual.sha256,
      imports: evidence.edges.get(file) || [],
      witnesses,
      orphan: witnesses.length === 0
    };
  });
  return {
    build: evidence.report?.build || null,
    entries: evidence.report?.entries || [],
    channel: channel.id,
    approved: sorted(approved),
    files,
    rows,
    issues: [...issues.values()]
  };
}
