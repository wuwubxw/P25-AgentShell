import http from '@ohos.net.http';

export interface GatewayReply {
  text: string;
  mode: string;
}

interface GatewayQuestion {
  prompt: string;
}

// App-only service. API keys stay in the local relay environment, never in the Web page.
export class ModelGateway {
  private active: http.HttpRequest | undefined = undefined;

  cancel(): void {
    if (this.active) {
      this.active.destroy();
      this.active = undefined;
    }
  }

  async ask(endpoint: string, prompt: string): Promise<GatewayReply> {
    if (this.active) { throw new Error('MODEL_BUSY'); }
    if (!/^https:\/\/[^\s]+\/ask$/.test(endpoint) &&
      !/^http:\/\/127\.0\.0\.1:[0-9]{2,5}\/ask$/.test(endpoint)) {
      throw new Error('模型地址需为 HTTPS /ask 或本机转发地址');
    }
    if (prompt.trim().length === 0 || prompt.length > 8000) {
      throw new Error('问题长度需为 1～8000 字符');
    }
    let request: http.HttpRequest | undefined = undefined;
    const question: GatewayQuestion = { prompt: prompt };
    try {
      request = http.createHttp();
      this.active = request;
      const response = await request.request(endpoint, {
        method: http.RequestMethod.POST,
        header: { 'Content-Type': 'application/json' },
        extraData: JSON.stringify(question),
        expectDataType: http.HttpDataType.STRING,
        connectTimeout: 10000,
        readTimeout: 30000
      });
      if (response.responseCode !== 200 || typeof response.result !== 'string') {
        throw new Error(`MODEL_HTTP_${response.responseCode}`);
      }
      if (response.result.length > 65536) {
        throw new Error('MODEL_RESPONSE_TOO_LARGE');
      }
      const reply = JSON.parse(response.result) as GatewayReply;
      if (typeof reply.text !== 'string' || (reply.mode !== 'mock' && reply.mode !== 'live')) {
        throw new Error('MODEL_BAD_RESPONSE');
      }
      return reply;
    } finally {
      if (request && this.active === request) {
        request.destroy();
        this.active = undefined;
      }
    }
  }
}
