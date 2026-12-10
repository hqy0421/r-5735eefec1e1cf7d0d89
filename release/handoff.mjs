import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ContractError, digest, hash, key, readDocument } from '../contract/values.mjs';

function emptyBoard(channel) {
  return {
    version: 1,
    channel,
    head: null,
    actions: [],
    open: [],
    closed: []
  };
}

function boardFolder(output, channel) {
  return path.join(output, 'handoff', key(channel, 'channel'));
}

function sequenceName(sequence) {
  return String(sequence).padStart(8, '0') + '.json';
}

function issueMap(rows) {
  return new Map(rows.map(row => [row.id, row]));
}

function taskFrom(issue, build, origin) {
  return {
    ...issue,
    firstBuild: origin,
    lastBuild: build
  };
}

function carryBoard(board, event) {
  const active = issueMap(board.open);
  const closed = issueMap(board.closed);
  for (const issue of event.sourceIssues) {
    if (!active.has(issue.id)) {
      active.set(issue.id, taskFrom(issue, event.before, event.before));
      closed.delete(issue.id);
    }
  }
  const targets = issueMap(event.targetIssues);
  for (const action of event.actions) {
    const id = action.issue;
    const existing = active.get(id);
    if (action.action === 'close' && existing) {
      closed.set(id, { ...existing, closedAt: event.after });
      active.delete(id);
    } else if (action.action === 'open' || action.action === 'continue') {
      const current = targets.get(id);
      if (!current) {
        throw new ContractError('handoff action', 'target evidence is missing for ' + id);
      }
      active.set(id, taskFrom(current, event.after, existing?.firstBuild || event.after));
      closed.delete(id);
    }
  }
  return {
    ...board,
    head: { id: event.id, after: event.after, plan: event.afterPlan, sequence: event.sequence },
    actions: [...board.actions, {
      id: event.id,
      before: event.before,
      after: event.after,
      beforePlan: event.beforePlan,
      afterPlan: event.afterPlan,
      counts: event.counts
    }],
    open: [...active.values()].sort((a, b) => a.team.localeCompare(b.team) || a.id.localeCompare(b.id)),
    closed: [...closed.values()].sort((a, b) => a.id.localeCompare(b.id))
  };
}

function eventIdentity(body) {
  return hash(JSON.stringify(body));
}

function verifyEvent(raw, board, sequence) {
  const { id, ...body } = raw;
  if (id !== eventIdentity(body) ||
      body.version !== 1 ||
      body.channel !== board.channel ||
      body.sequence !== sequence ||
      body.prior !== (board.head?.id || null)) {
    throw new ContractError('handoff history', 'event does not match its sequence');
  }
  if (board.head && (body.before !== board.head.after || body.beforePlan !== board.head.plan)) {
    throw new ContractError('handoff history', 'transition departs from the recorded batch');
  }
  return raw;
}

export async function loadBoard(output, channel) {
  const folder = boardFolder(output, channel);
  let board = emptyBoard(channel);
  for (let sequence = 1; ; sequence += 1) {
    let raw;
    try {
      raw = await readDocument(folder, sequenceName(sequence));
    } catch (error) {
      if (error.code === 'ENOENT') {
        return board;
      }
      throw error;
    }
    board = carryBoard(board, verifyEvent(raw, board, sequence));
  }
}

function conflict(message) {
  const error = new Error(message);
  error.code = 'STALE';
  return error;
}

function inspectPair(before, after, current) {
  if (before.gate.channel !== after.gate.channel) {
    throw new ContractError('handoff', 'only the same channel may hand off its work');
  }
  if (before.gate.stamp !== current.beforeReview || after.gate.stamp !== current.afterReview) {
    throw conflict('Batch evidence changed after the comparison');
  }
  if (before.gate.build !== current.beforeBuild || after.gate.build !== current.afterBuild) {
    throw new ContractError('handoff', 'both reports must identify their selected batches');
  }
  if (before.gate.build === after.gate.build) {
    throw new ContractError('handoff', 'select two different batches');
  }
}

async function installEvent(folder, event) {
  await mkdir(folder, { recursive: true });
  const stage = await mkdtemp(path.join(folder, '.handoff-'));
  try {
    const temporary = path.join(stage, 'event.json');
    const content = JSON.stringify(event, null, 2);
    await writeFile(temporary, content, { flag: 'wx' });
    const destination = path.join(folder, sequenceName(event.sequence));
    try {
      await link(temporary, destination);
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
      if (await readFile(destination, 'utf8') !== content) {
        throw conflict('Another batch was handed off first');
      }
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function recordHandoff(output, before, after, comparison, current) {
  inspectPair(before, after, current);
  const channel = after.gate.channel;
  const board = await loadBoard(output, channel);
  if (board.head?.id === current.head &&
      (board.head.after !== current.beforeBuild || board.head.plan !== current.beforePlan)) {
    throw conflict('Hand-off must start at the board’s current batch');
  }
  if ((board.head?.id || null) !== current.head) {
    throw conflict('The hand-off board has advanced');
  }
  const body = {
    version: 1,
    channel,
    sequence: (board.head?.sequence || 0) + 1,
    prior: current.head === null ? null : digest(current.head, 'head'),
    beforePlan: before.plan.id,
    afterPlan: after.plan.id,
    before: current.beforeBuild,
    after: current.afterBuild,
    reviews: [before.gate.stamp, after.gate.stamp],
    sourceIssues: before.audit.issues,
    targetIssues: after.audit.issues,
    counts: comparison.counts,
    actions: comparison.followup
  };
  const event = { id: eventIdentity(body), ...body };
  await installEvent(boardFolder(output, channel), event);
  return carryBoard(board, event);
}
