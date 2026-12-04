/* Integration shape for B only. Empty result is a stub, NOT a working observer. */
window.P25Platform.registerModule('observer', async function (method, args) {
  if (method !== 'snapshot') throw new Error('UNSUPPORTED_OBSERVER_METHOD');
  return { status: 'not_implemented', elements: [], request: args };
}, { version: '0.1.0', methods: ['snapshot'] });
