import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { catalogSummary, loadCatalog } from '../contract/catalog.mjs';
import { describePlan, loadProfiles } from '../contract/profile.mjs';
import { digest, key, reference } from '../contract/values.mjs';
import { compileBuild, persistBuild } from '../emit/build.mjs';
import { collectEvidence } from '../evidence/collect.mjs';
import { classifyEvidence } from '../audit/classify.mjs';
import { entryImpact, explainFile, featureCoverage, summarizeAudit } from '../audit/explain.mjs';
import { compareAudits } from '../audit/compare.mjs';
import { createDocket, nextAssignment } from '../release/docket.mjs';
import {
  currentDelivery, issueDelivery, recordAssignment, releaseHistory,
  switchDelivery
} from '../release/dispatch.mjs';
import { evaluateGate } from '../release/gate.mjs';
import { loadBoard, recordHandoff } from '../release/handoff.mjs';

export class Workspace {
  constructor(source, output, catalog, profiles) {
    this.source = source;
    this.output = output;
    this.catalog = catalog;
    this.channels = profiles.channels;
    this.plans = profiles.plans;
  }

  static async open(source, output) {
    const catalog = await loadCatalog(source);
    const profiles = await loadProfiles(source, catalog);
    return new Workspace(path.resolve(source), path.resolve(output), catalog, profiles);
  }

  describe() {
    return {
      ...catalogSummary(this.catalog),
      plans: [...this.plans.values()].map(plan => describePlan(plan, this.catalog, this.channels)),
      channels: [...this.channels.values()]
    };
  }

  plan(id) {
    return reference(this.plans, key(id, 'plan'), 'plan');
  }

  async build(id) {
    const plan = this.plan(id);
    const compiled = await compileBuild(this.source, this.catalog, plan);
    const directory = await persistBuild(this.output, compiled);
    return {
      plan: id,
      build: compiled.report.build,
      directory,
      files: compiled.chunks.map(chunk => ({
        file: chunk.file,
        size: chunk.bytes.length
      }))
    };
  }

  async builds(id) {
    const plan = this.plan(id);
    const parent = path.join(this.output, 'builds', plan.id);
    let items;
    try {
      items = await readdir(parent, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }
    const builds = [];
    for (const item of items) {
      if (item.isDirectory() && /^[0-9a-f]{64}$/.test(item.name)) {
        const time = (await lstat(path.join(parent, item.name))).mtimeMs;
        builds.push({ id: item.name, builtAt: new Date(time).toISOString() });
      }
    }
    return builds.sort((a, b) => b.builtAt.localeCompare(a.builtAt) || a.id.localeCompare(b.id));
  }

  async inspect(id, buildId) {
    const plan = this.plan(id);
    const build = digest(buildId, 'build');
    const directory = path.join(this.output, 'builds', plan.id, build);
    let stat;
    try {
      stat = await lstat(directory);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
    if (!stat?.isDirectory()) {
      const error = new Error('Build directory is unavailable');
      error.code = 'MISSING';
      throw error;
    }
    const evidence = await collectEvidence(directory, this.source, this.catalog, plan);
    if (evidence.report && evidence.report.build !== build) {
      evidence.gaps.push({
        code: 'build-mismatch', message: 'Report disagrees with build directory identity',
        file: null, module: null
      });
    }
    const audit = classifyEvidence(evidence, this.catalog, this.channels.get(plan.channel));
    const gate = evaluateGate(audit);
    return { plan, evidence, audit, gate };
  }

  async review(id, build) {
    const { audit, gate } = await this.inspect(id, build);
    const tickets = createDocket(audit, this.catalog);
    return {
      audit,
      gate,
      tickets,
      summary: summarizeAudit(audit),
      entries: entryImpact(audit),
      features: featureCoverage(audit, this.catalog),
      next: nextAssignment(tickets)
    };
  }

  async file(id, build, file) {
    const { audit } = await this.inspect(id, build);
    const result = explainFile(audit, file, this.catalog);
    if (!result) {
      const error = new Error('File is outside the reviewed inventory');
      error.code = 'MISSING';
      throw error;
    }
    return result;
  }

  async compare(beforePlan, beforeBuild, afterPlan, afterBuild) {
    const before = await this.inspect(beforePlan, beforeBuild);
    const after = await this.inspect(afterPlan, afterBuild);
    return {
      ...compareAudits(before.audit, after.audit),
      beforeReview: before.gate.stamp,
      afterReview: after.gate.stamp
    };
  }

  async board(channel) {
    reference(this.channels, channel, 'channel');
    return loadBoard(this.output, channel);
  }

  async handoff(current) {
    const [before, after] = await Promise.all([
      this.inspect(current.beforePlan, current.beforeBuild),
      this.inspect(current.afterPlan, current.afterBuild)
    ]);
    const comparison = compareAudits(before.audit, after.audit);
    return recordHandoff(this.output, before, after, comparison, current);
  }

  async assign(id, build, stamp, team) {
    const { audit, gate } = await this.inspect(id, build);
    if (gate.stamp !== stamp) {
      const error = new Error('Evidence has changed since review');
      error.code = 'STALE';
      throw error;
    }
    if (team) {
      reference(this.catalog.teams, team, 'team');
    }
    const assignment = nextAssignment(createDocket(audit, this.catalog), team);
    return recordAssignment(this.output, gate, assignment);
  }

  async issue(id, build, stamp) {
    const context = await this.inspect(id, build);
    return issueDelivery(this.output, context.plan, context.gate, stamp, context.evidence, context.audit);
  }

  async history(channel) {
    reference(this.channels, channel, 'channel');
    const [current, history] = await Promise.all([
      currentDelivery(this.output, channel),
      releaseHistory(this.output, channel)
    ]);
    return { channel, current, history };
  }

  async activate(channel, receipt) {
    reference(this.channels, channel, 'channel');
    return switchDelivery(this.output, channel, receipt);
  }

  async demoAsset(id, build, file) {
    const { evidence, gate } = await this.inspect(id, build);
    if (!gate.canIssue || !evidence.files.has(file)) {
      const error = new Error('Unknown build asset');
      error.code = 'MISSING';
      throw error;
    }
    return evidence.files.get(file).bytes;
  }
}
