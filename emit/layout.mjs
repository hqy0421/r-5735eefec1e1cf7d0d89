import { hash } from '../contract/values.mjs';
import { sourceMaterial } from '../contract/catalog.mjs';
import { validateFactory } from './linker.mjs';

export function importHeader(files) {
  return files.map(file => 'import ' + JSON.stringify('./' + file) + ';\n').join('') +
    'const factories = Object.create(null);\n';
}

export function modulePrefix(id) {
  return 'factories[' + JSON.stringify(id) + '] = (\n';
}

export const moduleSuffix = '\n);\n';
export const chunkFooter = 'export { factories };\n';

export async function renderChunk(group, sourceDirectory) {
  const buffers = [];
  const spans = [];
  let offset = 0;
  function append(value) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
    buffers.push(bytes);
    offset += bytes.length;
  }
  append(importHeader(group.imports));
  for (const record of group.modules) {
    const material = await sourceMaterial(sourceDirectory, record);
    validateFactory(material.bytes, record);
    append(modulePrefix(record.id));
    const start = offset;
    append(material.bytes);
    spans.push({
      module: record.id,
      source: record.source,
      start,
      end: offset,
      sha256: material.digest
    });
    append(moduleSuffix);
  }
  append(chunkFooter);
  const bytes = Buffer.concat(buffers);
  return {
    file: group.file,
    bytes,
    row: {
      id: group.id,
      file: group.file,
      size: bytes.length,
      sha256: hash(bytes),
      imports: group.imports,
      spans
    }
  };
}
