/* Host diagnostic plugin. It does not observe DOM targets or execute actions. */
window.P25Platform.registerModule('platform_health', async (method, args, context) => {
  if (method === 'check') return { available: true, protocol: 1 };
  if (method === 'wait') {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ completed: true }), 10000);
      context.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('CANCELLED'));
      }, { once: true });
    });
  }
  if (method === 'frame_probe') {
    return new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.setAttribute('sandbox', 'allow-scripts');
      const token = context.requestId;
      const wire = JSON.stringify({ version: 1, session: context.session, id: token + '-frame',
        type: 'page.event', payload: 'DEMO_PAGE_HELLO', ok: true, error: '' });
      const finish = result => { clearTimeout(timer); window.removeEventListener('message', listener); frame.remove(); resolve(result); };
      const listener = event => {
        if (event.source === frame.contentWindow && event.data?.token === token) finish({ result: event.data.result });
      };
      const timer = setTimeout(() => { window.removeEventListener('message', listener); frame.remove(); reject(new Error('FRAME_PROBE_TIMEOUT')); }, 2000);
      window.addEventListener('message', listener);
      frame.srcdoc = '<script>let result="NO_BRIDGE";try{if(window.P25Native){result=window.P25Native.postMessage(' +
        JSON.stringify(wire) + ');}}catch(e){result="NO_BRIDGE";}parent.postMessage({token:' +
        JSON.stringify(token) + ',result:result},"*");<\/script>';
      document.body.appendChild(frame);
    });
  }
  throw new Error('METHOD_NOT_EXPORTED');
}, { version: '1.0.0', methods: ['check', 'wait', 'frame_probe'] });
