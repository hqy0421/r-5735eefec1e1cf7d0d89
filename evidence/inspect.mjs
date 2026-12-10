import { sourceMaterial } from '../contract/catalog.mjs';
import { hash } from '../contract/values.mjs';
import { parseFragments } from '../contract/fragment.mjs';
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
    if (!reads.has(module.source)) {
      reads.set(module.source, sourceMaterial(directory, module).then(material => {
        if (!module.fragment) {
          return { material, fragments: null, parseIssues: [] };
        }
        const parsed = parseFragments(material.bytes);
        return { material, fragments: parsed.fragments, parseIssues: parsed.issues };
      }));
    }
    return reads.get(module.source);
  };
}

export async function inspectChunk(chunk, actual, catalog, readSource) {
  const ordered = [...chunk.spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const framingGaps = verifyFraming(chunk, actual.bytes, ordered);
  const conflicts = conflictingSpans(ordered);
  const seen = new Set();
  const occurrences = [];
  const gaps = [...framingGaps];
  const parseFailures = new Set();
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
    if (!module || module.source !== span.source || (module.fragment || null) !== (span.fragment || null)) {
      missing('unknown-source', 'Catalog cannot bind this name to this source fragment');
      continue;
    }
    const segment = actual.bytes.subarray(span.start, span.end);
    const observed = hash(segment);
    if (observed !== span.sha256) {
      missing('interval-changed', 'Module interval differs from the recorded digest');
      continue;
    }
    let reading;
    try {
      reading = await readSource(span.module);
    } catch (error) {
      missing('source-unavailable', error.message);
      continue;
    }
    if (!reading) {
      missing('source-unavailable', 'Local source is not registered');
      continue;
    }
    const { material, fragments, parseIssues } = reading;
    if (parseIssues.length) {
      if (!parseFailures.has(span.source)) {
        parseFailures.add(span.source);
        for (const issue of parseIssues) {
          gaps.push(gap(issue.code, issue.message, chunk.file, null));
        }
      }
      missing('fragment-unverified', 'Named fragment boundaries cannot be checked: ' + span.source);
      continue;
    }
    let expected;
    if (module.fragment) {
      expected = fragments.get(module.fragment);
      if (!expected) {
        missing('fragment-missing', 'Source does not contain the registered fragment: ' + module.fragment);
        continue;
      }
      if (span.sourceStart !== expected.start || span.sourceEnd !== expected.end) {
        missing('fragment-boundary-changed',
          'Recorded source interval does not match fragment markers: ' + module.fragment);
        continue;
      }
      if (!segment.equals(expected.bytes) || observed !== hash(expected.bytes)) {
        missing('source-changed', 'Fragment interval does not match local source bytes');
        continue;
      }
    } else if (observed !== material.digest || !segment.equals(material.bytes)) {
      missing('source-changed', 'Interval does not match local source bytes');
      continue;
    }
    occurrences.push({
      file: chunk.file,
      module: module.id,
      fragment: module.fragment,
      start: span.start,
      end: span.end,
      size: segment.length,
      sha256: observed
    });
  }
  return { occurrences, gaps };
}
