import webview from '@ohos.web.webview';
import util from '@ohos.util';
import { BrowserPlatform } from '../platform/BrowserPlatform';
import { NativeBridge } from '../platform/NativeBridge';
import { ModelGateway } from '../platform/ModelGateway';

@Entry
@Component
struct Index {
  @State private address: string = 'https://example.com';
  @State private status: string = '正在打开页面…';
  @State private ready: boolean = false;
  @State private showModel: boolean = false;
  @State private endpoint: string = 'http://127.0.0.1:8787/ask';
  @State private prompt: string = '请用一句话介绍你自己';
  @State private modelResult: string = '尚未发送；mock 返回不代表真实模型推理';
  @State private busy: boolean = false;
  private controller: webview.WebviewController = new webview.WebviewController();
  private platform: BrowserPlatform = new BrowserPlatform(this.controller, (message: string) => {
    // Transport details belong to the implementation, not the user interface.
    if (message.startsWith('BRIDGE_READY')) {
      this.status = '网页已连接';
    } else if (message.startsWith('PAGE_EVENT')) {
      this.status = '消息已收到';
    }
  });
  private bridge: NativeBridge = new NativeBridge((raw: string) => this.platform.receive(raw));
  private model: ModelGateway = new ModelGateway();
  private generation: number = 0;

  private async installBridge(): Promise<void> {
    const generation = this.generation;
    try {
      const manager = this.getUIContext().getHostContext()?.resourceManager;
      if (!manager) {
        throw new Error('RESOURCE_MANAGER_UNAVAILABLE');
      }
      const bytes = await manager.getRawFileContent('platform/bootstrap.js');
      if (generation !== this.generation) {
        return;
      }
      await this.platform.install(util.TextDecoder.create('utf-8').decodeToString(bytes));
      if (generation === this.generation) {
        this.ready = this.platform.isReady();
      }
    } catch (_) {
      if (generation === this.generation) {
        this.status = '连接失败，请重新打开页面';
      }
    }
  }

  private openPage(): void {
    const url = this.address.trim();
    if (!/^https:\/\/[^\s]+$/.test(url)) {
      this.status = '请输入完整 HTTPS 网页地址';
      return;
    }
    try {
      this.ready = false;
      this.controller.loadUrl(url);
    } catch (_) {
      this.status = '页面还未准备好，请稍后重试';
    }
  }

  private async ping(): Promise<void> {
    try {
      await this.platform.ping();
      this.status = '连接正常';
    } catch (_) {
      this.status = '连接暂时中断，请重试';
    }
  }

  private async echo(): Promise<void> {
    try {
      await this.platform.callModule('demo', 'echo', '{"text":"hello from App"}');
      this.status = '测试完成，网页已回应';
    } catch (_) {
      this.status = '请先打开本地页，再试一次';
    }
  }

  private async askModel(): Promise<void> {
    this.busy = true;
    try {
      const reply = await this.model.ask(this.endpoint.trim(), this.prompt);
      this.modelResult = `[${reply.mode === 'mock' ? '模拟响应，非真实模型' : '真实模型接口'}] ${reply.text}`;
    } catch (_) {
      this.modelResult = '暂时无法获得回答，请检查连接后重试';
    } finally {
      this.busy = false;
    }
  }

  aboutToDisappear(): void {
    this.generation++;
    this.platform.dispose();
    try {
      this.controller.deleteJavaScriptRegister('P25Native');
    } catch (_) {}
  }

  build() {
    Column({ space: 6 }) {
      Row() {
        Text('P25 网页助手').fontSize(21).fontWeight(FontWeight.Bold).fontColor('#1746A2')
        Blank()
        Text('A · 平台').fontSize(13).fontColor('#64748B')
      }.width('100%')
      Row({ space: 6 }) {
        TextInput({ text: this.address, placeholder: '输入 HTTPS 网页地址' })
          .onChange((value: string) => this.address = value).layoutWeight(1).height(38)
        Button('打开').height(36).onClick(() => this.openPage())
      }.width('100%')
      Row({ space: 6 }) {
        Button('本地页').fontSize(12).height(32).onClick(() => {
          this.ready = false;
          this.controller.loadUrl($rawfile('demo.html'));
        })
        Button('通信测试').fontSize(12).height(32).enabled(this.ready).onClick(() => this.ping())
        Button('模块测试').fontSize(12).height(32).enabled(this.ready).onClick(() => this.echo())
        Button(this.showModel ? '收起' : '模型接口').fontSize(12).height(32)
          .onClick(() => this.showModel = !this.showModel)
      }.width('100%')
      Text(this.status).fontSize(12).fontColor(this.ready ? '#126647' : '#475569')
        .width('100%').maxLines(2)
      if (this.showModel) {
        Column({ space: 5 }) {
          TextInput({ text: this.endpoint, placeholder: '中转服务 /ask 地址' })
            .height(34).onChange((value: string) => this.endpoint = value)
          TextInput({ text: this.prompt, placeholder: '测试问题（点击发送后传给中转服务）' })
            .height(34).onChange((value: string) => this.prompt = value)
          Button(this.busy ? '等待响应…' : '发送测试问题').height(32).enabled(!this.busy)
            .onClick(() => this.askModel())
          Text(this.modelResult).fontSize(12).width('100%').maxLines(4)
        }.padding(8).backgroundColor('#EAF0FF').borderRadius(8)
      }
      Web({ src: $rawfile('demo.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .mixedMode(MixedMode.None)
        .javaScriptProxy({ object: this.bridge, name: 'P25Native', methodList: ['postMessage'],
          controller: this.controller })
        .onPageBegin(() => {
          this.generation++;
          this.ready = false;
          this.platform.reset();
          this.status = '正在加载网页…';
        })
        .onPageEnd(() => this.installBridge())
        .onLoadIntercept((event) => {
          const url = event.data.getRequestUrl();
          // Block external protocols (tel:, intent:, javascript:) and insecure pages.
          return !(url.startsWith('https://') || url.startsWith('resource://rawfile/') ||
            url.startsWith('file:///') && url.endsWith('/demo.html'));
        })
        .onErrorReceive((event) => {
          if (event.request.isMainFrame()) {
            this.ready = false;
            this.platform.reset();
            this.status = '主网页加载失败，请检查网络或使用本地页';
          }
        })
        .layoutWeight(1).width('100%')
    }.padding(12).width('100%').height('100%').backgroundColor('#F4F7FC')
  }
}
