import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createHmac,randomUUID } from 'node:crypto';
import { calendlyBooking,signedDelivery } from './membership-calendly.js';
import { verifiedApplicant } from './membership-identity.js';
import { publicCatalog,TERMS_VERSION } from './membership-catalog.js';
import { makeEntry,membershipRoute,INTERVIEW_EVENT_TYPE } from './membership-routes.js';
import { localMemberships } from './membership-preview.mjs';

const site='https://buildinelsalvador.com';
const key='membership-test-only-'.repeat(3);
const pubkey='f'.repeat(64);
function sign(text){return createHmac('sha256',key).update(text).digest('hex');}
function proof(id,overrides={}){
  const payload=Buffer.from(JSON.stringify({id,site,pubkey,purpose:'bies-membership-application-v1',exp:Math.floor(Date.now()/1000)+3600,...overrides})).toString('base64url');
  return payload+'.'+sign(payload);
}
function fixture(){
  const rows=[];
  function ref(value){
    const n=rows.length;rows.push(null);
    rows[n]=Array.isArray(value)?value.map(ref):value && typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,ref(v)])):value;
    return n;
  }
  const tier={communityId:1000093,id:10,isHidden:false,isPaid:true,name:'Build',description:'Community ✅ Directory',currency:'USD',quarterlyAmount:15000,
    registrationQuestions:{questions:[{label:'Profile image',answerType:'url',required:true},{label:'What brings you here?',answerType:'text',required:true}]}};
  ref({community:{id:1000093},tiers:[tier,{...tier,id:11,isHidden:true}],privateNote:'fixture-private'});
  return {nodes:[{data:rows}]};
}
const tier={...publicCatalog(fixture()).tiers[0],version:'v1'};
function form(id=randomUUID()){return {id,tierId:10,period:'quarterly',termsVersion:TERMS_VERSION,version:'v1',accepted:true,account:false,answers:['Test Applicant','test@example.invalid','+50370000000','Example'],proof:proof(id)};}
function delivery(ref,id=randomUUID(),opts={}){
  const idURI=id=>'https://api.calendly.com/scheduled_events/'+id+'/invitees/'+id;
  return {event:opts.canceled?'invitee.canceled':'invitee.created',created_at:'2026-11-25T00:00:00Z',payload:{
    uri:idURI(id),created_at:opts.created||'2026-11-25T00:00:00Z',scheduled_event:{event_type:INTERVIEW_EVENT_TYPE,start_time:opts.start||'2026-12-19T10:00:00Z'},
    old_invitee:opts.previous?idURI(opts.previous):null,new_invitee:opts.next?idURI(opts.next):null,rescheduled:!!opts.rescheduled,
    tracking:{utm_source:'bies-membership',utm_content:ref}}};
}
test('Catalog exposes public offers, omits photos and internal fields, and preserves live application questions',()=>{
  const projected=publicCatalog(fixture());
  assert.equal(projected.tiers.length,1);
  assert.deepEqual(projected.tiers[0].questions.map(q=>q.label),['Name','Email','Phone','What brings you here?']);
  assert.equal(projected.tiers[0].quarterlyAmount,15000);
  assert.ok(!JSON.stringify(projected).includes('fixture-private'));
});
test('Worker validates contact fields, permissions, terms and the current server price',()=>{
  const b=form();
  assert.equal(makeEntry(tier,{...b,amount:1}).entry.amount,15000);
  assert.equal(makeEntry(tier,{...b,version:'old'}).error,'offer_changed');
  assert.equal(makeEntry(tier,{...b,period:'monthly'}).error,'offer_changed');
  for(const invalid of [{accepted:false},{account:null},{emailUpdates:'yes'},{answers:b.answers.slice(1)},{answers:['',...b.answers.slice(1)]}])assert.ok(makeEntry(tier,{...b,...invalid}).error);
  // Email updates: only a tick says yes.
  assert.equal(makeEntry(tier,b).entry.emailUpdates,false);
  assert.equal(makeEntry(tier,{...b,emailUpdates:true}).entry.emailUpdates,true);
  assert.equal(makeEntry(tier,{...b,answers:['Test','test@example.invalid','70000000','answer']}).error,'invalid_phone');
});
test('Account proof is limited to this site, request and validity period',async()=>{
  const id=randomUUID(),credential=proof(id);
  assert.equal(await verifiedApplicant(credential,id,site,key),pubkey);
  for(const invalid of [null,'invalid',proof(id,{purpose:'other'}),proof(id,{exp:1}),proof(randomUUID()),proof(id,{site:'https://www.buildinelsalvador.com'})])assert.equal(await verifiedApplicant(invalid,id,site,key),null);
});
test('Calendly signatures authenticate exact bytes and current timestamp',async()=>{
  const raw='{"test":true}',bytes=Buffer.from(raw),stamp=Math.floor(Date.now()/1000);
  const header='t='+stamp+',v1='+sign(stamp+'.'+raw);
  assert.ok(await signedDelivery(bytes,header,key));
  assert.equal(await signedDelivery(bytes,header,key,(stamp+181)*1000),false);
  assert.equal(await signedDelivery(bytes,null,key),false);
  assert.equal(await signedDelivery(Buffer.from(raw+' '),header,key),false);
  const other=delivery(randomUUID());other.payload.scheduled_event.event_type='other';
  assert.equal(calendlyBooking(other,INTERVIEW_EVENT_TYPE),null);
});
test('Private intake handles concurrent retries, separates prospects and preserves the latest booking across unordered deliveries',async()=>{
  const local=localMemberships(),env=local.bindings;
  const stub=env.MEMBERSHIP_APPLICATIONS.get('test');
  const call=(op,data)=>stub.fetch('https://store.internal/',{method:'POST',body:JSON.stringify({op,...data})});
  const id=randomUUID(),entry=makeEntry(tier,form(id)).entry;
  const submissions=await Promise.all([1,2,3].map(()=>call('save',{id,hash:'form',entry}).then(r=>r.json())));
  assert.equal(new Set(submissions.map(r=>r.bookingRef)).size,1);
  assert.equal((await call('known',{id,hash:'different'})).status,409);
  const ref=submissions[0].bookingRef;
  const items=async()=>(await (await call('list',{before:Number.MAX_SAFE_INTEGER})).json()).items;
  const status=async()=>(await items())[0].status;
  const send=body=>call('book',{booking:calendlyBooking(body,INTERVIEW_EVENT_TYPE)});
  assert.equal(await status(),'applied');
  await send(delivery(randomUUID()));
  assert.equal(await status(),'applied');
  const a=randomUUID(),b=randomUUID();
  // The replacement can arrive first without UTM metadata.
  await send(delivery(null,b,{previous:a,start:'2026-12-20T10:00:00Z'}));
  assert.equal(await status(),'applied');
  await send(delivery(ref,a));
  assert.equal(await status(),'interview_booked');
  await send(delivery(ref,a,{canceled:true,rescheduled:true,next:b}));
  await send(delivery(ref,a));
  assert.equal((await items())[0].interviewAt,Date.parse('2026-12-20T10:00:00Z'));
  await send(delivery(null,b,{previous:a,canceled:true}));
  await send(delivery(null,b,{previous:a}));
  assert.equal(await status(),'interview_canceled');
  assert.equal((await items()).length,1);
  await local.cleanup();
});
test('Public API requires staff authorization, identity verification and signed booking confirmation',async()=>{
  const env={...localMemberships().bindings,CALENDLY_MEMBERSHIP_SIGNING_KEY:key,BIES_MEMBERSHIP_BRIDGE_KEY:key,MEMBERSHIP_REVIEW_KEY:key};
  const post=(path,body,headers={})=>membershipRoute(new Request(site+path,{method:'POST',headers:{Origin:site,'Content-Type':'application/json',...headers},body:JSON.stringify(body)}),env,{});
  const review=await membershipRoute(new Request(site+'/api/admin/membership-applications'),env,{});
  assert.equal(review.status,401);assert.equal(review.headers.get('cache-control'),'no-store');
  assert.equal((await post('/api/membership-applications',{...form(),account:true,proof:null})).status,401);
  assert.equal((await post('/api/membership-applications',form(),{Origin:'https://example.invalid'})).status,403);
  assert.equal((await post('/api/membership-calendly',delivery(randomUUID()))).status,401);
  assert.equal((await membershipRoute(new Request(site+'/api/admin/membership-applications',{method:'PATCH'}),env,{})).status,403);
});
test('Submitting after a Satlantis price change requires consent to the new offer; a saved retry survives a provider outage',async t=>{
  let source=fixture(), available=true;
  t.mock.method(globalThis,'fetch',async()=>available?Response.json(source):new Response(null,{status:503}));
  const previous=globalThis.caches;
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.after(()=>{if(previous)globalThis.caches=previous;else delete globalThis.caches;});
  const env={...localMemberships().bindings,BIES_MEMBERSHIP_BRIDGE_KEY:key,MEMBERSHIP_REVIEW_KEY:key};
  const ctx={waitUntil:()=>{}};
  const offer=async()=>(await (await membershipRoute(new Request(site+'/api/membership-plans'),env,ctx)).json()).tiers[0];
  const body={...form(),version:(await offer()).version};
  const post=()=>membershipRoute(new Request(site+'/api/membership-applications',{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:JSON.stringify(body)}),env,ctx);
  const rows=source.nodes[0].data;rows[rows[rows[rows[0].tiers][0]].quarterlyAmount]=17500;
  const changed=await post();assert.equal(changed.status,409);assert.equal((await changed.json()).error,'offer_changed');
  body.version=(await offer()).version;
  body.accepted=false;assert.equal((await post()).status,422);
  body.accepted=true;const receipt=await (await post()).json();assert.ok(receipt.bookingRef);
  available=false;assert.deepEqual(await (await post()).json(),receipt);
  const staff=new Request(site+'/api/admin/membership-applications',{headers:{Authorization:'Bearer '+key}});
  const list=await (await membershipRoute(staff,env,ctx)).json();
  assert.equal(list.items.length,1);assert.equal(list.items[0].amount,17500);
  assert.equal(list.items[0].verifiedPubkey,pubkey);assert.equal(list.items[0].status,'applied');
  assert.ok(!JSON.stringify(list).includes(body.proof));
});

test('Daily retention removes inactive booked applications, associated bookings and aged unmatched deliveries',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'bies-member-retention-')), file=join(dir,'test.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const local=localMemberships(file),stub=local.bindings.MEMBERSHIP_APPLICATIONS.get('test');
  const call=(op,data)=>stub.fetch('https://store.internal/',{method:'POST',body:JSON.stringify({op,...data})});
  const expired=randomUUID(),recent=randomUUID(),entry=makeEntry(tier,form()).entry;
  const a=await (await call('save',{id:expired,hash:'old',entry})).json();
  await call('save',{id:recent,hash:'current',entry});
  await call('book',{booking:calendlyBooking(delivery(a.bookingRef),INTERVIEW_EVENT_TYPE)});
  await call('book',{booking:calendlyBooking(delivery(null,randomUUID(),{previous:randomUUID()}),INTERVIEW_EVENT_TYPE)});
  const db=new DatabaseSync(file);
  try{
    db.prepare('UPDATE applications SET updated_at=0 WHERE request_id=?').run(expired);
    db.exec('UPDATE bookings SET observed=0 WHERE ref IS NULL');
    await local.cleanup();
    assert.deepEqual(db.prepare('SELECT request_id FROM applications').all().map(r=>r.request_id),[recent]);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM bookings').get().count,0);
  }finally{db.close();}
});

test('An unlinked new application books immediately, retries the private reservation and can be reopened',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'bies-review-')),file=join(dir,'private.sqlite');
  const db=new DatabaseSync(file);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const local=localMemberships(file,{BIES_MEMBERSHIP_BRIDGE_KEY:key});
  const env={...local.bindings,BIES_MEMBERSHIP_BRIDGE_KEY:key,MEMBERSHIP_REVIEW_KEY:key};
  let deliver=false,attempts=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(String(url).includes('app.buildinelsalvador.com')){
      attempts++;
      assert.equal(opts.headers['X-BIES-Provision-Signature'],sign(opts.body));
      assert.equal(opts.redirect,'manual');
      assert.equal(JSON.parse(opts.body).email,'test@example.invalid');
      return new Response(null,{status:deliver?204:503});
    }
    return Response.json(fixture());
  });
  const previous=globalThis.caches;
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.after(()=>{if(previous)globalThis.caches=previous;else delete globalThis.caches;});
  const route=(path,method='GET',payload,staff=false)=>membershipRoute(new Request(site+path,{
    method,headers:{Origin:site,'Content-Type':'application/json',...(staff?{Authorization:'Bearer '+key}:{})},body:payload?JSON.stringify(payload):undefined,
  }),env,{waitUntil:()=>{}});
  const body=form();delete body.proof;body.verifiedPubkey=pubkey;
  body.version=(await (await route('/api/membership-plans')).json()).tiers[0].version;
  const path='/api/membership-applications',admin='/api/admin/membership-applications';
  const receipt=await (await route(path,'POST',body)).json();
  assert.ok(receipt.bookingRef,JSON.stringify(receipt));assert.equal(attempts,0);
  assert.deepEqual(await (await route(path,'POST',body)).json(),receipt);
  await local.cleanup();
  assert.equal(db.prepare('SELECT attempts FROM intake_provision').get().attempts,1);
  deliver=true;db.exec('UPDATE intake_provision SET due=0');
  await local.cleanup();assert.equal(attempts,2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM intake_provision').get().n,0);
  const change={id:body.id,decision:'declined'};
  assert.equal((await route(admin,'PATCH',change)).status,401);
  assert.equal((await route(admin,'PATCH',change,true)).status,200);
  const list=async filter=>(await (await route(admin+'?filter='+filter,'GET',null,true)).json()).items;
  const [declined]=await list('declined');
  assert.equal(declined.status,'applied');assert.equal(declined.decision,'declined');
  assert.equal(declined.verifiedPubkey,undefined);assert.equal((await list('open')).length,0);
  assert.equal((await route(admin,'PATCH',{...change,decision:'open'},true)).status,200);
  assert.equal((await list('open')).length,1);
});

test('Ticking "Keep me up to date" puts the applicant on the email-updates list, readable only with its own key',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json(fixture()));
  const previous=globalThis.caches;
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.after(()=>{if(previous)globalThis.caches=previous;else delete globalThis.caches;});
  const feedKey='email-updates-test-only-'.repeat(2);
  const env={...localMemberships().bindings,BIES_MEMBERSHIP_BRIDGE_KEY:key,MEMBERSHIP_REVIEW_KEY:key,EMAIL_UPDATES_KEY:feedKey};
  const ctx={waitUntil:()=>{}};
  const version=(await (await membershipRoute(new Request(site+'/api/membership-plans'),env,ctx)).json()).tiers[0].version;
  const apply=extra=>{
    const body={...form(),version,...extra};delete body.proof;
    return membershipRoute(new Request(site+'/api/membership-applications',{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:JSON.stringify(body)}),env,ctx);
  };
  const feed=(auth,after='')=>membershipRoute(new Request(site+'/api/admin/email-updates'+(after!==''?'?after='+after:''),{headers:auth?{Authorization:'Bearer '+auth}:{}}),env,ctx);
  const ticked={...form(),version,emailUpdates:true};delete ticked.proof;
  ticked.answers=['Lucía Reyes','Lucia@Example.invalid','+50370000001','Example'];
  const post=()=>membershipRoute(new Request(site+'/api/membership-applications',{method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:JSON.stringify(ticked)}),env,ctx);
  assert.ok((await (await post()).json()).bookingRef);
  assert.ok((await (await post()).json()).bookingRef); // a retry adds no second row
  assert.ok((await (await apply({})).json()).bookingRef); // not ticked: not on the list
  for(const auth of [null,key,'x'.repeat(48)])assert.equal((await feed(auth)).status,401); // the reviewer key doesn't open it
  const res=await feed(feedKey);
  assert.equal(res.headers.get('cache-control'),'no-store');
  const list=await res.json();
  assert.equal(list.items.length,1);assert.equal(list.next,null);
  assert.deepEqual({...list.items[0],at:undefined},{seq:list.items[0].seq,name:'Lucía Reyes',email:'lucia@example.invalid',plan:'Build',at:undefined});
  assert.ok(!Number.isNaN(Date.parse(list.items[0].at)));
  assert.equal((await (await feed(feedKey,list.items[0].seq)).json()).items.length,0);
  assert.equal((await feed(feedKey,'-1')).status,400);
  assert.equal((await membershipRoute(new Request(site+'/api/admin/email-updates',{method:'POST',headers:{Origin:site,Authorization:'Bearer '+feedKey}}),env,ctx)).status,405);
  const unset={...env};delete unset.EMAIL_UPDATES_KEY;
  assert.equal((await membershipRoute(new Request(site+'/api/admin/email-updates',{headers:{Authorization:'Bearer '+feedKey}}),unset,ctx)).status,401);
});

test('The email-updates list pages 100 at a time and is cleared with the rest after 12 months',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'bies-email-updates-')),file=join(dir,'list.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const local=localMemberships(file),stub=local.bindings.MEMBERSHIP_APPLICATIONS.get('test');
  const call=async(op,data)=>(await stub.fetch('https://store.internal/',{method:'POST',body:JSON.stringify({op,...data})}));
  for(let i=0;i<101;i++)assert.equal((await call('optin',{id:randomUUID(),optin:{name:'N'+i,email:'n'+i+'@example.invalid',plan:'Explorer'}})).status,204);
  const first=await (await call('optins',{after:0})).json();
  assert.equal(first.items.length,100);assert.equal(first.items[0].name,'N0');assert.equal(first.next,first.items[99].seq);
  const second=await (await call('optins',{after:first.next})).json();
  assert.deepEqual(second.items.map(i=>i.name),['N100']);assert.equal(second.next,null);
  const db=new DatabaseSync(file);
  try{
    db.prepare("UPDATE email_updates SET created_at=0 WHERE name<>'N100'").run();
    await local.cleanup();
    assert.deepEqual(db.prepare('SELECT name FROM email_updates').all().map(r=>r.name),['N100']);
  }finally{db.close();}
});
