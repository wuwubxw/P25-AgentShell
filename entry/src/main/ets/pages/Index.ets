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
import { AssistantSession } from '../platform/AssistantSession';
import { AssistantState, AssistantPorts, AssistantStep, ChatEntry, PageContext } from '../platform/AssistantContracts';
import { WebObserverAdapter, WebExecutorAdapter } from '../platform/AssistantAdapters';
import { FixtureObserver, FixtureReasoner, FixtureExecutor } from '../platform/AssistantFixtures';
import { TEAM_REASONER } from '../platform/TeamBindings';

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
  @State private demoIncoming: string = '';
  @State private demoReply: string = '收到啦，网页和 App 已经连通。';
  @State private demoNotice: string = '在这里回复，消息会真正回到上方网页。';
  @State private demoSending: boolean = false;
  @State private demoDelivered: boolean = false;
  @State private metrics: PlatformMetrics = new PlatformMetrics();
  @State private assistantState: AssistantState = new AssistantState();
  @State private assistantInput: string = '';
  @State private assistantMode: string = 'answer';
  @State private assistantExpanded: boolean = false;
  @State private assistantEditing: boolean = false;
  @State private developerPage: boolean = false;
  @State private interfaceFixture: boolean = false;
  @State private observerPage: boolean = false;
  @State private observerInspecting: boolean = false;
  @State private observerChecking: boolean = false;
  @State private observerResult: string = '等待 B 快照检查';
  @State private observerRevision: string = '';
  @State private pageTitle: string = '开始使用';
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
  }, (text: string) => {
    if (this.trustedPage !== 'resource://rawfile/demo.html') { return; }
    this.demoIncoming = text;
    this.demoDelivered = false;
    this.demoNotice = '在这里回复，消息会真正回到上方网页。';
    this.status = '收到网页消息';
  });
  private bridge: NativeBridge = new NativeBridge((raw: string) => this.platform.receive(raw), () => {
    try {
      return this.attached && matchesCaller(this.controller.getLastJavascriptProxyCallingFrameUrl(), this.trustedPage, this.localTests);
    } catch (_) { return false; }
  });
  private model: ModelGateway = new ModelGateway();
  private chatScroller: Scroller = new Scroller();
  private assistantInputController: TextInputController = new TextInputController();
  private assistantIsFixture: boolean = false;
  private assistant: AssistantSession = this.createAssistant(false);

  private createAssistant(fixture: boolean): AssistantSession {
    const ports: AssistantPorts = fixture ?
      { observer: new FixtureObserver(), reasoner: new FixtureReasoner(), executor: new FixtureExecutor() } :
      { observer: new WebObserverAdapter(this.platform), reasoner: TEAM_REASONER, executor: new WebExecutorAdapter(this.platform) };
    const session = new AssistantSession(ports, (state: AssistantState) => {
      this.assistantState = state;
      setTimeout(() => { try { this.chatScroller.scrollEdge(Edge.Bottom); } catch (_) {} }, 40);
    });
    session.configureModelEndpoint(this.endpoint);
    return session;
  }

  private connectAssistant(current: string, description: PlatformDescription): void {
    const fixture = current === 'resource://rawfile/assistant_fixture.html';
    if (fixture !== this.assistantIsFixture) {
      this.assistant.pageChanged(); this.assistant = this.createAssistant(fixture); this.assistantIsFixture = fixture;
    }
    this.interfaceFixture = fixture;
    this.developerPage = current === 'resource://rawfile/demo.html';
    this.observerPage = current === 'resource://rawfile/observer_fixture.html';
    try { this.pageTitle = this.controller.getTitle() || '当前网页'; } catch (_) { this.pageTitle = '当前网页'; }
    const observer = description.modules.some((info) => info.name === 'observer' && info.methods.includes('snapshot'));
    const executor = description.modules.some((info) => info.name === 'executor' && info.methods.includes('execute') && info.methods.includes('undo'));
    const page: PageContext = { session: this.platform.currentSession(), url: current, title: this.pageTitle };
    this.assistant.connect(page, fixture || observer, fixture || executor, fixture);
  }

  private async sendAssistant(): Promise<void> {
    const question = this.assistantInput.trim();
    if (!question || this.assistantState.busy || this.assistantState.canConfirm) { return; }
    try { this.assistantInputController.stopEditing(); } catch (_) {}
    this.assistantEditing = false;
    this.assistantInput = ''; this.assistantExpanded = true;
    try { await this.assistant.submit(question, this.assistantMode); } catch (_) {}
  }

  private openDeveloperPage(fixture: boolean): void {
    if (!this.attached) { return; }
    try {
      this.beginNavigation(); this.tab = 0;
      this.assistantExpanded = fixture;
      this.controller.loadUrl(fixture ? $rawfile('assistant_fixture.html') : $rawfile('demo.html'));
    } catch (_) { this.failPage(); }
  }

  private openExecutorPage(): void {
    if (!this.attached) { return; }
    try {
      this.beginNavigation(); this.tab = 0;
      this.assistantExpanded = false; this.assistantMode = 'task';
      this.controller.loadUrl($rawfile('executor_fixture.html'));
    } catch (_) { this.failPage(); }
  }

  private openEvalIndexPage(): void {
    if (!this.attached) { return; }
    try {
      this.beginNavigation(); this.tab = 0;
      this.assistantExpanded = false; this.assistantMode = 'task';
      this.controller.loadUrl($rawfile('eval/index.html'));
    } catch (_) { this.failPage(); }
  }

  private openObserverPage(): void {
    if (!this.attached) { return; }
    try {
      this.beginNavigation(); this.tab = 0;
      this.assistantExpanded = false;
      this.controller.loadUrl($rawfile('observer_fixture.html'));
    } catch (_) { this.failPage(); }
  }

  private inspectCurrentObserver(): void {
    if (!this.ready) { return; }
    const generation = this.generation;
    this.assistantExpanded = false;
    this.observerInspecting = true;
    this.observerResult = '正在准备读取当前网页…';
    this.observerRevision = '';
    this.tab = 0;
    setTimeout(() => {
      if (generation === this.generation && (this.observerPage || this.observerInspecting)) {
        this.checkObserver();
      }
    }, 200);
  }

  private async checkObserver(): Promise<void> {
    const generation = this.generation;
    if (!this.ready || (!this.observerPage && !this.observerInspecting) || this.observerChecking) { return; }
    this.observerChecking = true;
    this.observerResult = '正在读取真实 DOM…';
    try {
      const page: PageContext = { session: this.platform.currentSession(), url: this.trustedPage, title: this.pageTitle };
      const snapshot = await new WebObserverAdapter(this.platform).snapshot(page);
      if (generation !== this.generation) { return; }
      if (snapshot.version !== 1 || snapshot.pageSession !== page.session || snapshot.url !== page.url ||
        !snapshot.revision || !snapshot.summary || !Array.isArray(snapshot.elements)) { throw new Error('BAD_OBSERVER_RESULT'); }
      this.observerRevision = snapshot.revision;
      this.observerResult = `已识别 ${snapshot.elements.length} 个可交互元素\n${snapshot.summary}`;
      hilog.info(0x0000, 'P25Platform', 'OBSERVER_CHECK_OK count=%{public}d rev=%{public}s',
        snapshot.elements.length, snapshot.revision);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'UNKNOWN';
      hilog.warn(0x0000, 'P25Platform', 'OBSERVER_CHECK_FAILED reason=%{public}s', reason);
      if (generation === this.generation) { this.observerResult = 'B 快照检查未完成，请刷新页面后重试。'; }
    } finally {
      if (generation === this.generation) { this.observerChecking = false; this.metrics = this.platform.snapshotMetrics(); }
    }
  }

  private phaseLabel(): string {
    if (this.assistantState.phase === 'authorize') { return '需要单独授权'; }
    if (this.assistantState.phase === 'observing') { return '读取网页中'; }
    if (this.assistantState.phase === 'thinking') { return '等待回答中'; }
    if (this.assistantState.phase === 'confirm') { return '等待你确认'; }
    if (this.assistantState.phase === 'executing') { return '执行与校验中'; }
    if (this.assistantState.phase === 'undoing') { return '请求撤销中'; }
    if (this.assistantState.phase === 'completed') { return '已返回结果'; }
    if (this.assistantState.phase === 'cancelled') { return '已停止'; }
    if (this.assistantState.phase === 'error') { return '需要检查'; }
    if (this.assistantState.phase === 'blocked') { return '等待模块接入'; }
    return this.ready ? '可以输入问题' : '等待网页连接';
  }

  private invalidate(): void {
    this.assistant.pageChanged();
    this.generation++;
    this.ready = false;
    this.trustedPage = '';
    this.demoIncoming = '';
    this.demoDelivered = false;
    this.demoSending = false;
    this.developerPage = false;
    this.interfaceFixture = false;
    this.observerPage = false;
    this.observerInspecting = false;
    this.observerChecking = false;
    this.observerResult = '等待 B 快照检查';
    this.observerRevision = '';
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
      this.observerRegistered = description.modules.some((info) => info.name === 'observer' && info.methods.includes('snapshot'));
      this.executorRegistered = description.modules.some((info) => info.name === 'executor');
      this.connectAssistant(current, description);
      this.metrics = this.platform.snapshotMetrics();
      if (current === 'resource://rawfile/observer_fixture.html') { this.checkObserver(); }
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
      this.controller.loadUrl($rawfile('workspace.html'));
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

  private async replyToDemo(): Promise<void> {
    const generation = this.generation;
    if (!this.ready || this.trustedPage !== 'resource://rawfile/demo.html' || !this.demoReply.trim()) { return; }
    this.demoSending = true;
    try {
      const result = JSON.parse(await this.platform.callModule('demo', 'reply', JSON.stringify({ text: this.demoReply }))) as DemoReply;
      if (generation !== this.generation) { return; }
      if (!result.delivered) { throw new Error('DEMO_NOT_DELIVERED'); }
      this.demoDelivered = true;
      this.demoNotice = '网页已收到回复，双向通信完成。';
      this.status = '消息已送回网页';
    } catch (_) {
      if (generation === this.generation) { this.demoNotice = '回复未送达，请检查连接后重试。'; }
    } finally {
      if (generation === this.generation) { this.demoSending = false; this.metrics = this.platform.snapshotMetrics(); }
    }
  }

  onPageHide(): void {
    if (this.assistantState.busy || this.assistantState.canConfirm) { this.assistant.cancel(); }
    this.platform.cancelAll(); this.cancelModel();
  }

  aboutToDisappear(): void {
    this.invalidate();
    this.cancelModel();
    try { this.controller.deleteJavaScriptRegister('P25Native'); } catch (_) {}
    this.attached = false;
  }

  @Builder
  assistantPanel() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        Text('助手面板').fontSize(14).fontWeight(FontWeight.Bold).fontColor('#142B36')
        Text(this.phaseLabel()).fontSize(10).fontColor('#087F72')
        Blank()
        if (this.assistantExpanded) {
          Button('清空对话', { type: ButtonType.Normal }).height(27).fontSize(10).backgroundColor(Color.Transparent)
            .fontColor('#71808B').enabled(!this.assistantState.busy && !this.assistantState.canConfirm)
            .onClick(() => this.assistant.clear())
        }
        Button(this.assistantExpanded ? '收起助手' : '展开助手', { type: ButtonType.Normal }).height(27).fontSize(10)
          .backgroundColor('#EFF5F3').fontColor('#087F72').borderRadius(8)
          .onClick(() => this.assistantExpanded = !this.assistantExpanded)
      }.width('100%')
      if (this.assistantState.demo) {
        Text('接口演练 · 模拟数据，不调用 AI，不操作实际网页').fontSize(10).fontColor('#9C5C20')
          .width('100%').padding(8).backgroundColor('#FFF4DF').borderRadius(8)
      }
      if (this.assistantExpanded) {
        Row({ space: 6 }) {
          Text(this.assistantState.observer ? 'B 网页理解：已接入' : 'B 网页理解：待接入').fontSize(10).fontColor('#71808B')
          Text(this.assistantState.reasoner ? 'C 问答：已接入' : 'C 问答：待接入').fontSize(10).fontColor('#71808B')
          Text(this.assistantState.executor ? 'D 执行：已接入' : 'D 执行：待接入').fontSize(10).fontColor('#71808B')
        }.width('100%')
        Scroll(this.chatScroller) {
          Column({ space: 9 }) {
            if (this.assistantState.messages.length === 0) {
              Text('围绕当前网页提问，或描述你希望完成的任务。').fontSize(13).fontColor('#526670').width('100%')
              Text(this.assistantState.detail).fontSize(11).fontColor('#88939D').lineHeight(18).width('100%')
            }
            ForEach(this.assistantState.messages, (entry: ChatEntry) => {
              Column({ space: 5 }) {
                Text(entry.role === 'user' ? '你' : entry.role === 'assistant' ? '助手' : '接入提示')
                  .fontSize(10).fontColor('#71808B').width('100%')
                Text(entry.text).fontSize(13).fontColor('#243D47').lineHeight(20).width('100%')
              }.padding(11).width('100%').borderRadius(12)
                .backgroundColor(entry.role === 'user' ? '#E5F3ED' : '#F3F6F8')
            }, (entry: ChatEntry) => entry.id)
            if (this.assistantState.busy) {
              Row({ space: 8 }) {
                LoadingProgress().width(18).height(18).color('#087F72')
                Text(this.assistantState.detail).fontSize(12).fontColor('#526670')
              }.width('100%')
            }
            if (this.assistantState.steps.length > 0) {
              Column({ space: 8 }) {
                Text('操作计划').fontSize(13).fontWeight(FontWeight.Bold).width('100%')
                ForEach(this.assistantState.steps, (step: AssistantStep, index: number) => {
                  Column({ space: 4 }) {
                    Text(`${index + 1}. ${this.assistantState.stepLabels[index]}`).fontSize(12).fontColor('#294750').width('100%')
                    if (step.value.length > 0) {
                      Text(`内容：${step.value}`).fontSize(11).fontColor('#526670').width('100%')
                    }
                    Text(`预期：${step.expected}`).fontSize(11).fontColor('#71808B').width('100%')
                  }.width('100%')
                })
                ForEach(this.assistantState.stepResults, (result: string) => {
                  Text(result).fontSize(12).fontColor('#526670').width('100%')
                })
                if (this.assistantState.canConfirm) {
                  Text('请先检查计划，执行模块仍需独立判断风险。').fontSize(10).fontColor('#9C5C20').width('100%')
                  Row({ space: 8 }) {
                    Button(this.assistantState.phase === 'authorize' ? '允许本次提交' : '确认执行', { type: ButtonType.Normal }).height(35).fontSize(12).borderRadius(9)
                      .backgroundColor('#087F72').onClick(() => this.assistant.confirm())
                    Button('拒绝计划', { type: ButtonType.Normal }).height(35).fontSize(12).borderRadius(9)
                      .backgroundColor('#EDF2F5').fontColor('#526670').onClick(() => this.assistant.cancel())
                  }.width('100%')
                }
              }.padding(12).width('100%').backgroundColor('#F4F7FA').borderRadius(12)
            }
            if (this.assistantState.canUndo && !this.assistantState.busy && !this.assistantState.canConfirm) {
              Button('撤销最近一步', { type: ButtonType.Normal }).height(35).fontSize(12).borderRadius(9)
                .backgroundColor('#FFF0DC').fontColor('#9C5C20').onClick(() => this.assistant.undo())
            }
          }.width('100%')
        }.height(this.assistantEditing ? 70 : 175).width('100%').scrollBar(BarState.Auto)
      }
      Row({ space: 6 }) {
        Button('网页问答', { type: ButtonType.Normal }).fontSize(11).height(27).borderRadius(8)
          .backgroundColor(this.assistantMode === 'answer' ? '#E1F4ED' : '#F3F6F8').fontColor('#37665B')
          .enabled(!this.assistantState.busy && !this.assistantState.canConfirm).onClick(() => this.assistantMode = 'answer')
        Button('操作任务', { type: ButtonType.Normal }).fontSize(11).height(27).borderRadius(8)
          .backgroundColor(this.assistantMode === 'task' ? '#E1F4ED' : '#F3F6F8').fontColor('#37665B')
          .enabled(!this.assistantState.busy && !this.assistantState.canConfirm).onClick(() => this.assistantMode = 'task')
        Blank()
        Text(this.interfaceFixture ? '模拟演练页' : this.pageTitle).fontSize(10).fontColor('#88939D')
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1).textAlign(TextAlign.End)
      }.width('100%')
      Row({ space: 8 }) {
        TextInput({ text: this.assistantInput, placeholder: this.assistantMode === 'answer' ? '问当前网页一个问题' : '描述希望完成的网页任务',
          controller: this.assistantInputController })
          .height(42).fontSize(12).maxLength(1200).layoutWeight(1).backgroundColor('#F1F6F5').borderRadius(11)
          .enabled(!this.assistantState.busy && !this.assistantState.canConfirm)
          .onChange((value: string) => this.assistantInput = value).onEditChange((editing: boolean) => this.assistantEditing = editing)
          .onSubmit(() => this.sendAssistant())
        Button(this.assistantState.busy ? '停止请求' : '发送', { type: ButtonType.Normal }).height(42).fontSize(12)
          .borderRadius(11).backgroundColor(this.assistantState.busy ? '#AD5947' : '#087F72')
          .enabled(this.assistantState.busy || (!this.assistantState.canConfirm && this.assistantInput.trim().length > 0))
          .onClick(() => { if (this.assistantState.busy) { this.assistant.cancel(); } else { this.sendAssistant(); } })
      }.width('100%')
      Text('发送后读取当前页摘要；模型服务由团队配置。').fontSize(9).fontColor('#88939D').width('100%')
    }.padding(12).margin({ top: 8 }).width('100%').backgroundColor(Color.White).borderRadius(18)
  }

  @Builder
  sectionTitle(title: string, subtitle: string) {
    Column({ space: 6 }) {
      Text(title).fontSize(26).fontWeight(FontWeight.Bold).fontColor('#142B36').width('100%')
      Text(subtitle).fontSize(13).fontColor('#71808B').lineHeight(20).width('100%')
    }.width('100%').margin({ bottom: 4 })
  }

  @Builder
  metric(value: string, label: string) {
    Column({ space: 5 }) {
      Text(value).fontSize(25).fontWeight(FontWeight.Bold).fontColor('#142B36').width('100%')
      Text(label).fontSize(12).fontColor('#71808B').width('100%')
    }.padding(16).backgroundColor('#F4F7FA').borderRadius(14).layoutWeight(1)
  }

  @Builder
  moduleRow(mark: string, title: string, detail: string, installed: boolean) {
    Row({ space: 12 }) {
      Text(mark).fontSize(13).fontWeight(FontWeight.Bold).fontColor(installed ? '#087F72' : '#71808B')
        .width(34).height(34).textAlign(TextAlign.Center).borderRadius(10)
        .backgroundColor(installed ? '#E1F4ED' : '#F0F3F7')
      Column({ space: 3 }) {
        Text(title).fontSize(14).fontWeight(FontWeight.Medium).fontColor('#243D47').width('100%')
        Text(detail).fontSize(11).fontColor('#71808B').width('100%')
      }.layoutWeight(1)
      Text(installed ? '已接入' : '待接入').fontSize(11).fontColor(installed ? '#087F72' : '#88939D')
    }.width('100%').padding({ top: 8, bottom: 8 })
  }

  build() {
    Column() {
      Row({ space: 10 }) {
        Text('↗').fontSize(25).fontWeight(FontWeight.Bold).fontColor(Color.White)
          .width(38).height(38).textAlign(TextAlign.Center).backgroundColor('#087F72').borderRadius(13)
        Column({ space: 3 }) {
          Text('网页助手').fontSize(19).fontWeight(FontWeight.Bold).fontColor('#142B36').width('100%')
          Text('浏览与连接，都在这里').fontSize(10).fontColor('#71808B').width('100%')
        }.layoutWeight(1)
        Text(this.ready ? '已连接' : this.loading ? '连接中' : '未连接').fontSize(11)
          .fontColor(this.ready ? '#087F72' : '#71808B').backgroundColor(this.ready ? '#E1F4ED' : '#E9EDF2')
          .padding({ left: 10, right: 10, top: 7, bottom: 7 }).borderRadius(20)
      }.width('100%').padding({ top: 15, bottom: 15, left: 5, right: 5 })
      if (this.tab === 0 && !this.assistantEditing) {
        Row({ space: 8 }) {
          TextInput({ text: this.address, placeholder: '输入网站地址' }).height(43).fontSize(13)
            .onChange((value: string) => this.address = value).layoutWeight(1).backgroundColor(Color.White).borderRadius(13)
            .onSubmit(() => this.openPage())
          Button('前往', { type: ButtonType.Normal }).fontSize(13).height(43).borderRadius(13)
            .backgroundColor('#087F72').enabled(this.attached).onClick(() => this.openPage())
        }.width('100%')
        Row({ space: 6 }) {
          Button('后退', { type: ButtonType.Normal }).backgroundColor(Color.Transparent).fontColor('#526670')
            .fontSize(12).height(32).enabled(this.attached && this.canBack).onClick(() => this.back())
          Button('首页', { type: ButtonType.Normal }).backgroundColor(Color.Transparent).fontColor('#526670')
            .fontSize(12).height(32).enabled(this.attached).onClick(() => this.home())
          Button(this.loading ? '停止' : '刷新', { type: ButtonType.Normal }).backgroundColor(Color.Transparent)
            .fontColor('#526670').fontSize(12).height(32).enabled(this.attached)
            .onClick(() => { if (this.loading) { this.stop(); } else { this.reload(); } })
          Blank()
          Text(this.status).fontSize(10).fontColor('#71808B').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1).textAlign(TextAlign.End)
        }.width('100%').padding({ top: 4, bottom: 4 })
        if (this.loading) {
          Progress({ value: this.progress, total: 100, type: ProgressType.Linear }).color('#087F72').width('100%')
        }
      }
      Stack() {
        Web({ src: $rawfile('workspace.html'), controller: this.controller })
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
      }.layoutWeight(1).width('100%').borderRadius(20).clip(true).visibility(this.tab === 0 ? Visibility.Visible : Visibility.None)
      if (this.tab === 0 && !this.developerPage && !this.observerPage && !this.observerInspecting) { this.assistantPanel() }
      if (this.tab === 0 && (this.observerPage || this.observerInspecting)) {
        Column({ space: 8 }) {
          Row({ space: 8 }) {
            Text('B 快照验收').fontSize(14).fontWeight(FontWeight.Bold).fontColor('#142B36')
            Blank()
            if (this.observerInspecting && !this.observerPage) {
              Button('返回助手', { type: ButtonType.Normal }).height(30).fontSize(11)
                .backgroundColor('#F0F3F7').fontColor('#526670')
                .onClick(() => { this.observerInspecting = false; })
            }
            Button(this.observerChecking ? '检查中' : '重新检查 B 快照', { type: ButtonType.Normal }).height(30).fontSize(11)
              .backgroundColor('#E1F4ED').fontColor('#087F72').enabled(this.ready && !this.observerChecking)
              .onClick(() => this.checkObserver())
          }.width('100%')
          Text('真实 DOM 扫描 · 不使用模拟 B 数据').fontSize(10).fontColor('#9C5C20').width('100%')
          Scroll() {
            Text(this.observerResult).fontSize(12).fontColor('#294750').lineHeight(18).width('100%')
          }.height(190).width('100%').backgroundColor('#F4F7FA').borderRadius(12).padding(10)
          Text(this.observerRevision ? `revision: ${this.observerRevision}` : 'revision: 等待检查')
            .fontSize(10).fontColor('#71808B').width('100%')
        }.padding(14).margin({ top: 8 }).width('100%').backgroundColor(Color.White).borderRadius(18)
      }
      if (this.tab === 0 && this.demoIncoming.length > 0) {
        Column({ space: 8 }) {
          Row() {
            Text('APP 收件箱').fontSize(10).fontWeight(FontWeight.Bold).fontColor('#087F72').letterSpacing(1)
            Blank()
            Button(this.demoDelivered ? '继续体验' : '重新开始', { type: ButtonType.Normal }).fontSize(11).height(25)
              .backgroundColor(Color.Transparent).fontColor('#71808B').onClick(() => { if (this.demoDelivered) { this.demoIncoming = ''; } else { this.home(); } })
          }.width('100%')
          Text(`网页说：${this.demoIncoming}`).fontSize(14).fontColor('#142B36').width('100%').maxLines(2)
          if (!this.demoDelivered) {
            Row({ space: 8 }) {
              TextInput({ text: this.demoReply, placeholder: '输入给网页的回复' }).maxLength(160).fontSize(12)
                .height(39).layoutWeight(1).backgroundColor('#F1F6F5')
                .onChange((value: string) => this.demoReply = value)
              Button(this.demoSending ? '发送中' : '回复网页', { type: ButtonType.Normal }).fontSize(12)
                .height(39).borderRadius(11).backgroundColor('#087F72')
                .enabled(this.ready && !this.demoSending && this.demoReply.trim().length > 0)
                .onClick(() => this.replyToDemo())
            }.width('100%')
          }
          Text(this.demoNotice).fontSize(11).fontColor('#71808B').width('100%')
        }.padding(14).margin({ top: 8 }).width('100%').backgroundColor(Color.White).borderRadius(18)
      }
      if (this.tab === 1) {
        Scroll() {
          Column({ space: 16 }) {
            this.sectionTitle('连接工作台', '先看连接，再检查组件。一眼了解当前状态。')
            Column({ space: 13 }) {
              Text('PLATFORM STATUS').fontSize(10).letterSpacing(2).fontColor('#98C8C0').width('100%')
              Text(this.ready ? '网页与应用连接正常' : '等待网页连接').fontSize(21).fontWeight(FontWeight.Bold)
                .fontColor(Color.White).width('100%')
              Text(this.pluginSummary).fontColor('#B4D3D0').fontSize(12).width('100%')
              Row({ space: 6 }) {
                Button('运行检查', { type: ButtonType.Normal }).fontSize(12).height(38).borderRadius(10)
                  .layoutWeight(1).backgroundColor('#DDF6EB').fontColor('#145E53')
                  .enabled(this.ready && !this.checking).onClick(() => this.checkConnection())
                Button('检查取消', { type: ButtonType.Normal }).fontSize(12).height(38).borderRadius(10)
                  .layoutWeight(1).backgroundColor('#294952').fontColor(Color.White)
                  .enabled(this.ready && !this.checking).onClick(() => this.checkCancellation())
                Button('检查隔离', { type: ButtonType.Normal }).fontSize(12).height(38).borderRadius(10)
                  .layoutWeight(1).backgroundColor('#294952').fontColor(Color.White)
                  .enabled(this.ready && !this.checking).onClick(() => this.checkFrame())
              }.width('100%')
              Text(this.checking ? '正在检查，请稍候…' : this.checkResult).fontSize(12).lineHeight(18)
                .fontColor('#D1E9E4').width('100%')
            }.padding(20).backgroundColor('#183A43').borderRadius(22).width('100%')
            Column({ space: 10 }) {
              Text('通信概况').fontSize(16).fontWeight(FontWeight.Bold).fontColor('#142B36').width('100%')
              Row({ space: 10 }) {
                this.metric(this.metrics.connections.toString(), '页面连接 / 次')
                this.metric(this.metrics.completed.toString(), '完成请求 / 次')
              }.width('100%')
              Row({ space: 10 }) {
                this.metric(this.metrics.cancelled.toString(), '取消请求 / 次')
                this.metric(`${this.metrics.lastConnectMs}`, '最近连接 / 毫秒')
              }.width('100%')
              Text(`等待中 ${this.metrics.pending} 项 · 超时 ${this.metrics.timeouts} 次`)
                .fontSize(12).fontColor('#526670').width('100%')
              Text('记录的是平台通信，不代表自动任务成功率。').fontSize(10).fontColor('#88939D').width('100%')
            }.padding(18).backgroundColor(Color.White).borderRadius(20).width('100%')
            Column({ space: 4 }) {
              Text('团队组件').fontSize(16).fontWeight(FontWeight.Bold).fontColor('#142B36').width('100%').margin({ bottom: 8 })
              this.moduleRow('A', '平台与通信', '网页承载、连接和请求管理', true)
              this.moduleRow('B', '网页理解', this.observerRegistered ? '已注册，等待任务验收' : '等待队友接入页面理解模块', this.observerRegistered)
              this.moduleRow('C', '任务规划', '等待队友接入任务规划模块', false)
              this.moduleRow('D', '动作与校验', this.executorRegistered ? '已注册，等待任务验收' : '等待队友接入执行与校验模块', this.executorRegistered)
            }.padding(18).backgroundColor(Color.White).borderRadius(20).width('100%')
            Column({ space: 10 }) {
              Text('开发验收').fontSize(16).fontWeight(FontWeight.Bold).fontColor('#142B36').width('100%')
              Text('以下为接线检查入口，模拟数据不会被当成真实模型或任务结果。').fontSize(11).fontColor('#71808B').width('100%')
              Button('D 执行验收', { type: ButtonType.Normal }).height(38).fontSize(12).width('100%')
                .backgroundColor('#087F72').fontColor(Color.White).enabled(this.attached).onClick(() => this.openExecutorPage())
              Button('E 测试集入口', { type: ButtonType.Normal }).height(38).fontSize(12).width('100%')
                .backgroundColor('#087F72').fontColor(Color.White).enabled(this.attached).onClick(() => this.openEvalIndexPage())
              Button('接口演练', { type: ButtonType.Normal }).height(38).fontSize(12).width('100%')
                .backgroundColor('#E1F4ED').fontColor('#087F72').enabled(this.attached).onClick(() => this.openDeveloperPage(true))
              Button('通信验收页', { type: ButtonType.Normal }).height(38).fontSize(12).width('100%')
                .backgroundColor('#F0F3F7').fontColor('#526670').enabled(this.attached).onClick(() => this.openDeveloperPage(false))
              Button('B 快照验收', { type: ButtonType.Normal }).height(38).fontSize(12).width('100%')
                .backgroundColor('#E1F4ED').fontColor('#087F72').enabled(this.attached).onClick(() => this.openObserverPage())
              Button('检查当前页 B 快照', { type: ButtonType.Normal }).height(38).fontSize(12).width('100%')
                .backgroundColor('#F0F3F7').fontColor('#087F72').enabled(this.ready).onClick(() => this.inspectCurrentObserver())
            }.padding(18).width('100%').backgroundColor(Color.White).borderRadius(20)
          }.padding({ top: 8, bottom: 16, left: 3, right: 3 }).width('100%')
        }.layoutWeight(1).width('100%').scrollBar(BarState.Off)
      }
      if (this.tab === 2) {
        Scroll() {
          Column({ space: 16 }) {
            this.sectionTitle('连接设置', '配置服务，发一句话，确认网络能否正常回应。')
            Row({ space: 12 }) {
              Text('↗').fontSize(28).fontColor('#087F72').width(42)
              Column({ space: 4 }) {
                Text('模型请求由 App 发送').fontSize(14).fontWeight(FontWeight.Medium).fontColor('#24534A').width('100%')
                Text('网页无法读取模型凭证。').fontSize(12).fontColor('#5C7C75').width('100%')
              }.layoutWeight(1)
            }.padding(18).width('100%').backgroundColor('#E7F3ED').borderRadius(18)
            Column({ space: 13 }) {
              Text('模型服务').fontSize(17).fontWeight(FontWeight.Bold).fontColor('#142B36').width('100%')
              Text('服务地址').fontSize(12).fontColor('#526670').width('100%')
              TextInput({ text: this.endpoint, placeholder: 'HTTPS 服务地址' }).height(44).fontSize(12)
                .backgroundColor('#F4F7FA').borderRadius(12).onChange((value: string) => {
                  this.endpoint = value; this.assistant.configureModelEndpoint(value);
                })
              Text('支持 HTTPS 服务或本机测试服务。').fontSize(11).fontColor('#88939D').width('100%')
              Text('试着问一句').fontSize(12).fontColor('#526670').width('100%')
              TextArea({ text: this.prompt, placeholder: '输入一个测试问题' }).height(88).fontSize(14)
                .backgroundColor('#F4F7FA').borderRadius(12).onChange((value: string) => this.prompt = value)
              Button(this.busy ? '停止请求' : '测试连接', { type: ButtonType.Normal }).width('100%').height(43)
                .borderRadius(12).backgroundColor(this.busy ? '#AD5947' : '#087F72').fontSize(14)
                .enabled(this.busy || this.prompt.trim().length > 0)
                .onClick(() => { if (this.busy) { this.cancelModel(); } else { this.askModel(); } })
              Column({ space: 7 }) {
                Text('服务回应').fontSize(10).fontColor('#71808B').width('100%')
                Text(this.modelResult).fontSize(13).fontColor('#294750').lineHeight(21).width('100%')
              }.padding(14).width('100%').backgroundColor('#F4F7FA').borderRadius(12)
            }.padding(18).backgroundColor(Color.White).borderRadius(20).width('100%')
            Column({ space: 10 }) {
              Row() {
                Column({ space: 5 }) {
                  Text('本机验收环境').fontSize(14).fontWeight(FontWeight.Medium).fontColor('#142B36').width('100%')
                  Text('开发与设备检查时使用').fontSize(11).fontColor('#88939D').width('100%')
                }.layoutWeight(1)
                Toggle({ type: ToggleType.Switch, isOn: this.localTests }).selectedColor('#087F72').onChange((enabled: boolean) => {
                  this.localTests = enabled;
                  if (!enabled && this.trustedPage.startsWith('http://')) { this.home(); }
                })
              }.width('100%')
              Text('默认关闭，仅放行本机 8788 端口的四个受控验收页面。').fontSize(11).fontColor('#88939D').lineHeight(18).width('100%')
            }.padding(18).width('100%').backgroundColor(Color.White).borderRadius(20)
            Text('当前提供网页与通信平台。自动理解、规划和执行由团队组件接入，模拟服务会明确标识。')
              .fontSize(11).fontColor('#88939D').lineHeight(18).width('100%')
          }.padding({ top: 8, bottom: 16, left: 3, right: 3 }).width('100%')
        }.layoutWeight(1).width('100%').scrollBar(BarState.Off)
      }
      Row({ space: 7 }) {
        Button('网页', { type: ButtonType.Normal }).layoutWeight(1).height(43).borderRadius(14).fontSize(14)
          .backgroundColor(this.tab === 0 ? '#E1F4ED' : Color.White).fontColor(this.tab === 0 ? '#087F72' : '#88939D')
          .onClick(() => this.tab = 0)
        Button('平台', { type: ButtonType.Normal }).layoutWeight(1).height(43).borderRadius(14).fontSize(14)
          .backgroundColor(this.tab === 1 ? '#E1F4ED' : Color.White).fontColor(this.tab === 1 ? '#087F72' : '#88939D')
          .onClick(() => { this.metrics = this.platform.snapshotMetrics(); this.tab = 1; })
        Button('设置', { type: ButtonType.Normal }).layoutWeight(1).height(43).borderRadius(14).fontSize(14)
          .backgroundColor(this.tab === 2 ? '#E1F4ED' : Color.White).fontColor(this.tab === 2 ? '#087F72' : '#88939D')
          .onClick(() => this.tab = 2)
      }.padding(8).margin({ top: 10, bottom: 8 }).width('100%').backgroundColor(Color.White).borderRadius(20)
    }.padding({ left: 12, right: 12 }).width('100%').height('100%').backgroundColor('#F3F6F8')
  }
}

interface HealthReply { available: boolean; protocol: number; }
interface FrameReply { result: string; }
interface DemoReply { delivered: boolean; }
