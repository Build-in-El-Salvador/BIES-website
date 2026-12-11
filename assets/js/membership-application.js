'use strict';
const scheduler = 'https://calendly.com/buildinelsalvador/bies-membership-interview';
const termsUrl = 'https://buildinelsalvador.com/membership-terms';
const plansEndpoint = '/api/membership-plans';
const intervals = {
  monthly: {label:'Monthly', unit:'/ month'},
  quarterly: {label:'Quarterly', unit:'/ 3 months'},
  yearly: {label:'Annual', unit:'/ year'}
};
const $ = id => document.getElementById(id);
const cardBox = $('cards'), sheet = $('sheet');
let catalog = {tiers:[],checkedAt:null}, period = 'quarterly', selectedId = null, stage = 'plans';
let busy = false, submitting = false, lastCheck = 0;
let draft = new Map(), termsAccepted = false, emailUpdates = false;
let phoneCountry = 'SV';
let hasExistingAccount = null;

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, act, cls='btn') {
  const node = el('button', text, cls);
  node.type='button';
  node.addEventListener('click', act);
  return node;
}
function link(text, url, cls) {
  const a=el('a',text,cls); a.href=url; a.target='_blank'; a.rel='noopener noreferrer'; return a;
}
function current(){return catalog.tiers.find(t=>t.id===selectedId)}
// Explorer: the Worker lists the plans Buildy interviews on WhatsApp before
// the call, so their form is shorter and ends in WhatsApp.
function viaWhatsApp(t){return Boolean(t)&&Array.isArray(catalog.whatsappTiers)&&catalog.whatsappTiers.includes(t.id)}
function availablePeriods() {
  return Object.keys(intervals).filter(key=>catalog.tiers.some(t=>t.isPaid && hasAmount(t,key)));
}
function hasAmount(t,p){return Number.isSafeInteger(t[p+'Amount']) && t[p+'Amount']>=0}
function price(t,p=period) {
  if(!t.isPaid) return ['Free',''];
  if(!hasAmount(t,p)) return ['Unavailable',''];
  const formatter = new Intl.NumberFormat('en-US',{style:'currency',currency:t.currency,minimumFractionDigits:0,maximumFractionDigits:2});
  return [formatter.format(t[p+'Amount']/100),intervals[p].unit];
}
function priceNodes(root,t) {
  const [amount,unit] = price(t);
  root.replaceChildren(el('span',amount,'amount'));
  if(unit) root.append(el('span',unit,'unit'));
}
function splitDescription(text) {
  const parts=text.split(/(?:✅|✔️?|☑️?|^\s*[-•]\s+)/m).map(x=>x.trim());
  return {intro:parts[0], benefits:parts.slice(1).filter(Boolean)};
}
function printTime(iso) {
  return new Date(iso).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
}
function annualSaving(t) {
  if (!t.isPaid || !hasAmount(t,'quarterly') || !hasAmount(t,'yearly')) return 0;
  return Math.max(0, t.quarterlyAmount * 4 - t.yearlyAmount);
}
function billingNote(t) {
  if (!t.isPaid) return 'No paid subscription';
  if (!hasAmount(t,period)) return 'Choose another billing period';
  const frequency = {monthly:'monthly', quarterly:'every 3 months', yearly:'annually'};
  let note = 'Billed ' + frequency[period] + ' in ' + t.currency;
  const saving = annualSaving(t);
  if (period === 'yearly' && saving > 0) {
    const formatted = new Intl.NumberFormat('en-US',{style:'currency',currency:t.currency,minimumFractionDigits:0,maximumFractionDigits:2});
    note += ' · Save ' + formatted.format(saving / 100) + ' vs. quarterly';
  }
  return note;
}
function renderPeriods(keys) {
  const group = $('periods');
  group.replaceChildren(el('legend','Compare membership prices by billing period','visually-hidden'));
  group.hidden = keys.length < 2;
  const savings = catalog.tiers.filter(t => t.isPaid).map(t =>
    annualSaving(t) > 0 ? annualSaving(t) / (t.quarterlyAmount * 4) : 0
  );
  const best = Math.max(0,...savings);
  for (const key of keys) {
    const label = el('label'), radio = el('input'), name = el('span',intervals[key].label);
    radio.type = 'radio';
    radio.name = 'billing';
    radio.id = key === 'yearly' ? 'annual' : key;
    radio.checked = key === period;
    radio.setAttribute('aria-label',intervals[key].label);
    radio.addEventListener('change',() => {
      period = key;
      renderCatalog();
      $(radio.id)?.focus({preventScroll:true});
    });
    if (key === 'yearly' && best > 0) {
      const prefix = savings.every(s => s === best) ? 'Save ' : 'Save up to ';
      name.append(el('small',prefix + new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:1}).format(best),'save'));
    }
    label.append(radio,name);
    group.append(label);
  }
}
function renderCatalog() {
  const keys = availablePeriods();
  if (!keys.includes(period) && keys.length) period = keys.includes('quarterly') ? 'quarterly' : keys[0];
  renderPeriods(keys);
  const tiers = catalog.tiers;
  const free = tiers.find(t => !t.isPaid);
  $('join-free').hidden = !free;
  if (free) $('join-free').onclick = e => { e.preventDefault(); openForm(free.id); };
  $('plan-overline').textContent = tiers.length === 3 ? 'Three ways to belong' : 'Membership plans';
  const fragment = document.createDocumentFragment();
  tiers.forEach(t => {
    const card = el('article',undefined,'plan');
    card.dataset.id = t.id;
    const variant = !t.isPaid ? '' : t.isRecommended ? 'builder' : 'pioneer';
    if (variant) card.classList.add(variant);
    const title = el('h3',t.name);
    title.id = 'tier-' + t.id;
    card.setAttribute('aria-labelledby',title.id);
    const {intro,benefits} = splitDescription(t.description);
    const pricing = el('div',undefined,'pricing');
    const cost = el('div',undefined,'price-line');
    const [amount,unit] = price(t);
    cost.append(el('span',amount,'amount'));
    if (unit) cost.append(el('span',unit,'term'));
    pricing.append(cost,el('span',billingNote(t),'price-note'));
    const list = el('ul',undefined,'perks');
    list.setAttribute('role','list');
    benefits.forEach(benefit => list.append(el('li',benefit)));
    const cta = button(t.isPaid ? 'Apply for ' + t.name.replace(/^BIES\s+/i,'') : 'Join Free',() => openForm(t.id),
      'button ' + (variant === 'pioneer' ? 'button-orange' : variant === 'builder' ? 'button-blue' : 'button-outline'));
    if (t.isPaid && !hasAmount(t,period)) {
      cta.disabled = true;
      cta.textContent = 'Unavailable for this period';
    }
    card.append(title,el('p',intro,'tagline'),pricing);
    if (benefits.length) card.append(list);
    card.append(cta,el('p',t.isPaid ? 'Pay after interview approval' : 'Apply on the BIES website','application-note'));
    fragment.append(card);
  });
  if (!tiers.length) fragment.append(el('p','Satlantis currently lists no public BIES membership plans.'));
  cardBox.replaceChildren(fragment);
}
function rememberForm(){
  sheet.querySelectorAll('[data-field]').forEach(input=>draft.set(input.dataset.field,input.type==='checkbox'?input.checked:input.value));
  termsAccepted=sheet.querySelector('#terms')?.checked??false;
  emailUpdates=sheet.querySelector('#email-updates')?.checked??false;
}
function applyCatalog(next){
  const old=current(),oldPeriod=period,selection=selectedId;
  const changed=JSON.stringify(catalog.tiers)!==JSON.stringify(next.tiers);
  catalog=next;
  if(changed) renderCatalog();
  // Plans need no refresh; a finished Explorer application is already on its way to WhatsApp.
  if(stage==='plans'||stage==='whatsapp') return;
  const t=current();
  if(!t || (t.isPaid && (!hasAmount(t,oldPeriod) || oldPeriod!==period))){
    showCatalog('plans');
    statusMessage='Your previous selection is no longer offered. Choose a current plan.';
    return;
  }
  if(selection!==null && old.version!==t.version){
    if(stage==='form') rememberForm();
    stage='form';termsAccepted=false;
    showStage();notice('Satlantis updated your selection. Review the current offer before continuing.');
  }
}
let statusMessage='';
async function sync(){
  if(busy || submitting) return;
  busy=true;lastCheck=Date.now();
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),8500);
  $('refresh').disabled=true;$('sync').textContent='Checking Satlantis…';
  try{
    const res=await fetch(plansEndpoint,{credentials:'omit',cache:'no-store',signal:ctrl.signal,referrerPolicy:'no-referrer'});
    if(!res.ok) throw Error('Source unavailable');
    if(submitting)return;
    applyCatalog(await res.json());
    $('sync').textContent=(statusMessage?statusMessage+' ':'')+'Live from Satlantis · Checked '+printTime(catalog.checkedAt);statusMessage='';
  }catch{
    $('sync').textContent=catalog.checkedAt ? 'Update unavailable. Prices last checked '+printTime(catalog.checkedAt) : 'Membership plans are temporarily unavailable. Please refresh to try again.';
  }finally{clearTimeout(timer);busy=false;$('refresh').disabled=false}
}
function scrollStage(){window.scrollTo({top:0,behavior:"instant"});sheet.querySelector('h2')?.focus({preventScroll:true})}
function notice(text){$('offer-change').textContent=text;$('offer-change').hidden=!text}
function showCatalog(target='plans'){
  if(submitting)return;
  if(pairDialog.open)pairDialog.close();
  stage='plans';selectedId=null;draft.clear();phoneCountry='SV';hasExistingAccount=null;termsAccepted=false;emailUpdates=false;
  sheet.replaceChildren();$('stage').hidden=true;$('catalog-view').hidden=false;notice('');
  const section=$(target);
  if(section){section.scrollIntoView();if(target==='plans')$('plans-title').focus({preventScroll:true})}
}
function openForm(id){
  resetIdentity();
  stage='form';selectedId=id;phoneCountry='SV';hasExistingAccount=null;termsAccepted=false;emailUpdates=false;draft=new Map();notice('');
  showStage();scrollStage();
}
function title(kicker,heading,desc){
  const h=el('h2',heading);h.tabIndex=-1;
  sheet.append(el('div',kicker,'kicker'),h,el('p',desc));
}
function side(t){
  $('chosen-name').textContent=t.name;priceNodes($('chosen-price'),t);
  $('chosen-hint').textContent=t.isPaid?'Payment is requested after interview approval.':'This membership is free.';
  const last=t.isPaid?'Payment after approval':'Membership approval';
  const names=viaWhatsApp(t)?['Application','WhatsApp chat with Buildy','Call with Michael',...(t.isPaid?[last]:[])]:['Application','Interview',last];
  const step=stage==='whatsapp'?1:0;
  $('steps').replaceChildren(...names.map((name,i)=>{const li=el('li',name,i===step?'current':undefined);if(i===step)li.setAttribute('aria-current','step');return li}));
}
function showStage(){
  $('catalog-view').hidden=true;$('stage').hidden=false;sheet.replaceChildren();
  const t=current();side(t);
  renderForm(t);
}
function parsedInterviewPhone(value) {
  const text = String(value || '').trim().replace(/^00(?=\s*\d)/,'+');
  const phone = libphonenumber.parsePhoneNumberFromString(text,{defaultCountry:phoneCountry,extract:false});
  return phone && !phone.ext && phone.isPossible() ? phone : null;
}
function bookingUrl(t){
  const url = new URL(scheduler);
  for (const q of t.questions) {
    if (!q.bookingField) continue;
    const raw = String(draft.get(q.label) || '').trim();
    const value = q.bookingField === 'location' ? parsedInterviewPhone(raw)?.number : raw;
    if (value) url.searchParams.set(q.bookingField,value);
  }
  return url;
}
const regionNames = new Intl.DisplayNames(['en'],{type:'region'});
const phoneCountries = libphonenumber.getCountries().map(iso => ({
  iso, name:regionNames.of(iso), code:libphonenumber.getCountryCallingCode(iso)
})).sort((a,b) => a.name.localeCompare(b.name,'en'));

function addPhoneControl(wrap,label,input) {
  const row=el('div',undefined,'phone-row');
  const country=el('select');
  country.id='interview-country';
  country.autocomplete='off';
  const countryLabel=el('label','Country or region calling code','visually-hidden');
  countryLabel.htmlFor=country.id;
  for (const entry of phoneCountries) {
    const option=el('option',entry.name+' (+'+entry.code+')');
    option.value=entry.iso;
    country.append(option);
  }
  country.value=phoneCountry;
  input.type='tel';
  input.autocomplete='tel-national';
  input.inputMode='tel';
  input.placeholder='Phone number';
  const hint=el('p',(viaWhatsApp(current())?'Use the number you have WhatsApp on. Buildy will message you there.':'The team will call this number for your interview.'),'tiny');
  hint.id='interview-phone-help';
  input.setAttribute('aria-describedby',hint.id);

  function validate() {
    const phone=parsedInterviewPhone(input.value);
    input.setCustomValidity(input.value.trim() && !phone
      ? 'Check the phone number and the selected country code.' : '');
    return phone;
  }
  function acceptInternational() {
    const phone=validate();
    if (!phone || !/^(?:\+|00)/.test(input.value.trim())) return;
    // An international paste or browser autofill can identify a different country.
    // Prefer the current choice when several countries share a calling code.
    const candidates=phone.getPossibleCountries();
    const region=candidates.includes(phoneCountry) ? phoneCountry : phone.country || candidates[0];
    if (!region) return;
    country.value=region;
    phoneCountry=region;
    input.value=phone.formatNational();
    validate();
  }
  country.addEventListener('change',()=>{
    phoneCountry=country.value;
    validate();
  });
  input.addEventListener('input',validate);
  input.addEventListener('change',acceptInternational);
  input.addEventListener('blur',acceptInternational);
  row.append(countryLabel,country,input);
  wrap.append(label,row,hint);
}
// The form stays mounted while the BIES sign-in document handles the signer.
const pairDialog=$('pair-dialog');
const signerOrigin=location.origin==='http://localhost:8788'?'http://localhost:5173':'https://app.buildinelsalvador.com';
let intent, channel, proof, expires=0;
let accountView=()=>{};
let pairWindow=null, pairFrame=null, pairTimer, popupWatch;
function clearPairing(){
  clearTimeout(pairTimer);clearInterval(popupWatch);
  pairFrame?.remove();pairFrame=null;
  if(pairWindow && !pairWindow.closed)pairWindow.close();
  pairWindow=null;
}
function resetIdentity(){
  clearPairing();
  channel?.close();channel=null;proof=null;expires=0;
  intent=crypto.randomUUID();
}
function acceptProof(candidate){
  if(!pairDialog.open || stage!=='form' || hasExistingAccount!==true ||
     typeof candidate!=='string' || !/^[\w-]{20,1600}\.[a-f0-9]{64}$/.test(candidate))return false;
  try{
    const claims=JSON.parse(atob(candidate.split('.')[0].replace(/-/g,'+').replace(/_/g,'/')));
    if(claims.purpose!=='bies-membership-application-v1'||claims.site!==location.origin||claims.id!==intent||
       !/^[a-f0-9]{64}$/.test(claims.pubkey)||!Number.isSafeInteger(claims.exp)||claims.exp<=Date.now()/1000)return false;
    proof=candidate;expires=claims.exp;
    channel?.postMessage('received');
    pairDialog.close();
    clearPairing();accountView();
    sheet.querySelector('input[type=email]')?.focus();
    return true;
  }catch{return false;}
}
function pairURL(){
  const url=new URL('/membership-pair.html',signerOrigin);
  url.search=new URLSearchParams({id:intent,site:location.origin});return url.href;
}
function openPairing(){
  resetIdentity();
  try {
    channel=new BroadcastChannel('bies-membership-'+intent);
    channel.onmessage=event=>acceptProof(event.data?.proof);
  }catch{ /* The frame and a script-opened window can also return directly. */ }
  $('pair-status').textContent='Opening sign-in…';
  $('pair-options').textContent='More sign-in options';
  pairDialog.showModal();
  pairFrame=el('iframe');pairFrame.title='BIES Nostr sign-in';pairFrame.allow='clipboard-write';pairFrame.referrerPolicy='no-referrer';
  pairFrame.src=pairURL();
  $('pair-content').replaceChildren(pairFrame);
  pairTimer=setTimeout(()=>{if(pairDialog.open)$('pair-status').textContent='You can also open sign-in in a separate window.';},10000);
}
$('pair-close').addEventListener('click',()=>pairDialog.close());
pairDialog.addEventListener('close',()=>{
  if(pairDialog.open)return;
  clearPairing();channel?.close();channel=null;
  if(!proof)sheet.querySelector('.account-links button')?.focus();
});
$('pair-options').addEventListener('click',()=>{
  if(pairWindow && !pairWindow.closed){pairWindow.focus();return;}
  pairWindow=window.open(pairURL(),'bies-membership-'+intent,'popup,width=480,height=720,resizable=yes,scrollbars=yes');
  if(!pairWindow){$('pair-status').textContent='Your browser blocked the window. Allow popups to use more options, or pair here.';return;}
  clearTimeout(pairTimer);pairFrame?.remove();pairFrame=null;
  $('pair-status').textContent='Finish sign-in in the window you opened. Your form is here.';
  $('pair-options').textContent='Show sign-in window';
  popupWatch=setInterval(()=>{
    if(!pairWindow?.closed)return;
    clearInterval(popupWatch);pairWindow=null;
    $('pair-status').textContent='Sign-in window closed. You can try again.';
    $('pair-options').textContent='Reopen sign-in';
  },500);
});
window.addEventListener('message',event=>{
  if(!pairDialog.open || event.data?.id!==intent)return;
  if(pairFrame && event.origin===signerOrigin && event.source===pairFrame.contentWindow){
    if(event.data.type==='bies-pair-ready'){clearTimeout(pairTimer);$('pair-status').textContent='';}
    if(event.data.type==='bies-pair-complete')acceptProof(event.data.proof);
  }else if(pairWindow && event.origin===location.origin && event.source===pairWindow && event.data.type==='bies-pair-complete'){
    acceptProof(event.data.proof);
  }
});
function addAccountChoice(form,emailField,emailLabel,emailQuestion){
  const holder=document.createComment('Contact email position');
  emailField.before(holder);
  const fieldset=el('fieldset',undefined,'account-choice');
  fieldset.append(el('legend','Do you already have a BIES or Nostr account?'));
  const choices=el('div',undefined,'account-answers');
  const panel=el('div',undefined,'account-panel');
  panel.id='returning-account-options';
  const ways=el('div',undefined,'account-links');
  const connected=el('p','','tiny');connected.setAttribute('role','status');
  panel.append(ways,connected);
  accountView=()=>{
    const existing=hasExistingAccount===true, verified=proof && expires>Date.now()/1000;
    panel.hidden=!existing;
    emailLabel.firstChild.textContent=existing?'Contact email':emailQuestion.label;
    if(existing)panel.append(emailField);else holder.after(emailField);
    ways.replaceChildren();
    if(existing && !verified)ways.append(button('Link Nostr account',openPairing,'btn quiet'));
    connected.textContent=verified?'Nostr account linked.':'';
  };
  for(const [value,caption] of [[true,'Yes, I have an account'],[false,'No, I’m new']]){
    const option=el('label'),radio=el('input');
    radio.type='radio';radio.required=true;radio.name='existing-account';radio.value=value?'yes':'no';
    radio.checked=hasExistingAccount===value;radio.setAttribute('aria-controls',panel.id);
    radio.addEventListener('change',()=>{
      if(!radio.checked)return;
      if(hasExistingAccount!==null && hasExistingAccount!==value){
        resetIdentity();
      }
      hasExistingAccount=value;accountView();
    });
    option.append(radio,el('span',caption));choices.append(option);
  }
  fieldset.append(choices,panel);form.prepend(fieldset);accountView();
}
function renderForm(t){
  const whatsapp=viaWhatsApp(t);
  if(whatsapp)title(t.name+' application','Introduce yourself','Next, Buildy, our AI assistant, asks you a few quick questions on WhatsApp. It takes about three minutes.');
  else title('Membership application','Introduce yourself','Tell the BIES team a little about you before your interview.');
  const form=el('form'), fields=el('div',undefined,'fields');
  const qs=t.questions;
  qs.forEach((q,i)=>{
    const wrap=el('div',undefined,'field'),label=el('label',whatsapp&&q.bookingField==='location'?'WhatsApp number':q.label),type=q.answerType;
    const input=type==='text' && q.label.length>40?el('textarea'):el('input');
    if(input.tagName==='INPUT') input.type=({phone:'tel',email:'email',url:'url','agree-check':'checkbox'}[type]||'text');
    input.id='field-'+i;input.dataset.field=q.label;input.required=q.required;
    if(input.type!=='checkbox')input.maxLength=q.bookingField==='name'?150:q.answerType==='email'?254:2000;
    if(input.type==='email')input.autocomplete='email';
    if(input.type==='tel')input.autocomplete='tel';
    if(/^name$/i.test(q.label))input.autocomplete='name';
    if(input.type==='url')input.placeholder='https://';
    label.htmlFor=input.id;
    if(q.required){const star=el('span',' *','star');star.setAttribute('aria-hidden','true');label.append(star)}
    if(draft.has(q.label)){if(input.type==='checkbox')input.checked=draft.get(q.label)===true;else input.value=draft.get(q.label)}
    if(q.bookingField==='location') addPhoneControl(wrap,label,input);
    else if(input.type==='checkbox'){const group=el('div',undefined,'check');group.append(input,label);wrap.append(group)}
    else wrap.append(label,input);
    fields.append(wrap);
  });
  const check=el('label',undefined,'check'), consent=el('input');consent.type='checkbox';consent.id='terms';consent.required=true;consent.checked=termsAccepted;
  const text=el('span','I have read and agree to the ');text.append(link('BIES Membership Terms',termsUrl),whatsapp?' and to WhatsApp messages from Build in El Salvador about my application.':'.');
  check.append(consent,text);
  // Email updates: their own choice, never ticked for them, and not needed to apply.
  const updates=el('label',undefined,'check'), optIn=el('input');optIn.type='checkbox';optIn.id='email-updates';optIn.checked=emailUpdates;
  updates.append(optIn,el('span','Keep me up to date with the latest BIES events and opportunities'));
  const submit=el('button',whatsapp?'Sign up & Continue to WhatsApp':'Apply','btn');submit.type='submit';
  const status=el('p','','tiny');
  status.setAttribute('role','status');
  const privacy=el('p',whatsapp?'Buildy chats with you on WhatsApp, and the BIES team reads the chat if Buildy needs a hand. ':'BIES saves your application for staff review. Calendly receives your name, email and phone to schedule the interview. ','tiny');
  privacy.append(link('Privacy notice','/privacy'));
  form.append(fields,updates,check,privacy,submit,status);
  // No account question: an approved member's interview is linked to the account they sign in with later.
  hasExistingAccount=false;
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(submitting)return;
    if(hasExistingAccount===true && (!proof || expires<=Date.now()/1000)){
      accountView();status.textContent='Link your Nostr account at the top of the form, then apply.';
      form.querySelector('.account-links button')?.focus();channel?.postMessage('ready');return;
    }
    const phoneQuestion=qs.find(q=>q.bookingField==='location');
    const phone=$('field-'+qs.indexOf(phoneQuestion));
    phone.dispatchEvent(new Event('input'));
    if(!phone.reportValidity()) return;
    rememberForm();
    const destination=bookingUrl(t);
    const answers=qs.map(q=>q.bookingField==='location'?parsedInterviewPhone(draft.get(q.label)).number:draft.get(q.label));
    const body={tierId:t.id,version:t.version,period:t.isPaid?period:'free',termsVersion:catalog.termsVersion,accepted:termsAccepted,account:hasExistingAccount,emailUpdates,answers};
    submitting=true;
    const controls=Array.from(form.elements).filter(n=>!n.disabled);
    controls.forEach(n=>n.disabled=true);
    status.textContent='Saving your application…';
    try{
      const id=intent;
      const response=await fetch('/api/membership-applications',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',cache:'no-store',referrerPolicy:'no-referrer',body:JSON.stringify({...body,id,...(hasExistingAccount?{proof}:{})}),signal:AbortSignal.timeout(18000)});
      const receipt=await response.json();
      if(response.ok && receipt.ok===true && receipt.explorer && typeof receipt.explorer.code==='string'){
        showWhatsApp(t,receipt.explorer);
        return;
      }
      if(response.ok && receipt.ok===true && typeof receipt.bookingRef==='string'){
        destination.searchParams.set('utm_source','bies-membership');
        destination.searchParams.set('utm_content',receipt.bookingRef);
        status.textContent='Application saved. Opening Calendly…';
        window.location.assign(destination);
        return;
      }
      if(response.status===409 && receipt.error==='offer_changed'){
        submitting=false;
        termsAccepted=false;consent.checked=false;
        await sync();
        notice('The offer changed. Review the current price and terms before applying again.');
        status.textContent='Review your selection and try again.';
      }else if(response.status===401){proof=null;accountView();status.textContent='Please reconnect your BIES account and apply again.';}
      else if(response.status===429)status.textContent='Please wait a minute and try again.';
      else if(response.status===422)status.textContent='Check your answers and try again.';
      else status.textContent='We could not confirm your application. Your answers are here. Please try again.';
    }catch{status.textContent='We could not confirm your application. Your answers are here. Please try again.';}
    finally{submitting=false;controls.forEach(n=>n.disabled=false);}

  });
  sheet.append(form);
}
// Last step for Explorer: open WhatsApp with the code already typed. Phones
// go straight there, as paid applicants go straight to Calendly.
function showWhatsApp(t,x){
  stage='whatsapp';side(t);sheet.replaceChildren();draft=new Map();termsAccepted=false;emailUpdates=false;
  title('Almost done','Say hi to Buildy on WhatsApp','WhatsApp opens with your message ready to go. Just tap send.');
  const box=el('div',undefined,'whatsapp-step');
  if(x.whatsappUrl){
    const open=el('a','Open WhatsApp','btn');open.href=x.whatsappUrl;open.rel='noopener noreferrer';
    const number='+'+new URL(x.whatsappUrl).pathname.slice(1);
    box.append(open,el('p','Not on your phone? Message '+number+' on WhatsApp and send: '+x.message,'tiny'));
  }else box.append(el('p','Message the BIES WhatsApp number and send: '+x.message,'tiny'));
  const help=el('p','Questions? Email ','tiny');const mail=el('a','info@buildinelsalvador.com');mail.href='mailto:info@buildinelsalvador.com';help.append(mail,'.');
  box.append(help);sheet.append(box);scrollStage();
  if(x.whatsappUrl && window.matchMedia('(pointer: coarse)').matches)window.location.assign(x.whatsappUrl);
}
window.addEventListener('focus',()=>{channel?.postMessage('ready');});
$('refresh').addEventListener('click',sync);
$('back').addEventListener('click',()=>showCatalog());
document.querySelectorAll('header a[href^="#"]').forEach(a=>a.addEventListener('click',e=>{
  e.preventDefault();showCatalog(a.getAttribute('href').slice(1));
}));
document.addEventListener('visibilitychange',()=>{if(!document.hidden && Date.now()-lastCheck>15000)sync()});
window.addEventListener('online',sync);
setInterval(()=>{if(!document.hidden)sync()},60000);
sync();
