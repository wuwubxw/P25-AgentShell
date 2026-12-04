// Web pages can report bounded messages only. No HTTP, file access or eval is exposed.
export class NativeBridge {
  private receive: (raw: string) => string;
  constructor(receive: (raw: string) => string) {
    this.receive = receive;
  }
  postMessage(raw: string): string {
    return this.receive(raw);
  }
}
