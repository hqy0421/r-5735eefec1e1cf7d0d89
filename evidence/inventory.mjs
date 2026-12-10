import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { filename, hash, localFile } from '../contract/values.mjs';

export function gap(code, message, file = null, module = null) {
  return { code, message, file, module };
}

export async function inventory(directory) {
  const files = new Map();
  const gaps = [];
  const folder = path.join(directory, 'chunks');
  let entries;
  try {
    const stat = await lstat(folder);
    if (!stat.isDirectory()) {
      throw new Error('chunks is not a regular directory');
    }
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    gaps.push(gap('inventory-unavailable', error.message));
    return { files, gaps };
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  for (const item of entries) {
    if (!item.isFile()) {
      gaps.push(gap('unexpected-item', 'Expected a regular chunk', item.name));
      continue;
    }
    try {
      filename(item.name, 'inventory', '.mjs');
    } catch {
      gaps.push(gap('unexpected-file', 'File is outside the chunk format', item.name));
      continue;
    }
    try {
      const location = await localFile(folder, item.name);
      const bytes = await readFile(location);
      files.set(item.name, {
        file: item.name,
        bytes,
        size: bytes.length,
        sha256: hash(bytes)
      });
    } catch (error) {
      gaps.push(gap('unreadable-file', error.message, item.name));
    }
  }
  if (!entries.length) {
    gaps.push(gap('empty-inventory', 'No files found in the delivery directory'));
  }
  return { files, gaps };
}

export function matchInventory(report, stock) {
  const pairs = [];
  const gaps = [...stock.gaps];
  const reported = new Set();
  for (const chunk of report.chunks) {
    reported.add(chunk.file);
    const actual = stock.files.get(chunk.file);
    if (!actual) {
      gaps.push(gap('missing-chunk', 'Report names an absent chunk', chunk.file));
      continue;
    }
    pairs.push({ chunk, actual });
    if (actual.sha256 !== chunk.sha256 || actual.size !== chunk.size) {
      gaps.push(gap('chunk-changed', 'Size or digest differs from report', chunk.file));
    }
  }
  for (const file of stock.files.keys()) {
    if (!reported.has(file)) {
      gaps.push(gap('unreported-chunk', 'Delivered file has no chunk row', file));
    }
  }
  return { pairs, gaps };
}
