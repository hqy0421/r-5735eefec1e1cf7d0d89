import {
  array, ContractError, indexBy, key, keys, label, object, readDocument, reference, sorted
} from './values.mjs';

function channelRecord(raw, catalog) {
  object(raw, 'channel');
  const approved = keys(raw.approved, 'channel.approved');
  for (const id of approved) {
    reference(catalog.features, id, 'channel.approved');
  }
  return {
    id: key(raw.id, 'channel.id'),
    name: label(raw.name, 'channel.name'),
    approved: sorted(approved)
  };
}

function planRecord(raw, catalog, channels) {
  object(raw, 'plan');
  const channel = key(raw.channel, 'plan.channel');
  reference(channels, channel, 'plan.channel');
  const entries = keys(raw.entries, 'plan.entries');
  const switches = keys(raw.switches, 'plan.switches');
  const bundled = keys(raw.bundled, 'plan.bundled');
  if (!entries.length) {
    throw new ContractError('plan.entries', 'at least one requested entry required');
  }
  for (const entry of entries) {
    reference(catalog.entries, entry, 'plan.entries');
  }
  for (const feature of switches) {
    reference(catalog.features, feature, 'plan.switches');
  }
  for (const module of bundled) {
    reference(catalog.modules, module, 'plan.bundled');
  }
  return {
    id: key(raw.id, 'plan.id'),
    name: label(raw.name, 'plan.name'),
    channel,
    entries,
    switches,
    bundled
  };
}

export async function loadProfiles(directory, catalog) {
  const raw = await readDocument(directory, 'profiles.json');
  if (raw.version !== 1) {
    throw new ContractError('profiles.version', 'expected 1');
  }
  const channels = indexBy(
    array(raw.channels, 'channels').map(row => channelRecord(row, catalog)),
    'channels'
  );
  const plans = indexBy(
    array(raw.plans, 'plans').map(row => planRecord(row, catalog, channels)),
    'plans'
  );
  if (!plans.size) {
    throw new ContractError('plans', 'expected one or more builds');
  }
  return { channels, plans };
}

export function selectedEntries(plan, catalog) {
  const enabled = new Set(plan.switches);
  const active = [];
  const inactive = [];
  for (const id of plan.entries) {
    const entry = catalog.entries.get(id);
    const module = catalog.modules.get(entry.root);
    if (module.kind === 'shared' || enabled.has(module.feature)) {
      active.push(entry);
    } else {
      inactive.push(entry);
    }
  }
  if (!active.length) {
    throw new ContractError(plan.id, 'all requested entries are switched off');
  }
  return { active, inactive };
}

export function describePlan(plan, catalog, channels) {
  const channel = channels.get(plan.channel);
  const entries = selectedEntries(plan, catalog);
  return {
    id: plan.id,
    name: plan.name,
    channel: channel.name,
    approved: channel.approved,
    switches: sorted(plan.switches),
    active: entries.active.map(entry => entry.id),
    inactive: entries.inactive.map(entry => entry.id),
    bundled: sorted(plan.bundled)
  };
}
