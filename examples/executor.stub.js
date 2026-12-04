/* Integration shape for D only. Refuses all actions until D implements native policy. */
window.P25Platform.registerModule('executor', async function (method, args) {
  return { status: 'not_implemented', executed: false, method: method };
}, { version: '0.1.0', methods: ['execute'] });
