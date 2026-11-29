'use strict';
(() => {
  const proof=location.hash.slice(1);
  history.replaceState(null,'',location.pathname);
  const status=document.getElementById('result');
  try {
    if(!/^[\w-]{20,1600}\.[a-f0-9]{64}$/.test(proof))throw Error();
    const claims=JSON.parse(atob(proof.split('.')[0].replace(/-/g,'+').replace(/_/g,'/')));
    if(claims.purpose!=='bies-membership-application-v1'||claims.site!==location.origin||!claims.id||claims.exp<=Date.now()/1000)throw Error();
    let channel;
    try{channel=new BroadcastChannel('bies-membership-'+claims.id);}catch{}
    function notify(){
      window.opener?.postMessage({type:'bies-pair-complete',id:claims.id,proof},location.origin);
      channel?.postMessage({proof});
    }
    const timer=setInterval(notify,800);
    const stop=()=>{clearInterval(timer);channel?.close();};
    if(channel)channel.onmessage=event=>{
      if(event.data==='ready')notify();
      if(event.data==='received'){stop();status.textContent='Account linked. Return to your open membership form.';window.close();}
    };
    status.textContent='Return to your open membership form to continue.';
    notify();
    setTimeout(stop,120000);
    window.addEventListener('pagehide',stop,{once:true});
  } catch {status.textContent='Open sign-in again from your membership application.';}
})();
