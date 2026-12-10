import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  array, ContractError, digest, filename, hash, key, localFile, object, positive,
  readDocument, unique
} from '../contract/values.mjs';

export function receiptFor(gate, plan, rows) {
  const modules = rows.map(row => ({
    module: row.module,
    file: row.file,
    digest: row.sha256,
    feature: row.feature
  }));
  const body = {
    version: 1,
    channel: gate.channel,
    build: gate.build,
    plan: plan.id,
    review: gate.stamp,
    files: gate.files,
    modules
  };
  return { id: hash(JSON.stringify(body)), ...body };
}

function parseFile(raw, at) {
  object(raw, at);
  return {
    file: filename(raw.file, at + '.file', '.mjs'),
    sha256: digest(raw.sha256, at + '.sha256'),
    size: positive(raw.size, at + '.size')
  };
}

function parseModule(raw, at, files) {
  object(raw, at);
  const file = filename(raw.file, at + '.file', '.mjs');
  if (!files.has(file)) {
    throw new ContractError(at, 'unknown receipt file');
  }
  return {
    module: key(raw.module, at + '.module'),
    file,
    digest: digest(raw.digest, at + '.digest'),
    feature: raw.feature === null ? null : key(raw.feature, at + '.feature')
  };
}

export function parseReceipt(raw) {
  object(raw, 'receipt');
  if (raw.version !== 1) {
    throw new ContractError('receipt.version', 'expected 1');
  }
  const files = array(raw.files, 'receipt.files').map((row, i) =>
    parseFile(row, 'receipt.files[' + i + ']')
  );
  if (!files.length) {
    throw new ContractError('receipt.files', 'missing delivery inventory');
  }
  const names = new Set(unique(files.map(file => file.file), 'receipt filenames'));
  const modules = array(raw.modules, 'receipt.modules').map((row, i) =>
    parseModule(row, 'receipt.modules[' + i + ']', names)
  );
  unique(modules.map(item => item.file + ':' + item.module), 'receipt module appearances');
  const body = {
    version: 1,
    channel: key(raw.channel, 'receipt.channel'),
    build: digest(raw.build, 'receipt.build'),
    plan: key(raw.plan, 'receipt.plan'),
    review: digest(raw.review, 'receipt.review'),
    files,
    modules
  };
  const id = digest(raw.id, 'receipt.id');
  if (hash(JSON.stringify(body)) !== id) {
    throw new ContractError('receipt.id', 'receipt body does not validate');
  }
  return { id, ...body };
}

function problem(code, file, message) {
  return { code, file, message };
}

async function receiptFileProblems(directory, receipt) {
  const folder = path.join(directory, 'chunks');
  const problems = [];
  let names;
  try {
    if (!(await lstat(folder)).isDirectory()) {
      throw new Error('Expected a regular chunks directory');
    }
    names = await readdir(folder);
  } catch (error) {
    return [problem('files-unavailable', null, error.message)];
  }
  const expected = new Set(receipt.files.map(file => file.file));
  for (const name of names.sort()) {
    if (!expected.has(name)) {
      problems.push(problem('unlisted-file', name, 'Receipt does not cover this item'));
    }
  }
  for (const file of receipt.files) {
    try {
      const location = await localFile(folder, file.file);
      const bytes = await readFile(location);
      if (bytes.length !== file.size || hash(bytes) !== file.sha256) {
        problems.push(problem('changed-file', file.file, 'File differs from signed-off inventory'));
      }
    } catch (error) {
      problems.push(problem('lost-file', file.file, error.message));
    }
  }
  return problems;
}

export async function verifyReceipt(directory, expected) {
  let receipt;
  try {
    if (!(await lstat(directory)).isDirectory()) {
      throw new Error('Expected regular receipt directory');
    }
    receipt = parseReceipt(await readDocument(directory, 'receipt.json'));
    if (receipt.id !== expected.id || receipt.channel !== expected.channel) {
      throw new Error('Receipt identity disagrees with delivery location');
    }
  } catch (error) {
    return {
      state: 'hold',
      receipt: null,
      problems: [problem('receipt-unavailable', null, error.message)]
    };
  }
  const problems = await receiptFileProblems(directory, receipt);
  return {
    state: problems.length ? 'hold' : 'available',
    receipt,
    problems
  };
}
