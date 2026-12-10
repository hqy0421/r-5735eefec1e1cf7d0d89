import { createHash } from 'node:crypto';
import { readFile, realpath, lstat } from 'node:fs/promises';
import path from 'node:path';

export class ContractError extends Error {
  constructor(field, message) {
    super(field + ': ' + message);
    this.name = 'ContractError';
    this.field = field;
  }
}

export function object(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContractError(field, 'expected an object');
  }
  return value;
}

export function array(value, field) {
  if (!Array.isArray(value)) {
    throw new ContractError(field, 'expected an array');
  }
  return value;
}

export function label(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value) {
    throw new ContractError(field, 'expected nonempty trimmed text');
  }
  return value;
}

export function key(value, field) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value)) {
    throw new ContractError(field, 'invalid local identifier');
  }
  return value;
}

export function member(value, choices, field) {
  if (!choices.includes(value)) {
    throw new ContractError(field, 'expected one of ' + choices.join(', '));
  }
  return value;
}

export function unique(list, field) {
  const seen = new Set();
  for (const item of list) {
    if (seen.has(item)) {
      throw new ContractError(field, 'duplicate ' + item);
    }
    seen.add(item);
  }
  return list;
}

export function keys(value, field) {
  const items = array(value, field).map((item, i) => key(item, field + '[' + i + ']'));
  return unique(items, field);
}

export function positive(value, field, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new ContractError(field, 'invalid integer');
  }
  return value;
}

export function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function digest(value, field) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new ContractError(field, 'invalid sha256');
  }
  return value;
}

export function filename(value, field, suffix) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]*\.[a-z]+$/.test(value) || !value.endsWith(suffix)) {
    throw new ContractError(field, 'invalid local filename');
  }
  return value;
}

export function sorted(values) {
  return [...values].sort();
}

export async function localFile(directory, name) {
  const root = await realpath(directory);
  const location = path.join(root, name);
  const actual = await realpath(location);
  if (path.dirname(actual) !== root || !(await lstat(location)).isFile()) {
    throw new ContractError(name, 'expected a regular file in the local directory');
  }
  return actual;
}

export async function readDocument(directory, name) {
  const location = await localFile(directory, name);
  const bytes = await readFile(location);
  let document;
  try {
    document = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new ContractError(name, 'unreadable JSON document');
  }
  return object(document, name);
}

export function reference(map, id, field) {
  if (!map.has(id)) {
    throw new ContractError(field, 'unknown reference ' + id);
  }
  return map.get(id);
}

export function indexBy(rows, field) {
  const index = new Map();
  for (const item of rows) {
    if (index.has(item.id)) {
      throw new ContractError(field, 'duplicate ' + item.id);
    }
    index.set(item.id, item);
  }
  return index;
}
