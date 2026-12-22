import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, scan } from './evidence.mjs';

const facts = {base:'abc', model:'unknown', scope:'item', command:'check', environment:'local', cause:'race', controlPassed:true, regressionPassed:true};
const bug = {...facts, kind:'bug', expected:'new', before:'old', after:'new'};
const perf = {...facts, kind:'performance', metric:'reads', input:'fixed', warmup:'one', smallCasePassed:true, minimumPercent:10};
const pairs = values => values.map(([before, after], i) => ({order:i%2?'BA':'AB', before, after, equivalent:true}));
const stable = pairs(Array(5).fill([100,80]));

test('requires a reproduced transition and clean control', () => {
  assert.equal(judge(bug).accepted,true);
  for (const change of [{before:'new'}, {after:'bad'}, {controlPassed:false}, {regressionPassed:undefined}])
    assert.equal(judge({...bug,...change}).accepted,false);
  assert.throws(()=>judge({...bug,expected:''}));
});

test('uses medians and the full baseline range', () => {
  const result=judge({...perf,pairs:stable});
  assert.equal(result.accepted,true);
  assert.equal(result.improvementPercent,20);
  assert.equal(judge({...perf,pairs:pairs([[100,80],[100,80],[100,80],[130,80],[100,80]])}).accepted,false);
  assert.equal(judge({...perf,pairs:pairs([[100,80],[100,80],[100,100],[100,100],[100,110]])}).accepted,false);
  assert.equal(judge({...perf,pairs:pairs(Array(6).fill([1,0]))}).accepted,true);
});

test('requires bounds, order, correctness and a small-case check', () => {
  for (const change of [{before:0},{after:-1},{after:Infinity},{before:'100'}])
    assert.throws(()=>judge({...perf,pairs:[{...stable[0],...change},...stable.slice(1)]}));
  for (const change of [{equivalent:false},{order:'BA'}])
    assert.equal(judge({...perf,pairs:[{...stable[0],...change},...stable.slice(1)]}).accepted,false);
  for (const change of [{smallCasePassed:false},{minimumPercent:21}])
    assert.equal(judge({...perf,pairs:stable,...change}).accepted,false);
  assert.throws(()=>judge({...perf,pairs:stable.slice(1)}));
  assert.throws(()=>judge({...perf,pairs:stable,minimumPercent:0}));
});

test('literal repository scope, dirty flag and CLI exit codes', t => {
  const repo=mkdtempSync(join(tmpdir(),'beastbane-'));
  t.after(()=>rmSync(repo,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:repo});
  git('init','-q');
  writeFileSync(join(repo,'x[1]'),'a');
  git('add','--','x[1]');
  git('-c','user.name=Runner','-c','user.email=runner@example.invalid','-c','commit.gpgsign=false','commit','-qm','base');
  assert.equal(scan(repo,'x[1]').dirty,false);
  assert.throws(()=>scan(repo,'../'));
  assert.throws(()=>scan(repo,'*'));
  const check=value=>{
    writeFileSync(join(repo,'record.json'),JSON.stringify(value));
    return spawnSync(process.execPath,[fileURLToPath(new URL('./evidence.mjs',import.meta.url)),'judge','record.json'],{cwd:repo}).status;
  };
  assert.equal(check(bug),0);
  assert.equal(check({...bug,before:'new'}),1);
  assert.equal(check({}),2);
  assert.equal(scan(repo,'.').dirty,true);
});

const task = {
  ...facts,kind:'workflow',workflow:'steps',goal:'open saved work',outcomeVerified:true,effectsPreserved:true,
  requiredActions:['confirm-link'],
  before:{actions:['open-menu','pick','confirm-link'],completed:true,obstacles:['reentry'],proof:'old-run'},
  after:{actions:['open-menu','confirm-link'],completed:true,obstacles:[],proof:'new-run'}
};
test('counts measured steps only for successful, equivalent paths',()=>{
  assert.equal(judge(task).savedActions,1);
  assert.equal(judge(task).accepted,true);
  for(const change of [{effectsPreserved:false},{controlPassed:false},{outcomeVerified:false},{regressionPassed:false},
    {after:{...task.after,completed:false}},{before:{...task.before,completed:false}},{after:{...task.after,proof:'old-run'}},
    {after:{...task.after,actions:['open-menu']}},{requiredActions:[],after:{...task.after,actions:['open-menu']}},
    {after:{...task.after,obstacles:['lost-input']}},{after:{...task.after,actions:task.before.actions}}]){
      assert.equal(judge({...task,...change}).accepted,false);
  }
  assert.throws(()=>judge({...task,requiredActions:null}));
  assert.throws(()=>judge({...task,before:{...task.before,proof:''}}));
});
test('usability needs observable recovery, not a style preference',()=>{
  const flow={...task,workflow:'usability',after:{...task.after,actions:task.before.actions}};
  assert.equal(judge(flow).accepted,true);
  assert.equal(judge({...flow,after:{...flow.after,actions:[...flow.after.actions,'extra']}}).accepted,false);
  assert.equal(judge({...flow,after:{...flow.after,obstacles:['reentry']}}).accepted,false);
  const broken={...flow,before:{...flow.before,completed:false}};
  assert.equal(judge(broken).savedActions,null);
  assert.equal(judge(broken).accepted,true);
});
test('automation requires a safe no-op, repeat, manual fallback and no external effects',()=>{
  const flow={...task,workflow:'automation',ambiguousInputSafe:true,repeatSafe:true,manualFallback:true,noExternalAction:true};
  assert.equal(judge(flow).accepted,true);
  for(const field of ['ambiguousInputSafe','repeatSafe','manualFallback','noExternalAction'])assert.equal(judge({...flow,[field]:false}).accepted,false);
  assert.throws(()=>judge({...flow,workflow:'unknown'}));
});
