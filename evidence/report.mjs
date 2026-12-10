import {
  array, ContractError, digest, filename, key, keys, object, positive, unique
} from '../contract/values.mjs';

function parseEntry(raw, at) {
  object(raw, at);
  return {
    id: key(raw.id, at + '.id'),
    root: key(raw.root, at + '.root'),
    file: filename(raw.file, at + '.file', '.mjs')
  };
}

function parseSpan(raw, at) {
  object(raw, at);
  const start = positive(raw.start, at + '.start', 0);
  const end = positive(raw.end, at + '.end');
  if (end <= start) {
    throw new ContractError(at, 'end must be after start');
  }
  const fragment = raw.fragment == null ? null : key(raw.fragment, at + '.fragment');
  const hasSourceRange = raw.sourceStart != null || raw.sourceEnd != null;
  if (hasSourceRange !== (fragment != null)) {
    throw new ContractError(at, 'source ranges accompany named fragments only');
  }
  let sourceStart = 0;
  let sourceEnd = null;
  if (fragment) {
    sourceStart = positive(raw.sourceStart, at + '.sourceStart', 0);
    sourceEnd = positive(raw.sourceEnd, at + '.sourceEnd');
    if (sourceEnd <= sourceStart) {
      throw new ContractError(at, 'source end must be after source start');
    }
    if (sourceEnd - sourceStart !== end - start) {
      throw new ContractError(at, 'delivered span length differs from its source interval');
    }
  }
  const span = {
    module: key(raw.module, at + '.module'),
    source: filename(raw.source, at + '.source', '.js'),
    fragment,
    start,
    end
  };
  if (fragment) {
    span.sourceStart = sourceStart;
    span.sourceEnd = sourceEnd;
  }
  span.sha256 = digest(raw.sha256, at + '.sha256');
  return span;
}

function parseChunk(raw, i) {
  const at = 'chunks[' + i + ']';
  object(raw, at);
  const file = filename(raw.file, at + '.file', '.mjs');
  const imports = array(raw.imports, at + '.imports').map(value =>
    filename(value, at + '.imports', '.mjs')
  );
  unique(imports, at + '.imports');
  if (imports.includes(file)) {
    throw new ContractError(at, 'self import');
  }
  const spans = array(raw.spans, at + '.spans').map((row, index) =>
    parseSpan(row, at + '.spans[' + index + ']')
  );
  if (!spans.length) {
    throw new ContractError(at, 'no module spans');
  }
  return {
    id: key(raw.id, at + '.id'),
    file,
    size: positive(raw.size, at + '.size'),
    sha256: digest(raw.sha256, at + '.sha256'),
    imports,
    spans
  };
}

export function parseReport(raw) {
  object(raw, 'report');
  if (raw.version !== 1) {
    throw new ContractError('version', 'unknown report version');
  }
  const entries = array(raw.entries, 'entries').map((row, i) =>
    parseEntry(row, 'entries[' + i + ']')
  );
  unique(entries.map(row => row.id), 'entries');
  const chunks = array(raw.chunks, 'chunks').map(parseChunk);
  unique(chunks.map(row => row.file), 'chunk files');
  unique(chunks.map(row => row.id), 'chunk ids');
  return {
    version: 1,
    build: digest(raw.build, 'build'),
    plan: key(raw.plan, 'plan'),
    channel: key(raw.channel, 'channel'),
    entries,
    inactive: keys(raw.inactive, 'inactive'),
    chunks
  };
}

export function reportIdentity(report) {
  const { build, ...payload } = report;
  return JSON.stringify(payload);
}
