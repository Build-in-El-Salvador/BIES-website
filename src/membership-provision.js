// A separate signature purpose binds this server request to its exact body and a short lifetime.
export async function provisionAccount(env,id,email){
  const secret=env.BIES_MEMBERSHIP_BRIDGE_KEY;
  if(typeof secret!=='string'||secret.length<32)throw Error('Account service unavailable');
  const body=JSON.stringify({purpose:'bies-prospect-v1',id,email,issued:Math.floor(Date.now()/1000)});
  const encoder=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(body)));
  const hex=Array.from(signature,byte=>byte.toString(16).padStart(2,'0')).join('');
  const response=await fetch('https://app.buildinelsalvador.com/api/auth/membership-prospect',{
    method:'POST',redirect:'manual',signal:AbortSignal.timeout(6000),
    headers:{'Content-Type':'application/json','X-BIES-Provision-Signature':hex},body,
  });
  if(response.status!==204)throw Error('Account service unavailable');
}
