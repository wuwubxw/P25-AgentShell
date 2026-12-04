/* B integration skeleton only. Not a real DOM observer; not injected by default.
 * snapshot args: {session,url,title} from the native host.
 * Return AssistantContracts.PageSnapshot with matching pageSession/url,
 * an observation revision, summary, and stable element IDs + operations.
 * Exclude credentials and sensitive input values. Reject unsupported pages.
 */
window.P25Platform.registerModule('observer', async function (method, page, context) {
  if (method !== 'snapshot') throw new Error('UNSUPPORTED_OBSERVER_METHOD');
  if (context.signal.aborted) throw new Error('CANCELLED');
  throw new Error('OBSERVER_NOT_IMPLEMENTED');
}, { version: '1.0.0', methods: ['snapshot'] });
