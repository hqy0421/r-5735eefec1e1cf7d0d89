import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { digest, hash, key, readDocument } from '../contract/values.mjs';
import { assertIssuable } from './gate.mjs';
import { receiptFor, verifyReceipt } from './receipt.mjs';

export function deliveryDirectory(outputDirectory, channel, id) {
  return path.join(outputDirectory, 'issued', key(channel, 'channel'), digest(id, 'receipt'));
}

async function writeIssuedFiles(stage, files, evidence) {
  const folder = path.join(stage, 'chunks');
  await mkdir(folder);
  for (const selected of files) {
    const actual = evidence.files.get(selected.file);
    if (!actual || actual.size !== selected.size || actual.sha256 !== selected.sha256) {
      throw new Error('Reviewed bytes are missing for ' + selected.file);
    }
    await writeFile(path.join(folder, selected.file), actual.bytes, { flag: 'wx' });
  }
}

export async function switchDelivery(outputDirectory, channel, id, expectedReview) {
  const directory = deliveryDirectory(outputDirectory, channel, id);
  const result = await verifyReceipt(directory, { channel, id });
  if (result.state !== 'available' ||
      (expectedReview && result.receipt.review !== expectedReview)) {
    const error = new Error('Delivery is unavailable for activation');
    error.code = 'DENIED';
    throw error;
  }
  const parent = path.dirname(directory);
  const stage = await mkdtemp(path.join(parent, '.selection-'));
  const record = {
    channel,
    receipt: id,
    review: result.receipt.review,
    activatedAt: new Date().toISOString()
  };
  try {
    const temporary = path.join(stage, 'current.json');
    await writeFile(temporary, JSON.stringify(record, null, 2));
    await rename(temporary, path.join(parent, 'current.json'));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  return record;
}

export async function issueDelivery(outputDirectory, plan, gate, stamp, evidence, audit) {
  assertIssuable(gate, stamp);
  const receipt = receiptFor(gate, plan, audit.rows);
  const directory = deliveryDirectory(outputDirectory, receipt.channel, receipt.id);
  const parent = path.dirname(directory);
  await mkdir(parent, { recursive: true });
  const stage = await mkdtemp(path.join(parent, '.issue-'));
  try {
    await writeIssuedFiles(stage, gate.files, evidence);
    await writeFile(path.join(stage, 'receipt.json'), JSON.stringify(receipt, null, 2));
    try {
      await rename(stage, directory);
    } catch (error) {
      if (!['EEXIST', 'EPERM', 'ENOTEMPTY'].includes(error.code)) {
        throw error;
      }
      const result = await verifyReceipt(directory, receipt);
      if (result.state !== 'available') {
        throw error;
      }
    }
    await switchDelivery(outputDirectory, receipt.channel, receipt.id, receipt.review);
    return receipt;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function currentDelivery(outputDirectory, channel) {
  const parent = path.join(outputDirectory, 'issued', key(channel, 'channel'));
  let selection;
  try {
    selection = await readDocument(parent, 'current.json');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    return { state: 'hold', receipt: null, problems: [{ code: 'selection-unavailable', message: error.message }] };
  }
  try {
    const id = digest(selection.receipt, 'current receipt');
    const review = digest(selection.review, 'current review');
    if (selection.channel !== channel) {
      throw new Error('Selection belongs to a different channel');
    }
    const directory = deliveryDirectory(outputDirectory, channel, id);
    const inspected = await verifyReceipt(directory, { channel, id });
    if (inspected.receipt && inspected.receipt.review !== review) {
      throw new Error('Selected review does not match the receipt');
    }
    return {
      selection,
      ...inspected
    };
  } catch (error) {
    return { state: 'hold', receipt: null, problems: [{ code: 'selection-invalid', message: error.message }] };
  }
}

export async function releaseHistory(outputDirectory, channel) {
  const parent = path.join(outputDirectory, 'issued', key(channel, 'channel'));
  let items;
  try {
    items = await readdir(parent, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const records = [];
  for (const item of items) {
    if (item.isDirectory() && /^[0-9a-f]{64}$/.test(item.name)) {
      const folder = deliveryDirectory(outputDirectory, channel, item.name);
      const time = (await lstat(path.join(folder, 'receipt.json')).catch(() => null))?.mtimeMs;
      records.push({
        id: item.name,
        issuedAt: time ? new Date(time).toISOString() : null,
        ...await verifyReceipt(folder, { channel, id: item.name })
      });
    }
  }
  return records.sort((a, b) =>
    (b.issuedAt || '').localeCompare(a.issuedAt || '') || a.id.localeCompare(b.id)
  );
}

export async function recordAssignment(outputDirectory, gate, assignment) {
  if (!assignment.ticket) {
    return assignment;
  }
  const parent = path.join(outputDirectory, 'orders', gate.channel);
  await mkdir(parent, { recursive: true });
  const body = {
    review: gate.stamp,
    build: gate.build,
    ...assignment
  };
  const serialized = JSON.stringify(body, null, 2);
  const id = hash(serialized).slice(0, 24);
  const destination = path.join(parent, id + '.json');
  const stage = await mkdtemp(path.join(parent, '.order-'));
  try {
    const temporary = path.join(stage, 'order.json');
    await writeFile(temporary, serialized);
    await rename(temporary, destination);
  } catch (error) {
    if (!['EEXIST', 'EPERM'].includes(error.code) ||
        await readFile(destination, 'utf8') !== serialized) {
      throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  return { ...body, id };
}
