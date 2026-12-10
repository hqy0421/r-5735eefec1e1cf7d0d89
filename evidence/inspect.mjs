import { sourceMaterial } from '../contract/catalog.mjs';
import { hash } from '../contract/values.mjs';
import { chunkFooter, importHeader, modulePrefix, moduleSuffix } from '../emit/layout.mjs';
import { gap } from './inventory.mjs';

function sameText(bytes, start, end, text) {
  if (start < 0 || end < start || end > bytes.length) {
    return false;
  }
  return bytes.subarray(start, end).equals(Buffer.from(text, 'utf8'));
}

function verifyFraming(chunk, bytes, ordered) {
  const gaps = [];
  let cursor = 0;
  let prefix = importHeader(chunk.imports);
  for (const span of ordered) {
    prefix += modulePrefix(span.module);
    if (!sameText(bytes, cursor, span.start, prefix)) {
      gaps.push(gap('unexplained-framing', 'Unaccounted bytes before module', chunk.file, span.module));
    }
    cursor = span.end;
    prefix = moduleSuffix;
  }
  if (!sameText(bytes, cursor, bytes.length, prefix + chunkFooter)) {
    gaps.push(gap('unexplained-tail', 'Trailing bytes do not match chunk footer', chunk.file));
  }
  return gaps;
}

function conflictingSpans(ordered) {
  const conflicts = new Set();
  let previous = null;
  for (const span of ordered) {
    if (previous && span.start < previous.end) {
      conflicts.add(previous);
      conflicts.add(span);
    }
    if (!previous || previous.end <= span.end) {
      previous = span;
    }
  }
  return conflicts;
}

export function sourceReader(directory, catalog) {
  const reads = new Map();
  return async id => {
    const module = catalog.modules.get(id);
    if (!module) {
      return null;
    }
    if (!reads.has(id)) {
      reads.set(id, sourceMaterial(directory, module));
    }
    return reads.get(id);
  };
}

export async function inspectChunk(chunk, actual, catalog, readSource) {
  const ordered = [...chunk.spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const gaps = verifyFraming(chunk, actual.bytes, ordered);
  const conflicts = conflictingSpans(ordered);
  const seen = new Set();
  const occurrences = [];
  for (const span of ordered) {
    function missing(code, message) {
      gaps.push(gap(code, message, chunk.file, span.module));
    }
    if (conflicts.has(span) || span.end > actual.size) {
      missing('invalid-interval', 'Overlapping or out-of-bounds byte interval');
      continue;
    }
    if (seen.has(span.module)) {
      missing('repeated-factory', 'A factory name occurs twice within a chunk');
    }
    seen.add(span.module);
    const module = catalog.modules.get(span.module);
    if (!module || module.source !== span.source) {
      missing('unknown-source', 'Catalog cannot bind this name to this source');
      continue;
    }
    const segment = actual.bytes.subarray(span.start, span.end);
    const observed = hash(segment);
    if (observed !== span.sha256) {
      missing('interval-changed', 'Module interval differs from the recorded digest');
      continue;
    }
    let material;
    try {
      material = await readSource(span.module);
    } catch (error) {
      missing('source-unavailable', error.message);
      continue;
    }
    if (!material || observed !== material.digest || !segment.equals(material.bytes)) {
      missing('source-changed', 'Interval does not match local source bytes');
      continue;
    }
    occurrences.push({
      file: chunk.file,
      module: module.id,
      start: span.start,
      end: span.end,
      size: segment.length,
      sha256: observed
    });
  }
  return { occurrences, gaps };
}
