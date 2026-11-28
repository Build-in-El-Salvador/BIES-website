import {boundedBytes} from './membership-calendly.js';

// Satlantis's public signup page uses an indexed JSON document. Only copy the
// BIES tier and question fields that the public BIES website actually renders.
export const CATALOG_SOURCE = 'https://www.satlantis.io/communities/1000093/build-in-el-salvador/apply/__data.json';
export const SCHEDULER = 'https://calendly.com/buildinelsalvador/bies-membership-interview';
export const TERMS_VERSION = '2026-11-20';
export const PERIODS = ['monthly','quarterly','yearly'];
const COMMUNITY = 1000093;
const CONTACTS = [{key:'name', label:'Name', answerType:'text'}, {key:'email', label:'Email', answerType:'email'}, {key:'location', label:'Phone', answerType:'phone'}];

export function publicCatalog(payload) {
  const rows = payload?.nodes?.find(node => Array.isArray(node?.data) && Number.isInteger(node.data[0]?.tiers))?.data;
  const lookup = (obj,key) => rows?.[obj?.[key]];
  const root = rows?.[0], community = lookup(root,'community'), ids = lookup(root,'tiers');
  if (lookup(community,'id') !== COMMUNITY || !Array.isArray(ids) || ids.length > 60) throw Error('Invalid catalog');
  const tiers = [];
  for (const ref of ids) {
    const row = rows[ref];
    if (lookup(row,'isHidden') !== false) continue;
    const id=lookup(row,'id'), name=lookup(row,'name'), description=lookup(row,'description'), isPaid=lookup(row,'isPaid');
    const currency=lookup(row,'currency')||lookup(community,'currency');
    if (lookup(row,'communityId') !== COMMUNITY || !Number.isSafeInteger(id) || tiers.some(t=>t.id===id) ||
        typeof name!=='string' || name.length>200 || typeof description!=='string' || description.length>24000 ||
        typeof isPaid!=='boolean' || !/^[A-Z]{3}$/.test(currency)) throw Error('Invalid tier');
    const registration=lookup(row,'registrationQuestions');
    if(!Object.hasOwn(row,'registrationQuestions'))throw Error('Missing registration schema');
    const questionRefs=registration===null ? [] : lookup(registration,'questions');
    if (!Array.isArray(questionRefs) || questionRefs.length>40) throw Error('Invalid questions');
    const additional=[];
    for (const index of questionRefs) {
      const label=lookup(rows[index],'label'), answerType=lookup(rows[index],'answerType');
      if(typeof label!=='string' || !label.trim() || label.length>2000) throw Error('Invalid question');
      if (/^(?:(?:your )?profile (?:image|picture|photo)(?: url)?|(?:full )?name|email(?: address)?|phone(?: number)?)$/i.test(label.trim())) continue;
      if(answerType==='agree-check' && /scheduled a call/i.test(label) && label.includes(SCHEDULER)) continue;
      if(!['text','url','email','phone','agree-check'].includes(answerType)) throw Error('Unsupported question type');
      const required=lookup(rows[index],'required');
      if(typeof required!=='boolean' || additional.some(q=>q.label===label))throw Error('Invalid question configuration');
      additional.push({label,answerType,required});
    }
    const questions=[...CONTACTS.map(c=>({label:c.label,answerType:c.answerType,required:true,bookingField:c.key})),...additional];
    const tier={id,name,description,isPaid,currency,isRecommended:lookup(row,'isRecommended')===true,rank:lookup(row,'rank')??0,questions};
    for(const key of PERIODS){
      const amount=lookup(row,key+'Amount');
      if(Number.isSafeInteger(amount) && amount>=0)tier[key+'Amount']=amount;
    }
    tiers.push(tier);
  }
  return {tiers:tiers.sort((a,b)=>a.rank-b.rank),termsVersion:TERMS_VERSION};
}

export async function digest(value) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

export async function loadCatalog(request,ctx,{fresh=false}={}) {
  const key=new Request(new URL('/api/membership-plans',request.url).origin+'/api/membership-plans');
  if(!fresh){
    const hit=await caches.default.match(key);
    if(hit) return hit.json();
  }
  const source=await fetch(CATALOG_SOURCE,{redirect:'manual',headers:{Accept:'application/json'},signal:AbortSignal.timeout(7000)});
  if(!source.ok || !source.headers.get('content-type')?.includes('application/json')) throw Error('Catalog unavailable');
  const bytes=await boundedBytes(source,512*1024);
  if(!bytes)throw Error('Invalid catalog size');
  const catalog=publicCatalog(JSON.parse(new TextDecoder().decode(bytes)));
  for(const tier of catalog.tiers) tier.version=await digest([TERMS_VERSION,tier]);
  catalog.checkedAt=new Date().toISOString();
  ctx.waitUntil(caches.default.put(key,Response.json(catalog,{headers:{'Cache-Control':'public, max-age=60'}})).catch(()=>{}));
  return catalog;
}
