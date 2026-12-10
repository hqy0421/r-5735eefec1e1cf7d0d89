import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  array, ContractError, filename, hash, indexBy, key, keys, label, localFile,
  member, object, readDocument, reference, sorted, unique
} from './values.mjs';

function teamRecord(raw) {
  object(raw, 'team');
  return {
    id: key(raw.id, 'team.id'),
    name: label(raw.name, 'team.name')
  };
}

function featureRecord(raw, teams) {
  object(raw, 'feature');
  const team = key(raw.team, 'feature.team');
  reference(teams, team, 'feature.team');
  return {
    id: key(raw.id, 'feature.id'),
    name: label(raw.name, 'feature.name'),
    team
  };
}

function moduleRecord(raw, features, teams) {
  object(raw, 'module');
  const kind = member(raw.kind, ['feature', 'shared'], 'module.kind');
  const team = key(raw.team, 'module.team');
  reference(teams, team, 'module.team');
  let feature = null;
  if (kind === 'feature') {
    feature = key(raw.feature, 'module.feature');
    const owner = reference(features, feature, 'module.feature');
    if (owner.team !== team) {
      throw new ContractError(raw.id, 'module and feature teams differ');
    }
  } else if (raw.feature != null) {
    throw new ContractError(raw.id, 'shared module cannot have a feature owner');
  }
  return {
    id: key(raw.id, 'module.id'),
    name: label(raw.name, 'module.name'),
    source: filename(raw.source, 'module.source', '.js'),
    chunk: key(raw.chunk, 'module.chunk'),
    dependencies: keys(raw.dependencies, 'module.dependencies'),
    kind,
    feature,
    team
  };
}

function entryRecord(raw, modules) {
  object(raw, 'entry');
  const root = key(raw.root, 'entry.root');
  reference(modules, root, 'entry.root');
  return {
    id: key(raw.id, 'entry.id'),
    name: label(raw.name, 'entry.name'),
    root
  };
}

export function parseCatalog(raw) {
  if (raw.version !== 1) {
    throw new ContractError('catalog.version', 'expected 1');
  }
  const teams = indexBy(array(raw.teams, 'teams').map(teamRecord), 'teams');
  reference(teams, 'build', 'evidence desk');
  const features = indexBy(
    array(raw.features, 'features').map(row => featureRecord(row, teams)),
    'features'
  );
  const modules = indexBy(
    array(raw.modules, 'modules').map(row => moduleRecord(row, features, teams)),
    'modules'
  );
  unique([...modules.values()].map(row => row.source), 'module.source');
  for (const row of modules.values()) {
    for (const dependency of row.dependencies) {
      reference(modules, dependency, row.id + '.dependencies');
    }
  }
  const entries = indexBy(
    array(raw.entries, 'entries').map(row => entryRecord(row, modules)),
    'entries'
  );
  if (!entries.size || !features.size) {
    throw new ContractError('catalog', 'at least one feature and entry required');
  }
  return { teams, features, modules, entries };
}

export async function loadCatalog(directory) {
  return parseCatalog(await readDocument(directory, 'catalog.json'));
}

export async function sourceMaterial(directory, record) {
  const location = await localFile(path.join(directory, 'modules'), record.source);
  const bytes = await readFile(location);
  if (!bytes.length || !bytes.equals(Buffer.from(bytes.toString('utf8')))) {
    throw new ContractError(record.source, 'expected nonempty UTF-8 source');
  }
  return {
    id: record.id,
    file: record.source,
    bytes,
    digest: hash(bytes)
  };
}

export function catalogSummary(catalog) {
  const teams = sorted(catalog.teams.keys()).map(id => {
    const features = [...catalog.features.values()].filter(feature => feature.team === id);
    const modules = [...catalog.modules.values()].filter(record => record.team === id);
    return {
      id,
      name: catalog.teams.get(id).name,
      features: sorted(features.map(feature => feature.id)),
      modules: sorted(modules.map(record => record.id))
    };
  });
  return {
    teams,
    features: [...catalog.features.values()],
    entries: [...catalog.entries.values()].map(entry => ({
      ...entry,
      feature: catalog.modules.get(entry.root).feature
    }))
  };
}
