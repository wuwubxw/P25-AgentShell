import { actionRisk } from './SafetyPolicy';
import { AssistantPorts, AssistantState, PageContext, PageSnapshot, AssistantReply,
  AssistantStep, ActionResult, UndoResult, ConversationTurn } from './AssistantContracts';

function text(value: string, limit: number, empty: boolean = false): boolean {
  return typeof value === 'string' && value.length <= limit && (empty || value.trim().length > 0);
}

// A owns orchestration boundaries and UI state. B/C/D own their algorithms.
export class AssistantSession {
  private ports: AssistantPorts;
  private changed: (state: AssistantState) => void;
  private state: AssistantState = new AssistantState();
  private page: PageContext | undefined = undefined;
  private snapshot: PageSnapshot | undefined = undefined;
  private receipt: string = '';
  private run: number = 0;
  private serial: number = 0;
  private deadline: number = -1;
  private modelEndpoint: string = '';
  private activeQuestion: string = '';
  private pendingSubmit: number = -1;

  constructor(ports: AssistantPorts, changed: (state: AssistantState) => void) {
    this.ports = ports;
    this.changed = changed;
  }

  private publish(): void {
    const copy = new AssistantState();
    copy.phase = this.state.phase; copy.detail = this.state.detail; copy.busy = this.state.busy;
    copy.observer = this.state.observer; copy.reasoner = this.state.reasoner; copy.executor = this.state.executor;
    copy.demo = this.state.demo;
    copy.messages = this.state.messages.slice(); copy.steps = this.state.steps.slice();
    copy.stepLabels = this.state.stepLabels.slice(); copy.stepResults = this.state.stepResults.slice();
    copy.canConfirm = this.state.canConfirm; copy.canUndo = this.state.canUndo;
    this.changed(copy);
  }

  private add(role: string, content: string): void {
    this.state.messages.push({ id: `m-${++this.serial}`, role: role, text: content,
      pageUrl: this.page?.url || '', pageSession: this.page?.session || '' });
    this.state.messages = this.state.messages.slice(-40);
  }

  private clearAction(): void {
    this.pendingSubmit = -1;
    this.snapshot = undefined; this.receipt = ''; this.state.canConfirm = false;
    this.state.canUndo = false; this.state.steps = []; this.state.stepLabels = []; this.state.stepResults = [];
    this.activeQuestion = '';
  }

  configureModelEndpoint(value: string): void { this.modelEndpoint = value.trim(); }

  private cancelPorts(): void {
    try { this.ports.observer.cancel(); } catch (_) {}
    try { this.ports.reasoner?.cancel(); } catch (_) {}
    try { this.ports.executor.cancel(); } catch (_) {}
  }

  pageChanged(): void {
    const interrupted = this.state.busy || this.state.canConfirm;
    ++this.run; clearTimeout(this.deadline); this.cancelPorts(); this.clearAction();
    this.page = undefined; this.state.busy = false;
    this.state.observer = false; this.state.executor = false;
    this.state.phase = interrupted ? 'cancelled' : 'idle';
    this.state.detail = interrupted ? '页面已变化，本次任务已停止。请在新页面重新提问。' : '等待网页连接。';
    if (interrupted) { this.add('system', this.state.detail); }
    this.publish();
  }

  connect(page: PageContext, observer: boolean, executor: boolean, demo: boolean = false): void {
    if (this.page && this.page.session !== page.session) { this.pageChanged(); }
    this.page = page;
    this.state.observer = observer; this.state.executor = executor;
    this.state.reasoner = this.ports.reasoner !== undefined; this.state.demo = demo;
    if (!this.state.busy && !this.state.canConfirm) {
      this.state.detail = this.missing('answer') || '已就绪，可以针对当前网页提问。';
    }
    this.publish();
  }

  private missing(mode: string): string {
    if (!this.page) { return '网页尚未连接，请先打开网页。'; }
    const parts: string[] = [];
    if (!this.state.observer) { parts.push('网页理解（B）'); }
    if (!this.state.reasoner) { parts.push('问答与规划（C）'); }
    return parts.length ? `尚未接入：${parts.join('、')}。前端已接收你的输入，等待对应模块接入。` : '';
  }

  private start(phase: string, detail: string): number {
    const ticket = ++this.run;
    this.state.busy = true; this.state.phase = phase; this.state.detail = detail;
    clearTimeout(this.deadline);
    this.deadline = setTimeout(() => {
      if (ticket !== this.run) { return; }
      ++this.run; this.cancelPorts(); this.state.busy = false; this.state.canConfirm = false;
      this.state.phase = 'error';
      this.state.detail = '等待超过 30 秒，已停止等待。若涉及操作，请先检查网页实际状态。';
      this.add('system', this.state.detail); this.publish();
    }, 30000);
    this.publish(); return ticket;
  }

  private finish(ticket: number, phase: string, detail: string): void {
    if (ticket !== this.run) { return; }
    clearTimeout(this.deadline); this.state.busy = false;
    this.state.phase = phase; this.state.detail = detail; this.publish();
  }

  private validSnapshot(value: PageSnapshot, page: PageContext): boolean {
    return !!value && value.version === 1 && value.pageSession === page.session && value.url === page.url &&
      text(value.title, 300, true) && text(value.revision, 128) && text(value.summary, 6000) &&
      Array.isArray(value.elements) && value.elements.length <= 120 &&
      value.elements.every((item) => !!item && text(item.id, 100) && text(item.role, 40) && text(item.name, 100, true) &&
        Array.isArray(item.operations) && item.operations.length <= 8 && item.operations.every((op) => text(op, 30))) &&
      new Set(value.elements.map((item) => item.id)).size === value.elements.length;
  }

  private validReply(reply: AssistantReply, snapshot: PageSnapshot, mode: string): boolean {
    if (!reply || reply.version !== 1 || reply.pageSession !== snapshot.pageSession ||
      reply.snapshotRevision !== snapshot.revision || !text(reply.text, 6000) ||
      !['live', 'local', 'mock', 'fixture'].includes(reply.source) || (reply.source === 'fixture' && !this.state.demo) ||
      !Array.isArray(reply.steps) || reply.steps.length > 12) { return false; }
    if (reply.kind === 'answer') { return reply.steps.length === 0; }
    if (reply.kind !== 'plan' || mode !== 'task' || reply.steps.length === 0 || reply.source === 'mock') { return false; }
    return new Set(reply.steps.map((step) => step?.id)).size === reply.steps.length && reply.steps.every((step) =>
      !!step && text(step.id, 100) && ['click', 'fill', 'select', 'check', 'scroll'].includes(step.operation) &&
      text(step.targetId, 100) && text(step.value, 2000, true) && text(step.expected, 300) &&
      snapshot.elements.some((item) => item.id === step.targetId && item.operations.includes(step.operation)));
  }

  async submit(question: string, mode: string = 'answer'): Promise<void> {
    if (this.state.busy || this.state.canConfirm) { throw new Error('ASSISTANT_BUSY'); }
    if (!text(question, 1200) || !['answer', 'task'].includes(mode)) { throw new Error('BAD_ASSISTANT_INPUT'); }
    const history: ConversationTurn[] = this.state.messages.filter((entry) => entry.pageSession === this.page?.session &&
      (entry.role === 'user' || entry.role === 'assistant')).slice(-8).map((entry): ConversationTurn => ({ role: entry.role, text: entry.text.slice(0, 500) }));
    const modelEndpoint = this.modelEndpoint;
    this.clearAction(); this.activeQuestion = question; this.add('user', question);
    const missing = this.missing(mode);
    if (missing) {
      this.add('system', missing); this.state.phase = 'blocked'; this.state.detail = missing; this.publish(); return;
    }
    const page = this.page as PageContext;
    const ticket = this.start('observing', '正在读取当前网页…');
    try {
      const snapshot = await this.ports.observer.snapshot(page);
      if (ticket !== this.run) { return; }
      if (!this.validSnapshot(snapshot, page)) { throw new Error('BAD_OBSERVER_RESULT'); }
      this.snapshot = snapshot; this.state.phase = 'thinking'; this.state.detail = '正在等待问答与规划模块…'; this.publish();
      const reasoner = this.ports.reasoner;
      if (!reasoner) { throw new Error('REASONER_NOT_INSTALLED'); }
      const reply = await reasoner.respond({ version: 1, question: question, mode: mode, snapshot: snapshot,
        modelEndpoint: modelEndpoint, history: history });
      if (ticket !== this.run) { return; }
      if (!this.validReply(reply, snapshot, mode)) { throw new Error('BAD_REASONER_RESULT'); }
      this.add('assistant', reply.source === 'mock' ? `【模拟回应，非真实 AI】${reply.text}` : reply.text);
      if (reply.kind === 'plan') {
        this.state.steps = reply.steps;
        this.state.stepLabels = reply.steps.map((step) => {
          const target = snapshot.elements.find((item) => item.id === step.targetId);
          return `${this.operationLabel(step.operation)} · ${target?.name || '页面元素'}`;
        });
        this.state.canConfirm = this.state.executor;
        this.finish(ticket, this.state.executor ? 'confirm' : 'blocked', this.state.executor ?
          '请检查计划。只有点击“确认执行”后，才会交给执行模块。' :
          '计划已生成；执行与撤销模块（D）尚未接入，当前仅供预览，不会操作网页。');
      } else { this.finish(ticket, 'completed', '回答已完成。'); }
    } catch (error) {
      if (ticket !== this.run) { return; }
      const code = (error as Error).message;
      const detail = code === 'BAD_OBSERVER_RESULT' ? '页面理解模块返回的数据不符合接口约定，请联系 B。' :
        code === 'BAD_REASONER_RESULT' ? '问答与规划模块返回的数据不符合接口约定，请联系 C。' : '本次请求未完成，请检查模块或网络后重试。';
      this.add('system', detail); this.finish(ticket, 'error', detail);
    }
  }

  private operationLabel(operation: string): string {
    if (operation === 'fill') { return '填写'; }
    if (operation === 'select') { return '选择'; }
    if (operation === 'check') { return '勾选'; }
    if (operation === 'scroll') { return '滚动'; }
    return '点击';
  }

  private async tryReplan(ticket: number, previous: PageSnapshot, failed: AssistantStep,
    result: ActionResult, completed: AssistantStep[]): Promise<boolean> {
    const reasoner = this.ports.reasoner;
    const page = this.page;
    if (!reasoner?.replan || !page || this.activeQuestion.length === 0) { return false; }
    try {
      this.state.phase = 'replanning';
      this.state.detail = '步骤未完成，正在重新观察页面并生成替代计划…'; this.publish();
      const latest = await this.ports.observer.snapshot(page);
      if (ticket !== this.run) { return true; }
      if (!this.validSnapshot(latest, page)) { return false; }
      const reply = await reasoner.replan({ version: 1, question: this.activeQuestion, snapshot: latest,
        previousSnapshot: previous, failedStep: failed, result: result, completedSteps: completed });
      if (ticket !== this.run) { return true; }
      if (!this.validReply(reply, latest, 'task')) { return false; }
      this.add('assistant', reply.text);
      if (reply.kind !== 'plan') {
        this.finish(ticket, 'error', '执行失败且没有安全的替代步骤，请按提示检查页面。');
        return true;
      }
      this.snapshot = latest;
      this.state.steps = reply.steps;
      this.state.stepLabels = reply.steps.map((step) => {
        const target = latest.elements.find((item) => item.id === step.targetId);
        return `${this.operationLabel(step.operation)} · ${target?.name || '页面元素'}`;
      });
      this.state.canConfirm = true;
      this.finish(ticket, 'confirm', '失败步骤已重新规划。请检查替代计划，确认后才会再次执行。');
      return true;
    } catch (_) {
      return false;
    }
  }

  async confirm(): Promise<void> {
    if (!this.state.canConfirm || this.state.busy || !this.snapshot || !this.page || !this.state.executor) { return; }
    const original = this.snapshot;
    const page = this.page;
    const approved = this.pendingSubmit;
    this.pendingSubmit = -1;
    this.state.canConfirm = false;
    const ticket = this.start('executing', '正在把已确认计划交给执行模块…');
    try {
      for (let index = Math.max(0, approved); index < this.state.steps.length; index++) {
        if (ticket !== this.run) { return; }
        const step = this.state.steps[index];
        const target = original.elements.find(item => item.id === step.targetId);
        if (!target) { throw new Error('NO_TARGET'); }
        const risk = actionRisk(target.name, step.operation, this.activeQuestion);
        if (risk === 'deny') {
          this.add('system', '安全拦截：未执行敏感操作，请手动核对网页。');
          this.finish(ticket, 'error', '已停止，未执行该步骤，也不会自动重试。');
          return;
        }
        if (risk === 'confirm' && approved !== index) {
          this.pendingSubmit = index;
          this.state.canConfirm = true;
          this.finish(ticket, 'authorize', `第 ${index + 1} 步「${target.name}」可能提交数据，是否单独允许本次操作？`);
          return;
        }
        const snapshot = index === 0 ? original : await this.ports.observer.snapshot(page);
        if (ticket !== this.run) { return; }
        if (!this.validSnapshot(snapshot, page) || !snapshot.elements.some(item =>
          item.id === target.id && item.role === target.role && item.name === target.name &&
          item.operations.includes(step.operation))) {
          this.finish(ticket, 'error', '后续目标已变化，已停止。请重新规划任务。');
          return;
        }
        this.receipt = ''; this.state.canUndo = false;
        const result: ActionResult = await this.ports.executor.execute({ version: 1, snapshot: snapshot,
          step: step, approvedSubmit: risk === 'confirm' && approved === index });
        if (ticket !== this.run) { return; }
        if (!result || result.version !== 1 || result.pageSession !== snapshot.pageSession ||
          result.snapshotRevision !== snapshot.revision || result.stepId !== step.id ||
          typeof result.ok !== 'boolean' || !text(result.summary, 1000) || typeof result.canUndo !== 'boolean' ||
          !text(result.receipt, 512, !result.canUndo)) { throw new Error('BAD_EXECUTOR_RESULT'); }
        // Only the most recent action is eligible for the D-provided undo receipt.
        this.receipt = result.canUndo ? result.receipt : ''; this.state.canUndo = result.canUndo;
        this.state.stepResults.push(`${result.ok ? '已完成' : '未完成'}：${result.summary}`); this.publish();
        if (!result.ok) {
          // A receipt means the failed action may already have side effects. Let
          // the user undo it before considering a replacement, never duplicate it.
          if (!result.canUndo && !result.stop) {
            const handled = await this.tryReplan(ticket, snapshot, step, result, this.state.steps.slice(0, index));
            if (handled) { return; }
          }
          throw new Error('ACTION_FAILED');
        }
      }
      this.add('assistant', '执行模块已返回结果，请结合网页核对。');
      this.finish(ticket, 'completed', '已显示执行与校验结果。');
    } catch (_) {
      if (ticket !== this.run) { return; }
      this.add('system', '执行已中断。请检查网页，避免重复执行；如有可用回执，可撤销最近一步。');
      this.finish(ticket, 'error', '执行未完成，请检查结果。');
    }
  }

  async undo(): Promise<void> {
    if (!this.state.canUndo || this.state.busy || !this.page || !this.receipt) { return; }
    const pageSession = this.page.session;
    const receipt = this.receipt;
    this.state.canUndo = false;
    const ticket = this.start('undoing', '正在请求执行模块撤销最近一步…');
    try {
      const result: UndoResult = await this.ports.executor.undo({ version: 1, pageSession: pageSession, receipt: receipt });
      if (ticket !== this.run) { return; }
      if (!result || result.version !== 1 || result.pageSession !== pageSession || typeof result.ok !== 'boolean' ||
        !text(result.summary, 1000)) { throw new Error('BAD_UNDO_RESULT'); }
      this.receipt = ''; this.add('assistant', `${result.ok ? '撤销结果' : '撤销未完成'}：${result.summary}`);
      this.finish(ticket, result.ok ? 'completed' : 'error', result.ok ? '执行模块已返回撤销结果。' : '撤销未完成，请检查网页。');
    } catch (_) {
      if (ticket !== this.run) { return; }
      this.receipt = ''; this.add('system', '撤销结果未确认，请检查网页实际状态。');
      this.finish(ticket, 'error', '撤销未确认，不自动重复操作。');
    }
  }

  cancel(): void {
    ++this.run; clearTimeout(this.deadline); this.cancelPorts();
    this.state.busy = false; this.state.canConfirm = false;
    this.state.phase = 'cancelled'; this.state.detail = '已停止等待。停止请求不等于撤销已发生的网页操作。';
    this.add('system', this.state.detail); this.publish();
  }

  clear(): void {
    ++this.run; clearTimeout(this.deadline); this.cancelPorts(); this.clearAction();
    this.state.messages = []; this.state.busy = false; this.state.phase = 'idle';
    this.state.detail = this.missing('answer') || '对话已清空，可以重新提问。'; this.publish();
  }
}
