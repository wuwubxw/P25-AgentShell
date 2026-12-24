import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require(process.env.P25_TYPESCRIPT || 'D:/DevEco Studio/tools/ohpm/node_modules/typescript/lib/typescript.js');
const cache = new Map();
function load(name) {
 if (cache.has(name)) return cache.get(name);
 const source = fs.readFileSync(new URL('../entry/src/main/ets/platform/'+name+'.ets', import.meta.url),'utf8');
 const code = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
 const module = {exports:{}};
 vm.runInNewContext(code,{module,exports:module.exports,require:p=>load(p.replace('./','')),setTimeout:(fn,delay)=>setTimeout(fn,Math.min(delay,50)),clearTimeout});
 cache.set(name,module.exports);return module.exports;
}
const {AssistantSession}=load('AssistantSession');
const page={session:'page-1',url:'https://example.test/',title:'测试页面'};
const snapshot=()=>({version:1,pageSession:page.session,url:page.url,title:'测试',revision:'rev-1',summary:'一个可以填写姓名的页面',elements:[{id:'name',role:'textbox',name:'姓名',operations:['fill']}]});
const reply=(kind='answer',source='local')=>({version:1,pageSession:page.session,snapshotRevision:'rev-1',kind,source,text:'测试接口返回的回答',steps:kind==='plan'?[{id:'s1',operation:'fill',targetId:'name',value:'测试',expected:'姓名已填入'}]:[]});
const result=()=>({version:1,pageSession:page.session,snapshotRevision:'rev-1',stepId:'s1',ok:true,summary:'已检查字段',canUndo:true,receipt:'opaque-receipt'});
function harness(t,patch={}) {
 const calls={observe:0,think:0,execute:0,undo:0,cancel:0};let state;
 const cancel=()=>calls.cancel++;
 const ports={observer:{snapshot:async()=>{calls.observe++;return snapshot();},cancel},reasoner:{name:'C-test',version:'1.0.0',respond:async req=>{calls.think++;return reply(req.mode==='task'?'plan':'answer');},cancel},executor:{execute:async()=>{calls.execute++;return result();},undo:async()=>{calls.undo++;return {version:1,pageSession:page.session,ok:true,summary:'已恢复'};},cancel},...patch};
 const session=new AssistantSession(ports,s=>state=s);
 session.connect(page,true,true);
 t.after(()=>session.clear());
 return {session,calls,ports,get state(){return state;}};
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};

test('D native policy prevents financial execution even if planner requests it',async t=>{
 const h=harness(t);
 h.ports.observer.snapshot=async()=>({...snapshot(),elements:[{id:'pay',name:'立即付款',role:'button',operations:['click']}]});
 h.ports.reasoner.respond=async()=>({...reply('plan'),steps:[{id:'a',targetId:'pay',operation:'click',value:'',expected:'ok'}]});
 await h.session.submit('点击付款','task');await h.session.confirm();
 assert.equal(h.calls.execute,0);assert.equal(h.state.phase,'error');assert.match(h.state.messages.at(-1).text,/安全拦截/);
});
test('D separate consent does not replay completed steps and uses refreshed revision',async t=>{
 const h=harness(t);let count=0;const seen=[];
 h.ports.observer.snapshot=async()=>({...snapshot(),revision:'rev-'+(++count),elements:[...snapshot().elements,
   {id:'send',name:'提交反馈',role:'button',operations:['click']}]});
 h.ports.reasoner.respond=async()=>({...reply('plan'),steps:[...reply('plan').steps,
   {id:'s2',targetId:'send',operation:'click',value:'',expected:'反馈已提交'}]});
 h.ports.executor.execute=async req=>{seen.push([req.step.id,req.approvedSubmit,req.snapshot.revision]);
   return {...result(),stepId:req.step.id,snapshotRevision:req.snapshot.revision};};
 await h.session.submit('填写姓名并提交反馈','task');await h.session.confirm();
 assert.equal(h.state.phase,'authorize');assert.equal(seen.length,1);
 await h.session.confirm();assert.equal(h.state.phase,'completed');
 assert.deepEqual(seen,[['s1',false,'rev-1'],['s2',true,'rev-2']]);
});

test('missing B/C is explicit, keeps user message and calls no fake model',async t=>{
 const h=harness(t,{reasoner:undefined});h.session.connect(page,false,false);
 await h.session.submit('这个网页写了什么？');assert.equal(h.state.phase,'blocked');
 assert.match(h.state.detail,/网页理解（B）/);assert.match(h.state.detail,/问答与规划（C）/);
 assert.equal(h.calls.observe,0);assert.equal(h.state.messages[0].role,'user');assert.equal(h.state.messages.some(m=>m.role==='assistant'),false);
});
test('answer receives the actual bounded page snapshot and completes the conversation',async t=>{
 let input;const h=harness(t,{reasoner:{respond:async request=>{input=request;return reply();},cancel(){}}});
 await h.session.submit('概括当前网页');assert.equal(input.snapshot.summary,snapshot().summary);
 assert.equal(input.question,'概括当前网页');assert.equal(h.state.phase,'completed');assert.equal(h.state.busy,false);assert.equal(h.state.messages.at(-1).role,'assistant');
});
test('invalid B payloads, duplicate targets and old page identity never reach C',async t=>{
 for(const invalid of [null,{...snapshot(),pageSession:'old'},{...snapshot(),url:'https://else.test/'},{...snapshot(),summary:'x'.repeat(6001)},{...snapshot(),elements:[snapshot().elements[0],snapshot().elements[0]]}]){
  const h=harness(t,{observer:{snapshot:async()=>invalid,cancel(){}}});await h.session.submit('问题');assert.equal(h.state.phase,'error');assert.equal(h.calls.think,0);assert.equal(h.calls.execute,0);
 }
});
test('a plan is previewed, executes only after confirmation and returns an undo receipt',async t=>{
 const h=harness(t);await h.session.submit('填写姓名','task');assert.equal(h.state.phase,'confirm');assert.equal(h.state.canConfirm,true);assert.equal(h.calls.execute,0);
 await h.session.confirm();assert.equal(h.calls.execute,1);assert.equal(h.state.stepResults.length,1);assert.equal(h.state.canUndo,true);
 await h.session.undo();assert.equal(h.calls.undo,1);assert.equal(h.state.canUndo,false);assert.match(h.state.messages.at(-1).text,/已恢复/);
 await h.session.undo();assert.equal(h.calls.undo,1);
});
test('C plan remains previewable when D is missing, but cannot be confirmed',async t=>{
 const h=harness(t);h.session.connect(page,true,false);
 await h.session.submit('填写姓名','task');assert.equal(h.calls.think,1);assert.equal(h.state.steps.length,1);
 assert.equal(h.state.phase,'blocked');assert.equal(h.state.canConfirm,false);assert.match(h.state.detail,/仅供预览/);
 await h.session.confirm();assert.equal(h.calls.execute,0);
});
test('rejecting a plan prevents a stale confirmation from executing it',async t=>{
 const h=harness(t);await h.session.submit('填写姓名','task');h.session.cancel();await h.session.confirm();assert.equal(h.calls.execute,0);assert.equal(h.state.phase,'cancelled');
});
test('stop ignores a late C answer and releases the busy state',async t=>{
 const pending=deferred();const h=harness(t,{reasoner:{respond:()=>pending.promise,cancel(){}}});const task=h.session.submit('问题');await new Promise(r=>setImmediate(r));
 assert.equal(h.state.phase,'thinking');h.session.cancel();pending.resolve(reply());await task;
 assert.equal(h.state.phase,'cancelled');assert.equal(h.state.busy,false);assert.equal(h.state.messages.some(m=>m.role==='assistant'),false);
});
test('navigation during B invalidates the run even when the new URL is identical',async t=>{
 const pending=deferred();const h=harness(t,{observer:{snapshot:()=>pending.promise,cancel(){}}});const task=h.session.submit('旧页面问题');
 h.session.pageChanged();h.session.connect({...page,session:'page-2'},true,true);pending.resolve(snapshot());await task;
 assert.equal(h.calls.think,0);assert.equal(h.calls.execute,0);assert.equal(h.state.busy,false);
});
test('navigation during D discards a late result and offers no old-page undo',async t=>{
 const pending=deferred();const h=harness(t,{executor:{execute:()=>pending.promise,undo:async()=>{throw Error('must not undo');},cancel(){}}});
 await h.session.submit('填写','task');const task=h.session.confirm();h.session.pageChanged();pending.resolve(result());await task;
 assert.equal(h.state.canUndo,false);assert.equal(h.state.busy,false);assert.equal(h.state.stepResults.length,0);
});
test('unknown actions, nonexistent targets, wrong revisions and mock plans are blocked',async t=>{
 const plan=reply('plan');
 for(const invalid of [{...plan,snapshotRevision:'old'},{...plan,source:'mock'},{...plan,steps:[{...plan.steps[0],operation:'eval'}]},{...plan,steps:[{...plan.steps[0],targetId:'unknown'}]}]){
  const h=harness(t,{reasoner:{respond:async()=>invalid,cancel(){}}});await h.session.submit('执行','task');assert.equal(h.state.phase,'error');assert.equal(h.state.canConfirm,false);assert.equal(h.calls.execute,0);
 }
});
test('malformed D success is not displayed as task success and cannot be undone',async t=>{
 const h=harness(t,{executor:{execute:async()=>({...result(),stepId:'wrong'}),undo(){throw Error('must not undo');},cancel(){}}});
 await h.session.submit('执行','task');await h.session.confirm();assert.equal(h.state.phase,'error');assert.equal(h.state.canUndo,false);assert.equal(h.state.stepResults.length,0);
});
test('a failed D step is re-observed and C can preview a replacement plan',async t=>{
 let observations=0;const latest={...snapshot(),revision:'rev-2',elements:[{id:'alternate',role:'textbox',name:'备用姓名',operations:['fill']}]};
 const h=harness(t,{
  observer:{snapshot:async()=>++observations===1?snapshot():latest,cancel(){}},
  reasoner:{name:'C-replan',version:'1.0.0',respond:async()=>reply('plan'),replan:async request=>({version:1,pageSession:page.session,
   snapshotRevision:request.snapshot.revision,kind:'plan',source:'local',text:'已生成替代计划',
   steps:[{id:'retry-1',operation:'fill',targetId:'alternate',value:'测试',expected:'备用姓名已填入'}]}),cancel(){}},
  executor:{execute:async request=>({...result(),stepId:request.step.id,ok:false,summary:'原目标已失效',canUndo:false,receipt:''}),undo(){throw Error('must not undo');},cancel(){}}
 });
 await h.session.submit('填写姓名','task');await h.session.confirm();
 assert.equal(observations,2);assert.equal(h.state.phase,'confirm');assert.equal(h.state.canConfirm,true);
 assert.equal(h.state.steps[0].targetId,'alternate');assert.match(h.state.detail,/重新规划/);
});
test('a failed step with an undo receipt is not replanned or duplicated',async t=>{
 let observations=0,replans=0;const h=harness(t,{
  observer:{snapshot:async()=>{observations++;return snapshot();},cancel(){}},
  reasoner:{name:'C-safe',version:'1.0.0',respond:async()=>reply('plan'),replan:async()=>{replans++;throw Error('must not replan');},cancel(){}},
  executor:{execute:async request=>({...result(),stepId:request.step.id,ok:false,summary:'可能已写入',canUndo:true,receipt:'partial'}),
   undo:async()=>({version:1,pageSession:page.session,ok:true,summary:'已恢复'}),cancel(){}}
 });
 await h.session.submit('填写姓名','task');await h.session.confirm();
 assert.equal(observations,1);assert.equal(replans,0);assert.equal(h.state.phase,'error');assert.equal(h.state.canUndo,true);
});
test('mock answers are labelled and fixture sources cannot enter the normal mode',async t=>{
 const h=harness(t,{reasoner:{respond:async()=>reply('answer','mock'),cancel(){}}});await h.session.submit('问答');assert.match(h.state.messages.at(-1).text,/模拟回应/);
 const g=harness(t,{reasoner:{respond:async()=>reply('answer','fixture'),cancel(){}}});await g.session.submit('问答');assert.equal(g.state.phase,'error');
});
test('bounded conversations, input limits and a watchdog prevent stuck or oversized frontend state',async t=>{
 const h=harness(t);await assert.rejects(h.session.submit('x'.repeat(1201)),/BAD_ASSISTANT_INPUT/);
 for(let i=0;i<25;i++) await h.session.submit('问题'+i);
 assert.equal(h.state.messages.length,40);
 const g=harness(t,{reasoner:{respond:()=>new Promise(()=>{}),cancel(){}}});g.session.submit('一直等待');await new Promise(r=>setTimeout(r,90));
 assert.equal(g.state.phase,'error');assert.equal(g.state.busy,false);assert.match(g.state.detail,/超过 30 秒/);
});
test('B/D web adapters serialize all contract data and route to the named methods',async()=>{
 const {WebObserverAdapter,WebExecutorAdapter}=load('AssistantAdapters');const calls=[];
 const platform={callModule:async(module,method,args)=>{calls.push({module,method,args:JSON.parse(args)});return JSON.stringify(method==='snapshot'?snapshot():method==='execute'?result():{version:1,pageSession:page.session,ok:true,summary:'恢复'});},cancelAll(){calls.push('cancel');}};
 await new WebObserverAdapter(platform).snapshot(page);
 const d=new WebExecutorAdapter(platform);await d.execute({version:1,snapshot:snapshot(),step:reply('plan').steps[0]});await d.undo({version:1,pageSession:page.session,receipt:'opaque-receipt'});d.cancel();
 assert.equal(calls[0].method,'snapshot');assert.equal(calls[0].args.session,page.session);assert.equal(calls[1].module,'executor');assert.equal(calls[1].args.snapshot.revision,'rev-1');assert.equal(calls[2].args.receipt,'opaque-receipt');assert.equal(calls[3],'cancel');
});

test('model configuration and bounded history reach C, while navigation isolates old conversation',async t=>{
 let input;
 const h=harness(t,{reasoner:{respond:async req=>{input=req;return reply();},cancel(){}}});
 h.session.configureModelEndpoint(' https://relay.test/ask ');
 await h.session.submit('第一个问题');assert.equal(input.modelEndpoint,'https://relay.test/ask');assert.equal(input.history.length,0);
 await h.session.submit('继续解释');assert.equal(input.history.length,2);assert.equal(input.history[0].text,'第一个问题');
 h.session.pageChanged();h.session.connect({...page,session:'page-2'},true,true);
 h.ports.observer.snapshot=async()=>({...snapshot(),pageSession:'page-2'});
 h.ports.reasoner.respond=async req=>{input=req;return {...reply(),pageSession:'page-2'};};
 await h.session.submit('新页面的问题');assert.equal(input.history.length,0);assert.equal(h.state.phase,'completed');
});
