import webview from '@ohos.web.webview';
import { CALL_TIMEOUT_MS, MAX_WIRE_LENGTH, ModuleCall, PendingCall, WireMessage,
  TrustedPlugin, PlatformDescription, PlatformMetrics } from './Protocol';

export class BrowserPlatform {
  private controller: webview.WebviewController;
  private log: (message: string) => void;
  private onDemoMessage: (text: string) => void;
  private session: string = '';
  private serial: number = 0;
  private ready: boolean = false;
  private pending: Map<string, PendingCall> = new Map<string, PendingCall>();
  private metrics: PlatformMetrics = new PlatformMetrics();
  private installing: Promise<void> | undefined = undefined;
  private installingSession: string = '';

  constructor(controller: webview.WebviewController, log: (message: string) => void,
    onDemoMessage: (text: string) => void = (_text: string) => {}) {
    this.controller = controller;
    this.log = log;
    this.onDemoMessage = onDemoMessage;
  }

  // Invalidate at native navigation entry AND at engine navigation events.
  reset(): void {
    this.ready = false;
    this.cancelAll('PAGE_CHANGED');
    this.session = `${Date.now()}-${++this.serial}`;
    this.installing = undefined;
    this.installingSession = '';
  }

  install(source: string, plugins: TrustedPlugin[] = []): Promise<void> {
    if (this.ready) {
      return Promise.resolve();
    }
    if (this.installing && this.installingSession === this.session) {
      return this.installing;
    }
    this.installingSession = this.session;
    this.installing = this.connect(source, plugins);
    return this.installing;
  }

  private async connect(source: string, plugins: TrustedPlugin[]): Promise<void> {
    const expectedSession = this.session;
    const started = Date.now();
    try {
      await this.controller.runJavaScript(`${source}\n;window.__P25Install(${JSON.stringify(expectedSession)});`);
      this.assertSession(expectedSession);
      await this.request('platform.ping', '{}', true);
      for (const plugin of plugins) {
        this.assertSession(expectedSession);
        await this.controller.runJavaScript(plugin.source);
      }
      this.assertSession(expectedSession);
      const description = JSON.parse(await this.request('platform.describe', '{}', true)) as PlatformDescription;
      this.assertSession(expectedSession);
      if (description.protocol !== 1 || !Array.isArray(description.modules)) {
        throw new Error('PLUGIN_HANDSHAKE_FAILED');
      }
      for (const plugin of plugins) {
        let found = false;
        for (const info of description.modules) {
          if (info.name === plugin.name && info.version === plugin.version) {
            found = true;
          }
        }
        if (!found) {
          throw new Error('PLUGIN_HANDSHAKE_FAILED');
        }
      }
      this.ready = true;
      this.metrics.connections++;
      this.metrics.lastConnectMs = Date.now() - started;
      this.log('BRIDGE_READY');
    } catch (error) {
      if (expectedSession === this.session) {
        this.ready = false;
        this.installing = undefined;
        this.installingSession = '';
      }
      throw new Error((error as Error).message || 'BRIDGE_CONNECT_FAILED');
    }
  }

  private assertSession(expected: string): void {
    if (this.session !== expected) {
      throw new Error('PAGE_CHANGED');
    }
  }

  isReady(): boolean {
    return this.ready;
  }

  currentSession(): string { return this.session; }

  snapshotMetrics(): PlatformMetrics {
    const snapshot = new PlatformMetrics();
    snapshot.connections = this.metrics.connections;
    snapshot.completed = this.metrics.completed;
    snapshot.failed = this.metrics.failed;
    snapshot.cancelled = this.metrics.cancelled;
    snapshot.timeouts = this.metrics.timeouts;
    snapshot.rejected = this.metrics.rejected;
    snapshot.pending = this.pending.size;
    snapshot.lastConnectMs = this.metrics.lastConnectMs;
    snapshot.lastRoundTripMs = this.metrics.lastRoundTripMs;
    return snapshot;
  }

  ping(): Promise<string> { return this.request('platform.ping', '{}'); }
  describe(): Promise<string> { return this.request('platform.describe', '{}'); }

  callModule(module: string, method: string, args: string): Promise<string> {
    const call: ModuleCall = { module: module, method: method, args: args };
    return this.request('module.call', JSON.stringify(call));
  }

  cancelAll(reason: string = 'CANCELLED'): void {
    const calls: PendingCall[] = [];
    this.pending.forEach((call: PendingCall) => calls.push(call));
    this.pending.clear();
    for (const call of calls) {
      clearTimeout(call.timer);
      this.metrics.cancelled++;
      this.sendCancel(call.id);
      call.reject(new Error(reason));
    }
  }

  private sendCancel(id: string): void {
    if (!this.session) { return; }
    const msg: WireMessage = { version: 1, session: this.session, id: `c-${++this.serial}`,
      type: 'platform.cancel', payload: id, ok: true, error: '' };
    try {
      this.controller.runJavaScript(`window.P25Platform.receive(${JSON.stringify(JSON.stringify(msg))})`)
        .catch(() => {});
    } catch (_) {}
  }

  private request(type: string, payload: string, boot: boolean = false): Promise<string> {
    if (!boot && !this.ready) { return Promise.reject(new Error('BRIDGE_NOT_READY')); }
    if (this.pending.size >= 16) { return Promise.reject(new Error('TOO_MANY_REQUESTS')); }
    const id = `a-${++this.serial}`;
    const message: WireMessage = { version: 1, session: this.session, id: id,
      type: type, payload: payload, ok: true, error: '' };
    const wire = JSON.stringify(message);
    if (wire.length > MAX_WIRE_LENGTH) { return Promise.reject(new Error('MESSAGE_TOO_LARGE')); }
    return new Promise<string>((resolve, reject) => {
      const call = new PendingCall(id, resolve, reject);
      call.timer = setTimeout(() => {
        this.pending.delete(id);
        this.metrics.timeouts++;
        this.sendCancel(id);
        reject(new Error('BRIDGE_TIMEOUT'));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, call);
      const failed = (): void => {
        const current = this.pending.get(id);
        if (current) {
          clearTimeout(current.timer);
          this.pending.delete(id);
          this.metrics.failed++;
          current.reject(new Error('JS_EXECUTION_FAILED'));
        }
      };
      try {
        this.controller.runJavaScript(`window.P25Platform.receive(${JSON.stringify(wire)})`).catch(failed);
      } catch (_) { failed(); }
    });
  }

  receive(raw: string): string {
    if (typeof raw !== 'string' || raw.length > MAX_WIRE_LENGTH) {
      this.metrics.rejected++;
      return 'REJECTED_SIZE';
    }
    try {
      const msg = JSON.parse(raw) as WireMessage;
      if (msg === null || msg.version !== 1 || msg.session !== this.session ||
        typeof msg.id !== 'string' || msg.id.length > 100 || typeof msg.type !== 'string' ||
        typeof msg.payload !== 'string' || typeof msg.ok !== 'boolean' || typeof msg.error !== 'string') {
        this.metrics.rejected++;
        return 'REJECTED_ENVELOPE';
      }
      if (msg.type === 'bridge.result') {
        const call = this.pending.get(msg.id);
        if (!call) { return 'IGNORED_ID'; }
        clearTimeout(call.timer);
        this.pending.delete(msg.id);
        this.metrics.lastRoundTripMs = Date.now() - call.startedAt;
        if (msg.ok) {
          this.metrics.completed++;
          call.resolve(msg.payload);
        } else {
          this.metrics.failed++;
          call.reject(new Error(msg.error.slice(0, 120)));
        }
        return 'OK';
      }
      if (msg.type === 'page.demo') {
        if (!msg.payload.trim() || msg.payload.length > 160) { return 'REJECTED_MESSAGE'; }
        this.onDemoMessage(msg.payload);
        return 'OK';
      }
      if (msg.type === 'page.event' && msg.payload === 'DEMO_PAGE_HELLO') {
        this.log('PAGE_EVENT');
        return 'OK';
      }
      this.metrics.rejected++;
      return 'REJECTED_TYPE';
    } catch (_) {
      this.metrics.rejected++;
      return 'REJECTED_JSON';
    }
  }

  dispose(): void { this.reset(); }
}
