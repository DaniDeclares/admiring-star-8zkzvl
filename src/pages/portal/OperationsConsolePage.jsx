import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import RequireStaffAuth from '../../components/auth/RequireStaffAuth.jsx';
import { supabase } from '../../lib/supabaseClient.js';
import { confirmedSalesSave } from '../../lib/operations/salesSaveResult2026.js';
import { statusLabel } from './providerWorkspaceShared.jsx';
import { canRecordSalesCall, isSalesContactRestricted } from '../../lib/operations/salesCallOutcomeRules2026.js';
import './OperationsConsolePage.css';

const QUEUES=[{key:'sales',label:'Sales Queue',description:'Work the acquisition board: inbound, warm, revisit and partner lanes toward the weekly collection target.'},{key:'requests',label:'Intake & CRM',description:'Route new B2C, B2B and B2G requests.'},{key:'jobs',label:'Jobs & Dispatch',description:'Run priced work through dispatch and field execution.'},{key:'schedule',label:'Schedule',description:'Appointments, owner booking requests and provider availability.'},{key:'providers',label:'Provider Network',description:'Capabilities, coverage and assignment readiness.'},{key:'partners',label:'Partner Directory',description:'Trusted external businesses DANI refers to or receives referrals from -- no provider authorization or dispatch implied.'},{key:'changes',label:'Change Orders',description:'Approve isolated commercial deltas without touching the base estimate.'},{key:'evidence',label:'Evidence & QA',description:'Review field evidence and completion gates.'},{key:'payments',label:'Payments & Accounting',description:'Reconcile payment events against frozen commercial records.'}];
export function resolveOperationsQueue(search = '') {
 const params = new URLSearchParams(search);
 return params.get('queue') === 'sales' || params.get('sales') === '1' ? 'sales' : 'requests';
}
const PARTNER_STATUSES=['ACTIVE','INACTIVE','PROSPECTIVE','DO_NOT_USE'];
const EMPTY_PARTNER={partner_name:'',primary_contact_name:'',phone:'',email:'',website:'',partner_type:'',services_capabilities:'',coverage_area:'',service_radius_or_zips:'',license_credential_notes:'',insurance_status:'',insurance_expiration:'',preferred_contact_method:'',availability_notes:'',internal_notes:'',source:''};
const SALES_LANE_ORDER=['INBOUND','WARM','REVISIT_CALLABLE','REVISIT_ROUTING','PARTNER','EMAIL_ONLY','REVISIT_NOT_CALLABLE','SCREEN_ONLY'];
const SALES_LANE_LABELS={INBOUND:'🔥 Inbound',WARM:'🟠 Warm',REVISIT_CALLABLE:'🟡 Revisit — Callable',REVISIT_ROUTING:'🟡 Revisit — Company Routing',PARTNER:'🟢 Partner',EMAIL_ONLY:'📧 Email Only',REVISIT_NOT_CALLABLE:'⚪ Revisit — Not Yet Callable',SCREEN_ONLY:'⚪ Screen Only'};
const CALL_OUTCOMES=['NO_ANSWER','VOICEMAIL','RECEPTIONIST','WRONG_PERSON','DECISION_MAKER_REACHED','INTERESTED','NEEDS_INFO','QUOTE_REQUESTED','READY_TO_BUY','CALL_BACK_LATER','NOT_INTERESTED','DO_NOT_CONTACT'];
const CHANNELS=['B2C','B2B-APT','B2B-RE','B2B','B2G'];
function Stat({label,value,detail}){return <div className="ops-stat"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>}
function RoutePendingRow({item,onFinalize}){
 const [miles,setMiles]=useState(''); const [source,setSource]=useState('Manual map check');
 return <div className="ops-row" style={{alignItems:'flex-end',gap:10}}><div style={{flex:1}}><strong>{item.dd_estimates?.public_reference||'Provider assignment'} · Route verification needed</strong><small>{item.dd_estimates?.location_address||'Job destination on file'} · Base offer ${Number(item.proposed_compensation||0).toFixed(2)}</small><small>Enter verified one-way road mileage. DANI will add round-trip travel economics and recheck the frozen margin before the provider can see this offer.</small></div><div className="ops-actions"><input type="number" min="0" step="0.1" placeholder="One-way miles" value={miles} onChange={e=>setMiles(e.target.value)} style={{width:115}}/><input type="text" placeholder="Source note" value={source} onChange={e=>setSource(e.target.value)} style={{minWidth:150}}/><button disabled={miles===''||Number(miles)<0||!source.trim()} onClick={()=>onFinalize(item.id,Number(miles),source)}>Verify route & release</button></div></div>;
}

function SalesRow({row,onSave,onRecordCall,frontDoors=[]}){
 const [expanded,setExpanded]=useState(false);
 const [notes,setNotes]=useState(row.notes||'');
 const [quotedAmount,setQuotedAmount]=useState(row.quoted_amount==null?'':row.quoted_amount);
 const [amountCollected,setAmountCollected]=useState(row.amount_collected||0);
 const [painPoint,setPainPoint]=useState(row.pain_point||'');
 const [impact,setImpact]=useState(row.impact_statement||'');
 const [nextStep,setNextStep]=useState(row.next_step_commitment||'');
 const [frontDoorCode,setFrontDoorCode]=useState(row.front_door_code||'');
 const [callOutcome,setCallOutcome]=useState('');
 const [callAction,setCallAction]=useState('');
 const [callDue,setCallDue]=useState('');
 const [callNotes,setCallNotes]=useState('');
 const [correctLast,setCorrectLast]=useState(false);
 const [recording,setRecording]=useState(false);
 const callRequestKey=useRef(null);
 const contactRestricted=isSalesContactRestricted(row);
 const callDisabled=recording||(contactRestricted&&!correctLast);
 const dirty=notes!==(row.notes||'')||String(quotedAmount)!==String(row.quoted_amount==null?'':row.quoted_amount)||
  String(amountCollected)!==String(row.amount_collected||0)||painPoint!==(row.pain_point||'')||
  impact!==(row.impact_statement||'')||nextStep!==(row.next_step_commitment||'')||
  frontDoorCode!==(row.front_door_code||'');
 const updateCall=(setter,value)=>{callRequestKey.current=null;setter(value)};
 const record=async()=>{
  if(!callOutcome||!canRecordSalesCall(contactRestricted,correctLast)||recording)return;
  if(!callRequestKey.current)callRequestKey.current=crypto.randomUUID();
  setRecording(true);
  try{
   const saved=await onRecordCall(row.id,{
    p_operation_key:callRequestKey.current,
    p_outcome:callOutcome,p_next_action:callAction.trim()||null,
    p_next_action_date:callDue||null,p_call_notes:callNotes.trim()||null,
    p_is_correction:correctLast
   });
   if(saved){callRequestKey.current=null;setCallOutcome('');setCallAction('');setCallDue('');setCallNotes('');setCorrectLast(false)}
  }finally{setRecording(false)}
 };
 return <div className="ops-row sales-row">
  <div className="sales-row-summary">
   <div><strong>{row.contact_name||row.company_name||'Sales lead'}</strong>
    {row.company_name&&row.company_name!==row.contact_name&&<small> · {row.company_name}</small>}
    {row.role_title&&<small> · {row.role_title}</small>}
    <small>{row.phone||row.email||'No direct contact method verified'}</small>
   </div>
   <div className="sales-row-meta"><strong>Priority {row.priority_score??'—'}</strong>
    <span>{String(row.disposition||'').replaceAll('_',' ')}</span>
    {row.next_action_date&&<span>Due {row.next_action_date}</span>}
   </div>
   <button className="secondary" onClick={()=>setExpanded(v=>!v)}>{expanded?'Close':'Work lead'}</button>
  </div>
  {expanded&&<div className="sales-row-detail">
   <textarea aria-label="Sales notes" placeholder="Call notes" value={notes} onChange={e=>setNotes(e.target.value)} rows={3}/>
   {row.recommended_action&&<p><strong>Recommended:</strong> {row.recommended_action}</p>}
   <div className="ops-actions">
    <p className="ops-note">Update lead details below without recording a call. For actual calls, use Record call outcome once.</p>
    <small>Current next action: {row.next_action||'None'} {row.next_action_date||''} (call follow-up changes are recorded below)</small>
    <input type="number" placeholder="Quoted $" value={quotedAmount} onChange={e=>setQuotedAmount(e.target.value)}/>
    <input type="number" placeholder="Collected $" value={amountCollected} onChange={e=>setAmountCollected(e.target.value)}/>
    <select value={frontDoorCode} onChange={e=>setFrontDoorCode(e.target.value)}>
     <option value="">Front door / problem family</option>
     {frontDoors.map(fd=><option key={fd.front_door_code} value={fd.front_door_code}>{fd.channel_code} · {fd.front_door_name}</option>)}
    </select>
    <input type="text" placeholder="Pain" value={painPoint} onChange={e=>setPainPoint(e.target.value)}/>
    <input type="text" placeholder="Impact" value={impact} onChange={e=>setImpact(e.target.value)}/>
    <input type="text" placeholder="Committed next step" value={nextStep} onChange={e=>setNextStep(e.target.value)}/>
    {dirty&&<button onClick={()=>onSave(row.id,{
     notes:notes||null,
     quoted_amount:quotedAmount===''?null:Number(quotedAmount),
     amount_collected:Number(amountCollected||0),pain_point:painPoint||null,
     impact_statement:impact||null,next_step_commitment:nextStep||null,
     front_door_code:frontDoorCode||null
    })}>Update lead details — no call logged</button>}
   </div>
   <div className="ops-actions" style={{flexDirection:'column',alignItems:'stretch',gap:8,marginTop:12}}>
    <strong>Record an actual call outcome</strong>
    <p className="ops-note">Save one confirmed phone result. The system records history and one owner follow-up task if needed; it does not send messages or create quotes.</p>
    {contactRestricted&&<p className="ops-note">Contact restriction is active. New calls are blocked; you may still correct the most recent recorded call.</p>}
    <select aria-label="Call outcome" disabled={callDisabled} value={callOutcome} onChange={e=>updateCall(setCallOutcome,e.target.value)}>
     <option value="">Choose an actual phone outcome</option>
     {CALL_OUTCOMES.map(d=><option key={d} value={d}>{d.replaceAll('_',' ')}</option>)}
    </select>
    <input aria-label="Owner follow-up action" disabled={callDisabled} placeholder="Owner follow-up or quote review" value={callAction} onChange={e=>updateCall(setCallAction,e.target.value)}/>
    <input aria-label="Owner follow-up due date" disabled={callDisabled} type="date" value={callDue} onChange={e=>updateCall(setCallDue,e.target.value)}/>
    <textarea aria-label="Call notes" disabled={callDisabled} placeholder="What happened? (No confidential resident data)" value={callNotes} onChange={e=>updateCall(setCallNotes,e.target.value)}/>
    <label><input type="checkbox" checked={correctLast} disabled={recording} onChange={e=>updateCall(setCorrectLast,e.target.checked)}/> Correct most recent logged call; do not count a new contact</label>
    <button disabled={callDisabled||!callOutcome} onClick={record}>{recording?'Recording…':correctLast?'Record correction':'Record call outcome once'}</button>
   </div>
  </div>}
 </div>;
}
function PartnerRow({row,onSave}){
 const [relationshipStatus,setRelationshipStatus]=useState(row.relationship_status);
 const [phone,setPhone]=useState(row.phone||'');
 const [email,setEmail]=useState(row.email||'');
 const [website,setWebsite]=useState(row.website||'');
 const [insuranceStatus,setInsuranceStatus]=useState(row.insurance_status||'');
 const [insuranceExpiration,setInsuranceExpiration]=useState(row.insurance_expiration||'');
 const [availabilityNotes,setAvailabilityNotes]=useState(row.availability_notes||'');
 const [internalNotes,setInternalNotes]=useState(row.internal_notes||'');
 const dirty=relationshipStatus!==row.relationship_status||phone!==(row.phone||'')||email!==(row.email||'')||website!==(row.website||'')||insuranceStatus!==(row.insurance_status||'')||insuranceExpiration!==(row.insurance_expiration||'')||availabilityNotes!==(row.availability_notes||'')||internalNotes!==(row.internal_notes||'');
 return <div className="ops-row" style={{flexDirection:'column',alignItems:'stretch',gap:8}}>
  <div><strong>{row.partner_name}</strong>{row.primary_contact_name&&<small> · {row.primary_contact_name}</small>}{row.partner_type&&<small> · {row.partner_type}</small>}<br/><small>{row.coverage_area||''}{row.coverage_area&&row.source?' · ':''}{row.source||''}</small>{row.services_capabilities&&<div style={{fontSize:12,color:'#666',marginTop:4}}>{row.services_capabilities}</div>}{row.license_credential_notes&&<div style={{fontSize:12,color:'#666'}}>{row.license_credential_notes}</div>}</div>
  <div className="ops-actions" style={{flexWrap:'wrap',gap:8}}>
   <select value={relationshipStatus} onChange={e=>setRelationshipStatus(e.target.value)}>{PARTNER_STATUSES.map(s=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select>
   <input type="text" placeholder="Phone" value={phone} onChange={e=>setPhone(e.target.value)} style={{width:130}}/>
   <input type="text" placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)} style={{width:170}}/>
   <input type="text" placeholder="Website" value={website} onChange={e=>setWebsite(e.target.value)} style={{width:170}}/>
   <input type="text" placeholder="Insurance status" value={insuranceStatus} onChange={e=>setInsuranceStatus(e.target.value)} style={{width:130}}/>
   <input type="date" value={insuranceExpiration||''} onChange={e=>setInsuranceExpiration(e.target.value)} title="Insurance expiration"/>
   <input type="text" placeholder="Availability notes" value={availabilityNotes} onChange={e=>setAvailabilityNotes(e.target.value)} style={{minWidth:160}}/>
   <input type="text" placeholder="Internal notes" value={internalNotes} onChange={e=>setInternalNotes(e.target.value)} style={{minWidth:200}}/>
   {dirty&&<button onClick={()=>onSave(row.id,{relationship_status:relationshipStatus,phone:phone||null,email:email||null,website:website||null,insurance_status:insuranceStatus||null,insurance_expiration:insuranceExpiration||null,availability_notes:availabilityNotes||null,internal_notes:internalNotes||null})}>Save</button>}
  </div>
 </div>;
}
function AddPartnerForm({onAdd}){
 const [form,setForm]=useState(EMPTY_PARTNER);
 const [saving,setSaving]=useState(false);
 const set=(field)=>(e)=>setForm(prev=>({...prev,[field]:e.target.value}));
 const submit=async()=>{
  if(!form.partner_name.trim())return;
  setSaving(true);
  await onAdd(form);
  setSaving(false);
  setForm(EMPTY_PARTNER);
 };
 return <div className="ops-card"><h3>Add a partner</h3><p className="ops-note">Only add a partner you have direct, verified contact with -- never a fabricated or assumed relationship.</p>
  <div className="ops-actions" style={{flexWrap:'wrap',gap:8}}>
   <input type="text" placeholder="Partner / business name *" value={form.partner_name} onChange={set('partner_name')} style={{minWidth:180}}/>
   <input type="text" placeholder="Primary contact name" value={form.primary_contact_name} onChange={set('primary_contact_name')} style={{minWidth:160}}/>
   <input type="text" placeholder="Phone" value={form.phone} onChange={set('phone')} style={{width:130}}/>
   <input type="text" placeholder="Email" value={form.email} onChange={set('email')} style={{width:170}}/>
   <input type="text" placeholder="Website" value={form.website} onChange={set('website')} style={{width:170}}/>
   <input type="text" placeholder="Partner type" value={form.partner_type} onChange={set('partner_type')} style={{width:150}}/>
   <input type="text" placeholder="Services / capabilities" value={form.services_capabilities} onChange={set('services_capabilities')} style={{minWidth:200}}/>
   <input type="text" placeholder="Coverage area" value={form.coverage_area} onChange={set('coverage_area')} style={{width:150}}/>
   <input type="text" placeholder="Service radius / zips" value={form.service_radius_or_zips} onChange={set('service_radius_or_zips')} style={{width:150}}/>
   <input type="text" placeholder="License / credential notes" value={form.license_credential_notes} onChange={set('license_credential_notes')} style={{minWidth:200}}/>
   <input type="text" placeholder="Insurance status" value={form.insurance_status} onChange={set('insurance_status')} style={{width:130}}/>
   <input type="date" value={form.insurance_expiration} onChange={set('insurance_expiration')} title="Insurance expiration"/>
   <input type="text" placeholder="Preferred contact method" value={form.preferred_contact_method} onChange={set('preferred_contact_method')} style={{width:170}}/>
   <input type="text" placeholder="Availability notes" value={form.availability_notes} onChange={set('availability_notes')} style={{minWidth:160}}/>
   <input type="text" placeholder="Internal notes" value={form.internal_notes} onChange={set('internal_notes')} style={{minWidth:200}}/>
   <input type="text" placeholder="Source (how DANI knows them)" value={form.source} onChange={set('source')} style={{minWidth:200}}/>
   <button disabled={saving||!form.partner_name.trim()} onClick={submit}>{saving?'Adding…':'Add partner'}</button>
  </div>
 </div>;
}
function OperationsConsole(){
 const location=useLocation();
 const [active,setActive]=useState(()=>resolveOperationsQueue(location.search)),[data,setData]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState(''),[revealedTins,setRevealedTins]=useState({});
 const load=async()=>{setLoading(true);setError('');const {data:auth}=await supabase.auth.getSession();if(!auth.session){setError('Staff session required.');setLoading(false);return}const response=await fetch('/api/portal-operations',{headers:{Authorization:`Bearer ${auth.session.access_token}`}});const body=await response.json();if(!response.ok||!body.success){setError(body.error||'Operations data could not be loaded.');setLoading(false);return}const {data:bookingRequests,error:bookingError}=await supabase.from('dd_owner_booking_requests').select('*').order('starts_at',{ascending:true}).limit(100);if(bookingError){setError(bookingError.message);setLoading(false);return}const {data:salesQueue,error:salesError}=await supabase.from('dd_sales_engine_v1').select('*').order('priority_score',{ascending:false}).order('company_name',{ascending:true});if(salesError){setError(salesError.message);setLoading(false);return}const {data:partners,error:partnersError}=await supabase.from('dd_partners').select('*').order('partner_name',{ascending:true});if(partnersError){setError(partnersError.message);setLoading(false);return}const {data:frontDoors,error:frontDoorError}=await supabase.from('dd_channel_front_doors').select('channel_code,front_door_code,front_door_name,audience,customer_promise,public_navigation_order').eq('status','LOCKED').order('channel_code',{ascending:true}).order('public_navigation_order',{ascending:true});if(frontDoorError){setError(frontDoorError.message);setLoading(false);return}setData({...body,bookingRequests:bookingRequests||[],salesQueue:salesQueue||[],partners:partners||[],frontDoors:frontDoors||[]});setLoading(false)};
 useEffect(()=>{load()},[]);
 useEffect(()=>{setActive(resolveOperationsQueue(location.search));},[location.search]);
 const act=async(action,payload)=>{setMessage('');setError('');const {data:auth}=await supabase.auth.getSession();if(!auth.session)return setError('Staff session required.');const response=await fetch('/api/portal-operations',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${auth.session.access_token}`},body:JSON.stringify({action,...payload})});const body=await response.json();if(!response.ok||!body.success)setError(body.error||'Operation failed.');else{setMessage('Operation completed.');await load()}};
 const createBalanceCheckout=async(invoiceId)=>{setMessage('');setError('');const {data:auth}=await supabase.auth.getSession();if(!auth.session)return setError('Staff session required.');const response=await fetch('/api/portal-operations',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${auth.session.access_token}`},body:JSON.stringify({action:'create_balance_checkout',invoiceId})});const body=await response.json();if(!response.ok||!body.success)return setError(body.error||'Balance checkout could not be created.');setMessage('Balance checkout created.');if(body.balanceCheckoutUrl)window.open(body.balanceCheckoutUrl,'_blank','noopener,noreferrer');await load()};
 const updateBooking=async(id,status)=>{setMessage('');setError('');const {error:e}=await supabase.from('dd_owner_booking_requests').update({status,updated_at:new Date().toISOString()}).eq('id',id);if(e)setError(e.message);else{setMessage(`Booking request ${status.toLowerCase()}.`);await load()}};
 const resolveChangeRequest=async(id)=>act('resolve_appointment_change_request',{changeRequestId:id});
 const revealTin=async(submissionId)=>{setError('');const reason=window.prompt('Why do you need the full TIN? (logged with this reveal)');if(reason===null)return;const {data:auth}=await supabase.auth.getSession();if(!auth.session)return setError('Staff session required.');const response=await fetch('/api/portal-operations',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${auth.session.access_token}`},body:JSON.stringify({action:'decrypt_provider_w9_tin',submissionId,reason})});const body=await response.json();if(!response.ok||!body.success)return setError(body.error||'Could not decrypt TIN.');setRevealedTins(prev=>({...prev,[submissionId]:body.tin}))};
 const printW9=async(submissionId)=>{
   setError('');
   const {data:auth}=await supabase.auth.getSession();
   if(!auth.session)return setError('Staff session required.');
   const response=await fetch('/api/portal-operations',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${auth.session.access_token}`},body:JSON.stringify({action:'get_provider_w9_full',submissionId})});
   const body=await response.json();
   if(!response.ok||!body.success)return setError(body.error||'Could not load W-9 record.');
   const s=body.submission;
   const tin=revealedTins[submissionId]||`***-**-${s.tin_last_four}`;
   const win=window.open('','_blank');
   if(!win)return setError('Pop-up blocked -- allow pop-ups to print this W-9.');
   win.document.write(`<!doctype html><html><head><title>Form W-9 -- ${s.line1_name}</title><style>body{font-family:Arial,sans-serif;max-width:720px;margin:32px auto;color:#222}h1{font-size:18px}table{width:100%;border-collapse:collapse;margin-bottom:16px}td{padding:6px 8px;border:1px solid #ccc;vertical-align:top}td.label{font-weight:700;width:38%;background:#f5f5f5}.cert{white-space:pre-wrap;border:1px solid #ccc;padding:10px;font-size:13px}</style></head><body>
     <h1>Form W-9 -- Request for Taxpayer Identification Number and Certification</h1>
     <p>Requester: ${s.requester_name||'DANI DECLARES LLC'}${s.requester_address?` &middot; ${s.requester_address}`:''}</p>
     <table>
       <tr><td class="label">Line 1 -- Name</td><td>${s.line1_name}</td></tr>
       <tr><td class="label">Line 2 -- Business name</td><td>${s.line2_business_name||'—'}</td></tr>
       <tr><td class="label">Line 3a -- Classification</td><td>${s.classification}${s.llc_tax_classification?` (${s.llc_tax_classification})`:''}${s.other_classification_description||''}</td></tr>
       <tr><td class="label">Line 3b -- Foreign partners</td><td>${s.has_foreign_partners?'Yes':'No'}</td></tr>
       <tr><td class="label">Line 4 -- Exemptions</td><td>Exempt payee: ${s.exempt_payee_code||'—'} &middot; FATCA: ${s.fatca_exemption_code||'—'}</td></tr>
       <tr><td class="label">Line 5/6 -- Address</td><td>${s.address}, ${s.city}, ${s.state_code} ${s.zip_code}</td></tr>
       <tr><td class="label">Line 7 -- Account number</td><td>${s.account_number||'—'}</td></tr>
       <tr><td class="label">Part I -- TIN</td><td>${s.tin_type}: ${tin}</td></tr>
       <tr><td class="label">Signature</td><td>${s.signature_full_name} &middot; Signed ${new Date(s.signed_at).toLocaleString()}</td></tr>
       <tr><td class="label">Status</td><td>${s.status}${s.verified_at?` &middot; Reviewed ${new Date(s.verified_at).toLocaleString()}`:''}</td></tr>
     </table>
     <p><strong>Part II -- Certification</strong></p>
     <div class="cert">${s.certification_text}</div>
     <script>window.onload=()=>window.print()</script>
   </body></html>`);
   win.document.close();
 };
 const recordSalesCall=async(id,fields)=>{setMessage('');setError('');const {data,error}=await supabase.rpc('dd_record_sales_call_outcome',{p_sales_queue_id:id,...fields});if(error){setError(error.message||'Call outcome could not be recorded.');return false}setMessage(data?.idempotent?'Call outcome already recorded; no duplicate was created.':data?.followup_task_id?'Call outcome saved and owner follow-up task recorded. No message sent.':'Call outcome saved; no follow-up task required. No message sent.');await load();return true};
 const updateSalesRow=async(id,patch)=>{setMessage('');setError('');const {data:updated,error:e}=await supabase.from('dd_sales_queue').update({...patch,updated_at:new Date().toISOString()}).eq('id',id).select('id');const confirmed=confirmedSalesSave(updated,id,e);if(!confirmed.ok){setError(confirmed.message);return false;}setMessage('Sales queue updated.');await load();return true};
 const updatePartner=async(id,patch)=>{setMessage('');setError('');const {error:e}=await supabase.from('dd_partners').update({...patch,updated_at:new Date().toISOString()}).eq('id',id);if(e)setError(e.message);else{setMessage('Partner updated.');await load()}};
 const addPartner=async(form)=>{setMessage('');setError('');const payload=Object.fromEntries(Object.entries(form).map(([k,v])=>[k,v===''?null:v]));const {error:e}=await supabase.from('dd_partners').insert(payload);if(e)setError(e.message);else{setMessage('Partner added.');await load()}};
 const instantiateFulfillment=async(requestId)=>{setMessage('');setError('');const {data:auth}=await supabase.auth.getSession();if(!auth.session)return setError('Staff session required.');const response=await fetch('/api/portal-fulfillment',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${auth.session.access_token}`},body:JSON.stringify({requestId})});const body=await response.json();if(!response.ok||!body.success)setError(body.error||'Fulfillment could not be instantiated.');else{setMessage(`Fulfillment instantiated: ${body.fulfillment.work_order_id} → ${body.fulfillment.job_id}`);await load()}};
 const routeDispatch=async(jobId)=>{setMessage('');setError('');const {data:auth}=await supabase.auth.getSession();if(!auth.session)return setError('Staff session required.');const response=await fetch('/api/portal-dispatch',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${auth.session.access_token}`},body:JSON.stringify({jobId})});const body=await response.json();if(!response.ok||!body.success)setError(body.error||'Dispatch routing failed.');else{setMessage(body.routing?.offer_status==='OFFERED'?'Provider offer created through the canonical dispatch resolver.':`Dispatch held: ${body.routing?.routing_reason||body.routing?.offer_status||'No eligible provider.'}`);await load()}};
 const counts={sales:data?.salesQueue?.length||0,requests:data?.requests?.length||0,jobs:data?.jobs?.length||0,schedule:(data?.appointments?.length||0)+(data?.bookingRequests?.length||0),providers:data?.providers?.length||0,partners:data?.partners?.length||0,changes:data?.changes?.length||0,evidence:data?.evidence?.length||0,payments:data?.payments?.length||0};
 const salesCollected=(data?.salesQueue||[]).reduce((sum,row)=>sum+Number(row.amount_collected||0),0);
 const [salesLane,setSalesLane]=useState('INBOUND'); const [salesSearch,setSalesSearch]=useState('');
 const salesByLane=useMemo(()=>{const groups={};for(const row of (data?.salesQueue||[])){(groups[row.lane]=groups[row.lane]||[]).push(row)}return groups},[data]);
 const visibleSales=useMemo(()=>{const q=salesSearch.trim().toLowerCase();return (salesByLane[salesLane]||[]).filter(row=>!q||[row.contact_name,row.company_name,row.email,row.phone,row.notes].some(v=>String(v||'').toLowerCase().includes(q)))},[salesByLane,salesLane,salesSearch]);
 const channelCounts=CHANNELS.reduce((acc,channel)=>({...acc,[channel]:(data?.requests||[]).filter(row=>row.channel_type===channel||row.property_details?.operationsRouting?.channel===channel||row.property_details?.operationsRouting?.channelType===channel).length}),{});
 const activeQueue=useMemo(()=>QUEUES.find(item=>item.key===active)||QUEUES[0],[active]);
 return <main className="ops-shell"><header className="ops-hero"><div><p className="ops-eyebrow">DANI DECLARES OPERATING SYSTEM</p><h1>Operations Control Center</h1><div style={{marginTop:10}}><Link to="/portal/hq" className="ops-owner-home">← Owner HQ</Link></div><p>One command layer for intake, quotes, booking requests, dispatch, scheduling, field execution, evidence and accounting.</p></div><div className="ops-boundary"><strong>COMMERCIAL AUTHORITY</strong><span>Canonical pricing → frozen estimate → operations</span><small>Operational modules never recalculate catalog pricing.</small></div></header>
 {error&&<div className="ops-alert">{error}</div>}{message&&<div className="ops-alert" style={{background:'#edf8ef',color:'#276b35'}}>✓ {message}</div>}
 <section className="ops-stats"><Stat label="Collected" value={loading?'…':(data?.weeklyCollectedTarget!=null?`$${salesCollected.toFixed(0)} / $${data.weeklyCollectedTarget}`:`$${salesCollected.toFixed(0)}`)} detail={data?.weeklyCollectedTarget!=null?'Weekly target':'Weekly target not set'}/><Stat label="Requests" value={loading?'…':counts.requests} detail="Intake / CRM"/><Stat label="Jobs" value={loading?'…':counts.jobs} detail="Execution ledger"/><Stat label="Schedule" value={loading?'…':counts.schedule} detail="Appointments + owner requests"/><Stat label="Providers" value={loading?'…':counts.providers} detail="Field network"/><Stat label="Change Orders" value={loading?'…':counts.changes} detail="Commercial deltas"/><Stat label="Evidence" value={loading?'…':counts.evidence} detail="Field proof"/><Stat label="Payments" value={loading?'…':counts.payments} detail="Accounting events"/></section>
 <section className="ops-grid"><aside className="ops-nav"><div className="ops-nav-title">WORKFLOWS</div>{QUEUES.map(item=><button key={item.key} className={active===item.key?'active':''} onClick={()=>setActive(item.key)}><span>{item.label}</span><small>{counts[item.key]}</small></button>)}</aside><section className="ops-workspace"><div className="ops-section-head"><div><p className="ops-eyebrow">LIVE OPERATIONAL LAYER</p><h2>{activeQueue.label}</h2><p>{activeQueue.description}</p></div><span className="ops-live">● STAFF ACCESS</span></div>
 {active==='sales'&&<><div className="ops-card sales-toolbar"><div><h3>Sales workbench</h3><p>Choose one lane, find the lead, and open only the record you are actively working.</p></div><input type="search" placeholder="Search name, company, email or phone" value={salesSearch} onChange={e=>setSalesSearch(e.target.value)}/></div><div className="sales-lane-tabs">{SALES_LANE_ORDER.filter(lane=>salesByLane[lane]?.length).map(lane=><button key={lane} className={salesLane===lane?'active':''} onClick={()=>setSalesLane(lane)}>{SALES_LANE_LABELS[lane]} <strong>{salesByLane[lane].length}</strong></button>)}</div><div className="ops-card"><h3>{SALES_LANE_LABELS[salesLane]} ({visibleSales.length})</h3>{visibleSales.slice(0,25).map(row=><SalesRow key={row.id} row={row} onSave={updateSalesRow} onRecordCall={recordSalesCall} frontDoors={data?.frontDoors||[]}/>)}{visibleSales.length>25&&<p className="ops-note">Showing the first 25 matches. Search to narrow this lane.</p>}{!visibleSales.length&&<p className="ops-note">No leads match this lane and search.</p>}</div></>}
 {active==='requests'&&<><div className="ops-card"><h3>Channel routing</h3><div className="channel-grid">{CHANNELS.map(channel=><div key={channel}><strong>{channel}</strong><span>{channelCounts[channel]}</span></div>)}</div></div><div className="ops-card"><h3>Recent intake</h3>{(data?.requests||[]).slice(0,10).map(row=>{
   const linkedJob=(data?.jobs||[]).find(job=>job.service_request_id===row.id);
   const explicitTest=/\bTEST ONLY\b|\bTEST RECORD\b|\bTEST QA\b|\bE2E Proof Test\b/i.test([row.request_details,row.internal_notes,row.location_address].filter(Boolean).join(' '));
   const terminalStatus=explicitTest||['completed','scheduled','cancelled'].includes(row.status);
   const appointment=linkedJob?(data?.appointments||[]).find(a=>a.job_id===linkedJob.id):null;
   const saleRow=linkedJob?(data?.salesQueue||[]).find(s=>s.job_id===linkedJob.id):null;
   const deposit=linkedJob?(data?.payments||[]).find(p=>p.job_id===linkedJob.id&&p.event_type==='DEPOSIT_RECEIVED'):null;
   const total=saleRow?.quoted_amount!=null?Number(saleRow.quoted_amount):null;
   const depositAmount=deposit?Number(deposit.amount_received):null;
   const depositCleared=deposit?.payment_status==='succeeded'||deposit?.payment_status==='cleared';
   const summaryBits=[];
   if(linkedJob?.job_status)summaryBits.push(linkedJob.job_status.replaceAll('_',' '));
   if(appointment?.starts_at)summaryBits.push(new Date(appointment.starts_at).toLocaleString());
   if(total!=null)summaryBits.push(`$${total.toFixed(0)} total`);
   if(depositAmount!=null)summaryBits.push(`$${depositAmount.toFixed(0)} deposit ${depositCleared?'cleared':'pending'}`);
   if(total!=null&&depositAmount!=null&&depositCleared)summaryBits.push(`$${(total-depositAmount).toFixed(0)} remaining`);
   return <div className="ops-row" key={row.id}><div><strong>{row.service_needed||row.service_category||'Service request'}</strong><small>{row.status}{explicitTest?' · TEST ONLY — no outreach or quote':''} · Received {row.created_at?new Date(row.created_at).toLocaleString('en-US',{timeZone:'America/New_York'}):'date unavailable'} ET · {row.location_address||'Location on file'}{row.property_details?.requestedStartAt?` · Requested ${new Date(row.property_details.requestedStartAt).toLocaleString()}`:''}</small>{linkedJob&&summaryBits.length>0&&<small style={{display:'block',marginTop:2}}>{summaryBits.join(' · ')}</small>}</div><div className="ops-actions">{linkedJob?<button onClick={()=>window.location.assign('/portal/dispatch')}>Manage job</button>:!terminalStatus&&<button onClick={()=>window.location.assign(`/portal/quotes?requestId=${encodeURIComponent(row.id)}`)}>Process quote</button>}{row.service_id&&row.division_id&&row.status!=='completed'&&!linkedJob&&<button onClick={()=>instantiateFulfillment(row.id)}>Instantiate fulfillment</button>}</div></div>;
  })}{!data?.requests?.length&&<p className="ops-note">No recent requests.</p>}</div></>}
 {active==='jobs'&&<div className="ops-card"><h3>Dispatch queue</h3><div className="ops-actions" style={{marginBottom:12}}><a className="ops-primary" href="/portal/dispatch">Open Dispatch & Calendar</a></div>{(data?.jobs||[]).slice(0,12).map(job=><div className="ops-row" key={job.id}><div><strong>{job.job_title}</strong><small>{job.job_status} · {job.location_address||'Location on file'}</small></div><div className="ops-actions">{job.job_status==='new'&&<button onClick={()=>routeDispatch(job.id)}>Run dispatch resolver</button>}</div></div>)}</div>}
 {active==='schedule'&&<><div className="ops-card"><h3>Owner booking requests</h3>{(data?.bookingRequests||[]).map(item=><div className="ops-row" key={item.id}><div><strong>{item.service_name||'DANI SPECIALS request'}</strong><small>{item.status} · {new Date(item.requested_start_at||item.starts_at).toLocaleString('en-US',{timeZone:'America/New_York'})} · {item.customer_name}</small><small>{item.location_address||'Location on file'} · {item.duration_minutes} min + 30 min buffers</small></div><div className="ops-actions"><button onClick={()=>window.location.assign(`/portal/quotes?requestId=${encodeURIComponent(item.service_request_id||'')}&service=${encodeURIComponent(item.service_id||'')}`)}>Open quote</button>{item.status==='HOLD'&&<><button onClick={()=>updateBooking(item.id,'CONFIRMED')}>Confirm</button><button className="secondary" onClick={()=>updateBooking(item.id,'DECLINED')}>Decline</button></>}{item.status==='CONFIRMED'&&<button className="secondary" onClick={()=>updateBooking(item.id,'CANCELLED')}>Cancel</button>}</div></div>)}{!data?.bookingRequests?.length&&<p className="ops-note">No owner booking requests.</p>}</div><div className="ops-card"><h3>Existing appointment ledger</h3>{(data?.appointments||[]).slice(0,15).map(item=>{const provider=(data?.providers||[]).find(p=>p.id===item.provider_id);const providerLabel=provider?`${provider.first_name||''} ${provider.last_name||''}`.trim():item.provider_id;return <div className="ops-row" key={item.id}><div><strong>{new Date(item.starts_at).toLocaleString()}</strong><small>{item.appointment_status} · Provider {providerLabel||'Unassigned'}</small><small>{item.customer_confirmed_at?`Customer confirmed ${new Date(item.customer_confirmed_at).toLocaleString()}`:item.confirmation_token_hash?'Confirmation sent, awaiting customer response':'No confirmation link sent yet'}{item.change_requested_at?' · Change requested':''}</small></div></div>;})}{!data?.appointments?.length&&<p className="ops-note">No appointments on the canonical ledger yet.</p>}</div><div className="ops-card"><h3>Open change requests</h3>{(data?.appointmentChangeRequests||[]).map(item=><div className="ops-row" key={item.id}><div><strong>Appointment change requested</strong><small>{new Date(item.created_at).toLocaleString()} · {item.customer_message}</small></div><div className="ops-actions"><button onClick={()=>resolveChangeRequest(item.id)}>Mark resolved</button></div></div>)}{!data?.appointmentChangeRequests?.length&&<p className="ops-note">No open change requests.</p>}</div></>}
 {active==='providers'&&<><div className="ops-card"><h3>Route verification queue</h3><p className="ops-note">No paid routing API required. Verify one-way road mileage using a map or odometer reference. DANI records the source, calculates round-trip travel cost, checks service radius and economic headroom, then releases the offer only if it still works.</p>{(data?.estimateAssignments||[]).filter(item=>item.assignment_type==='PROVIDER'&&item.status==='PROPOSED'&&item.route_distance_miles==null).map(item=><RoutePendingRow key={item.id} item={item} onFinalize={(id,miles,source)=>act('finalize_manual_provider_route',{assignmentId:id,routeDistanceMiles:miles,sourceNote:source,verificationMethod:'MANUAL_MAP_CHECK'})}/>)}{!(data?.estimateAssignments||[]).some(item=>item.assignment_type==='PROVIDER'&&item.status==='PROPOSED'&&item.route_distance_miles==null)&&<p className="ops-note">No provider offers waiting on mileage verification.</p>}</div><div className="ops-card"><h3>Quote fulfillment assignments</h3><p className="ops-note">Owner work appears here separately from DANI contribution. Provider counteroffers require owner resolution and are rechecked against the frozen economic floor before they can proceed.</p>{(data?.estimateAssignments||[]).filter(item=>item.assignment_type==='OWNER'||item.status==='COUNTEROFFERED'||item.status==='OWNER_ACCEPTED_COUNTER'||item.status==='OWNER_REJECTED_COUNTER').map(item=><div className="ops-row" key={item.id}><div><strong>{item.assignment_type==='OWNER'?'Owner fulfillment':(item.dd_estimates?.public_reference||'Provider quote assignment')}</strong><small>{item.status} · Proposed {'$' + Number(item.proposed_compensation||0).toFixed(2)}{item.counter_compensation!=null?' · Counter $'+Number(item.counter_compensation).toFixed(2):''}</small>{item.assignment_type==='PROVIDER'&&item.target_payout_amount!=null?<small>Target {'$'+Number(item.target_payout_amount).toFixed(2)} · Max {'$'+Number(item.maximum_payout_amount||0).toFixed(2)} · Economic ceiling {'$'+Number(item.economic_ceiling_amount||0).toFixed(2)} · Budgeted worst-case {'$'+Number(item.budgeted_provider_cost||0).toFixed(2)}</small>:null}{item.scope_snapshot?.components?.length?<small>{item.scope_snapshot.components.map(component=>component.componentName||component.componentCode).join(' · ')}</small>:null}</div><div className="ops-actions">{item.assignment_type==='OWNER'&&item.status==='OFFERED'&&<><button onClick={()=>act('owner_estimate_assignment_response',{assignmentId:item.id,decision:'ACCEPT'})}>Accept owner job</button><button className="secondary" onClick={()=>act('owner_estimate_assignment_response',{assignmentId:item.id,decision:'DECLINE'})}>Decline / route next</button></>}{item.status==='COUNTEROFFERED'&&<><button onClick={()=>act('resolve_estimate_counteroffer',{assignmentId:item.id,decision:'ACCEPT'})}>Accept counteroffer</button><button className="secondary" onClick={()=>act('resolve_estimate_counteroffer',{assignmentId:item.id,decision:'REJECT'})}>Reject counteroffer</button></>}</div></div>)}{!(data?.estimateAssignments||[]).some(item=>item.assignment_type==='OWNER'||item.status==='COUNTEROFFERED')&&<p className="ops-note">No owner assignments or provider counteroffers are waiting.</p>}</div><div className="ops-card"><h3>Provider network</h3>{(data?.providers||[]).map(provider=><div className="ops-row" key={provider.id}><div><strong>{provider.first_name} {provider.last_name}</strong><small>{provider.dd_provider_organizations?.name||'Provider organization'} · {provider.is_active?'ACTIVE':'INACTIVE'}</small></div></div>)}</div><div className="ops-card"><h3>Self-requested services awaiting review</h3><p className="ops-note">Providers can add services from their own "My Services" page. Nothing here is authorized for dispatch until approved below.</p>{(data?.pendingCapabilities||[]).map(item=><div className="ops-row" key={item.id}><div><strong>{item.services?.name||item.service_line}</strong><small>{item.services?.sku?`${item.services.sku} · `:''}{item.dd_providers?.first_name||''} {item.dd_providers?.last_name||''}{(item.dd_providers?.first_name||item.dd_providers?.last_name)?' · ':''}{item.dd_provider_organizations?.name||'Provider organization'}</small></div><div className="ops-actions"><button onClick={()=>act('authorize_provider_capability',{capabilityId:item.id})}>Authorize</button><button className="secondary" onClick={()=>act('reject_provider_capability',{capabilityId:item.id})}>Reject</button></div></div>)}{!data?.pendingCapabilities?.length&&<p className="ops-note">No self-requested services waiting on review.</p>}</div><div className="ops-card"><h3>W-9 submissions awaiting review</h3><p className="ops-note">Full TIN is encrypted and not shown here -- only the last four digits. Use "Reveal full TIN" only when a real need (e.g. preparing a 1099) requires it; every reveal is logged.</p>{(data?.pendingW9Submissions||[]).map(item=><div className="ops-row" key={item.id}><div><strong>{item.line1_name}</strong><small>{item.dd_provider_organizations?.name||'Provider organization'} · {item.tin_type} ending in {revealedTins[item.id]?revealedTins[item.id]:item.tin_last_four} · {statusLabel(item.classification)}</small></div><div className="ops-actions">{!revealedTins[item.id]&&<button className="secondary" onClick={()=>revealTin(item.id)}>Reveal full TIN</button>}<button className="secondary" onClick={()=>printW9(item.id)}>View / Print</button><button onClick={()=>act('verify_provider_w9',{submissionId:item.id})}>Verify</button><button className="secondary" onClick={()=>act('reject_provider_w9',{submissionId:item.id})}>Reject</button></div></div>)}{!data?.pendingW9Submissions?.length&&<p className="ops-note">No W-9 submissions waiting on review.</p>}</div></>}
 {active==='partners'&&<><AddPartnerForm onAdd={addPartner}/>{PARTNER_STATUSES.map(status=>{const rows=(data?.partners||[]).filter(p=>p.relationship_status===status);if(!rows.length)return null;return <div className="ops-card" key={status}><h3>{status.replaceAll('_',' ')} ({rows.length})</h3>{rows.map(row=><PartnerRow key={row.id} row={row} onSave={updatePartner}/>)}</div>;})}{!data?.partners?.length&&<p className="ops-note">No partners on file yet.</p>}</>}
 {active==='changes'&&<div className="ops-card"><h3>Change-order approval queue</h3>{(data?.changes||[]).filter(item=>item.status==='PENDING_APPROVAL').map(item=><div className="ops-row" key={item.id}><div><strong>{item.reason}</strong><small>{item.resolved_channel||'Channel-controlled'} · Delta snapshot ready</small></div><div className="ops-actions"><button onClick={()=>act('change_order_decision',{changeOrderId:item.id,decision:'APPROVED'})}>Approve</button><button className="secondary" onClick={()=>act('change_order_decision',{changeOrderId:item.id,decision:'REJECTED',reason:'Rejected by staff review.'})}>Reject</button></div></div>)}{!(data?.changes||[]).some(item=>item.status==='PENDING_APPROVAL')&&<p className="ops-note">No pending change orders.</p>}</div>}
 {active==='evidence'&&<div className="ops-card"><h3>Evidence & QA</h3>{(data?.evidence||[]).slice(0,15).map(item=>{const isImage=item.signed_url&&(item.file_metadata?.type||'').startsWith('image/');return <div className="ops-row" key={item.id} style={{alignItems:'flex-start',gap:14}}>{isImage&&<img src={item.signed_url} alt={item.evidence_type} style={{width:96,height:96,objectFit:'cover',borderRadius:8,flexShrink:0}}/>}<div><strong>{item.evidence_type}</strong><small>{item.verification_status} · Job {item.job_id}</small>{item.signed_url&&!isImage&&<div><a href={item.signed_url} target="_blank" rel="noreferrer">View file</a></div>}</div><div className="ops-actions">{item.verification_status==='PENDING'&&<><button onClick={()=>act('evidence_verify',{evidenceId:item.id,decision:'VERIFIED'})}>Verify</button><button className="secondary" onClick={()=>act('evidence_verify',{evidenceId:item.id,decision:'REJECTED'})}>Reject</button></>}</div></div>;})}{!data?.evidence?.length&&<p className="ops-note">No evidence waiting for review.</p>}</div>}
 {active==='payments'&&<><div className="ops-card"><h3>Open customer balances</h3><p className="ops-note">Initial payments and remaining balances stay separate. Generate a Stripe balance checkout only from the frozen invoice balance.</p>{(data?.invoices||[]).filter(item=>Number(item.balance_due||0)>0).slice(0,15).map(item=><div className="ops-row" key={item.id}><div><strong>{item.public_reference||'Invoice'}</strong><small>{item.invoice_status} · Total ${Number(item.total_amount||0).toFixed(2)} · Balance ${Number(item.balance_due||0).toFixed(2)}</small></div><div className="ops-actions"><button onClick={()=>createBalanceCheckout(item.id)}>Create balance checkout</button></div></div>)}{!(data?.invoices||[]).some(item=>Number(item.balance_due||0)>0)&&<p className="ops-note">No open customer balances.</p>}</div><div className="ops-card"><h3>Payment reconciliation ledger</h3><p className="ops-note">Stripe webhooks reconcile payment reality against frozen commercial records. This console displays the ledger; it does not calculate prices.</p>{(data?.payments||[]).slice(0,15).map(item=><div className="ops-row" key={item.id}><div><strong>{item.event_type}</strong><small>{item.payment_status} · ${Number(item.amount_received||0).toFixed(2)} {item.currency}</small></div></div>)}</div></>}
 </section></section><footer className="ops-footer"><strong>DANI DECLARES Operations Control Center.</strong> Intake &middot; Sales &middot; Scheduling &middot; Dispatch &middot; Execution &middot; Payments, all governed by the DANI DECLARES commercial authority.</footer></main>;
}
export default function OperationsConsolePage(){return <RequireStaffAuth><OperationsConsole/></RequireStaffAuth>}
