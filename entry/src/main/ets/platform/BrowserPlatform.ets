import webview from '@ohos.web.webview';
import { CALL_TIMEOUT_MS, MAX_WIRE_LENGTH, ModuleCall, PendingCall, WireMessage } from './Protocol';

export class BrowserPlatform {
  private controller: webview.WebviewController;
  private log: (message: string) => void;
  private session: string = '';
  private serial: number = 0;
  private ready: boolean = false;
  private pending: Map<string, PendingCall> = new Map<string, PendingCall>();

  constructor(controller: webview.WebviewController, log: (message: string) => void) {
    this.controller = controller;
    this.log = log;
  }

  // Called on every main-frame navigation, BEFORE injecting into the next page.
  reset(): void {
    this.ready = false;
    this.session = `${Date.now()}-${++this.serial}`;
    this.pending.forEach((call: PendingCall) => {
      clearTimeout(call.timer);
      call.reject(new Error('PAGE_CHANGED'));
    });
    this.pending.clear();
  }

  async install(source: string): Promise<void> {
    const expectedSession = this.session;
    const script = `${source}\n;window.__P25Install(${JSON.stringify(expectedSession)});`;
    try {
      await this.controller.runJavaScript(script);
    } catch (_) {
      throw new Error('SCRIPT_INSTALL_FAILED');
    }
    if (expectedSession !== this.session) {
      throw new Error('PAGE_CHANGED');
    }
    // A real round trip is required: successfully running JS alone is insufficient.
    await this.request('platform.ping', '{}', true);
    if (expectedSession !== this.session) {
      throw new Error('PAGE_CHANGED');
    }
    this.ready = true;
    this.log('BRIDGE_READY：脚本注入及往返通信成功');
  }

  isReady(): boolean {
    return this.ready;
  }

  ping(): Promise<string> {
    return this.request('platform.ping', '{}');
  }

  // B/D plug-ins are trusted bundled scripts, never code returned by a model/page.
  callModule(module: string, method: string, args: string): Promise<string> {
    const call: ModuleCall = { module: module, method: method, args: args };
    return this.request('module.call', JSON.stringify(call));
  }

  private request(type: string, payload: string, boot: boolean = false): Promise<string> {
    if (!boot && !this.ready) {
      return Promise.reject(new Error('BRIDGE_NOT_READY'));
    }
    if (this.pending.size >= 16) {
      return Promise.reject(new Error('TOO_MANY_REQUESTS'));
    }
    const id = `a-${++this.serial}`;
    const message: WireMessage = {
      version: 1, session: this.session, id: id, type: type, payload: payload, ok: true, error: ''
    };
    const wire = JSON.stringify(message);
    if (wire.length > MAX_WIRE_LENGTH) {
      return Promise.reject(new Error('MESSAGE_TOO_LARGE'));
    }
    return new Promise<string>((resolve, reject) => {
      const call = new PendingCall(id, resolve, reject);
      call.timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('BRIDGE_TIMEOUT'));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, call);
      this.controller.runJavaScript(`window.P25Platform.receive(${JSON.stringify(wire)})`)
        .catch(() => {
          const current = this.pending.get(id);
          if (current) {
            clearTimeout(current.timer);
            this.pending.delete(id);
            current.reject(new Error('JS_EXECUTION_FAILED'));
          }
        });
    });
  }

  receive(raw: string): string {
    if (typeof raw !== 'string' || raw.length > MAX_WIRE_LENGTH) {
      return 'REJECTED_SIZE';
    }
    try {
      const msg = JSON.parse(raw) as WireMessage;
      if (msg.version !== 1 || msg.session !== this.session ||
        typeof msg.id !== 'string' || typeof msg.type !== 'string' ||
        typeof msg.payload !== 'string' || typeof msg.ok !== 'boolean' ||
        typeof msg.error !== 'string') {
        return 'REJECTED_ENVELOPE';
      }
      if (msg.type === 'bridge.result') {
        const call = this.pending.get(msg.id);
        if (!call) {
          return 'IGNORED_ID';
        }
        clearTimeout(call.timer);
        this.pending.delete(msg.id);
        if (msg.ok) {
          call.resolve(msg.payload);
        } else {
          call.reject(new Error(msg.error.slice(0, 120)));
        }
        return 'OK';
      }
      if (msg.type === 'page.event' && msg.payload === 'DEMO_PAGE_HELLO') {
        this.log('PAGE_EVENT：收到网页主动发来的测试消息');
        return 'OK';
      }
      return 'REJECTED_TYPE';
    } catch (_) {
      return 'REJECTED_JSON';
    }
  }

  dispose(): void {
    this.reset();
  }
}
