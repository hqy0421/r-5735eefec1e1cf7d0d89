import { hash, readDocument } from '../contract/values.mjs';
import { parseReport, reportIdentity } from './report.mjs';
import { gap, inventory, matchInventory } from './inventory.mjs';
import { inspectChunk, sourceReader } from './inspect.mjs';
import { buildGraph, checkDependencies, entryWitnesses } from './graph.mjs';
import { proveExecutableEntries } from './factory-proof.mjs';

export async function collectEvidence(directory, sourceDirectory, catalog, plan) {
  const stock = await inventory(directory);
  let report;
  try {
    report = parseReport(await readDocument(directory, 'report.json'));
  } catch (error) {
    return {
      report: null,
      files: stock.files,
      occurrences: [],
      witnesses: new Map(),
      edges: new Map(),
      gaps: [...stock.gaps, gap('report-unavailable', error.message)]
    };
  }
  const { pairs, gaps } = matchInventory(report, stock);
  if (hash(reportIdentity(report)) !== report.build) {
    gaps.push(gap('report-changed', 'Build identity does not match report body'));
  }
  if (report.plan !== plan.id || report.channel !== plan.channel) {
    gaps.push(gap('plan-mismatch', 'Report belongs to a different build or channel'));
  }
  const readSource = sourceReader(sourceDirectory, catalog);
  const occurrences = [];
  for (const { chunk, actual } of pairs) {
    const result = await inspectChunk(chunk, actual, catalog, readSource);
    gaps.push(...result.gaps);
    occurrences.push(...result.occurrences);
  }
  const graph = buildGraph(report, stock.files);
  const witnesses = entryWitnesses(report, graph, occurrences, catalog, plan);
  gaps.push(...graph.gaps);
  gaps.push(...witnesses.gaps);
  gaps.push(...checkDependencies(graph, occurrences, catalog));
  gaps.push(...proveExecutableEntries(report, occurrences, witnesses.byFile, catalog));
  return {
    report,
    files: stock.files,
    occurrences,
    witnesses: witnesses.byFile,
    edges: graph.edges,
    gaps
  };
}
