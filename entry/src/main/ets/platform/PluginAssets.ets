export interface PluginAsset {
  name: string;
  version: string;
  resource: string;
}

// B/D add audited packaged assets here. Do not fetch code from a model or page.
export const PLUGIN_ASSETS: PluginAsset[] = [
  { name: 'platform_health', version: '1.0.0', resource: 'platform/health.js' },
  { name: 'observer', version: '1.2.0', resource: 'modules/observer.js' },
  { name: 'executor', version: '1.0.0', resource: 'modules/executor.js' }
];
