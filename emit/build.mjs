import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { hash, key, readDocument } from '../contract/values.mjs';
import { linkPlan } from './linker.mjs';
import { renderChunk } from './layout.mjs';

export function buildIdentity(plan, linked, chunks) {
  const evidence = {
    version: 1,
    plan: plan.id,
    channel: plan.channel,
    entries: linked.entries,
    inactive: linked.inactive,
    chunks: chunks.map(chunk => chunk.row)
  };
  return hash(JSON.stringify(evidence));
}

export async function compileBuild(sourceDirectory, catalog, plan) {
  const linked = linkPlan(plan, catalog);
  const chunks = [];
  for (const group of linked.chunks) {
    chunks.push(await renderChunk(group, sourceDirectory));
  }
  const report = {
    version: 1,
    build: buildIdentity(plan, linked, chunks),
    plan: plan.id,
    channel: plan.channel,
    entries: linked.entries,
    inactive: linked.inactive,
    chunks: chunks.map(chunk => chunk.row)
  };
  return { report, chunks };
}

export async function persistBuild(outputDirectory, compiled) {
  const { report, chunks } = compiled;
  key(report.plan, 'build plan');
  const parent = path.join(outputDirectory, 'builds', report.plan);
  await mkdir(parent, { recursive: true });
  const final = path.join(parent, report.build);
  const stage = await mkdtemp(path.join(parent, '.stage-'));
  try {
    const assets = path.join(stage, 'chunks');
    await mkdir(assets);
    for (const chunk of chunks) {
      await writeFile(path.join(assets, chunk.file), chunk.bytes, { flag: 'wx' });
    }
    await writeFile(path.join(stage, 'report.json'), JSON.stringify(report, null, 2));
    try {
      await rename(stage, final);
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)) {
        throw error;
      }
      const previous = await readDocument(final, 'report.json');
      if (JSON.stringify(previous) !== JSON.stringify(report)) {
        throw new Error('existing build conflicts with compiled report');
      }
      const { readFile, readdir } = await import('node:fs/promises');
      const folder = path.join(final, 'chunks');
      const names = await readdir(folder);
      if (names.length !== chunks.length) {
        throw new Error('existing build inventory differs');
      }
      for (const chunk of chunks) {
        const bytes = await readFile(path.join(folder, chunk.file));
        if (!bytes.equals(chunk.bytes)) {
          throw new Error('existing build content differs: ' + chunk.file);
        }
      }
    }
    return final;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
