import webview from '@ohos.web.webview';
import util from '@ohos.util';
import hilog from '@ohos.hilog';
import nativeBridge from 'libp25_bridge.so';
import { BrowserPlatform } from '../platform/BrowserPlatform';
import { NativeBridge } from '../platform/NativeBridge';
import { ModelGateway } from '../platform/ModelGateway';
import { PlatformMetrics, PlatformDescription, TrustedPlugin } from '../platform/Protocol';
import { PLUGIN_ASSETS } from '../platform/PluginAssets';
import { isAllowedPage, normalizePage, matchesCaller } from '../platform/NavigationPolicy';

@Entry
@Component
struct Index {
  @State private address: string = '';
  @State private status: string = '正在准备浏览器';
  @State private ready: boolean = false;
  @State private attached: boolean = false;
  @State private loading: boolean = true;
  @State private failed: boolean = false;
  @State private progress: number = 0;
  @State private canBack: boolean = false;
  @State private tab: number = 0;
  @State private endpoint: string = 'http://127.0.0.1:8787/ask';
  @State private prompt: string = '';
  @State private modelResult: string = '连接模型服务后，可在这里检查网络请求。';
  @State private busy: boolean = false;
  @State private checking: boolean = false;
  @State private checkResult: string = '先打开网页，再运行平台检查。';
  @State private pluginSummary: string = '等待网页连接';
  @State private observerRegistered: boolean = false;
  @State private executorRegistered: boolean = false;
  @State private localTests: boolean = false;
  @State private metrics: PlatformMetrics = new PlatformMetrics();
  private controller: webview.WebviewController = new webview.WebviewController();
  private generation: number = 0;
  private modelGeneration: number = 0;
  private trustedPage: string = '';
  private stopped: boolean = false;
  private failedUrl: string = '';
  private platform: BrowserPlatform = new BrowserPlatform(this.controller, (message: string) => {
    if (message === 'BRIDGE_READY') { this.status = '网页已连接'; }
    if (message === 'PAGE_EVENT') { this.status = '消息已收到'; }
    this.metrics = this.platform.snapshotMetrics();
  });
  private bridge: NativeBridge = new NativeBridge((raw: string) => this.platform.receive(raw), () => {
    try {
      return this.attached && matchesCaller(this.controller.getLastJavascriptProxyCallingFrameUrl(), this.trustedPage, this.localTests);
    } catch (_) { return false; }
  });
  private model: ModelGateway = new ModelGateway();

  private invalidate(): void {
    this.generation++;
    this.ready = false;
    this.trustedPage = '';
    this.platform.reset();
    this.metrics = this.platform.snapshotMetrics();
  }

  private beginNavigation(): void {
    this.invalidate();
    this.failedUrl = '';
    this.stopped = false;
    this.failed = false;
    this.loading = true;
    this.progress = 0;
    this.status = '正在加载网页…';
  }

  private engineBegin(value: string): void {
    hilog.info(0x0000, 'P25Platform', 'PAGE_BEGIN failed=%{public}s', this.failed.toString());
    if (this.failedUrl && value.split('#')[0] === this.failedUrl.split('#')[0]) { return; }
    if (this.stopped) { return; }
    this.beginNavigation();
  }

  private failPage(code: number = 0, value: string = ''): void {
    this.invalidate();
    this.failed = true;
    this.failedUrl = value;
    this.loading = false;
    this.status = '网页暂时无法打开';
    this.pluginSummary = '页面未连接';
    hilog.warn(0x0000, 'P25Platform', 'MAIN_DOCUMENT_FAILED code=%{public}d', code);
  }

  private async installBridge(eventUrl: string): Promise<void> {
    const generation = this.generation;
    if (!this.attached || this.failed || this.failedUrl || this.stopped) { return; }
    try {
      const current = this.controller.getUrl();
      if (!isAllowedPage(current, this.localTests) || eventUrl.split('#')[0] !== current.split('#')[0]) { return; }
      this.trustedPage = current;
      this.address = current.startsWith('http') ? current : '';
      const manager = this.getUIContext().getHostContext()?.resourceManager;
      if (!manager) { throw new Error('RESOURCE_MANAGER_UNAVAILABLE'); }
      const decoder = util.TextDecoder.create('utf-8');
      const source = decoder.decodeToString(await manager.getRawFileContent('platform/bootstrap.js'));
      const plugins: TrustedPlugin[] = [];
      for (const asset of PLUGIN_ASSETS) {
        plugins.push({ name: asset.name, version: asset.version,
          source: decoder.decodeToString(await manager.getRawFileContent(asset.resource)) });
      }
      if (generation !== this.generation || this.failed || current !== this.controller.getUrl()) { return; }
      await this.platform.install(source, plugins);
      const description = JSON.parse(await this.platform.describe()) as PlatformDescription;
      if (generation !== this.generation || this.failed) { return; }
      this.ready = this.platform.isReady();
      this.loading = false;
      this.canBack = this.controller.accessBackward();
      this.pluginSummary = `${description.modules.length} 个页面组件已就绪`;
      this.observerRegistered = description.modules.some((info) => info.name === 'observer');
      this.executorRegistered = description.modules.some((info) => info.name === 'executor');
      this.metrics = this.platform.snapshotMetrics();
    } catch (_) {
      if (generation === this.generation && !this.failed) {
        this.ready = false;
        this.loading = false;
        this.status = '网页已打开，连接未完成';
        this.pluginSummary = '请重新加载后重试';
      }
    }
  }

  private openPage(): void {
    if (!this.attached) { return; }
    try {
      const next = normalizePage(this.address, this.localTests);
      this.beginNavigation();
      this.address = next;
      this.controller.loadUrl(next);
    } catch (_) { this.status = '请输入有效的 HTTPS 网址'; this.loading = false; }
  }

  private home(): void {
    if (!this.attached) { return; }
    try {
      this.beginNavigation();
      this.controller.loadUrl($rawfile('demo.html'));
    } catch (_) { this.failPage(); }
  }

  private reload(): void {
    if (!this.attached) { return; }
    try { this.beginNavigation(); this.controller.refresh(); } catch (_) { this.failPage(); }
  }

  private back(): void {
    if (!this.attached || !this.canBack) { return; }
    try { this.beginNavigation(); this.controller.backward(); } catch (_) { this.failPage(); }
  }

  private stop(): void {
    this.invalidate();
    this.stopped = true;
    this.loading = false;
    this.status = '已停止加载与页面请求';
    try { this.controller.stop(); } catch (_) {}
  }

  private async checkConnection(): Promise<void> {
    const generation = this.generation;
    this.checking = true;
    try {
      const text = nativeBridge.inspectText('中文😀');
      if (text.text !== '中文😀' || text.utf8Bytes !== 10) { throw new Error('NATIVE_CHECK_FAILED'); }
      hilog.info(0x0000, 'P25Platform', 'NATIVE_TEXT_CHECK utf8Bytes=%{public}d', text.utf8Bytes);
      await this.platform.ping();
      const value = JSON.parse(await this.platform.callModule('platform_health', 'check', '{}')) as HealthReply;
      if (!value.available || value.protocol !== 1) { throw new Error('HEALTH_CHECK_FAILED'); }
      if (generation === this.generation) { this.checkResult = '网页连接、页面组件、原生扩展均正常。'; }
    } catch (_) {
      if (generation === this.generation) { this.checkResult = '检查未完成，请先连接网页后重试。'; }
    } finally { this.checking = false; this.metrics = this.platform.snapshotMetrics(); }
  }

  private async checkCancellation(): Promise<void> {
    this.checking = true;
    try {
      const pending = this.platform.callModule('platform_health', 'wait', '{}');
      const timer = setTimeout(() => this.platform.cancelAll(), 300);
      try { await pending; this.checkResult = '取消检查未通过。'; }
      catch (error) {
        this.checkResult = (error as Error).message === 'CANCELLED' ?
          '取消正常，等待中的平台请求已结束。' : '检查中断，请重新连接后再试。';
      } finally { clearTimeout(timer); }
    } finally { this.checking = false; this.metrics = this.platform.snapshotMetrics(); }
  }

  private async checkFrame(): Promise<void> {
    this.checking = true;
    try {
      const reply = JSON.parse(await this.platform.callModule('platform_health', 'frame_probe', '{}')) as FrameReply;
      const blocked = reply.result === 'REJECTED_CALLER' || reply.result === 'NO_BRIDGE';
      this.checkResult = blocked ? '子页面隔离检查通过。' : '子页面隔离检查未通过。';
      hilog.info(0x0000, 'P25Platform', 'FRAME_PROBE result=%{public}s', reply.result);
    } catch (_) { this.checkResult = '当前页面无法完成隔离检查，请在首页重试。'; }
    finally { this.checking = false; this.metrics = this.platform.snapshotMetrics(); }
  }

  private cancelModel(): void {
    this.modelGeneration++;
    this.model.cancel();
    this.busy = false;
    this.modelResult = '请求已停止。';
  }

  private async askModel(): Promise<void> {
    const generation = ++this.modelGeneration;
    this.busy = true;
    this.modelResult = '正在等待服务回应…';
    try {
      const reply = await this.model.ask(this.endpoint.trim(), this.prompt);
      if (generation === this.modelGeneration) {
        this.modelResult = `${reply.mode === 'mock' ? '模拟服务回应（非真实 AI）' : '模型回应'}\n${reply.text}`;
      }
    } catch (_) {
      if (generation === this.modelGeneration) { this.modelResult = '暂时无法连接，请检查服务地址和网络。'; }
    } finally { if (generation === this.modelGeneration) { this.busy = false; } }
  }

  onPageHide(): void { this.platform.cancelAll(); this.cancelModel(); }

  aboutToDisappear(): void {
    this.invalidate();
    this.cancelModel();
    try { this.controller.deleteJavaScriptRegister('P25Native'); } catch (_) {}
    this.attached = false;
  }

  @Builder
  sectionTitle(title: string, subtitle: string) {
    Column({ space: 6 }) {
      Text(title).fontSize(23).fontWeight(FontWeight.Bold).fontColor('#0F172A').width('100%')
      Text(subtitle).fontSize(13).fontColor('#64748B').width('100%')
    }.width('100%').margin({ bottom: 18 })
  }

  build() {
    Column() {
      Row() {
        Text('网页助手').fontSize(22).fontWeight(FontWeight.Bold).fontColor('#0F172A')
        Blank()
        Text(this.ready ? '已连接' : this.loading ? '连接中' : '未连接').fontSize(12)
          .fontColor(this.ready ? '#047857' : '#64748B').backgroundColor(this.ready ? '#D1FAE5' : '#E2E8F0')
          .padding({ left: 10, right: 10, top: 5, bottom: 5 }).borderRadius(16)
      }.width('100%').padding(16)
      Row({ space: 8 }) {
        TextInput({ text: this.address, placeholder: '输入网站地址' }).height(40)
          .onChange((value: string) => this.address = value).layoutWeight(1).backgroundColor('#EEF2F6')
        Button('前往').fontSize(14).height(38).enabled(this.attached).onClick(() => this.openPage())
      }.padding({ left: 16, right: 16, bottom: 10 }).visibility(this.tab === 0 ? Visibility.Visible : Visibility.None)
      if (this.tab === 0) {
        Row({ space: 12 }) {
          Button('后退', { type: ButtonType.Normal }).backgroundColor('#EEF2F6').fontColor('#334155')
            .fontSize(12).height(30).borderRadius(7).enabled(this.attached && this.canBack).onClick(() => this.back())
          Button('首页', { type: ButtonType.Normal }).backgroundColor('#EEF2F6').fontColor('#334155')
            .fontSize(12).height(30).borderRadius(7).enabled(this.attached).onClick(() => this.home())
          Button(this.loading ? '停止' : '刷新', { type: ButtonType.Normal }).backgroundColor('#EEF2F6')
            .fontColor('#334155').fontSize(12).height(30).borderRadius(7).enabled(this.attached)
            .onClick(() => { if (this.loading) { this.stop(); } else { this.reload(); } })
          Blank()
        }.width('100%').padding({ left: 16, right: 16, bottom: 8 })
        Text(this.status).fontSize(12).fontColor('#64748B').width('100%').padding({ left: 16, bottom: 8 })
        if (this.loading) { Progress({ value: this.progress, total: 100, type: ProgressType.Linear }).width('100%') }
      }
      Stack() {
        Web({ src: $rawfile('demo.html'), controller: this.controller })
          .javaScriptAccess(true).domStorageAccess(true).fileAccess(false).mixedMode(MixedMode.None)
          .javaScriptProxy({ object: this.bridge, name: 'P25Native', methodList: ['postMessage'], controller: this.controller })
          .onControllerAttached(() => this.attached = true)
          .onPageBegin((event) => this.engineBegin(event.url))
          .onProgressChange((event) => this.progress = event.newProgress)
          .onPageEnd((event) => {
            hilog.info(0x0000, 'P25Platform', 'PAGE_END failed=%{public}s', this.failed.toString());
            this.installBridge(event.url);
          })
          .onLoadIntercept((event) => {
            if (!event.data.isMainFrame()) { return false; }
            const value = event.data.getRequestUrl();
            const blocked = value !== 'about:blank' && !isAllowedPage(value, this.localTests);
            if (blocked) { this.status = '该链接不在允许打开的范围内'; }
            return blocked;
          })
          .onErrorReceive((event) => {
            if (!this.stopped && event.request.isMainFrame()) { this.failPage(0, event.request.getRequestUrl()); }
          })
          .onHttpErrorReceive((event) => {
            hilog.info(0x0000, 'P25Platform', 'HTTP_CALLBACK code=%{public}d main=%{public}s',
              event.response.getResponseCode(), event.request.isMainFrame().toString());
            if (!this.stopped && event.request.isMainFrame() && event.response.getResponseCode() >= 400) {
              this.failPage(event.response.getResponseCode(), event.request.getRequestUrl());
            }
          })
          .width('100%').height('100%')
        if (this.failed) {
          Column({ space: 14 }) {
            Text('暂时无法打开网页').fontSize(22).fontWeight(FontWeight.Bold)
            Text('检查网络后重试，或返回本地体验页。').fontSize(14).fontColor('#64748B')
            Button('重新加载').onClick(() => this.reload())
            Button('返回首页').onClick(() => this.home())
          }.width('100%').height('100%').justifyContent(FlexAlign.Center).backgroundColor('#F8FAFC')
        }
      }.layoutWeight(1).width('100%').visibility(this.tab === 0 ? Visibility.Visible : Visibility.None)
      if (this.tab === 1) {
        Scroll() {
          Column({ space: 14 }) {
            this.sectionTitle('平台连接', '供团队接入与验收的平台状态')
            Column({ space: 10 }) {
              Text(this.ready ? '网页与应用连接正常' : '请先打开并连接网页').fontWeight(FontWeight.Medium).width('100%')
              Text(this.pluginSummary).fontColor('#64748B').fontSize(13).width('100%')
              Row({ space: 12 }) {
                Button('运行检查').fontSize(13).enabled(this.ready && !this.checking).onClick(() => this.checkConnection())
                Button('检查取消').fontSize(13).enabled(this.ready && !this.checking).onClick(() => this.checkCancellation())
              }.width('100%')
              Button('检查隔离').fontSize(13).enabled(this.ready && !this.checking).onClick(() => this.checkFrame())
              Text(this.checkResult).fontSize(13).fontColor('#475569').width('100%')
            }.padding(16).backgroundColor(Color.White).borderRadius(16).width('100%')
            Column({ space: 12 }) {
              Text('连接记录').fontWeight(FontWeight.Medium).width('100%')
              Text(`页面连接 ${this.metrics.connections} 次 · 完成请求 ${this.metrics.completed} 次`).fontSize(13).width('100%')
              Text(`取消 ${this.metrics.cancelled} 次 · 超时 ${this.metrics.timeouts} 次 · 等待中 ${this.metrics.pending} 项`)
                .fontSize(13).width('100%')
              Text(`最近连接耗时 ${this.metrics.lastConnectMs} 毫秒`).fontSize(13).width('100%')
              Text('以上为平台通信记录，不是 Agent 任务成功率。').fontSize(11).fontColor('#64748B').width('100%')
            }.padding(16).backgroundColor(Color.White).borderRadius(16).width('100%')
            Column({ space: 10 }) {
              Text('团队组件').fontWeight(FontWeight.Medium).width('100%')
              Text('平台自检  ·  已提供').fontSize(14).width('100%')
              Text(this.observerRegistered ? '网页理解  ·  已注册，待任务验收' : '网页理解  ·  等待 B 接入')
                .fontSize(14).fontColor('#64748B').width('100%')
              Text('任务规划  ·  等待 C 接入').fontSize(14).fontColor('#64748B').width('100%')
              Text(this.executorRegistered ? '动作与校验  ·  已注册，待任务验收' : '动作与校验  ·  等待 D 接入')
                .fontSize(14).fontColor('#64748B').width('100%')
            }.padding(16).backgroundColor(Color.White).borderRadius(16).width('100%')
          }.padding(18).width('100%')
        }.layoutWeight(1).width('100%')
      }
      if (this.tab === 2) {
        Scroll() {
          Column({ space: 14 }) {
            this.sectionTitle('连接设置', '模型请求在应用侧发送，网页无法读取模型凭证')
            Column({ space: 12 }) {
              Text('模型服务').fontWeight(FontWeight.Medium).width('100%')
              Text('服务地址').fontSize(13).fontColor('#64748B').width('100%')
              TextInput({ text: this.endpoint, placeholder: 'HTTPS 服务地址' }).onChange((value: string) => this.endpoint = value)
              Text('开发环境支持本机测试服务；真实模型由团队配置。').fontSize(12).fontColor('#64748B').width('100%')
              TextArea({ text: this.prompt, placeholder: '输入一个测试问题' }).height(90)
                .onChange((value: string) => this.prompt = value)
              Button(this.busy ? '停止请求' : '测试连接').width('100%')
                .enabled(this.busy || this.prompt.trim().length > 0)
                .onClick(() => { if (this.busy) { this.cancelModel(); } else { this.askModel(); } })
              Text(this.modelResult).fontSize(14).fontColor('#334155').width('100%')
            }.padding(16).backgroundColor(Color.White).borderRadius(16).width('100%')
            Text('这是 A 平台接入版本。自动理解、规划与执行由团队组件提供。')
              .fontSize(12).fontColor('#64748B').width('100%')
            Row() {
              Text('本机验收环境').fontSize(14)
              Blank()
              Toggle({ type: ToggleType.Switch, isOn: this.localTests }).onChange((enabled: boolean) => {
                this.localTests = enabled;
                if (!enabled && this.trustedPage.startsWith('http://')) { this.home(); }
              })
            }.width('100%')
            Text('默认关闭。开启后仅允许本机 8788 端口的四个受控验收页面。')
              .fontSize(12).fontColor('#64748B').width('100%')
          }.padding(18).width('100%')
        }.layoutWeight(1).width('100%')
      }
      Row({ space: 6 }) {
        Button('网页', { type: ButtonType.Normal }).layoutWeight(1).height(44).borderRadius(10)
          .backgroundColor(this.tab === 0 ? '#DBEAFE' : '#F8FAFC').fontColor(this.tab === 0 ? '#1D4ED8' : '#64748B')
          .onClick(() => this.tab = 0)
        Button('平台', { type: ButtonType.Normal }).layoutWeight(1).height(44).borderRadius(10)
          .backgroundColor(this.tab === 1 ? '#DBEAFE' : '#F8FAFC').fontColor(this.tab === 1 ? '#1D4ED8' : '#64748B')
          .onClick(() => { this.metrics = this.platform.snapshotMetrics(); this.tab = 1; })
        Button('设置', { type: ButtonType.Normal }).layoutWeight(1).height(44).borderRadius(10)
          .backgroundColor(this.tab === 2 ? '#DBEAFE' : '#F8FAFC').fontColor(this.tab === 2 ? '#1D4ED8' : '#64748B')
          .onClick(() => this.tab = 2)
      }.padding(12).width('100%').backgroundColor(Color.White)
    }.width('100%').height('100%').backgroundColor('#F1F5F9')
  }
}

interface HealthReply { available: boolean; protocol: number; }
interface FrameReply { result: string; }
