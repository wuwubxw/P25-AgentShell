import UIAbility from '@ohos.app.ability.UIAbility';
import window from '@ohos.window';
import hilog from '@ohos.hilog';

export default class EntryAbility extends UIAbility {
  onWindowStageCreate(stage: window.WindowStage): void {
    try {
      stage.loadContent('pages/Index', (error) => {
        if (error.code) {
          hilog.error(0x0000, 'P25_A', 'LOAD_CONTENT_FAILED');
        }
      });
    } catch (_) {
      hilog.error(0x0000, 'P25_A', 'LOAD_CONTENT_FAILED');
    }
  }
}
