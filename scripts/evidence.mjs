#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function scan(repo, scope) {
  const git = (...args) => execFileSync('git', ['-C', repo, '--literal-pathspecs', ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (!scope || isAbsolute(scope) || scope.split(/[\\/]/).includes('..')) throw Error('Use a relative repository path');
  const root = realpathSync(git('rev-parse', '--show-toplevel').trim());
  if (relative(root, realpathSync(repo))) throw Error('Start at the Git root');
  const files = git('ls-files', '-z', '--', scope).split('\0').filter(Boolean);
  if (!files.length) throw Error('No tracked files in scope');
  return {
    base: git('rev-parse', '--verify', 'HEAD').trim(), scope, tracked: files.length,
    dirty: Boolean(git('status', '--porcelain', '--untracked-files=normal')),
    sample: files.slice(0, 20),
    history: git('log', '-10', '--format=%h %cs', '--', scope).trim().split('\n').filter(Boolean)
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const center = Math.floor(sorted.length / 2);
  return (sorted[center] + sorted[sorted.length - 1 - center]) / 2;
}

// Count actions along the same path. A failed path is never a zero-step success.
function judgeWorkflow(record, reasons) {
  const {workflow,before,after,requiredActions,goal}=record;
  const actionList=xs=>Array.isArray(xs)&&xs.every(x=>typeof x==='string'&&/^[a-z][a-z0-9-]{0,79}$/.test(x));
  if(!['usability','steps','automation'].includes(workflow))throw Error('Choose a workflow');
  if(typeof goal!=='string'||!goal.trim()||!actionList(requiredActions))throw Error('Missing goal or protected actions');
  for(const row of [before,after]){
    if(!row||typeof row.completed!=='boolean'||!actionList(row.actions)||!actionList(row.obstacles)||
      typeof row.proof!=='string'||!row.proof.trim())throw Error('Missing observed workflow or proof');
  }
  if(before.proof===after.proof)reasons.push('separate before and after proof required');
  if(!after.completed)reasons.push('goal not reached');
  if(record.outcomeVerified!==true||record.effectsPreserved!==true)reasons.push('outcome or effects not verified');
  const protectedSteps=row=>row.actions.filter(x=>requiredActions.includes(x)||/^(?:approve|confirm|consent|permission|authorize|review)(?:-|$)/.test(x));
  const mandatory=protectedSteps(before);
  if(JSON.stringify(mandatory)!==JSON.stringify(protectedSteps(after))||requiredActions.some(x=>!mandatory.includes(x)))reasons.push('protected action missing or changed');
  const remaining=before.obstacles.slice();
  for(const name of after.obstacles){
    const index=remaining.indexOf(name);
    if(index<0)reasons.push('new obstacle');
    else remaining.splice(index,1);
  }
  const saved=before.completed&&after.completed?before.actions.length-after.actions.length:null;
  if(saved!==null && saved<0)reasons.push('more actions required');
  if(workflow==='steps' && !(saved>0))reasons.push('no comparable step reduction');
  if(workflow==='usability' && before.completed && !remaining.length)reasons.push('no observed obstacle removed');
  if(workflow==='automation'){
    if(!(saved>0)&&!remaining.length&&before.completed)reasons.push('no observed improvement');
    for(const key of ['manualFallback','ambiguousInputSafe','repeatSafe','noExternalAction']){
      if(record[key]!==true)reasons.push('missing safeguard: '+key);
    }
  }
  return {accepted:reasons.length===0,reasons,workflow,savedActions:saved,removedObstacles:remaining.length};
}

export function judge(record) {
  const reasons = [];
  const requireText = (key) => {
    if (typeof record[key] !== 'string' || !record[key].trim()) throw Error('Missing ' + key);
  };
  for (const key of ['base', 'model', 'scope', 'command', 'environment', 'cause']) requireText(key);
  if (record.controlPassed !== true) reasons.push('control failed or missing');
  if (record.regressionPassed !== true) reasons.push('regression checks failed or missing');
  if (record.kind === 'workflow') return judgeWorkflow(record, reasons);
  if (record.kind === 'bug') {
    requireText('expected');
    requireText('before');
    requireText('after');
    if (record.before === record.expected || record.after !== record.expected) reasons.push('failure to pass transition missing');
    return { accepted: !reasons.length, reasons };
  }
  if (record.kind !== 'performance') throw Error('Unknown kind');
  for (const key of ['metric', 'input', 'warmup']) requireText(key);
  const { pairs, minimumPercent } = record;
  if (!Number.isFinite(minimumPercent) || minimumPercent <= 0 || minimumPercent > 100) throw Error('Set minimumPercent in (0,100]');
  if (!Array.isArray(pairs) || pairs.length < 5) throw Error('Require at least five pairs');
  if (record.smallCasePassed !== true) reasons.push('small workload failed or missing');
  for (const [i, pair] of pairs.entries()) {
    if (!Number.isFinite(pair.before) || pair.before <= 0 || !Number.isFinite(pair.after) || pair.after < 0)
      throw Error('Invalid measurement in pair ' + (i + 1));
    if (pair.order !== (i % 2 ? 'BA' : 'AB')) reasons.push('pair order ' + (i + 1));
    if (pair.equivalent !== true) reasons.push('unverified output in pair ' + (i + 1));
  }
  const baseline = pairs.map(p => p.before);
  const before = median(baseline);
  const after = median(pairs.map(p => p.after));
  const improvementPercent = (before - after) / before * 100;
  const noisePercent = (Math.max(...baseline) - Math.min(...baseline)) / before * 100;
  if (!(improvementPercent >= minimumPercent && improvementPercent > noisePercent)) reasons.push('too small or noisy');
  if (pairs.filter(p => p.after < p.before).length <= pairs.length / 2) reasons.push('no majority of paired wins');
  return { accepted: !reasons.length, reasons, before, after, improvementPercent, noisePercent };
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const [op, target, scope] = process.argv.slice(2);
    if (op !== 'scan' && op !== 'judge') throw Error('Usage: scan REPO PATH | judge RECORD.json');
    const result = op === 'scan' ? scan(target, scope) : judge(JSON.parse(readFileSync(target, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (result.accepted === false) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Malformed evidence JSON' : error.message);
    process.exitCode = 2;
  }
}
