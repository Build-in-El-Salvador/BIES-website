// Explorer on WhatsApp.
//
// When the Worker variable EXPLORER_WHATSAPP is "1", an application for a plan
// in WHATSAPP_TIERS starts on WhatsApp instead of the call booking: the Worker
// asks the BIES app to open an Explorer application (POST
// /api/explorer/applications, signed with BIES_MEMBERSHIP_BRIDGE_KEY like the
// membership prospect bridge) and the page sends the applicant to WhatsApp
// with the code the app returns. Buildy interviews them there and admins
// decide in the app (Staff → Buildy). The application lives in the app;
// nothing is stored here.

export const APP_ORIGIN = 'https://app.buildinelsalvador.com';

// The plans Buildy screens, by Satlantis tier id. Explorer (1000083) was free
// until December 2026 and is paid now, so this goes by plan, not by price.
// Other plans book the call straight away.
export const WHATSAPP_TIERS = Object.freeze([1000083]);

export const explorerOnWhatsApp = env => env.EXPLORER_WHATSAPP === '1';

/** Whether this plan's applicants start with Buildy on WhatsApp. */
export const buildyScreens = (env, tier) => explorerOnWhatsApp(env) && Boolean(tier) && WHATSAPP_TIERS.includes(tier.id);

export async function hmacHex(secret, body) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body))), b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Ask the app for the applicant's WhatsApp code.
 * @returns {Promise<{code:string,message:string,whatsappUrl:string}|null>} null when the app can't take it now
 */
export async function requestExplorerCode(env, {name, email, phone, publicBio = '', eventEmails = false}) {
  const key = env.BIES_MEMBERSHIP_BRIDGE_KEY;
  if (typeof key !== 'string' || key.length < 32) return null;
  // The app checks the signature over these exact bytes.
  const body = JSON.stringify({purpose:'bies-explorer-v1', name, email, phone, publicBio, eventEmails, consent:true, issued:Math.floor(Date.now() / 1000)});
  const res = await fetch((env.BIES_APP_ORIGIN || APP_ORIGIN) + '/api/explorer/applications', {
    method:'POST', redirect:'manual', signal:AbortSignal.timeout(8000),
    headers:{'Content-Type':'application/json', 'X-BIES-Provision-Signature':await hmacHex(key, body)}, body,
  });
  if (res.status !== 201) return null;
  const out = await res.json().catch(() => ({}));
  if (typeof out.code !== 'string' || !/^EXP-[0-9A-F]{6}$/.test(out.code)) return null;
  const whatsappUrl = typeof out.whatsappUrl === 'string' && out.whatsappUrl.startsWith('https://wa.me/') ? out.whatsappUrl : '';
  return {code:out.code, message:String(out.message || ''), whatsappUrl};
}
