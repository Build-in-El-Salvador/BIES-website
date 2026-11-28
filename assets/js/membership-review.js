'use strict';
const el=id=>document.getElementById(id);
const endpoint='/api/admin/membership-applications';
const statuses={applied:'Applied · check Calendly for booking',interview_booked:'Interview booked',interview_canceled:'Interview canceled',rescheduling:'Awaiting replacement booking'};
let key='',next=null,epoch=0;
function node(tag,text){const element=document.createElement(tag);element.textContent=text;return element;}
function lock(){
  epoch++;key='';next=null;el('key').value='';el('list').replaceChildren();
  el('access').hidden=false;el('controls').hidden=true;el('more').hidden=true;el('status').textContent='';
}
async function request(url,change){
  const response=await fetch(url,{method:change?'PATCH':'GET',body:change?JSON.stringify(change):undefined,headers:{Authorization:'Bearer '+key,...(change?{'Content-Type':'application/json'}:{})},credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
  if(response.status===401){lock();throw Error('The reviewer key was not accepted.');}
  if(!response.ok)throw Error(response.status===429?'Please wait one minute before retrying.':'Could not reach the application store.');
  return response.json();
}
function render(item){
  const card=document.createElement('article');
  card.append(node('h2',item.fields[0].answer+' · '+item.tier),node('p',new Date(item.createdAt).toLocaleString()+' · '+item.period+' · '+statuses[item.status]));
  const details=document.createElement('details'),fields=document.createElement('dl');
  details.append(node('summary','Application details'));
  for(const field of item.fields)fields.append(node('dt',field.label),node('dd',String(field.answer)));
  const account=item.reportedExistingAccount===null?'Unspecified':item.reportedExistingAccount?'Yes, self-reported':'No';
  fields.append(node('dt','Application ID'),node('dd',item.applicationId),node('dt','Existing account'),node('dd',account),node('dt','Membership terms accepted'),node('dd',item.termsVersion+' · '+new Date(item.termsAcceptedAt).toLocaleString()));
  if(item.interviewAt)fields.append(node('dt','Interview time'),node('dd',new Date(item.interviewAt).toLocaleString(undefined,{dateStyle:'full',timeStyle:'long'})));
  if(item.verifiedPubkey)fields.append(node('dt','Verified Nostr public key (hex)'),node('dd',item.verifiedPubkey));
  const declined=item.decision==='declined';
  const decision=node('button',declined?'Reopen application':'Mark declined');
  decision.type='button';
  decision.addEventListener('click',async()=>{
    decision.disabled=true;
    try{
      await request(endpoint,{id:item.applicationId,decision:declined?'open':'declined'});
      if(key)await load(false);
    }catch(e){el('status').textContent=e.message;}finally{decision.disabled=false;}
  });
  fields.append(node('dt','Review status'),node('dd',declined?'Declined':'Under review'));
  details.append(fields,decision);card.append(details);return card;
}
async function load(append){
  const generation=++epoch;el('more').disabled=true;
  try{
    const query=new URLSearchParams({filter:el('filter').value});
    if(append&&next)query.set('before',next);
    const page=await request(endpoint+'?'+query);
    if(generation!==epoch)return;
    if(!append)el('list').replaceChildren();
    for(const item of page.items)el('list').append(render(item));
    next=page.next;el('more').hidden=!next;el('status').textContent=el('list').children.length+' applications shown.';
    el('access').hidden=true;el('controls').hidden=false;
  }catch(e){el('status').textContent=e.message;}finally{el('more').disabled=false;}
}
el('access').addEventListener('submit',e=>{e.preventDefault();key=el('key').value.trim();el('key').value='';load(false);});
el('filter').addEventListener('change',()=>load(false));
el('reload').addEventListener('click',()=>load(false));el('more').addEventListener('click',()=>load(true));el('lock').addEventListener('click',lock);
window.addEventListener('pagehide',lock);
