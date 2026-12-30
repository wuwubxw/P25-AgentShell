import url from '@ohos.url';

export function isAllowedPage(value: string, localTests: boolean = false): boolean {
  const base = value.split('#')[0];
  if (['resource://rawfile/demo.html', 'resource://rawfile/workspace.html',
    'resource://rawfile/assistant_fixture.html', 'resource://rawfile/executor_fixture.html',
    'resource://rawfile/observer_fixture.html'].includes(base) ||
    /^resource:\/\/rawfile\/eval\/(?:index|e(?:0[1-9]|1[0-9]|20)_[a-z0-9_]+)\.html$/i.test(base)) {
    return true;
  }
  try {
    const parsed = new url.URL(value);
    const local = localTests && parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' &&
      parsed.port === '8788' && ['/ok', '/http-error', '/missing-image', '/slow'].includes(parsed.pathname);
    return (parsed.protocol === 'https:' || local) && parsed.hostname.length > 0 &&
      parsed.username.length === 0 && parsed.password.length === 0;
  } catch (_) {
    return false;
  }
}

export function normalizePage(value: string, localTests: boolean = false): string {
  const trimmed = value.trim();
  const candidate = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  if (!isAllowedPage(candidate, localTests) || candidate.startsWith('resource:')) {
    throw new Error('PAGE_URL_NOT_ALLOWED');
  }
  return new url.URL(candidate).href;
}

// Engine-provided caller URL is a boundary, not a proof of page integrity.
export function matchesCaller(caller: string, page: string, localTests: boolean = false): boolean {
  return isAllowedPage(page, localTests) && caller.length > 0 && caller.split('#')[0] === page.split('#')[0];
}
