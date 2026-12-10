import { ContractError, hash } from './values.mjs';

// 具名工厂片段通过成对的整行标记登记在同一份源码中：
//   // @fragment-start <name>
//   ...工厂字节...
//   // @fragment-end <name>
// 片段字节是标记行之间去除行首/行尾 ASCII 空白后的内容，构建与取证侧使用完全相同的解析。

export const FRAGMENT_NAME = /^[a-z][a-z0-9-]{0,63}$/;

const START = '// @fragment-start ';
const END = '// @fragment-end ';

function markerLine(bytes, lineStart, lineEnd) {
  return bytes.subarray(lineStart, lineEnd).toString('utf8');
}

function trimAsciiWhitespace(bytes, base = 0) {
  let start = 0;
  let end = bytes.length;
  const blank = value => value === 0x20 || value === 0x09 || value === 0x0a || value === 0x0d;
  while (start < end && blank(bytes[start])) {
    start += 1;
  }
  while (end > start && blank(bytes[end - 1])) {
    end -= 1;
  }
  return { start: base + start, end: base + end };
}

function splitLines(bytes) {
  const bounds = [];
  let lineStart = 0;
  for (let cursor = 0; cursor <= bytes.length; cursor += 1) {
    if (cursor === bytes.length || bytes[cursor] === 0x0a) {
      bounds.push([lineStart, cursor]);
      lineStart = cursor + 1;
    }
  }
  return bounds;
}

// 纯函数：按字节扫描标记，登记每个具名片段的精确字节区间。
// 返回 { fragments, issues }，解析问题不抛出，由调用方决定是构建失败还是待补证。
export function parseFragments(bytes) {
  const fragments = new Map();
  const issues = [];
  const open = new Map();
  const order = [];
  for (const [start, newline] of splitLines(bytes)) {
    let lineEnd = newline;
    if (lineEnd > start && bytes[lineEnd - 1] === 0x0d) {
      lineEnd -= 1;
    }
    const trimmed = markerLine(bytes, start, lineEnd).trim();
    let name = null;
    let kind = null;
    if (trimmed.startsWith(START)) {
      name = trimmed.slice(START.length).trim();
      kind = 'start';
    } else if (trimmed.startsWith(END)) {
      name = trimmed.slice(END.length).trim();
      kind = 'end';
    }
    if (!kind) {
      continue;
    }
    if (!FRAGMENT_NAME.test(name)) {
      issues.push({ code: 'fragment-name-invalid', fragment: name || null, message: '片段名不符合本地标识规则' });
    } else if (kind === 'start') {
      if (open.has(name) || fragments.has(name)) {
        issues.push({ code: 'fragment-marker-repeated', fragment: name, message: '片段起始标记重复: ' + name });
      } else {
        open.set(name, newline + 1);
        order.push(name);
      }
    } else if (!open.has(name)) {
      issues.push({ code: 'fragment-end-unmatched', fragment: name, message: '片段结束标记没有对应的起始标记: ' + name });
    } else {
      const bodyRegionStart = open.get(name);
      open.delete(name);
      const region = bytes.subarray(bodyRegionStart, start);
      const body = trimAsciiWhitespace(region, bodyRegionStart);
      if (body.end <= body.start) {
        issues.push({ code: 'fragment-empty', fragment: name, message: '片段没有工厂字节: ' + name });
        continue;
      }
      fragments.set(name, {
        name,
        start: body.start,
        end: body.end,
        bytes: bytes.subarray(body.start, body.end)
      });
    }
  }
  for (const name of order) {
    if (open.has(name)) {
      issues.push({ code: 'fragment-end-missing', fragment: name, message: '片段缺少结束标记: ' + name });
    }
  }
  return { fragments, issues };
}

// 构建侧使用：源码登记结构必须完整，任何标记问题都视为合同错误并中止构建。
export function requireFragments(bytes, source) {
  const { fragments, issues } = parseFragments(bytes);
  if (issues.length) {
    throw new ContractError(source, issues[0].message);
  }
  if (!fragments.size) {
    throw new ContractError(source, '源码没有登记任何具名片段');
  }
  return fragments;
}

export function fragmentMaterial(material, fragmentName) {
  const fragments = requireFragments(material.bytes, material.file);
  const found = fragments.get(fragmentName);
  if (!found) {
    throw new ContractError(material.file, '源码缺少登记的片段: ' + fragmentName);
  }
  const bytes = Buffer.from(found.bytes);
  return {
    id: material.id,
    file: material.file,
    fragment: fragmentName,
    bytes,
    digest: hash(bytes),
    sourceStart: found.start,
    sourceEnd: found.end
  };
}
