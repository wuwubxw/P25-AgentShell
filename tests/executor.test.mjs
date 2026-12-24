import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {webcrypto} from 'node:crypto';

const source = fs.readFileSync(new URL('../entry/src/main/resources/rawfile/modules/executor.js',import.meta.url),'utf8');
function harness(operation='fill',name='姓名') {
  let handler;
  const attrs = {'data-p25-id':'p25-1','aria-controls':'counter'};
  const output = {isConnected:true,textContent:'1'};
  const el = {id:'test', type:'text',value:'张三',isConnected:true,checked:false,scrollTop:0,
    scrollHeight:500,clientHeight:100,scrollTo({top}){this.scrollTop=top;},
    getAttribute:k=>attrs[k]??null,closest:()=>null,
    matches:s=>s==='input,textarea'||s.includes('checkbox'),dispatchEvent(){},
    click(){this.checked=!this.checked;}};
  const snapshot = {version:1,pageSession:'session',url:'https://test.invalid/',revision:'r1',title:'测试',
    elements:[{id:'p25-1',role:'test',name,operations:[operation]}]};
  const step = {operation,id:'one',targetId:'p25-1',value:'李四',expected:'状态变化'};
  const ctx = {session:'session',signal:{aborted:false},observe:()=>snapshot};
  const window = {P25Platform:{session:'session',registerModule(n,h){assert.equal(n,'executor');handler=h;}}};
  const document = {title:'测试',querySelectorAll:()=>[el],getElementById:()=>output};
  vm.runInNewContext(source,{window,document,location:{href:snapshot.url},Event,crypto:webcrypto,setTimeout:fn=>queueMicrotask(fn)});
  return {el,output,ctx,document,snapshot,step,attrs,
    run:(value='李四',approvedSubmit=false)=>handler('execute',{version:1,snapshot,step:{...step,value},approvedSubmit},ctx),
    undo:receipt=>handler('undo',{version:1,pageSession:'session',receipt},ctx)};
}
test('D fill and single-use receipt, no original contents in result',async()=>{
  const h=harness(),r=await h.run();
  assert.ok(r.ok && r.canUndo);assert.equal(h.el.value,'李四');assert.ok(!JSON.stringify(r).includes('张三'));
  assert.equal((await h.undo('forged')).ok,false);assert.ok((await h.undo(r.receipt)).ok);
  assert.equal(h.el.value,'张三');assert.equal((await h.undo(r.receipt)).ok,false);
});
test('D undo preserves later edits',async()=>{
  const h=harness(),r=await h.run();h.el.value='王五';
  assert.equal((await h.undo(r.receipt)).ok,false);assert.equal(h.el.value,'王五');
});
test('D invalid input restores old state',async()=>{
  const h=harness();h.el.validity={valid:false};
  assert.match((await h.run()).summary,/已恢复/);assert.equal(h.el.value,'张三');
});
test('D stale revision, duplicate target, wrong session and cancellation never write',async()=>{
  const h=harness();h.ctx.observe=()=>({...h.snapshot,revision:'changed'});
  assert.equal((await h.run()).ok,false);
  h.ctx.observe=()=>h.snapshot;h.document.querySelectorAll=()=>[h.el,h.el];
  assert.equal((await h.run()).ok,false);
  h.document.querySelectorAll=()=>[h.el];h.ctx.session='other';assert.equal((await h.run()).ok,false);
  h.ctx.signal.aborted=true;await assert.rejects(h.run());assert.equal(h.el.value,'张三');
});
test('D DOM payment hint overrides benign label and submit approval',async()=>{
  const h=harness('click','确定');h.el.id='pay-button';
  assert.match((await h.run('',true)).summary,/安全拦截/);assert.equal(h.el.checked,false);
});
test('D rejects submission without per-step authorization and checks the linked result',async()=>{
  const h=harness('click','提交反馈');
  let clicks=0;
  h.el.click=()=>{clicks++;h.output.textContent='提交成功';};
  assert.equal((await h.run('')).ok,false);
  assert.equal(clicks,0);
  assert.ok((await h.run('',true)).ok);
  assert.equal(clicks,1);
});
test('D rejects undo across sessions or after the element is replaced',async()=>{
  const h=harness(),r=await h.run();
  h.ctx.session='other';
  assert.equal((await h.undo(r.receipt)).ok,false);
  h.ctx.session='session';h.el.isConnected=false;
  assert.equal((await h.undo(r.receipt)).ok,false);
  assert.equal(h.el.value,'李四');
});
test('D cancels pending click checks without issuing another click',async()=>{
  const h=harness('click','加入购物车');let clicks=0;
  h.el.click=()=>{clicks++;h.ctx.signal.aborted=true;};
  const r=await h.run('');
  assert.ok(!r.ok && r.stop && !r.canUndo);
  assert.equal(clicks,1);
});
test('D cart counter and no response are distinct and never retried',async()=>{
  const h=harness('click','加入购物车');let calls=0;
  h.el.click=()=>{calls++};const r=await h.run('');
  assert.ok(!r.ok && r.stop && !r.canUndo);assert.equal(calls,1);
  h.el.click=()=>queueMicrotask(()=>h.output.textContent='2');assert.ok((await h.run('')).ok);
});
test('D check and scroll restore prior state',async()=>{
  for(const [op,val,prop,expected] of [['check','true','checked',true],['scroll','down','scrollTop',80]]){
    const h=harness(op),old=h.el[prop],r=await h.run(val);
    assert.ok(r.ok);assert.equal(h.el[prop],expected);assert.ok((await h.undo(r.receipt)).ok);assert.equal(h.el[prop],old);
  }
});
test('D select by label, reject ambiguous label and restore selection',async()=>{
  const h=harness('select');Object.assign(h.el,{tagName:'SELECT',selectedIndex:0,
    options:['北京','上海'].map((label,index)=>({label,index,value:String(index),matches:()=>false}))});
  const r=await h.run('上海');assert.ok(r.ok);assert.equal(h.el.selectedIndex,1);
  assert.ok((await h.undo(r.receipt)).ok);assert.equal(h.el.selectedIndex,0);
  h.el.options[0].label='上海';assert.equal((await h.run('上海')).ok,false);
});
