import { hash, sorted } from '../contract/values.mjs';

function assignment(issue, catalog) {
  if (issue.kind === 'restricted') {
    const owner = catalog.features.get(issue.feature);
    return {
      team: owner.team,
      subject: owner.id,
      action: 'remove-feature'
    };
  }
  return {
    team: 'build',
    subject: issue.file || 'delivery',
    action: 'collect-evidence'
  };
}

export function createDocket(audit, catalog) {
  const groups = new Map();
  for (const issue of audit.issues) {
    const route = assignment(issue, catalog);
    const id = hash(JSON.stringify([audit.channel, route.action, route.team, route.subject])).slice(0, 20);
    let ticket = groups.get(id);
    if (!ticket) {
      ticket = {
        id,
        channel: audit.channel,
        ...route,
        teamName: catalog.teams.get(route.team).name,
        issueIds: [],
        files: new Set(),
        entries: new Set(),
        modules: new Set(),
        reasons: new Set(),
        bytes: 0
      };
      groups.set(id, ticket);
    }
    ticket.issueIds.push(issue.id);
    if (issue.file) {
      ticket.files.add(issue.file);
    }
    if (issue.module) {
      ticket.modules.add(issue.module);
    }
    for (const witness of issue.witnesses) {
      ticket.entries.add(witness.entry);
    }
    ticket.reasons.add(issue.code);
    ticket.bytes += issue.bytes || 0;
  }
  return [...groups.values()].map(ticket => ({
    ...ticket,
    files: sorted(ticket.files),
    entries: sorted(ticket.entries),
    modules: sorted(ticket.modules),
    reasons: sorted(ticket.reasons),
    issueIds: sorted(ticket.issueIds)
  })).sort(rankTickets);
}

function rankTickets(left, right) {
  if (left.action !== right.action) {
    return left.action === 'remove-feature' ? -1 : 1;
  }
  if (left.entries.length !== right.entries.length) {
    return right.entries.length - left.entries.length;
  }
  if (left.bytes !== right.bytes) {
    return right.bytes - left.bytes;
  }
  return left.id.localeCompare(right.id, 'en');
}

export function nextAssignment(tickets, team) {
  const pending = tickets.filter(ticket => !team || ticket.team === team);
  if (!pending.length) {
    return { action: 'idle', ticket: null, remaining: 0 };
  }
  const ticket = [...pending].sort(rankTickets)[0];
  return {
    action: ticket.action,
    team: ticket.team,
    ticket: ticket.id,
    subject: ticket.subject,
    files: ticket.files,
    entries: ticket.entries,
    remaining: pending.length - 1
  };
}

export function planFollowup(before, after) {
  if (before.channel !== after.channel) {
    throw new Error('Follow-up requires audits for the same channel');
  }
  const open = new Map(before.issues.map(issue => [issue.id, issue]));
  const current = new Map(after.issues.map(issue => [issue.id, issue]));
  const actions = [];
  for (const [id, issue] of open) {
    actions.push({
      issue: id,
      action: current.has(id) ? 'continue' : 'close',
      file: issue.file,
      module: issue.module,
      code: issue.code,
      team: issue.team
    });
  }
  for (const [id, issue] of current) {
    if (!open.has(id)) {
      actions.push({
        issue: id,
        action: 'open',
        file: issue.file,
        module: issue.module,
        code: issue.code,
        team: issue.team
      });
    }
  }
  return actions;
}
