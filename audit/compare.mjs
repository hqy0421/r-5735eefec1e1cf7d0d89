import { sorted } from '../contract/values.mjs';
import { planFollowup } from '../release/docket.mjs';

function indexOccurrences(audit) {
  const result = new Map();
  for (const row of audit.rows) {
    const key = JSON.stringify([row.module, row.file, row.start]);
    result.set(key, row);
  }
  return result;
}

function occurrenceChanges(before, after) {
  const previous = indexOccurrences(before);
  const next = indexOccurrences(after);
  const keys = sorted(new Set([...previous.keys(), ...next.keys()]));
  const changes = [];
  for (const key of keys) {
    const left = previous.get(key);
    const right = next.get(key);
    const row = right || left;
    let change;
    if (!left) {
      change = 'added';
    } else if (!right) {
      change = 'absent-from-evidence';
    } else if (left.sha256 !== right.sha256) {
      change = 'content-changed';
    } else if (left.disposition !== right.disposition) {
      change = 'policy-changed';
    } else {
      continue;
    }
    changes.push({
      file: row.file,
      module: row.module,
      change,
      before: left?.disposition || null,
      after: right?.disposition || null,
      byteDelta: (right?.size || 0) - (left?.size || 0)
    });
  }
  return changes;
}

function fileChanges(before, after) {
  const previous = new Map(before.files.map(file => [file.file, file]));
  const next = new Map(after.files.map(file => [file.file, file]));
  const names = sorted(new Set([...previous.keys(), ...next.keys()]));
  return names.map(file => {
    const left = previous.get(file);
    const right = next.get(file);
    let state = 'unchanged';
    if (!right) {
      state = 'removed';
    } else if (!left) {
      state = 'new';
    } else if (left.sha256 !== right.sha256) {
      state = 'changed';
    }
    return {
      file,
      state,
      beforeBytes: left?.size || 0,
      afterBytes: right?.size || 0
    };
  });
}

export function compareAudits(before, after) {
  const followup = planFollowup(before, after);
  const counts = { open: 0, continue: 0, close: 0 };
  for (const row of followup) {
    counts[row.action] += 1;
  }
  return {
    channel: after.channel,
    before: before.build,
    after: after.build,
    files: fileChanges(before, after),
    occurrences: occurrenceChanges(before, after),
    followup,
    counts
  };
}
