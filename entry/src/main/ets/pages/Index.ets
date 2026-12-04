import webview from '@ohos.web.webview';
import util from '@ohos.util';
import { BrowserPlatform } from '../platform/BrowserPlatform';
import { NativeBridge } from '../platform/NativeBridge';
import { ModelGateway } from '../platform/ModelGateway';

@Entry
@Component
struct Index {
  @State private address: string = 'https://example.com';
  @State private status: string = '正在打开本地验收页';
  @State private logText: string = 'A 平台验收：网页、脚本、双向通信、模型网络接口';
  @State private ready: boolean = false;
  @State private showModel: boolean = false;
  @State private endpoint: string = 'http://127.0.0.1:8787/ask';
  @State private prompt: string = '请用一句话介绍你自己';
  @State private modelResult: string = '尚未发送；mock 返回不代表真实模型推理';
  @State private busy: boolean = false;
  private controller: webview.WebviewController = new webview.WebviewController();
  private platform: BrowserPlatform = new BrowserPlatform(this.controller, (message: string) => {
    this.status = message;
    this.logText = `${message}\n${this.logText}`.slice(0, 1500);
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
        this.status = '通信初始化失败，请重新打开页面';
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
      this.status = '网页控制器尚未就绪';
    }
  }

  private async ping(): Promise<void> {
    try {
      const reply = await this.platform.ping();
      this.logText = `PING 返回：${reply}\n${this.logText}`.slice(0, 1500);
      this.status = 'PING_OK：App → 网页 → App 往返成功';
    } catch (_) {
      this.status = 'PING 失败或页面已跳转';
    }
  }

  private async echo(): Promise<void> {
    try {
      const result = await this.platform.callModule('demo', 'echo', '{"text":"hello from App"}');
      this.status = `MODULE_OK：${result}`;
    } catch (_) {
      this.status = '模块调用失败：请先打开本地验收页';
    }
  }

  private async askModel(): Promise<void> {
    this.busy = true;
    try {
      const reply = await this.model.ask(this.endpoint.trim(), this.prompt);
      this.modelResult = `[${reply.mode === 'mock' ? '模拟响应，非真实模型' : '真实模型接口'}] ${reply.text}`;
    } catch (_) {
      this.modelResult = '请求失败：请检查中转服务、hdc 端口转发和地址；未自动重试';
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
          this.status = '网页加载中，通信暂不可用';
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
      Scroll() {
        Text(this.logText).fontSize(11).fontColor('#475569').width('100%')
      }.height(50).width('100%')
    }.padding(12).width('100%').height('100%').backgroundColor('#F4F7FC')
  }
}
