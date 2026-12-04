/* D integration skeleton only. No actions are performed; not injected by default.
 * execute args: {version:1,snapshot,step}; revalidate session/revision/target,
 * risk, authorization, result and receipt in D. Never trust a model risk label.
 * Return ActionResult; canUndo=true requires an opaque undo receipt.
 * undo args: {version:1,pageSession,receipt}; return UndoResult.
 * Do not interpret args as JavaScript. Observe context.signal cooperatively.
 */
window.P25Platform.registerModule('executor', async function (method, args, context) {
  if (!['execute', 'undo'].includes(method)) throw new Error('UNSUPPORTED_EXECUTOR_METHOD');
  if (context.signal.aborted) throw new Error('CANCELLED');
  throw new Error('EXECUTOR_NOT_IMPLEMENTED');
}, { version: '1.0.0', methods: ['execute', 'undo'] });
