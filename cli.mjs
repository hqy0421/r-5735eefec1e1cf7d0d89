import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { positive } from './contract/values.mjs';
import { Workspace } from './desk/workspace.mjs';
import { serve } from './desk/http.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));

const commands = new Map([
  ['build', ['[计划]', '构建指定计划，省略时构建全部计划']],
  ['plans', ['', '列出构建计划、功能和渠道批准状态']],
  ['builds', ['<计划>', '列出该计划的本地批次']],
  ['review', ['<计划> <批次>', '审计产物、生成准入结论及责任单']],
  ['file', ['<计划> <批次> <文件>', '查看字节归属和入口见证']],
  ['compare', ['<前计划> <前批次> <后计划> <后批次>', '比较同渠道批次的整改事项']],
  ['board', ['<渠道>', '查看渠道整改登记簿']],
  ['handoff', ['<前计划> <前批次> <后计划> <后批次> <前戳> <后戳> <登记簿事务或 ->', '登记已核对的交接']],
  ['assign', ['<计划> <批次> <审计戳> [团队]', '生成首办工单']],
  ['issue', ['<计划> <批次> <审计戳>', '签发并切换当前交付']],
  ['history', ['<渠道>', '复核当前交付和历史收据']],
  ['activate', ['<渠道> <收据>', '将已验证交付设为当前']],
  ['serve', ['', '启动本地浏览器工作台']]
]);

function usage() {
  const lines = ['node cli.mjs <操作> [参数] [--source 目录] [--out 目录] [--port 端口]', ''];
  for (const [name, [syntax, note]] of commands) {
    lines.push('  ' + (name + ' ' + syntax).trimEnd(), '    ' + note);
  }
  process.stdout.write(lines.join('\n') + '\n');
}

function json(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function argumentsFor(command, params, minimum, maximum = minimum) {
  if (params.length < minimum || params.length > maximum) {
    throw new Error('用法为 ' + command + ' ' + commands.get(command)[0]);
  }
  return params;
}

async function build(workspace, params) {
  const ids = params.length ? params : workspace.plans.keys();
  const results = [];
  for (const id of ids) {
    results.push(await workspace.build(id));
  }
  return results;
}

async function execute(command, params, values, workspace) {
  switch (command) {
    case 'build':
      return build(workspace, argumentsFor(command, params, 0, 1));
    case 'plans':
      argumentsFor(command, params, 0);
      return workspace.describe();
    case 'builds':
      return workspace.builds(...argumentsFor(command, params, 1));
    case 'review':
      return workspace.review(...argumentsFor(command, params, 2));
    case 'file':
      return workspace.file(...argumentsFor(command, params, 3));
    case 'compare':
      return workspace.compare(...argumentsFor(command, params, 4));
    case 'board':
      return workspace.board(...argumentsFor(command, params, 1));
    case 'handoff': {
      const [beforePlan, beforeBuild, afterPlan, afterBuild, beforeReview, afterReview, head] =
        argumentsFor(command, params, 7);
      return workspace.handoff({
        beforePlan, beforeBuild, afterPlan, afterBuild, beforeReview, afterReview,
        head: head === '-' ? null : head
      });
    }
    case 'assign':
      return workspace.assign(...argumentsFor(command, params, 3, 4));
    case 'issue':
      return workspace.issue(...argumentsFor(command, params, 3));
    case 'history':
      return workspace.history(...argumentsFor(command, params, 1));
    case 'activate':
      return workspace.activate(...argumentsFor(command, params, 2));
    case 'serve': {
      argumentsFor(command, params, 0);
      const port = positive(Number(values.port), 'port', 0);
      if (port > 65535) {
        throw new Error('端口不得大于 65535');
      }
      const { url } = await serve(workspace, port);
      process.stdout.write('FeatureClosure ' + url + '\n');
      return undefined;
    }
  }
}

async function main() {
  const parsed = parseArgs({
    allowPositionals: true,
    options: {
      source: { type: 'string', default: path.join(root, 'demo') },
      out: { type: 'string', default: path.join(root, 'state') },
      port: { type: 'string', default: '4173' },
      help: { type: 'boolean', short: 'h' }
    }
  });
  const [command, ...params] = parsed.positionals;
  if (parsed.values.help || !command) {
    usage();
    return;
  }
  if (!commands.has(command)) {
    throw new Error('未知操作 ' + command);
  }
  const workspace = await Workspace.open(parsed.values.source, parsed.values.out);
  const result = await execute(command, params, parsed.values, workspace);
  if (result !== undefined) {
    json(result);
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
