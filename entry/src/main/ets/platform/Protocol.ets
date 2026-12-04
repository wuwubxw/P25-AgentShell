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

export class PendingCall {
  id: string;
  timer: number;
  resolve: (value: string) => void;
  reject: (reason: Error) => void;
  constructor(id: string, resolve: (value: string) => void, reject: (reason: Error) => void) {
    this.id = id;
    this.timer = -1;
    this.resolve = resolve;
    this.reject = reject;
  }
}
