// Keep in sync with docs/PROTOCOL.md and rawfile/platform/bootstrap.js.
export interface WireMessage {
  version: number;
  session: string;
  id: string;
  type: string;
  payload: string;
  ok: boolean;
  error: string;
}

export interface ModuleCall {
  module: string;
  method: string;
  args: string;
}

export const MAX_WIRE_LENGTH: number = 65536;
export const CALL_TIMEOUT_MS: number = 5000;

export interface TrustedPlugin {
  name: string;
  version: string;
  source: string;
}

export interface PluginInfo {
  name: string;
  version: string;
  methods: string[];
}

export interface PlatformDescription {
  protocol: number;
  modules: PluginInfo[];
}

export class PlatformMetrics {
  connections: number = 0;
  completed: number = 0;
  failed: number = 0;
  cancelled: number = 0;
  timeouts: number = 0;
  rejected: number = 0;
  pending: number = 0;
  lastConnectMs: number = 0;
  lastRoundTripMs: number = 0;
}

export class PendingCall {
  id: string;
  timer: number;
  startedAt: number;
  resolve: (value: string) => void;
  reject: (reason: Error) => void;
  constructor(id: string, resolve: (value: string) => void, reject: (reason: Error) => void) {
    this.id = id;
    this.timer = -1;
    this.startedAt = Date.now();
    this.resolve = resolve;
    this.reject = reject;
  }
}
