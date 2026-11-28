'use strict';
(() => {
  const proof = location.hash.slice(1);
  history.replaceState(null,'',location.pathname);
  const status = document.getElementById('result');
  try {
    if (!/^[\w-]{20,1600}\.[a-f0-9]{64}$/.test(proof)) throw Error();
    const claims = JSON.parse(atob(proof.split('.')[0].replace(/-/g,'+').replace(/_/g,'/')));
    if (claims.site !== location.origin || !claims.id || claims.exp <= Date.now()/1000) throw Error();
    const channel = new BroadcastChannel('bies-membership-' + claims.id);
    function notify() { channel.postMessage({proof}); }
    channel.onmessage = event => {
      if (event.data === 'received') {
        channel.close();
        status.textContent = 'Account connected. You can close this tab and finish your application.';
        window.close();
      } else if (event.data === 'ready') notify();
    };
    status.textContent = 'Switch back to the tab with your open application to finish applying.';
    notify();
    window.addEventListener('pagehide',() => channel.close(),{once:true});
  } catch { status.textContent = 'Open account sign-in again from your membership application.'; }
})();
