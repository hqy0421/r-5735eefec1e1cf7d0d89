import { hash } from '../contract/values.mjs';

function evidenceStamp(audit) {
  const inventory = audit.files.map(file => [file.file, file.size, file.sha256]);
  const issues = audit.issues.map(issue => issue.id).sort();
  const observed = audit.rows.map(row => [
    row.file, row.module, row.start, row.end, row.sha256, row.disposition
  ]);
  return hash(JSON.stringify({
    build: audit.build,
    channel: audit.channel,
    approved: audit.approved,
    inventory,
    issues,
    observed
  }));
}

export function evaluateGate(audit) {
  const restricted = [];
  const evidence = [];
  for (const issue of audit.issues) {
    if (issue.kind === 'restricted') {
      restricted.push(issue.id);
    } else {
      evidence.push(issue.id);
    }
  }
  const papers = [];
  if (restricted.length) {
    papers.push({
      action: 'remove-feature',
      count: restricted.length,
      issueIds: restricted
    });
  }
  if (evidence.length) {
    papers.push({
      action: 'collect-evidence',
      count: evidence.length,
      issueIds: evidence
    });
  }
  let decision = 'ready';
  if (restricted.length) {
    decision = 'blocked';
  } else if (evidence.length || !audit.build || !audit.files.length) {
    decision = 'hold';
  }
  const inventory = audit.files.map(file => ({
    file: file.file,
    sha256: file.sha256,
    size: file.size
  }));
  return {
    decision,
    canIssue: decision === 'ready',
    stamp: evidenceStamp(audit),
    channel: audit.channel,
    build: audit.build,
    files: inventory,
    papers
  };
}

export function assertIssuable(gate, requestedStamp) {
  if (gate.stamp !== requestedStamp) {
    const error = new Error('Evidence has changed since review');
    error.code = 'STALE';
    throw error;
  }
  if (!gate.canIssue) {
    const error = new Error('Channel decision: ' + gate.decision);
    error.code = 'DENIED';
    throw error;
  }
}
