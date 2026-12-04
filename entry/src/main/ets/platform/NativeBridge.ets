// Web pages can report bounded messages only. No HTTP, file access or eval is exposed.
export class NativeBridge {
  private receive: (raw: string) => string;
  private authorize: () => boolean;
  private windowStart: number = 0;
  private count: number = 0;
  constructor(receive: (raw: string) => string, authorize: () => boolean) {
    this.receive = receive;
    this.authorize = authorize;
  }
  postMessage(raw: string): string {
    if (typeof raw !== 'string' || raw.length > 65536) {
      return 'REJECTED_SIZE';
    }
    if (!this.authorize()) {
      return 'REJECTED_CALLER';
    }
    const now = Date.now();
    if (now - this.windowStart >= 1000) {
      this.windowStart = now;
      this.count = 0;
    }
    if (++this.count > 64) {
      return 'REJECTED_RATE';
    }
    return this.receive(raw);
  }
}
