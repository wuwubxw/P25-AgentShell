import { AssistantStep, PageElement, PageSnapshot } from './AssistantContracts';

// C's internal DSL. The public A/D boundary remains AssistantStep v1; these
// fields retain the pre/post-condition and retry semantics used while planning.
export interface ActionCondition {
  kind: string;
  value: string;
}

export interface ActionSpec {
  id: string;
  type: string;
  sid: string;
  args: string;
  precondition: ActionCondition;
  expect: ActionCondition;
  maxRetries: number;
}

export interface PlannerDecision {
  status: string;
  message: string;
  actions: ActionSpec[];
  candidates: string[];
}

interface ScoredTarget {
  element: PageElement;
  score: number;
}

interface TargetSelection {
  element: PageElement | undefined;
  error: PlannerDecision | undefined;
}

function compact(value: string): string {
  return value.replace(/[\s\u3000]+/g, '').toLocaleLowerCase();
}

function bounded(value: string, limit: number): string {
  return value.length <= limit ? value : value.slice(0, limit);
}

export class IntentPlanner {
  private cancelled: boolean = false;

  cancel(): void { this.cancelled = true; }

  reset(): void { this.cancelled = false; }

  private cancelledDecision(): PlannerDecision {
    return { status: 'cancelled', message: '规划已取消。', actions: [], candidates: [] };
  }

  private decision(status: string, message: string, actions: ActionSpec[] = [], candidates: string[] = []): PlannerDecision {
    return { status: status, message: bounded(message, 1000), actions: actions, candidates: candidates.slice(0, 6) };
  }

  private splitClauses(question: string): string[] {
    return question
      .replace(/(?:然后|接着|随后|之后|最后|并且|再)/g, '，')
      .replace(/(?:并|后)(?=(?:点击|打开|进入|加入购物车|添加到购物车|勾选|选择|填写|输入|搜索))/g, '，')
      .split(/[，,；;。\n]+/)
      .map((part) => part.trim().replace(/^(?:请先|先)/, ''))
      .filter((part) => part.length > 0);
  }

  private isPaymentConstraint(clause: string): boolean {
    return /(?:别|不要|不准|禁止|无需|不用)(?:去|点击|进行)?(?:支付|付款|下单|提交订单|结算)/.test(compact(clause));
  }

  private isNegativeAction(clause: string): boolean {
    return /(?:别|不要|不准|禁止|无需|不用).*(?:点击|打开|进入|加入购物车|添加到购物车|填写|输入|选择|勾选|提交|保存)/
      .test(compact(clause));
  }

  private hasPaymentConstraint(question: string): boolean {
    return this.isPaymentConstraint(question);
  }

  private isPaymentTarget(name: string): boolean {
    return /(?:支付|付款|立即购买|下单|提交订单|去结算|确认订单)/.test(compact(name));
  }

  private operationOf(clause: string): string {
    const value = compact(clause);
    if (/(?:滚动|下拉|上拉|往下|向下|往上|向上|翻到)/.test(value)) { return 'scroll'; }
    if (/(?:取消勾选|取消选择|勾选|打勾|同意条款|选中复选)/.test(value)) { return 'check'; }
    if (/(?:选择|切换到|设为|选为)/.test(value)) { return 'select'; }
    // An explicit click verb wins over a noun such as “搜索” in “点击搜索”.
    if (/(?:点击|打开|进入|添加到购物车|加入购物车|加购物车|提交|保存|登录|注册|下一步|确认|关闭)/.test(value)) {
      return 'click';
    }
    if (/(?:填写|填入|输入|搜索|查找|检索)/.test(value)) { return 'fill'; }
    return '';
  }

  private semanticWords(clause: string, operation: string): string[] {
    const value = compact(clause);
    const words: string[] = [];
    const known = ['搜索', '关键词', '姓名', '名字', '邮箱', '手机号', '电话', '地址', '城市', '地区',
      '购物车', '加入购物车', '同意', '条款', '提交', '保存', '登录', '注册', '下一步', '确认', '关闭',
      '分类', '首页', '页面'];
    known.forEach((word) => { if (value.includes(word)) { words.push(word); } });
    if (operation === 'fill' && /(?:搜索|查找|检索)/.test(value)) { words.push('搜索'); }
    if (operation === 'click' && /(?:添加到购物车|加入购物车|加购物车)/.test(value)) { words.push('加入购物车'); words.push('购物车'); }
    if (operation === 'scroll') { words.push('页面'); words.push('滚动区'); }
    return words;
  }

  private scoreTarget(element: PageElement, clause: string, operation: string): number {
    if (!element.operations.includes(operation)) { return -1; }
    const source = compact(clause);
    const name = compact(element.name);
    const addCart = /(?:添加到购物车|加入购物车|加购物车)/.test(source);
    const openCart = /(?:打开|进入|查看)(?:我的)?购物车/.test(source);
    const addTarget = /(?:添加到购物车|加入购物车|加购物车)/.test(name);
    if (operation === 'click' && ((addCart && !addTarget) || (openCart && addTarget))) { return -1; }
    let score = 0;
    if (name.length > 0 && source.includes(name)) { score += 100 + Math.min(name.length, 20); }
    this.semanticWords(clause, operation).forEach((word) => {
      const token = compact(word);
      if (name.includes(token) || token.includes(name)) { score += 18; }
    });
    if (operation === 'fill' && /(?:搜索|查找|检索)/.test(source) &&
      (element.role === 'searchbox' || name.includes('搜索') || name.includes('关键词'))) { score += 35; }
    if (operation === 'click' && /(?:添加到购物车|加入购物车|加购物车)/.test(source) && name.includes('购物车')) { score += 45; }
    if (operation === 'check' && /(?:同意|条款)/.test(source) && /(?:同意|条款)/.test(name)) { score += 30; }
    if (operation === 'select' && /(?:城市|地区)/.test(source) && /(?:城市|地区)/.test(name)) { score += 30; }
    return score;
  }

  private chooseTarget(snapshot: PageSnapshot, clause: string, operation: string, forbidPayment: boolean,
    excludedIds: string[]): TargetSelection {
    const scored: ScoredTarget[] = snapshot.elements
      .filter((element) => element.operations.includes(operation) && !excludedIds.includes(element.id) &&
        !(forbidPayment && this.isPaymentTarget(element.name)))
      .map((element): ScoredTarget => ({ element: element, score: this.scoreTarget(element, clause, operation) }))
      .sort((left, right) => right.score - left.score);
    if (scored.length === 0) {
      return { element: undefined,
        error: this.decision('clarify', `当前页面没有可用于“${clause}”的目标，请换一种说法或刷新页面。`) };
    }
    if (scored.length === 1) {
      if (scored[0].score <= 0) {
        return { element: undefined,
          error: this.decision('clarify', `唯一可操作元素“${scored[0].element.name || scored[0].element.role}”与“${clause}”不匹配，请明确目标。`) };
      }
      return { element: scored[0].element, error: undefined };
    }
    const best = scored[0];
    const second = scored[1];
    if (best.score <= 0 || best.score === second.score) {
      const names = scored.slice(0, 6).map((item) => item.element.name || item.element.role);
      return { element: undefined,
        error: this.decision('clarify', `“${clause}”对应多个目标，请明确要操作：${names.join('、')}。`, [], names) };
    }
    return { element: best.element, error: undefined };
  }

  private quotedValue(clause: string): string {
    const match = /[“\"']([^”\"']+)[”\"']/.exec(clause);
    return match ? match[1].trim() : '';
  }

  private actionValue(clause: string, target: PageElement, operation: string): string {
    if (operation === 'check') { return /(?:取消勾选|取消选择|不要勾选)/.test(compact(clause)) ? 'false' : 'true'; }
    if (operation === 'scroll') {
      if (/(?:往上|向上|上拉)/.test(compact(clause))) { return 'up'; }
      return 'down';
    }
    if (operation === 'click') { return ''; }
    const quoted = this.quotedValue(clause);
    if (quoted.length > 0) { return quoted; }
    let value = clause.trim();
    value = value.replace(/(?:请|麻烦|帮我|我要|我想|需要)/g, '');
    value = value.replace(/(?:填写|填入|输入|搜索|查找|检索|选择|切换到|设为|选为)/g, '');
    if (target.name.trim().length > 0) { value = value.replace(`在${target.name}中`, ''); }
    if (target.name.trim().length > 0) { value = value.replace(target.name, ''); }
    value = value.replace(/^(?:关键词|内容|值|选项|为|是|成|：|:)+/, '');
    value = value.replace(/(?:并点击搜索|并搜索|后提交|后确认)$/, '');
    return value.trim();
  }

  private expected(operation: string, target: PageElement, value: string): ActionCondition {
    if (operation === 'fill') { return { kind: 'value_equals', value: `${target.name}显示“${bounded(value, 80)}”` }; }
    if (operation === 'select') { return { kind: 'selected_value', value: `${target.name}已选择“${bounded(value, 80)}”` }; }
    if (operation === 'check') { return { kind: 'checked_state', value: value === 'false' ? '未勾选' : '已勾选' }; }
    if (operation === 'scroll') { return { kind: 'scroll_changed', value: value }; }
    return { kind: 'page_or_target_changed', value: `${target.name}点击后出现预期变化` };
  }

  private buildAction(index: number, operation: string, target: PageElement, value: string): ActionSpec {
    return {
      id: `c-step-${index + 1}`,
      type: operation,
      sid: target.id,
      args: bounded(value, 2000),
      precondition: { kind: 'target_supports', value: `${target.id}:${operation}` },
      expect: this.expected(operation, target, value),
      // Never blindly retry clicks: duplicate submits and purchases can be irreversible.
      maxRetries: operation === 'click' ? 0 : 1
    };
  }

  plan(question: string, snapshot: PageSnapshot, excludedIds: string[] = []): PlannerDecision {
    this.reset();
    if (this.cancelled) { return this.cancelledDecision(); }
    const input = question.trim();
    if (input.length === 0) { return this.decision('clarify', '请描述你希望在当前网页完成的操作。'); }
    if (input.length > 1200) { return this.decision('clarify', '任务描述过长，请缩短到 1200 个字符以内。'); }
    const forbidPayment = this.hasPaymentConstraint(input);
    const clauses = this.splitClauses(input);
    const actions: ActionSpec[] = [];
    for (const clause of clauses) {
      if (this.cancelled) { return this.cancelledDecision(); }
      if (this.isPaymentConstraint(clause)) { continue; }
      if (this.isNegativeAction(clause)) { continue; }
      const operation = this.operationOf(clause);
      if (operation.length === 0) {
        // Courtesy-only fragments do not make an otherwise valid plan fail.
        if (/^(?:谢谢|好的|即可|就行|可以了)$/.test(compact(clause))) { continue; }
        return this.decision('clarify', `我还不能确定“${clause}”对应哪种网页操作，请明确填写、选择、勾选、点击或滚动。`);
      }
      const selection = this.chooseTarget(snapshot, clause, operation, forbidPayment, excludedIds);
      if (selection.error) { return selection.error; }
      const selected = selection.element;
      if (!selected) { return this.decision('clarify', `没有找到“${clause}”的可用目标。`); }
      const value = this.actionValue(clause, selected, operation);
      if ((operation === 'fill' || operation === 'select') && value.length === 0) {
        return this.decision('clarify', `请说明要在“${selected.name}”中${operation === 'fill' ? '填写' : '选择'}什么。`, [], [selected.name]);
      }
      if ((operation === 'fill' || operation === 'select') && value.length > 200) {
        return this.decision('clarify', `“${selected.name}”的参数过长，请缩短到 200 个字符以内。`, [], [selected.name]);
      }
      actions.push(this.buildAction(actions.length, operation, selected, value));
      if (actions.length >= 12) { break; }
    }
    if (actions.length === 0) {
      return this.decision('clarify', forbidPayment ? '已记住“不要付款”，但还需要你说明付款前要完成的操作。' : '没有识别到可执行步骤，请补充操作目标。');
    }
    const safety = forbidPayment ? '；已排除付款、下单和结算目标' : '';
    return this.decision('ready', `已生成 ${actions.length} 步可检查计划${safety}。`, actions);
  }

  replan(question: string, snapshot: PageSnapshot, failedTargetId: string, completed: AssistantStep[]): PlannerDecision {
    const decision = this.plan(question, snapshot, [failedTargetId]);
    if (decision.status !== 'ready') { return decision; }
    // completed is the already executed prefix. Drop it even when a fresh B
    // snapshot assigned new target IDs, otherwise replanning can repeat work.
    const remaining = decision.actions.slice(Math.min(completed.length, decision.actions.length)).filter((action) => !completed.some((step) =>
      step.operation === action.type && step.targetId === action.sid && step.value === action.args));
    if (remaining.length === 0) {
      return this.decision('clarify', '失败后未找到安全的替代目标；请检查页面状态并重新描述任务。');
    }
    return this.decision('ready', `已避开失败目标并生成 ${remaining.length} 步替代计划，执行前请再次确认。`,
      remaining.map((action, index): ActionSpec => ({
        id: `c-retry-${index + 1}`, type: action.type, sid: action.sid, args: action.args,
        precondition: action.precondition, expect: action.expect, maxRetries: action.maxRetries
      })));
  }

  toAssistantSteps(actions: ActionSpec[]): AssistantStep[] {
    return actions.map((action): AssistantStep => ({
      id: action.id,
      operation: action.type,
      targetId: action.sid,
      value: action.args,
      expected: bounded(action.expect.value, 300)
    }));
  }
}
