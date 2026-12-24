// Native team ports, v1. Page text and model plans remain untrusted data.
export interface PageContext { session: string; url: string; title: string; }
export interface PageElement { id: string; role: string; name: string; operations: string[]; }
export interface PageSnapshot {
  version: number; pageSession: string; url: string; title: string;
  revision: string; summary: string; elements: PageElement[];
}
export interface AssistantStep {
  id: string; operation: string; targetId: string; value: string; expected: string;
}
export interface ConversationTurn { role: string; text: string; }
export interface AssistantRequest {
  version: number; question: string; mode: string; snapshot: PageSnapshot;
  modelEndpoint: string; history: ConversationTurn[];
}
export interface AssistantReply {
  version: number; pageSession: string; snapshotRevision: string;
  kind: string; source: string; text: string; steps: AssistantStep[];
}
export interface ActionRequest { version: number; snapshot: PageSnapshot; step: AssistantStep; approvedSubmit?: boolean; }
export interface ActionResult {
  version: number; pageSession: string; snapshotRevision: string; stepId: string;
  ok: boolean; summary: string; canUndo: boolean; receipt: string;
  stop?: boolean;
}
export interface ReplanRequest {
  version: number; question: string; snapshot: PageSnapshot; previousSnapshot: PageSnapshot;
  failedStep: AssistantStep; result: ActionResult; completedSteps: AssistantStep[];
}
export interface UndoRequest { version: number; pageSession: string; receipt: string; }
export interface UndoResult { version: number; pageSession: string; ok: boolean; summary: string; }

export interface ObserverPort { snapshot(page: PageContext): Promise<PageSnapshot>; cancel(): void; }
export interface ReasonerPort {
  name: string; version: string;
  respond(request: AssistantRequest): Promise<AssistantReply>;
  replan?(request: ReplanRequest): Promise<AssistantReply>;
  cancel(): void;
}
export interface ExecutorPort {
  execute(request: ActionRequest): Promise<ActionResult>;
  undo(request: UndoRequest): Promise<UndoResult>;
  cancel(): void;
}
export interface AssistantPorts { observer: ObserverPort; reasoner: ReasonerPort | undefined; executor: ExecutorPort; }
export interface ChatEntry { id: string; role: string; text: string; pageUrl: string; pageSession: string; }

export class AssistantState {
  phase: string = 'idle';
  detail: string = '打开网页后，可以在这里提问或描述任务。';
  busy: boolean = false;
  observer: boolean = false;
  reasoner: boolean = false;
  executor: boolean = false;
  demo: boolean = false;
  messages: ChatEntry[] = [];
  steps: AssistantStep[] = [];
  stepLabels: string[] = [];
  stepResults: string[] = [];
  canConfirm: boolean = false;
  canUndo: boolean = false;
}
