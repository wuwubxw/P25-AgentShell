/* D: one operation at a time. DOM state is local and never included in the receipt. */
(function () {
  'use strict';
  let last = null;
  let busy = false;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const hardRisk = /支付|付款|转账|汇款|下单|结算|购买|扣款|充值|提现|删除|注销|授权|签约|同意协议|同意条款|密码|验证码|银行卡|pay|checkout|buy|purchase|transfer|delete|remove|placeorder|password|creditcard|ccnumber|onetimecode/;
  const submit = /提交|发送|发布|确认|确定|submit|send|publish|confirm/;
  const attr = (el, key) => el.getAttribute(key) || '';
  const clean = text => text.normalize('NFKC').toLowerCase().replace(/[\s\u200b-\u200f_-]/g, '');
  function risk(el, name, op, approved) {
    const form = el.form || el.closest('form');
    const own = clean([name, el.id, attr(el,'name'), attr(el,'aria-label'), attr(el,'title'),
      attr(el,'autocomplete'), attr(el,'placeholder'), el.type, attr(el,'formaction'),
      attr(el,'href'), op === 'click' ? el.textContent + ' ' + (el.value || '') : '',
      form ? attr(form,'action') : ''].join(' '));
    if (hardRisk.test(own) || el.closest('[inert]') || el.matches(':disabled') ||
        /^(javascript|data|file):/i.test(attr(el,'href').trim())) return true;
    if (op !== 'click') return false;
    if (form && (hardRisk.test(clean(form.innerText || '')) ||
        form.querySelector('input[type=password],input[autocomplete^="cc-"]'))) return true;
    return !approved && (submit.test(own) || (form && el.type === 'submit'));
  }

  function find(snapshot, step, context) {
    const page = {session:context.session, url:snapshot.url, title:snapshot.title};
    const current = context.observe(page);
    const match = row => row.id === step.targetId && row.operations.includes(step.operation);
    const old = snapshot.elements.find(match);
    const now = current.elements.find(match);
    if (!old || !now || now.name !== old.name || now.role !== old.role ||
        current.pageSession !== context.session) return {reason:'目标失效或被遮挡，未执行'};
    if (current.revision !== snapshot.revision) return {reason:'页面版本已变化，请重新确认任务'};
    const nodes = Array.from(document.querySelectorAll('[data-p25-id]'))
      .filter(el => attr(el,'data-p25-id') === step.targetId);
    return nodes.length === 1 ? {el:nodes[0], name:now.name} : {reason:'无法唯一定位目标，未执行'};
  }

  function notify(el) {
    for (const type of ['input','change']) el.dispatchEvent(new Event(type,{bubbles:true}));
  }
  function field(el, prop, value) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),prop)?.set;
    if (setter) setter.call(el,value);
    else el[prop] = value;
    notify(el);
  }
  function prepare(el, step) {
    const value = step.value;
    switch (step.operation) {
      case 'fill':
        if (!el.matches('input,textarea') || el.readOnly ||
            (el.maxLength >= 0 && value.length > el.maxLength)) return null;
        return {read:()=>el.value, write:v=>field(el,'value',v), goal:value};
      case 'select': {
        if (el.tagName !== 'SELECT' || el.multiple) return null;
        const options = Array.from(el.options).filter(o=>o.value === value || o.label.trim() === value);
        if (options.length !== 1 || options[0].matches(':disabled')) return null;
        const chosen = options[0];
        return {read:()=>el.options[el.selectedIndex] || null, goal:chosen,
          write:o=>{
            if (o && el.options[o.index] !== o) throw Error('OPTION_CHANGED');
            field(el,'selectedIndex',o ? o.index : -1);
          }};
      }
      case 'check': {
        if (!el.matches('input[type=checkbox],input[type=radio]') || el.indeterminate ||
            !['true','false'].includes(value) || (el.type === 'radio' && value === 'false')) return null;
        return {read:()=>el.checked, goal:value === 'true', irreversible:el.type === 'radio',
          write:v=>{ if (el.checked !== v) el.click(); }};
      }
      case 'scroll': {
        if (!['up','down'].includes(value)) return null;
        const delta = Math.max(1, Math.round(el.clientHeight * 0.8)) * (value === 'up' ? -1 : 1);
        const goal = Math.max(0,Math.min(el.scrollTop + delta,el.scrollHeight-el.clientHeight));
        return {read:()=>el.scrollTop, goal, write:v=>el.scrollTo({top:v,behavior:'instant'})};
      }
      default: return null;
    }
  }

  // Only observe the target or its explicitly associated control, never arbitrary page mutations.
  function clickProbe(el, name) {
    const control = document.getElementById(attr(el,'aria-controls'));
    const states = ['aria-expanded','aria-pressed','aria-selected'];
    const prior = states.map(k=>el.getAttribute(k));
    const details = el.tagName === 'SUMMARY' ? el.parentElement : null;
    const opened = details?.open;
    const cart = /加入购物车|加购|add to cart/i.test(name);
    const count = () => control?.isConnected && /^\d+$/.test(control.textContent.trim()) ?
      Number(control.textContent.trim()) : NaN;
    const before = count();
    const status = control?.textContent;
    return () => {
      if (cart) return count() === before + 1 ? '关联购物车数量已增加 1' : '';
      if (details?.isConnected && details.open !== opened) return '详情展开状态已改变';
      if (el.isConnected && states.some((k,i)=>['true','false'].includes(prior[i]) &&
          attr(el,k) === String(prior[i] === 'false'))) return '目标控件状态已切换';
      if (control?.isConnected && control.textContent !== status &&
          /^(已成功|操作成功|提交成功|保存成功|发送成功|success)$/i.test(control.textContent.trim())) return '关联控件已显示成功';
      return '';
    };
  }

  function live(context, url) {
    return !context.signal.aborted && window.P25Platform.session === context.session && location.href === url;
  }
  function token() {
    return Array.from(crypto.getRandomValues(new Uint32Array(4)), n=>n.toString(16).padStart(8,'0')).join('');
  }
  async function execute(args, ctx) {
    const {snapshot,step} = args;
    const result = (ok,summary,stop=true,receipt='') => ({
      version:1,pageSession:ctx.session,snapshotRevision:snapshot.revision,stepId:step.id,
      ok,summary,stop,canUndo:!!receipt,receipt
    });
    last = null;
    if (snapshot.pageSession !== ctx.session || !live(ctx,snapshot.url)) return result(false,'页面已切换或任务已停止');
    const found = find(snapshot,step,ctx);
    if (found.reason) return result(false,found.reason,false);
    const {el,name} = found;
    if (risk(el,name,step.operation,args.approvedSubmit === true)) return result(false,'安全拦截：敏感操作或缺少单独授权');
    if (!live(ctx,snapshot.url)) return result(false,'页面已切换或任务已停止');
    if (step.operation === 'click') {
      const probe = clickProbe(el,name);
      el.click();
      for (let i=0;i<24;i++) {
        await pause(60);
        if (!live(ctx,snapshot.url)) return result(false,'页面已变化或任务停止，点击结果未知');
        const evidence = probe();
        if (evidence) return result(true,evidence);
      }
      return result(false,'已发出点击，未检测到目标成功证据，请手动检查，勿重复点击');
    }
    const action = prepare(el,step);
    if (!action) return result(false,'控件不支持此操作或目标值无效，未执行',false);
    const before = action.read();
    if (before === action.goal) return step.operation === 'scroll' ?
      result(false,'已到滚动边界，位置未变化') : result(true,'当前已是目标状态，无需修改');
    const receipt = action.irreversible ? '' : token();
    action.write(action.goal);
    await pause(120);
    if (!live(ctx,snapshot.url) || !el.isConnected) return result(false,'操作后页面或目标已变化，结果未知');
    if (action.read() !== action.goal || (step.operation === 'fill' && el.validity?.valid === false)) {
      // Restore an invalid value only when it is still exactly our write.
      if (action.read() === action.goal && receipt && step.operation === 'fill') {
        action.write(before);
        await pause(100);
        if (live(ctx,snapshot.url) && el.isConnected && action.read() === before)
          return result(false,'输入未通过网页校验，已恢复原值');
      }
      return result(false,'操作结果与预期不符，已停止，请检查控件状态');
    }
    if (receipt) last = {receipt,session:ctx.session,url:snapshot.url,el,action,before,step,name};
    return result(true,'已核对' + ({fill:'输入框内容',check:'勾选状态',select:'所选选项',scroll:'滚动位置'})[step.operation],true,receipt);
  }

  async function undo(args,ctx) {
    const result = (ok,summary)=>({version:1,pageSession:ctx.session,ok,summary});
    const record = last;
    if (!record || !args.receipt || record.receipt !== args.receipt || args.pageSession !== ctx.session ||
        record.session !== ctx.session || !live(ctx,record.url)) return result(false,'撤销凭据已失效');
    last = null;
    const {el,action,before,step,name,url} = record;
    const current = ctx.observe({session:ctx.session,url,title:document.title});
    if (!el.isConnected || attr(el,'data-p25-id') !== step.targetId ||
        !current.elements.some(e=>e.id === step.targetId && e.name === name && e.operations.includes(step.operation)) ||
        risk(el,name,step.operation,false) || action.read() !== action.goal)
      return result(false,'目标或内容已改变，未覆盖当前状态');
    action.write(before);
    await pause(120);
    return live(ctx,url) && el.isConnected && action.read() === before ?
      result(true,'已恢复并核对操作前状态') : result(false,'无法确认恢复结果，请检查网页');
  }

  window.P25Platform.registerModule('executor',async (method,args,ctx)=>{
    if (busy || args?.version !== 1 || ctx.signal.aborted) throw Error('EXECUTOR_UNAVAILABLE');
    busy = true;
    try {
      if (method === 'execute') return await execute(args,ctx);
      if (method === 'undo') return await undo(args,ctx);
      throw Error('UNKNOWN_METHOD');
    } finally { busy = false; }
  },{version:'1.0.0',methods:['execute','undo']});
})();
