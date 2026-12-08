import {verifiedApplicant} from './membership-identity.js';
import {json,sameOrigin,PUBLIC_HOSTS} from './admin-lib.js';
import {digest,loadCatalog,PERIODS,TERMS_VERSION} from './membership-catalog.js';
import {boundedBytes,calendlyBooking,signedDelivery,receiptPattern} from './membership-calendly.js';
import {explorerOnWhatsApp,requestExplorerCode} from './explorer-intake.js';

export const INTERVIEW_EVENT_TYPE = 'https://api.calendly.com/event_types/58f34de2-4cac-4b86-bdd0-8b69874934b3';
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function parse(bytes) {
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); } catch { return null; }
}
export function makeEntry(tier,body){
  const {period,version,answers,termsVersion,account}=body;
  if(!tier || version!==tier.version || termsVersion!==TERMS_VERSION || (tier.isPaid?(!PERIODS.includes(period)||!Number.isSafeInteger(tier[period+'Amount'])):period!=='free'))return {error:'offer_changed'};
  if(body.accepted!==true || typeof account!=='boolean' || !Array.isArray(answers) || answers.length!==tier.questions.length)return {error:'invalid_application'};
  // "Keep me up to date with the latest BIES events and opportunities": optional, false unless ticked.
  if(body.emailUpdates!==undefined && typeof body.emailUpdates!=='boolean')return {error:'invalid_application'};
  const fields=[];
  for(const [i,q] of tier.questions.entries()){
    const value=answers[i];
    if(q.answerType==='agree-check'){
      if(typeof value!=='boolean'||(q.required&&!value))return {error:'invalid_application'};
    }else{
      const max=q.bookingField==='name'?150:q.answerType==='email'?254:2000;
      if(typeof value!=='string'||value.length>max||(q.required&&!value.trim()))return {error:'invalid_application'};
      if(value && q.answerType==='email'&&!EMAIL.test(value))return {error:'invalid_email'};
      if(q.bookingField==='location'&&!/^\+[1-9]\d{6,14}$/.test(value))return {error:'invalid_phone'};
      if(value&&q.answerType==='url'){try{if(!['http:','https:'].includes(new URL(value).protocol))throw Error();}catch{return {error:'invalid_url'};}}
    }
    fields.push({label:q.label,answer:typeof value==='string'?value.trim():value});
  }
  return {entry:{tierId:tier.id,tier:tier.name,period,amount:tier.isPaid?tier[period+'Amount']:0,currency:tier.currency,
    offerVersion:version,termsVersion,termsAcceptedAt:new Date().toISOString(),reportedExistingAccount:account,emailUpdates:body.emailUpdates===true,fields}};
}
function store(env,op,data){
  const stub=env.MEMBERSHIP_APPLICATIONS.get(env.MEMBERSHIP_APPLICATIONS.idFromName('bies-applications'));
  return stub.fetch('https://store.internal/',{method:'POST',body:JSON.stringify({op,...data})});
}
async function keyAllowed(req,key){
  if(typeof key!=='string'||key.length<32)return false;
  const given=req.headers.get('Authorization')||'';
  if(!given.startsWith('Bearer ')||given.length>512)return false;
  const h=await crypto.subtle.importKey('raw',new TextEncoder().encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const signed=await crypto.subtle.sign('HMAC',h,new TextEncoder().encode(key));
  return crypto.subtle.verify('HMAC',h,signed,new TextEncoder().encode(given.slice(7)));
}
export async function membershipRoute(request,env,ctx){
  const url=new URL(request.url);
  try{
    if(!PUBLIC_HOSTS.includes(url.hostname) && !['localhost','127.0.0.1','[::1]'].includes(url.hostname))return json({error:'not_found'},404);
    if(url.pathname==='/api/membership-plans'){
      if(request.method!=='GET')return json({error:'method_not_allowed'},405);
      const catalog=await loadCatalog(request,ctx);
      // Tells the page that the free tier's interview happens on WhatsApp.
      return json(explorerOnWhatsApp(env)?{...catalog,freeInterview:'whatsapp'}:catalog);
    }
    if(!env.MEMBERSHIP_APPLICATIONS)return json({error:'unavailable'},503);
    if(url.pathname==='/api/membership-calendly'){
      if(request.method!=='POST')return json({error:'method_not_allowed'},405);
      if(!env.CALENDLY_MEMBERSHIP_SIGNING_KEY)return json({error:'unavailable'},503);
      const bytes=await boundedBytes(request,65536);
      if(!bytes)return json({error:'invalid_body'},400);
      if(!await signedDelivery(bytes,request.headers.get('Calendly-Webhook-Signature'),env.CALENDLY_MEMBERSHIP_SIGNING_KEY))return json({error:'unauthorized'},401);
      const message=parse(bytes);
      if(!message)return json({error:'invalid_body'},400);
      const booking=calendlyBooking(message,INTERVIEW_EVENT_TYPE);
      if(booking){
        const saved=await store(env,'book',{booking});
        if(!saved.ok)return json({error:'unavailable'},503);
      }
      return new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
    }
    if(url.pathname==='/api/admin/email-updates'){
      // Everyone who ticked "Keep me up to date…", oldest first, for the CRM sheet's sync. Its own key:
      // the sheet's editors can read it, so it opens nothing but this list.
      if(request.method!=='GET')return json({error:'method_not_allowed'},405);
      if(!env.MEMBERSHIP_LIMIT)return json({error:'unavailable'},503);
      const limit=await env.MEMBERSHIP_LIMIT.limit({key:'feed:'+(request.headers.get('CF-Connecting-IP')||'local')});
      if(!limit.success)return json({error:'too_many_attempts'},429,0,{'Retry-After':'60'});
      if(!await keyAllowed(request,env.EMAIL_UPDATES_KEY))return json({error:'unauthorized'},401);
      const after=Number(url.searchParams.get('after')||0);
      if(!Number.isSafeInteger(after)||after<0)return json({error:'invalid_cursor'},400);
      const result=await store(env,'optins',{after});
      return json(await result.json(),result.status);
    }
    const review=url.pathname==='/api/admin/membership-applications';
    if(!review && url.pathname!=='/api/membership-applications')return json({error:'not_found'},404);
    if(!(review?['GET','PATCH']:['POST']).includes(request.method))return json({error:'method_not_allowed'},405);
    if(request.method!=='GET'&&!sameOrigin(request))return json({error:'bad_origin'},403);
    if(!env.MEMBERSHIP_LIMIT)return json({error:'unavailable'},503);
    const limit=await env.MEMBERSHIP_LIMIT.limit({key:(review?'review:':'apply:')+(request.headers.get('CF-Connecting-IP')||'local')});
    if(!limit.success)return json({error:'too_many_attempts'},429,0,{'Retry-After':'60'});
    if(review){
      if(!await keyAllowed(request,env.MEMBERSHIP_REVIEW_KEY))return json({error:'unauthorized'},401);
      if(request.method==='PATCH'){
        const bytes=await boundedBytes(request,1024);
        const change=bytes && parse(bytes);
        if(!change || !receiptPattern.test(change.id) || !['open','declined'].includes(change.decision))return json({error:'invalid_decision'},400);
        const result=await store(env,'decide',{id:change.id,decision:change.decision});
        return json(await result.json(),result.status);
      }
      const filter=url.searchParams.get('filter')||'all';
      if(!['all','open','declined'].includes(filter))return json({error:'invalid_filter'},400);
      const before=Number(url.searchParams.get('before')||Number.MAX_SAFE_INTEGER);
      if(!Number.isSafeInteger(before)||before<1)return json({error:'invalid_cursor'},400);
      const result=await store(env,'list',{before,filter});
      return json(await result.json(),result.status);
    }
    const bytes=await boundedBytes(request,49152);
    const body=bytes && parse(bytes);
    if(!body || !receiptPattern.test(body.id) || !Number.isSafeInteger(body.tierId) || !Array.isArray(body.answers))return json({error:'invalid_application'},400);
    if(!env.BIES_MEMBERSHIP_BRIDGE_KEY || env.BIES_MEMBERSHIP_BRIDGE_KEY.length<32)return json({error:'unavailable'},503);
    const pubkey=await verifiedApplicant(body.proof,body.id,url.origin,env.BIES_MEMBERSHIP_BRIDGE_KEY);
    if((body.account!==false || body.proof!=null) && !pubkey)return json({error:'verify_account'},401);
    const hash=await digest([pubkey,body.tierId,body.period,body.version,body.termsVersion,body.accepted,body.account,body.answers,...(body.emailUpdates===true?['emailUpdates']:[])]);
    const known=await store(env,'known',{id:body.id,hash});
    if(known.status!==404)return json(await known.json(),known.status);
    const catalog=await loadCatalog(request,ctx,{fresh:true});
    const tier=catalog.tiers.find(t=>t.id===body.tierId);
    const result=makeEntry(tier,body);
    if(result.error)return json({error:result.error},result.error==='offer_changed'?409:422);
    const answer=field=>{const i=tier.questions.findIndex(q=>q.bookingField===field);return i<0?'':String(result.entry.fields[i].answer||'');};
    const optin=result.entry.emailUpdates?{name:answer('name'),email:answer('email').toLowerCase(),plan:tier.name}:null;
    if(!tier.isPaid && explorerOnWhatsApp(env)){
      // Explorer: Buildy interviews on WhatsApp and the app keeps the application.
      const explorer=await requestExplorerCode(env,{name:answer('name'),email:answer('email').toLowerCase(),phone:answer('location'),eventEmails:result.entry.emailUpdates});
      if(!explorer)return json({error:'unavailable'},503);
      // They have their code either way: a failed write here only means the CRM misses this one.
      if(optin)await store(env,'optin',{id:body.id,optin}).catch(()=>{});
      return json({ok:true,explorer},201);
    }
    if(pubkey)result.entry.verifiedPubkey=pubkey;
    const email=pubkey?null:result.entry.fields[tier.questions.findIndex(q=>q.bookingField==='email')].answer.toLowerCase();
    const saved=await store(env,'save',{id:body.id,hash,entry:result.entry,email,optin});
    return json(await saved.json(),saved.status);
  }catch{return json({error:'unavailable'},503);}
}
