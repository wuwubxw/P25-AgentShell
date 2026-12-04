// A interface acceptance only. Never enabled on an arbitrary website.
// No DOM understanding, model inference, browser actions or real undo happen here.
import { ObserverPort, ReasonerPort, ExecutorPort, PageContext, PageSnapshot, AssistantRequest,
  AssistantReply, ActionRequest, ActionResult, UndoRequest, UndoResult } from './AssistantContracts';

export class FixtureObserver implements ObserverPort {
  async snapshot(page: PageContext): Promise<PageSnapshot> {
    return { version: 1, pageSession: page.session, url: page.url, title: '接口演练 · 模拟页面', revision: 'fixture-1',
      summary: '这是固定的虚构页面摘要，只包含一个演练文本框。不读取实际网页内容。',
      elements: [{ id: 'fixture-name', role: 'textbox', name: '演练文本框', operations: ['fill'] }] };
  }
  cancel(): void {}
}

export class FixtureReasoner implements ReasonerPort {
  name: string = '接口演练（模拟）';
  version: string = '1.0.0';
  async respond(request: AssistantRequest): Promise<AssistantReply> {
    await new Promise<void>((resolve) => setTimeout(resolve, request.question.includes('等待') ? 12000 : 1500));
    return { version: 1, pageSession: request.snapshot.pageSession, snapshotRevision: request.snapshot.revision,
      kind: request.mode === 'task' ? 'plan' : 'answer', source: 'fixture',
      text: request.mode === 'task' ? '【接口演练】下面是一份固定的模拟计划，确认后仅返回模拟结果，不操作网页。' :
        `【接口演练】已收到“${request.question}”。前端已走完页面摘要与问答接口；此回答是模拟数据，不是真实 AI。`,
      steps: request.mode === 'task' ? [{ id: 'fixture-step', operation: 'fill', targetId: 'fixture-name',
        value: '演练内容', expected: '模拟填写成功' }] : [] };
  }
  cancel(): void {}
}

export class FixtureExecutor implements ExecutorPort {
  async execute(request: ActionRequest): Promise<ActionResult> {
    return { version: 1, pageSession: request.snapshot.pageSession, snapshotRevision: request.snapshot.revision, stepId: request.step.id, ok: true,
      summary: '模拟结果：演练步骤已返回，实际网页未被修改。', canUndo: true, receipt: 'fixture-receipt' };
  }
  async undo(request: UndoRequest): Promise<UndoResult> {
    return { version: 1, pageSession: request.pageSession, ok: true, summary: '模拟撤销已返回，实际网页未被修改。' };
  }
  cancel(): void {}
}
