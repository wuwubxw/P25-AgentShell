import { BrowserPlatform } from './BrowserPlatform';
import { ObserverPort, ExecutorPort, PageContext, PageSnapshot, ActionRequest, ActionResult,
  UndoRequest, UndoResult } from './AssistantContracts';

export class WebObserverAdapter implements ObserverPort {
  private platform: BrowserPlatform;
  constructor(platform: BrowserPlatform) { this.platform = platform; }
  async snapshot(page: PageContext): Promise<PageSnapshot> {
    return JSON.parse(await this.platform.callModule('observer', 'snapshot', JSON.stringify(page))) as PageSnapshot;
  }
  cancel(): void { this.platform.cancelAll(); }
}

export class WebExecutorAdapter implements ExecutorPort {
  private platform: BrowserPlatform;
  constructor(platform: BrowserPlatform) { this.platform = platform; }
  async execute(request: ActionRequest): Promise<ActionResult> {
    return JSON.parse(await this.platform.callModule('executor', 'execute', JSON.stringify(request))) as ActionResult;
  }
  async undo(request: UndoRequest): Promise<UndoResult> {
    return JSON.parse(await this.platform.callModule('executor', 'undo', JSON.stringify(request))) as UndoResult;
  }
  cancel(): void { this.platform.cancelAll(); }
}
