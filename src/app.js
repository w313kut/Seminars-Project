import { createClient } from '@supabase/supabase-js';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

const url = import.meta.env.VITE_SUPABASE_URL || 'https://zqyepwvaqzfplqabdlwc.supabase.co';
const key = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_HnmOyAuuvcKGAf5swWFCIQ_jwKElDBw';
const configured = url && key && !url.includes('YOUR_PROJECT');
const supabase = configured ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;

let seminars = [], currentSeminar = null, hallBookings = [], session = null, profile = null;
let selectedSeat = '', pendingCancel = null, scanner = null, charts = {}, selectedAttachmentFile = null, selectedStudentsFile = null;
let hallVipLayout = true, hallRefreshTimer = null;
let hallLastSafetySync = 0, visibilityListenerRegistered = false;
let viewHistory = [], navigatingBack = false, lastBackPress = 0;
const optionalScripts = new Map();
const staffRoleKey = 'seminars-staff-role';
let seminarLoadPromise = null, bookingLoadPromise = null, bookingLoadKey = '';
let dashboardInitPromise = null, realtimeChannel = null, bookingBroadcastChannel = null, realtimeFrame = 0, scannerResumeTimer = 0;
let realtimeChannelJoined = false, bookingBroadcastJoined = false;
let realtimeBookingsBusy = false, realtimeBookingsPending = false, realtimeSeminarsBusy = false, realtimeSeminarsPending = false, realtimeSeminarsFrame = 0;
let cachedViewSections = null;
const htmlCache = new WeakMap();
const bookingMemoryCache = new Map();
let adminsCache = null, scannersCache = null;
let pushInitialized = false;
let hallStructureKey = '';
let credentialKeyPromise = null;
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const value = id => $(id)?.value?.trim() || '';
const setText = (id, text) => { const node=$(id),next=String(text??'');if(node&&node.textContent!==next)node.textContent=next; };
const setHTML = (node, html) => { if(!node||htmlCache.get(node)===html)return;node.innerHTML=html;htmlCache.set(node,html); };
async function initPushNotifications(){
  if(pushInitialized||!configured||!Capacitor.isNativePlatform())return;
  pushInitialized=true;
  const { PushNotifications } = await import('@capacitor/push-notifications');
  await PushNotifications.createChannel({
    id:'seminars_v3',
    name:'تنبيهات الندوات الجديدة',
    description:'إشعارات الندوات والمؤتمرات الجديدة',
    importance:5,
    visibility:1,
    sound:'default',
    vibration:true,
    lights:true,
    lightColor:'#1d4ed8'
  });
  await PushNotifications.addListener('registration',async({value:token})=>{try{await call('register_push_token',{p_token:token,p_device_id:deviceId(),p_platform:'android'});}catch(e){console.warn('push registration',e);}});
  await PushNotifications.addListener('registrationError',error=>console.warn('push registration error',error));
  await PushNotifications.addListener('pushNotificationActionPerformed',async({notification})=>{const id=notification?.data?.seminar_id;if(!id)return;try{await loadSeminars();const seminar=seminars.find(s=>s.id===id);if(seminar)window.app.openSeminar(id);}catch(e){console.warn('push action',e);}});
  const current=await PushNotifications.checkPermissions();
  const permission=current.receive==='prompt'?await PushNotifications.requestPermissions():current;
  if(permission.receive==='granted')await PushNotifications.register();
}
const show = id => {
  const landing = $('landing-section');
  const container = $('app-container');
  const isLanding = id === 'landing-section';
  const previous = landing?.style.display !== 'none' && container?.classList.contains('hidden') ? 'landing-section' : document.querySelector('.view-section.active')?.id;
  if (!navigatingBack && previous && previous !== id) viewHistory.push(previous);
  if (landing) landing.style.display = isLanding ? 'flex' : 'none';
  if (container) container.classList.toggle('hidden', isLanding);
  cachedViewSections ||= Array.from(document.querySelectorAll('.view-section'));
  cachedViewSections.forEach(v => {
    const active = !isLanding && v.id === id;
    v.classList.toggle('hidden', !active);
    v.classList.toggle('active', active);
  });
  if (id !== 'hall-view') stopHallRefresh();
};
const backOrExit = () => {
  const modal=document.querySelector('.modal.active');
  if(modal){modal.classList.remove('active');return;}
  if(viewHistory.length){const previous=viewHistory.pop();navigatingBack=true;show(previous);navigatingBack=false;return;}
  const now=Date.now();
  if(now-lastBackPress<1800){CapacitorApp.exitApp();return;}
  lastBackPress=now;ui.showToast('اضغط مجددًا للخروج','info');
};
const requireCloud = () => { if (!supabase) throw new Error('أدخل إعدادات Supabase في ملف .env أولًا'); };
const errText = e => e?.message?.replace(/^.*?: /, '') || 'حدث خطأ غير متوقع';
const call = async (name, args={}) => { requireCloud(); const { data, error } = await supabase.rpc(name, args); if (error) throw error; return data; };
const query = async promise => { const { data, error } = await promise; if (error) throw error; return data; };
const bytesToBase64 = bytes => btoa(String.fromCharCode(...bytes));
const base64ToBytes = text => Uint8Array.from(atob(text),char=>char.charCodeAt(0));
function credentialKey(){
  if(credentialKeyPromise)return credentialKeyPromise;
  credentialKeyPromise=new Promise((resolve,reject)=>{const request=indexedDB.open('seminars-secure-login',1);request.onupgradeneeded=()=>request.result.createObjectStore('vault');request.onerror=()=>reject(request.error);request.onsuccess=async()=>{const db=request.result,read=db.transaction('vault').objectStore('vault').get('aes-key');read.onerror=()=>reject(read.error);read.onsuccess=async()=>{if(read.result)return resolve(read.result);try{const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']),tx=db.transaction('vault','readwrite');tx.objectStore('vault').put(key,'aes-key');tx.oncomplete=()=>resolve(key);tx.onerror=()=>reject(tx.error);}catch(error){reject(error);}};};});
  return credentialKeyPromise;
}
async function saveCredentials(kind,identifier,password){const key=await credentialKey(),iv=crypto.getRandomValues(new Uint8Array(12)),plain=new TextEncoder().encode(JSON.stringify({identifier,password})),encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plain));localStorage.setItem(`seminars-credential-${kind}`,JSON.stringify({iv:bytesToBase64(iv),data:bytesToBase64(encrypted)}));}
async function restoreCredentials(kind,identifierId,passwordId,rememberId){try{const saved=JSON.parse(localStorage.getItem(`seminars-credential-${kind}`)||'null');if(!saved)return;const key=await credentialKey(),plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:base64ToBytes(saved.iv)},key,base64ToBytes(saved.data)),credentials=JSON.parse(new TextDecoder().decode(plain));if($(identifierId))$(identifierId).value=credentials.identifier||'';if($(passwordId))$(passwordId).value=credentials.password||'';if($(rememberId))$(rememberId).checked=true;}catch{localStorage.removeItem(`seminars-credential-${kind}`);}}
async function syncSavedCredentials(kind,identifier,password,remember){try{if(remember)await saveCredentials(kind,identifier,password);else localStorage.removeItem(`seminars-credential-${kind}`);}catch{ui.showToast('تعذر حفظ بيانات الدخول على هذا الجهاز','warning');}}
const loadScript = (src, globalName) => {
  if (globalName && window[globalName]) return Promise.resolve(window[globalName]);
  if (optionalScripts.has(src)) return optionalScripts.get(src);
  const task = new Promise((resolve, reject) => {
    const script = document.createElement('script'); script.src = src; script.async = true;
    script.onload = () => resolve(globalName ? window[globalName] : true);
    script.onerror = () => { optionalScripts.delete(src); reject(new Error('تعذر تحميل الأداة، تحقق من الإنترنت')); };
    document.head.appendChild(script);
  });
  optionalScripts.set(src, task); return task;
};

const ui = window.ui = {
  openModal(id) { $(id)?.classList.add('active'); },
  closeModal(id) { $(id)?.classList.remove('active'); },
  showToast(message, type='info') {
    const compact = String(message || 'تم').replace('تم تثبيت الحجز في قاعدة البيانات','تم الحجز').replace('تم عرض جميع المقاعد كعادية','المقاعد عادية').replace('مقاعد VIP مخصصة وغير متاحة للحجز عند تفعيل النظام','مقاعد VIP غير متاحة');
    const config = {
      success: { icon: 'check', title: 'تم بنجاح' },
      error: { icon: 'exclamation-triangle', title: 'تعذر إكمال العملية' },
      warning: { icon: 'exclamation', title: 'تنبيه' },
      info: { icon: 'info', title: 'معلومة' }
    }[type] || { icon: 'info', title: 'معلومة' };
    const node = document.createElement('div'); node.className = `toast ${type}`;
    node.innerHTML = `<div class="toast-icon"><i class="fas fa-${config.icon}"></i></div><div class="toast-copy"><strong>${config.title}</strong><span>${esc(compact.length>55?compact.slice(0,52)+'…':compact)}</span></div><button class="toast-close" aria-label="إغلاق"><i class="fas fa-times"></i></button><div class="toast-progress"></div>`;
    const remove = () => { if (!node.isConnected) return; node.classList.add('leaving'); setTimeout(() => node.remove(), 250); };
    node.querySelector('.toast-close').addEventListener('click', remove);
    $('toast-container')?.appendChild(node); setTimeout(remove, 2000);
  },
  toggleDarkMode() {
    document.body.classList.toggle('dark-mode');
    localStorage.setItem('seminars-theme', document.body.classList.contains('dark-mode') ? 'dark' : 'light');
    if ($('dark-mode-icon')) $('dark-mode-icon').className = document.body.classList.contains('dark-mode') ? 'fas fa-sun' : 'fas fa-moon';
  }
};

const seatRows = () => [{p:'A',wing:6,vip:true},{p:'B',wing:8,vip:true},{p:'C',wing:9},{p:'D',wing:10},{p:'E',wing:6},{p:'F',wing:5},{p:'G',wing:4}];
const totalSeats = () => seatRows().reduce((n,r)=>n+(r.wing*2),0);

async function loadSeminars() {
  requireCloud();
  if(seminarLoadPromise)return seminarLoadPromise;
  seminarLoadPromise=(async()=>{seminars=await query(supabase.from('seminars').select('*').order('event_date').order('event_time'));renderSeminars();return seminars;})();
  try{return await seminarLoadPromise;}finally{seminarLoadPromise=null;}
}
function renderSeminars() {
  const grid = $('seminars-grid'); if (!grid) return;
  const html = seminars.length ? seminars.map(s => `<article class="seminar-card" onclick="window.app.openSeminar('${s.id}')">
    <div class="card-body">
    <h3>${esc(s.title)}</h3><p>${esc(s.description)}</p><div class="info-row"><i class="fas fa-calendar"></i> ${esc(s.event_date)}</div>
    <div class="info-row"><i class="fas fa-clock"></i> ${esc(s.event_time?.slice(0,5))}</div><div class="info-row"><i class="fas fa-map-marker-alt"></i> ${esc(s.location)}</div></div></article>`
  ).join('') : '<div class="empty-state"><i class="fas fa-calendar-times"></i><p>لا توجد ندوات منشورة حاليًا</p></div>';setHTML(grid,html);
}
async function loadBookings() {
  if (!currentSeminar) return;
  const seminarId=currentSeminar.id,key=`${seminarId}:${session&&profile?'staff':'public'}`;
  if(bookingLoadPromise&&bookingLoadKey===key)return bookingLoadPromise;
  bookingLoadKey=key;bookingLoadPromise=(async()=>{const rows=session&&profile?await query(supabase.from('bookings').select('*').eq('seminar_id',seminarId).eq('status','confirmed').order('created_at')):(await call('public_occupied_seats',{p_seminar_id:seminarId})).map(seat=>({seat}));if(currentSeminar?.id===seminarId)hallBookings=rows;return rows;})();
  try{return await bookingLoadPromise;}finally{if(bookingLoadKey===key){bookingLoadPromise=null;bookingLoadKey='';}}
}
function renderHall() {
  setText('hall-seminar-title', currentSeminar?.title);
  const area = $('seating-area'); if (!area) return;
  const occupied = new Set(hallBookings.map(b=>b.seat));
  const ownSeat = savedBooking()?.seat || '';
  const rows=seatRows(),states=[];
  const buttonState=(row,side,i)=>{const offset=side==='right'?0:row.wing,seat=`${row.p}${offset+i+1}`,mine=seat===ownSeat,booked=occupied.has(seat)||mine,isVip=hallVipLayout&&row.vip;return {seat,className:`seat ${isVip?'vip-locked':''} ${booked?'booked':''} ${mine?'my-seat':''}`,disabled:booked||isVip,aria:`المقعد ${seat}${isVip?' VIP غير متاح للحجز':''}`,content:`<span>${i+1}</span>${isVip?'<i class="fas fa-star"></i>':''}`,onclick:`window.app.openBookingProcess('${seat}')`};};
  const button=(row,side,i)=>{const state=buttonState(row,side,i);states.push(state);return `<button class="${state.className}" data-id="${state.seat}" aria-label="${state.aria}" ${state.disabled?'disabled':''} onclick="${state.onclick}">${state.content}</button>`;};
  const html=rows.map(row=>`<div class="row-container ${row.vip?'vip-row':''}"><div class="wing left">${Array.from({length:row.wing},(_,i)=>button(row,'left',row.wing-i-1)).join('')}</div><div class="aisle-marker"><small>صف</small>${row.p}</div><div class="wing right">${Array.from({length:row.wing},(_,i)=>button(row,'right',i)).join('')}</div></div>`).join('');
  const structureKey=rows.map(row=>`${row.p}:${row.wing}:${row.vip?'1':'0'}`).join('|')+'|'+states.map(state=>`${state.seat}:${state.onclick}`).join('|');
  const buttons=area.querySelectorAll('button.seat');
  const canPatch=hallStructureKey===structureKey&&buttons.length===states.length&&states.every((state,index)=>buttons[index].dataset.id===state.seat&&buttons[index].getAttribute('onclick')===state.onclick);
  if(!canPatch){htmlCache.delete(area);setHTML(area,html);hallStructureKey=structureKey;}
  else states.forEach((state,index)=>{const node=buttons[index];if(node.className!==state.className)node.className=state.className;if(node.disabled!==state.disabled)node.disabled=state.disabled;if(node.getAttribute('aria-label')!==state.aria)node.setAttribute('aria-label',state.aria);if(node.innerHTML!==state.content)node.innerHTML=state.content;});
  const toggle=$('hall-layout-toggle');if(toggle)toggle.checked=hallVipLayout;
  const knob=document.querySelector('.toggle-slider-knob');if(knob)knob.style.transform=hallVipLayout?'translateX(46px)':'translateX(0)';
}
function bookingKey(id) { return `seminar-booking-${id}`; }
function savedBooking() {
  const key=bookingKey(currentSeminar?.id);
  if(bookingMemoryCache.has(key))return bookingMemoryCache.get(key);
  let booking=null;try{booking=JSON.parse(localStorage.getItem(key));}catch{}
  bookingMemoryCache.set(key,booking);return booking;
}
function saveBookingLocally(booking){const key=bookingKey(currentSeminar?.id);bookingMemoryCache.set(key,booking);localStorage.setItem(key,JSON.stringify(booking));}
function removeSavedBooking(){const key=bookingKey(currentSeminar?.id);bookingMemoryCache.set(key,null);localStorage.removeItem(key);}
function deviceId(){let id=localStorage.getItem('seminars-device-id');if(!id){id=crypto.randomUUID();localStorage.setItem('seminars-device-id',id);}return id;}
async function uploadAttachment(file, seminarId) {
  if (!file) return null;
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g,'_'); const path = `${seminarId}/${crypto.randomUUID()}-${safe}`;
  await query(supabase.storage.from('seminar-attachments').upload(path,file));
  return { path, url: supabase.storage.from('seminar-attachments').getPublicUrl(path).data.publicUrl };
}
async function refreshSeminarsRealtime(){if(realtimeSeminarsBusy){realtimeSeminarsPending=true;return;}realtimeSeminarsBusy=true;do{realtimeSeminarsPending=false;try{await loadSeminars();}catch{}}while(realtimeSeminarsPending);realtimeSeminarsBusy=false;}
function scheduleSeminarsRealtime(){if(realtimeSeminarsFrame)return;realtimeSeminarsFrame=requestAnimationFrame(()=>{realtimeSeminarsFrame=0;refreshSeminarsRealtime();});}
async function refreshBookingsRealtime(){if(realtimeBookingsBusy){realtimeBookingsPending=true;return;}realtimeBookingsBusy=true;do{realtimeBookingsPending=false;try{await loadBookings();renderHall();}catch{}}while(realtimeBookingsPending);realtimeBookingsBusy=false;}
function scheduleBookingsRealtime(){if(realtimeFrame)return;realtimeFrame=requestAnimationFrame(()=>{realtimeFrame=0;refreshBookingsRealtime();});}
function realtimeReady(){return realtimeChannelJoined&&bookingBroadcastJoined;}
function stopHallRefresh(){if(hallRefreshTimer){clearInterval(hallRefreshTimer);hallRefreshTimer=null;}}
function hallIsActive(){return !!document.querySelector('#hall-view.active');}
function runHallSafetySync(force=false){
  if(document.hidden||!hallIsActive())return;
  const now=Date.now(),interval=realtimeReady()?15000:2500;
  if(force||now-hallLastSafetySync>=interval){hallLastSafetySync=now;scheduleBookingsRealtime();}
}
function startHallRefresh(){stopHallRefresh();hallLastSafetySync=Date.now();hallRefreshTimer=setInterval(runHallSafetySync,2500);}
function registerVisibilityListener(){
  if(visibilityListenerRegistered)return;
  visibilityListenerRegistered=true;
  const syncVisibility=()=>{
    document.body?.classList.toggle('document-hidden',document.hidden);
    if(document.hidden){stopHallRefresh();return;}
    if(hallIsActive()){startHallRefresh();runHallSafetySync(true);}
  };
  document.addEventListener('visibilitychange',syncVisibility);
  syncVisibility();
}
function applySeminarRealtime(payload){
  const row=payload.new?.id?payload.new:null,oldId=payload.old?.id;
  if(payload.eventType==='DELETE'&&oldId)seminars=seminars.filter(s=>s.id!==oldId);
  else if(row){const index=seminars.findIndex(s=>s.id===row.id);if(index<0)seminars=[...seminars,row];else seminars=seminars.map(s=>s.id===row.id?row:s);seminars.sort((a,b)=>`${a.event_date} ${a.event_time}`.localeCompare(`${b.event_date} ${b.event_time}`));}
  if(currentSeminar?.id===(row?.id||oldId)){
    if(payload.eventType==='DELETE'){currentSeminar=seminars[0]||null;hallBookings=[];}
    else{currentSeminar=row;hallVipLayout=row.use_vip_layout!==false;renderHall();}
  }
  renderSeminars();window.admin?.renderSeminarsList?.();
}

window.app = {
  async viewSeminars() { try { show('seminars-view'); await loadSeminars(); } catch(e){ ui.showToast(errText(e),'error'); } },
  async openSeminar(id) {
    currentSeminar=seminars.find(s=>s.id===id); if(!currentSeminar)return;
    setText('det-title',currentSeminar.title); setText('det-desc',currentSeminar.description); setText('det-speaker',currentSeminar.speaker);
    setText('det-date',currentSeminar.event_date); setText('det-time',currentSeminar.event_time?.slice(0,5)); setText('det-loc',currentSeminar.location);
    const box=$('det-attachments'), link=$('det-link');
    if(box) box.style.display=currentSeminar.attachment_url?'block':'none'; if(link){link.href=currentSeminar.attachment_url||'#'; link.rel='noopener noreferrer';}
    show('details-view');
  },
  goBackToList(){backOrExit();}, goBackToDetails(){backOrExit();}, goHome(){viewHistory=[];navigatingBack=true;show('landing-section');navigatingBack=false;},
  handleBack(){backOrExit();},
  async enterHall(){try{hallVipLayout=currentSeminar?.use_vip_layout!==false;show('hall-view');renderHall();await loadBookings();renderHall();startHallRefresh();}catch(e){ui.showToast(errText(e),'error');}},
  openBookingProcess(seat){if(savedBooking()){setText('seat-limit-current',`مقعدك الحالي: ${savedBooking().seat}`);ui.openModal('seat-limit-modal');return;}const row=seatRows().find(r=>r.p===String(seat).charAt(0));if(hallVipLayout&&row?.vip)return ui.showToast('مقاعد VIP غير متاحة','warning');selectedSeat=seat;setText('bk-seat-display',seat);if($('bk-seat'))$('bk-seat').value=seat;ui.openModal('booking-modal');},
  async confirmBooking(){
    try{
      if(savedBooking()){ui.closeModal('booking-modal');setText('seat-limit-current',`مقعدك الحالي: ${savedBooking().seat}`);ui.openModal('seat-limit-modal');return;}
      const requestedSeat=selectedSeat||value('bk-seat'), requestedRow=seatRows().find(r=>r.p===String(requestedSeat).charAt(0).toUpperCase());
      if(currentSeminar?.use_vip_layout!==false&&requestedRow?.vip)throw new Error('مقاعد VIP مخصصة وغير متاحة للحجز');
      const email=localStorage.getItem('seminars-user-email')||`${deviceId()}@device.local`;
      const result=await call('book_seat',{p_seminar_id:currentSeminar.id,p_seat:requestedSeat,p_student_name:value('bk-name'),p_student_id:value('bk-id'),p_department:value('bk-dept'),p_study_level:value('bk-level'),p_owner_email:email,p_device_id:deviceId()});
    saveBookingLocally({...result,email,name:value('bk-name'),student_id:value('bk-id'),department:value('bk-dept'),study_level:value('bk-level'),seminar_title:currentSeminar.title,location:currentSeminar.location,event_date:currentSeminar.event_date,event_time:currentSeminar.event_time});
      ui.closeModal('booking-modal');ui.showToast('تم تثبيت الحجز في قاعدة البيانات','success');await this.showTicket(result);await this.enterHall();
    }catch(e){ui.showToast(errText(e),'error');}
  },
  async showTicket(result=savedBooking()){
    if(!result)return; const node=$('ticket-content');
    const {default:QRCode}=await import('qrcode');
    const data={...(savedBooking()||{}),...result};
    node.innerHTML=`<div id="ticket-visual-node" class="ticket-full"><div class="ticket-full-head"><span><i class="fas fa-university"></i> نظام الندوات الجامعية</span><b>تذكرة حضور</b></div><div class="ticket-full-body"><div class="ticket-person"><h3>${esc(data.name||value('bk-name'))}</h3><p>${esc(currentSeminar?.title||data.seminar_title)}</p><div class="ticket-details-grid"><div><small>المقعد</small><strong>${esc(data.seat)}</strong></div><div><small>الرقم الجامعي</small><strong>${esc(data.student_id||value('bk-id'))}</strong></div><div><small>القسم</small><strong>${esc(data.department||value('bk-dept'))}</strong></div><div><small>المرحلة</small><strong>${esc(data.study_level||value('bk-level'))}</strong></div><div><small>المكان</small><strong>${esc(currentSeminar?.location||data.location)}</strong></div><div><small>الموعد</small><strong>${esc(currentSeminar?.event_date||data.event_date)} ${esc((currentSeminar?.event_time||data.event_time||'').slice(0,5))}</strong></div></div></div><div class="ticket-qr-box"><canvas id="ticket-qr"></canvas><small>امسح الرمز عند الدخول</small></div></div><div class="ticket-code">رقم الحجز: ${esc(data.booking_id)}</div></div>`;
    await QRCode.toCanvas($('ticket-qr'),result.qr_payload,{width:220,margin:1});ui.openModal('ticket-modal');
  },
  openCancelModal(){const b=savedBooking();if(!b){pendingCancel=null;ui.showToast('ليس لديك حجز','info');return;}pendingCancel=b;setText('cancel-seat-number',`المقعد: ${b.seat}`);setText('cancel-seminar-title',currentSeminar.title);const recovery=$('cancel-recovery-fields');if(recovery)recovery.style.display='none';ui.openModal('cancel-booking-modal');},
  async confirmCancelBooking(){try{await call('cancel_booking',{p_booking_id:pendingCancel.booking_id,p_token:pendingCancel.cancellation_token});removeSavedBooking();ui.closeModal('cancel-booking-modal');ui.showToast('أُلغي الحجز','success');await this.enterHall();}catch(e){ui.showToast(errText(e),'error');}},
  openEditModal(){const b=savedBooking();if(!b)return ui.showToast('لا يوجد حجز محفوظ','error');$('edit-seat').value=b.seat;setText('edit-seat-display',b.seat);$('edit-name').value=b.name||'';$('edit-id').value=b.student_id||'';$('edit-id').readOnly=true;$('edit-dept').value=b.department||$('edit-dept').value;$('edit-level').value=b.study_level||$('edit-level').value;ui.openModal('edit-booking-modal');},
  async saveEdit(){try{const b=savedBooking();if(!b)throw new Error('لا يوجد حجز محفوظ');const updated=await call('update_own_booking',{p_booking_id:b.booking_id,p_token:b.cancellation_token,p_student_name:value('edit-name'),p_department:value('edit-dept'),p_study_level:value('edit-level')});const next={...b,name:value('edit-name'),department:value('edit-dept'),study_level:value('edit-level')};saveBookingLocally(next);ui.closeModal('edit-booking-modal');ui.showToast('حُفظت التعديلات','success');}catch(e){ui.showToast(errText(e),'error');}},
  async openWaitlistProcess(){selectedSeat='';ui.openModal('booking-modal');ui.showToast('املأ البيانات ثم استخدم الانضمام لقائمة الانتظار','info');},
  async confirmWaitlist(){try{const email=localStorage.getItem('seminars-user-email')||`${deviceId()}@device.local`;await call('join_waitlist',{p_seminar_id:currentSeminar.id,p_student_name:value('bk-name'),p_student_id:value('bk-id'),p_department:value('bk-dept'),p_study_level:value('bk-level'),p_owner_email:email});ui.closeModal('booking-modal');ui.showToast('تمت إضافتك إلى قائمة الانتظار','success');}catch(e){ui.showToast(errText(e),'error');}},
  async showWaitlistInfo(){try{const s=await call('public_seminar_stats',{p_seminar_id:currentSeminar.id});setText('waitlist-seats-stat',totalSeats(currentSeminar)-Number(s.booked));setText('waitlist-total-stat',totalSeats(currentSeminar));setText('waitlist-count-stat',s.waitlist);setText('waitlist-seminar-name',currentSeminar.title);ui.openModal('waitlist-modal');}catch(e){ui.showToast(errText(e),'error');}},
  async toggleHallLayout(){
    if(!session||!['admin','super_admin'].includes(profile?.role)){hallVipLayout=currentSeminar?.use_vip_layout!==false;renderHall();return ui.showToast(hallVipLayout?'مقاعد VIP مخصصة':'مقاعد VIP متاحة','info');}
    const previous=hallVipLayout,next=!previous;hallVipLayout=next;renderHall();
    try{const saved=await query(supabase.from('seminars').update({use_vip_layout:next}).eq('id',currentSeminar.id).select().single());currentSeminar=saved;seminars=seminars.map(s=>s.id===saved.id?saved:s);ui.showToast(next?'تم تفعيل مقاعد VIP':'أصبحت مقاعد VIP متاحة للجميع','success');}
    catch(e){hallVipLayout=previous;renderHall();ui.showToast(errText(e),'error');}
  },
  confirmLogout(){window.auth.confirmLogout();},
  async saveTicketToPhone(){try{const [{Filesystem,Directory}]=await Promise.all([import('@capacitor/filesystem'),loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js','html2canvas')]);const canvas=await window.html2canvas($('ticket-visual-node')||$('ticket-content'),{scale:2,backgroundColor:'#ffffff'});const base64=canvas.toDataURL('image/png').split(',')[1],name=`seminar-ticket-${Date.now()}.png`;await Filesystem.writeFile({path:name,data:base64,directory:Directory.Documents,recursive:true});ui.showToast('حُفظت في الملفات','success');}catch(e){ui.showToast(errText(e)||'تعذر حفظ التذكرة','error');}}
};

window.auth = {
  target:'admin',setAuthTarget(t){this.target=t;},toggleAdminModal(){if(session&&['admin','super_admin'].includes(profile?.role)){window.admin.initDashboard();return;}ui.openModal('admin-login-modal');restoreCredentials('admin','admin-input','admin-pass','admin-remember');},openScannerLogin(){ui.openModal('scanner-login-modal');restoreCredentials('scanner','scanner-username','scanner-password','scanner-remember');},
  async signIn(identifier,password){requireCloud();let cleanEmail=String(identifier||'').trim().toLowerCase();if(!cleanEmail||!password)throw new Error('أدخل الاسم وكلمة المرور');if(!cleanEmail.includes('@'))cleanEmail=await call('resolve_staff_login',{p_identifier:cleanEmail});const {data,error}=await supabase.auth.signInWithPassword({email:cleanEmail,password});if(error)throw new Error('بيانات الدخول غير صحيحة');session=data.session;await refreshProfile();if(!profile)throw new Error('تعذر تحميل الحساب');},
  async login(){const identifier=value('admin-input'),password=value('admin-pass');try{await this.signIn(identifier,password);if(!['admin','super_admin'].includes(profile?.role))throw new Error('الحساب لا يملك صلاحية الإدارة');await syncSavedCredentials('admin',identifier,password,!!$('admin-remember')?.checked);localStorage.setItem(staffRoleKey,profile.role);ui.closeModal('admin-login-modal');show('admin-view');await window.admin.initDashboard();ui.showToast('تم تسجيل الدخول بنجاح','success');}catch(e){await supabase?.auth.signOut();session=null;profile=null;localStorage.removeItem(staffRoleKey);ui.showToast(errText(e),'error');}},
  async loginAsScanner(){const identifier=value('scanner-username'),password=value('scanner-password');try{await this.signIn(identifier,password);if(!['scanner','admin','super_admin'].includes(profile?.role))throw new Error('غير مصرح');await syncSavedCredentials('scanner',identifier,password,!!$('scanner-remember')?.checked);localStorage.setItem(staffRoleKey,profile.role);ui.closeModal('scanner-login-modal');await window.admin.openScanner();}catch(e){ui.showToast(errText(e),'error');}},
  logout(){ui.openModal('logout-confirm-modal');},
  async confirmLogout(){ui.closeModal('logout-confirm-modal');ui.showToast('سيبقى حسابك محفوظًا','info');setTimeout(()=>CapacitorApp.exitApp(),250);},
  verifyGatePass(){ui.closeModal('security-check-modal');ui.openModal('admin-login-modal');restoreCredentials('admin','admin-input','admin-pass','admin-remember');},
  openAddAdminFromDash(){if(!['admin','super_admin'].includes(profile?.role))return ui.showToast('غير مصرح','error');ui.openModal('add-admin-modal');},
  openAddScanner(){if(!['admin','super_admin'].includes(profile?.role))return ui.showToast('غير مصرح','error');ui.openModal('add-scanner-modal');},
  async manage(body){const {data,error}=await supabase.functions.invoke('manage-user',{body});if(error){let details='تعذر تنفيذ العملية';try{const payload=await error.context?.json();details=payload?.error||details;}catch{}throw new Error(details);}if(data?.error)throw new Error(data.error);return data;},
  async saveNewAdmin(){try{const full_name=value('new-admin-fullname'),password=value('new-admin-pass');if(!full_name||password.length<6)throw new Error('أدخل الاسم وكلمة مرور من 6 أحرف');const result=await this.manage({action:'create',email:`${crypto.randomUUID()}@seminars.local`,password,full_name,role:'admin'});adminsCache=(adminsCache||[]).filter(p=>p.id!==result.user.id);adminsCache.push({id:result.user.id,email:result.user.email,full_name,role:'admin',created_at:new Date().toISOString()});window.admin.renderAdminManagementList(false);$('new-admin-fullname').value='';$('new-admin-pass').value='';ui.closeModal('add-admin-modal');ui.showToast('أُضيف المشرف','success');}catch(e){ui.showToast(errText(e),'error');}},
  async saveNewScanner(){try{const full_name=value('new-scanner-fullname'),password=value('new-scanner-password');if(!full_name||password.length<6)throw new Error('أدخل الاسم وكلمة مرور من 6 أحرف');const result=await this.manage({action:'create',email:`${crypto.randomUUID()}@seminars.local`,password,full_name,role:'scanner'});scannersCache=(scannersCache||[]).filter(p=>p.id!==result.user.id);scannersCache.push({id:result.user.id,email:result.user.email,full_name,role:'scanner',created_at:new Date().toISOString()});window.admin.renderScannersList(false);ui.closeModal('add-scanner-modal');ui.showToast('أُضيف الماسح','success');}catch(e){ui.showToast(errText(e),'error');}},
  openEditScanner(id,encodedName){const name=decodeURIComponent(encodedName);$('edit-scanner-original').value=id;$('edit-scanner-username').value=name;$('edit-scanner-fullname').value=name;$('edit-scanner-pass').value='';ui.openModal('edit-scanner-modal');},
  async saveEditScanner(){try{const id=value('edit-scanner-original'),full_name=value('edit-scanner-fullname')||value('edit-scanner-username'),password=value('edit-scanner-pass');if(!full_name)throw new Error('أدخل الاسم الكامل');if(password&&password.length<6)throw new Error('كلمة المرور قصيرة');await this.manage({action:'update',user_id:id,full_name,role:'scanner',password:password||undefined});if(scannersCache)scannersCache=scannersCache.map(p=>p.id===id?{...p,full_name}:p);window.admin.renderScannersList(false);ui.closeModal('edit-scanner-modal');ui.showToast('حُفظت التعديلات','success');}catch(e){ui.showToast(errText(e),'error');}},
  async deleteScanner(id,encodedName){const name=decodeURIComponent(encodedName);if(!confirm(`حذف حساب ${name}؟`))return;try{await this.manage({action:'delete',user_id:id});if(scannersCache)scannersCache=scannersCache.filter(p=>p.id!==id);window.admin.renderScannersList(false);ui.showToast('حُذف الماسح','success');}catch(e){ui.showToast(errText(e),'error');}},confirmDeleteScanner(){}
};

async function refreshProfile(){
  if(!supabase)return; const {data:{session:s}}=await supabase.auth.getSession();session=s;
  profile=session?await query(supabase.from('profiles').select('*').eq('id',session.user.id).single()):null;
  if(profile?.role)localStorage.setItem(staffRoleKey,profile.role);else if(!session)localStorage.removeItem(staffRoleKey);
}
async function staffBookings(id=currentSeminar?.id){return query(supabase.from('bookings').select('*').eq('seminar_id',id).eq('status','confirmed').order('created_at'));}
function renderAdminTable(){const body=$('admin-tbody');if(!body)return;setHTML(body,hallBookings.map(b=>`<tr><td><strong>${esc(b.seat)}</strong></td><td>${esc(b.student_name)}</td><td>${esc(b.student_id)}</td><td>${esc(b.department)}</td><td><span class="badge-seminar">${esc(currentSeminar?.title)}</span></td><td>${b.attended_at?'حاضر':'لم يحضر'}</td></tr>`).join(''));}
function renderCharts(){
  const occupied=hallBookings.length,total=totalSeats(currentSeminar); Object.values(charts).forEach(c=>c?.destroy()); charts={};
  if($('occupancyChart'))charts.o=new Chart($('occupancyChart'),{type:'doughnut',data:{labels:['محجوز','متاح'],datasets:[{data:[occupied,Math.max(0,total-occupied)],backgroundColor:['#4361ee','#e5e7eb']}]}});
  const deps={};hallBookings.forEach(b=>deps[b.department]=(deps[b.department]||0)+1);
  if($('deptChart'))charts.d=new Chart($('deptChart'),{type:'bar',data:{labels:Object.keys(deps),datasets:[{label:'الحجوزات',data:Object.values(deps),backgroundColor:'#4cc9f0'}]}});
}

function toAsciiDigits(text){
  return String(text??'').replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632)).replace(/[۰-۹]/g,d=>String(d.charCodeAt(0)-1776));
}
function normalizeArNameKey(text){
  return toAsciiDigits(text).replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\uFEFF]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/ؤ/g,'و').replace(/ئ/g,'ي').replace(/\s+/g,' ').replace(/عبد\s+ال/g,'عبدال').trim().toLowerCase();
}
function studentRowsToRecords(rows){
  const clean=rows.map(row=>(Array.isArray(row)?row:[row]).map(cell=>String(cell??'').replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g,'').trim())).filter(row=>row.some(Boolean));
  const headerIndex=clean.findIndex(row=>row.some(cell=>/الاسم|اسم الطالب|name/i.test(cell))&&row.some(cell=>/الرقم|الجامعي|student.?id|^id$/i.test(cell)));
  let nameColumn=-1,idColumn=-1,seqColumn=-1,start=0;
  if(headerIndex>=0){
    const header=clean[headerIndex];
    nameColumn=header.findIndex(cell=>/الاسم|اسم الطالب|name/i.test(cell));
    idColumn=header.findIndex(cell=>/الرقم|الجامعي|student.?id|^id$/i.test(cell));
    seqColumn=header.findIndex(cell=>/^#$|^ت$|^ت\.?$|^التسلسل$|^no\.?$|^num$/i.test(cell));
    start=headerIndex+1;
  }
  const records=[];
  for(const row of clean.slice(start)){
    let full_name=nameColumn>=0?(row[nameColumn]||''):'';
    let student_id=idColumn>=0?(row[idColumn]||''):'';
    if(!full_name||!student_id){
      const cells=row.map((c,idx)=>({c:toAsciiDigits(c),raw:c,idx})).filter(x=>x.c&&x.idx!==seqColumn);
      if(!student_id){
        const candidate=cells.filter(x=>/^[\p{L}\d_-]{2,40}$/u.test(x.c)&&/\d/.test(x.c)).sort((a,b)=>b.c.length-a.c.length)[0];
        student_id=candidate?.c||'';
      }
      if(!full_name){
        const nameCand=cells.find(x=>x.c!==student_id&&/[\p{L}]/u.test(x.raw)&&x.raw.length>=2);
        full_name=nameCand?.raw||'';
      }
    }
    full_name=String(full_name||'').replace(/\s+/g,' ').trim();
    student_id=toAsciiDigits(student_id||'').replace(/\s+/g,'').trim();
    if(full_name&&student_id&&!/الاسم|name/i.test(full_name)&&!/الرقم|الجامعي|student.?id/i.test(student_id)){
      records.push({full_name,student_id});
    }
  }
  return [...new Map(records.map(record=>[`${record.student_id.toLowerCase()}::${normalizeArNameKey(record.full_name)}`,record])).values()];
}
async function parseStudentsFile(file){
  const extension=file.name.split('.').pop()?.toLowerCase();
  if(['xlsx','xls','csv','tsv'].includes(extension)){
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js','XLSX');
    const workbook=window.XLSX.read(await file.arrayBuffer(),{type:'array'}),rows=[];
    workbook.SheetNames.forEach(name=>rows.push(...window.XLSX.utils.sheet_to_json(workbook.Sheets[name],{header:1,raw:false,defval:''})));
    return studentRowsToRecords(rows);
  }
  if(extension==='docx'){
    await loadScript('https://unpkg.com/mammoth@1.9.1/mammoth.browser.min.js','mammoth');
    const result=await window.mammoth.convertToHtml({arrayBuffer:await file.arrayBuffer()}),doc=new DOMParser().parseFromString(result.value,'text/html');
    const tableRows=[...doc.querySelectorAll('tr')].map(row=>[...row.querySelectorAll('th,td')].map(cell=>cell.textContent));
    const paragraphRows=[...doc.querySelectorAll('p')].map(node=>node.textContent.split(/\t|,|;|\||\s{2,}/));
    return studentRowsToRecords(tableRows.length?tableRows:paragraphRows);
  }
  if(extension==='json'){
    const data=JSON.parse(await file.text()),rows=(Array.isArray(data)?data:[]).map(item=>[item.full_name||item.name||item['الاسم'],item.student_id||item.id||item['الرقم الجامعي']]);
    return studentRowsToRecords(rows);
  }
  const text=await file.text();
  return studentRowsToRecords(text.split(/\r?\n/).map(line=>line.split(/\t|,|;|\||\s{2,}/)));
}

window.admin = {
  async initDashboard(){if(dashboardInitPromise)return dashboardInitPromise;dashboardInitPromise=(async()=>{try{await Promise.all([loadSeminars(),this.renderAdminManagementList()]);currentSeminar=seminars[0]||null;if(currentSeminar)hallBookings=await staffBookings();else hallBookings=[];show('admin-view');this.renderSeminarsList();renderAdminTable();renderCharts();}catch(e){ui.showToast(errText(e),'error');}})();try{return await dashboardInitPromise;}finally{dashboardInitPromise=null;}},
  async loadSavedStudentsInfo(){
    try{
      const [{count},{data:logs}]=await Promise.all([
        supabase.from('allowed_students').select('id',{count:'exact',head:true}),
        supabase.from('audit_log').select('action,metadata,created_at').eq('entity_type','allowed_students').order('created_at',{ascending:false}).limit(1)
      ]);
      const localMeta=(()=>{try{return JSON.parse(localStorage.getItem('seminars-students-file-meta')||'null');}catch{return null;}})();
      if(!count){
        localStorage.removeItem('seminars-students-file-meta');
        return null;
      }
      const lastLog=logs?.[0];
      const fileName=(lastLog?.action==='import_students'&&lastLog?.metadata?.file_name)||localMeta?.file_name||'قائمة الطلاب المعتمدة';
      const info={file_name:fileName,count};
      localStorage.setItem('seminars-students-file-meta',JSON.stringify(info));
      return info;
    }catch{
      try{return JSON.parse(localStorage.getItem('seminars-students-file-meta')||'null');}catch{return null;}
    }
  },
  renderStudentsFileStatus(savedInfo=null){
    const emptyEl=$('students-file-name'),cardEl=$('students-file-card'),titleEl=$('students-file-title'),metaEl=$('students-file-meta');
    if(!cardEl||!emptyEl)return;
    if(selectedStudentsFile){
      emptyEl.style.display='none';
      cardEl.style.display='flex';
      if(titleEl)titleEl.textContent=selectedStudentsFile.name;
      if(metaEl){metaEl.textContent='ملف محدد — اضغط "حفظ القائمة" لرفعه';metaEl.style.color='#2563eb';}
      return;
    }
    if(savedInfo&&savedInfo.count>0){
      emptyEl.style.display='none';
      cardEl.style.display='flex';
      if(titleEl)titleEl.textContent=savedInfo.file_name||'قائمة الطلاب المعتمدة';
      if(metaEl){metaEl.textContent=`مرفوع ومحفوظ بنجاح (${savedInfo.count} طالب)`;metaEl.style.color='#10b981';}
      return;
    }
    cardEl.style.display='none';
    emptyEl.style.display='block';
    emptyEl.textContent='لم يُحدد ملف';
  },
  async openStudentsImport(){
    selectedStudentsFile=null;
    if($('students-file'))$('students-file').value='';
    const result=$('students-import-result');if(result)result.style.display='none';
    this.renderStudentsFileStatus(null);
    ui.openModal('students-import-modal');
    const savedInfo=await this.loadSavedStudentsInfo();
    if(!selectedStudentsFile)this.renderStudentsFileStatus(savedInfo);
  },
  selectStudentsFile(file){
    selectedStudentsFile=file||null;
    if(selectedStudentsFile)this.renderStudentsFileStatus(null);
    else this.loadSavedStudentsInfo().then(info=>this.renderStudentsFileStatus(info));
  },
  async removeStudentsFile(){
    if(selectedStudentsFile){
      selectedStudentsFile=null;
      if($('students-file'))$('students-file').value='';
      const savedInfo=await this.loadSavedStudentsInfo();
      this.renderStudentsFileStatus(savedInfo);
      return;
    }
    if(!confirm('هل تريد إزالة ملف الطلاب المرفوع من النظام؟'))return;
    const btn=$('students-remove-button');
    try{
      if(btn){btn.disabled=true;btn.innerHTML='<i class="fas fa-spinner fa-spin"></i> جاري الإزالة';}
      let cleared=false;
      try{
        await call('clear_allowed_students');
        cleared=true;
      }catch(rpcErr){
        const {error}=await supabase.from('allowed_students').delete().not('id','is',null);
        if(error)throw rpcErr;
        cleared=true;
      }
      if(cleared){
        localStorage.removeItem('seminars-students-file-meta');
        if($('students-file'))$('students-file').value='';
        const result=$('students-import-result');if(result)result.style.display='none';
        this.renderStudentsFileStatus(null);
        ui.showToast('تمت إزالة ملف الطلاب بنجاح','success');
      }
    }catch(e){ui.showToast(errText(e),'error');}
    finally{if(btn){btn.disabled=false;btn.innerHTML='<i class="fas fa-trash-alt"></i> إزالة';}}
  },
  async importStudentsFile(){const button=$('students-import-button');try{if(!selectedStudentsFile)throw new Error('اختر ملف الطلاب أولًا');const fileName=selectedStudentsFile.name;button.disabled=true;button.innerHTML='<i class="fas fa-spinner fa-spin"></i> جاري قراءة الملف';const students=await parseStudentsFile(selectedStudentsFile);if(!students.length)throw new Error('لم أجد أسماء وأرقامًا جامعية صالحة في الملف');button.innerHTML='<i class="fas fa-spinner fa-spin"></i> جاري حفظ القائمة';let imported;try{imported=await call('import_allowed_students',{p_students:students,p_file_name:fileName});}catch{imported=await call('import_allowed_students',{p_students:students});}const savedInfo={file_name:fileName,count:imported};localStorage.setItem('seminars-students-file-meta',JSON.stringify(savedInfo));const result=$('students-import-result');if(result){result.textContent=`تم حفظ ${imported} طالب بنجاح`;result.style.display='block';}ui.showToast(`تم حفظ ${imported} طالب`,'success');selectedStudentsFile=null;if($('students-file'))$('students-file').value='';this.renderStudentsFileStatus(savedInfo);}catch(e){ui.showToast(errText(e),'error');}finally{button.disabled=false;button.innerHTML='<i class="fas fa-save"></i> حفظ القائمة';}},
  renderSeminarsList(){const c=$('admin-seminars-list');if(!c)return;setHTML(c,seminars.map(s=>`<div class="admin-seminar-item ${s.id===currentSeminar?.id?'active':''}"><div class="seminar-row-main" onclick="window.admin.selectSeminarForDisplay('${s.id}')"><strong>${esc(s.title)}</strong><div>${esc(s.event_date)}</div></div><div class="seminar-row-actions"><button class="edit-btn-pro" onclick="window.admin.openEditSeminar('${s.id}')"><i class="fas fa-pen"></i><span>تعديل</span></button><button class="delete-btn-pro" onclick="window.admin.deleteSeminar('${s.id}')"><i class="fas fa-trash"></i><span>حذف</span></button></div></div>`).join(''));},
  async selectSeminarForDisplay(id){currentSeminar=seminars.find(s=>s.id===id);hallBookings=await staffBookings(id);this.renderSeminarsList();renderAdminTable();renderCharts();},
  setNewSeminarVip(enabled){const input=$('new-use-vip'),button=$('seminar-vip-choice');if(input)input.checked=!!enabled;button?.classList.toggle('active',!!enabled);setText('seminar-vip-choice-text',enabled?'مقاعد VIP':'بدون VIP');},
  toggleNewSeminarVip(){this.setNewSeminarVip(!$('new-use-vip')?.checked);},
  openAddSeminar(){selectedAttachmentFile=null;['edit-seminar-id','new-title','new-date','new-time','new-loc','new-speaker','new-desc','new-link','new-file'].forEach(id=>{if($(id))$(id).value='';});this.setNewSeminarVip(false);setText('selected-file-name','لم يُحدد ملف');ui.openModal('add-seminar-modal');},
  openEditSeminar(id){const s=seminars.find(x=>x.id===id);if(!s)return;selectedAttachmentFile=null;$('edit-seminar-id').value=s.id;$('new-title').value=s.title;$('new-date').value=s.event_date;$('new-time').value=s.event_time?.slice(0,5);$('new-loc').value=s.location;$('new-speaker').value=s.speaker;$('new-desc').value=s.description;$('new-link').value=s.attachment_url||'';this.setNewSeminarVip(s.use_vip_layout!==false);setText('selected-file-name',s.attachment_url?'يوجد مرفق محفوظ':'لم يُحدد ملف');ui.openModal('add-seminar-modal');},
  async saveSeminar(){try{const titleVal=value('new-title').trim(),dateVal=value('new-date'),timeVal=value('new-time');if(!titleVal)throw new Error('يرجى إدخال عنوان الندوة');if(!dateVal||!timeVal)throw new Error('يرجى تحديد تاريخ ووقت الندوة');let id=value('edit-seminar-id'),saved,isNew=!id;let row={title:titleVal,event_date:dateVal,event_time:timeVal,location:value('new-loc')||'قاعة الندوات',speaker:value('new-speaker')||'',description:value('new-desc')||'',attachment_url:value('new-link')||null,use_vip_layout:!!$('new-use-vip')?.checked,created_by:session?.user?.id||null};if(id){delete row.created_by;if(selectedAttachmentFile)row.attachment_url=(await uploadAttachment(selectedAttachmentFile,id)).url;saved=await query(supabase.from('seminars').update(row).eq('id',id).select().single());seminars=seminars.map(s=>s.id===id?saved:s);if(currentSeminar?.id===id){currentSeminar=saved;hallVipLayout=saved.use_vip_layout!==false;}}else{saved=await query(supabase.from('seminars').insert(row).select().single());id=saved.id;if(selectedAttachmentFile){const uploaded=await uploadAttachment(selectedAttachmentFile,id);saved=await query(supabase.from('seminars').update({attachment_url:uploaded.url}).eq('id',id).select().single());}seminars=[...seminars,saved].sort((a,b)=>`${a.event_date} ${a.event_time}`.localeCompare(`${b.event_date} ${b.event_time}`));if(!currentSeminar){currentSeminar=saved;hallBookings=[];}}selectedAttachmentFile=null;renderSeminars();this.renderSeminarsList();renderAdminTable();ui.closeModal('add-seminar-modal');ui.showToast('حُفظت الندوة','success');if(isNew)supabase.functions.invoke('send-seminar-notification',{body:{seminar_id:id}}).catch(e=>console.warn('push send',e));}catch(e){ui.showToast(errText(e),'error');}},
  async deleteSeminar(id){if(!confirm('حذف الندوة وكل بياناتها؟'))return;try{await query(supabase.from('seminars').delete().eq('id',id));const wasCurrent=currentSeminar?.id===id;seminars=seminars.filter(s=>s.id!==id);if(wasCurrent){currentSeminar=seminars[0]||null;hallBookings=currentSeminar?await staffBookings(currentSeminar.id):[];}renderSeminars();this.renderSeminarsList();renderAdminTable();ui.showToast('تم الحذف','success');}catch(e){ui.showToast(errText(e),'error');}},
  openResetSystem(){if(profile?.role!=='super_admin')return ui.showToast('التصفير متاح للمشرف الرئيسي فقط','error');$('reset-confirm-text').value='';ui.openModal('reset-system-modal');},
  async confirmResetSystem(){if(value('reset-confirm-text')!=='تصفير')return ui.showToast('اكتب كلمة تصفير أولًا','warning');const button=$('reset-system-button');try{button.disabled=true;button.innerHTML='<i class="fas fa-spinner fa-spin"></i> جاري التصفير';await window.auth.manage({action:'reset_system'});seminars=[];currentSeminar=null;hallBookings=[];localStorage.removeItem('seminars-current-booking');ui.closeModal('reset-system-modal');await this.initDashboard();ui.showToast('تم تصفير النظام','success');}catch(e){ui.showToast(errText(e),'error');}finally{button.disabled=false;button.innerHTML='<i class="fas fa-trash"></i> حذف الكل';}},
  showDeleteConfirm(){},confirmDeleteSeminar(){},deleteBooking(){ui.showToast('إلغاء الحجز يتم بتوكن المالك أو من SQL وفق سياسة المؤسسة','info');},confirmDeleteBooking(){},
  async openScanner(){try{ui.openModal('scanner-modal');setText('scan-result','جاري تشغيل الكاميرا…');await loadScript('https://unpkg.com/html5-qrcode','Html5Qrcode');if(scanner)await scanner.clear().catch(()=>{});scanner=new window.Html5Qrcode('reader');await scanner.start({facingMode:'environment'},{fps:8,qrbox:250},async text=>{try{await scanner.pause();const result=await call('check_in',{p_qr_payload:text});setText('scan-result',`تم تسجيل حضور ${result.student_name} - ${result.seat}`);ui.showToast('تم تسجيل الحضور','success');clearTimeout(scannerResumeTimer);scannerResumeTimer=setTimeout(()=>scanner?.resume(),1600);}catch(e){ui.showToast(errText(e),'error');clearTimeout(scannerResumeTimer);scannerResumeTimer=setTimeout(()=>scanner?.resume(),1600);}},()=>{});setText('scan-result','وجّه الكاميرا نحو رمز QR');}catch(e){ui.closeModal('scanner-modal');ui.showToast(errText(e),'error');}},
  async closeScanner(){clearTimeout(scannerResumeTimer);scannerResumeTimer=0;if(scanner)await scanner.stop().catch(()=>{});scanner=null;ui.closeModal('scanner-modal');},
  async openAttendanceReport(){try{ui.openModal('attendance-modal');const html=seminars.map(s=>`<button class="att-nav-item" data-seminar-id="${s.id}" onclick="window.admin.loadAttendanceForSeminar('${s.id}')"><span class="att-nav-title">${esc(s.title)}</span><span class="att-nav-date"><i class="fas fa-calendar-day"></i> ${esc(s.event_date)}</span></button>`).join('')||'<div class="empty-state"><p>لا توجد ندوات</p></div>';setHTML($('att-seminars-menu'),html);if(seminars[0])await this.loadAttendanceForSeminar(seminars[0].id);}catch(e){ui.showToast(errText(e),'error');}},
  toggleAttendanceSeminars(){ $('att-seminars-popover')?.classList.toggle('open'); },
  closeAttendanceSeminars(){ $('att-seminars-popover')?.classList.remove('open'); },
  async loadAttendanceForSeminar(id){const seminar=seminars.find(s=>s.id===id);setText('att-current-seminar',seminar?.title||'');document.querySelectorAll('.att-nav-item').forEach(n=>n.classList.toggle('active',n.dataset.seminarId===id));this.closeAttendanceSeminars();const list=await staffBookings(id),yes=list.filter(x=>x.attended_at),no=list.filter(x=>!x.attended_at);setText('stat-total',list.length);setText('stat-attended',yes.length);setText('stat-absent',no.length);setHTML($('list-attended'),yes.map(x=>`<div class="student-card">${esc(x.student_name)} - ${esc(x.seat)}</div>`).join(''));setHTML($('list-absent'),no.map(x=>`<div class="student-card">${esc(x.student_name)} - ${esc(x.seat)}</div>`).join(''));},
  async exportExcel(){try{await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js','XLSX');const rows=hallBookings.map(b=>({المقعد:b.seat,الاسم:b.student_name,'الرقم الجامعي':b.student_id,القسم:b.department,المرحلة:b.study_level,الحضور:b.attended_at?'نعم':'لا'}));const ws=window.XLSX.utils.json_to_sheet(rows),wb=window.XLSX.utils.book_new();window.XLSX.utils.book_append_sheet(wb,ws,'الحجوزات');window.XLSX.writeFile(wb,`seminar-${currentSeminar?.title||'report'}.xlsx`);}catch(e){ui.showToast(errText(e),'error');}},
  filterTable(){const term=value('admin-search').toLowerCase();$('admin-tbody')?.querySelectorAll('tr').forEach(r=>{const next=r.textContent.toLowerCase().includes(term)?'':'none';if(r.style.display!==next)r.style.display=next;});},
  async openAdminsManagement(){ui.openModal('admins-management-modal');await this.renderAdminManagementList();},
  async renderAdminManagementList(reload=true){if(reload||!adminsCache)adminsCache=await query(supabase.from('profiles').select('*').in('role',['super_admin','admin']).order('created_at'));const html=adminsCache.map(p=>{const name=p.full_name||'المشرف الرئيسي',encoded=encodeURIComponent(name),canDelete=p.role!=='super_admin'&&p.id!==session?.user?.id;return `<div class="admin-item-pro"><div class="scanner-info"><div class="scanner-avatar" style="background:linear-gradient(135deg,#4361ee,#7209b7)"><i class="fas fa-user-shield"></i></div><div><strong>${esc(name)}</strong><small style="display:block;color:#888;margin-top:3px">${p.role==='super_admin'?'مشرف رئيسي':'مشرف'}</small></div></div><div class="scanner-actions"><button class="edit-btn-pro" aria-label="تعديل" onclick="window.admin.openEditAdmin('${p.id}','${encoded}','${p.role}')"><i class="fas fa-pen"></i></button><button class="delete-btn-pro" aria-label="حذف" ${canDelete?'': 'disabled style="opacity:.35;cursor:not-allowed"'} onclick="window.admin.deleteAdmin('${p.id}','${encoded}')"><i class="fas fa-trash"></i></button></div></div>`}).join('')||'<p style="text-align:center;color:#888">لا يوجد مشرفون</p>';setHTML($('admins-management-list'),html);setHTML($('admins-list-container'),html);},
  async openScannersManagement(){ui.openModal('scanners-modal');await this.renderScannersList();},
  async renderScannersList(reload=true){if(reload||!scannersCache)scannersCache=await query(supabase.from('profiles').select('*').eq('role','scanner'));setHTML($('scanners-list'),scannersCache.map(p=>{const name=p.full_name||'ماسح تذاكر',encoded=encodeURIComponent(name);return `<div class="scanner-item"><div class="scanner-info"><div class="scanner-avatar"><i class="fas fa-qrcode"></i></div><div><div class="scanner-name">${esc(name)}</div><div class="scanner-date">حساب ماسح تذاكر</div></div></div><div class="scanner-actions"><button class="edit-btn-pro" onclick="window.auth.openEditScanner('${p.id}','${encoded}')"><i class="fas fa-pen"></i></button><button class="delete-btn-pro" onclick="window.auth.deleteScanner('${p.id}','${encoded}')"><i class="fas fa-trash"></i></button></div></div>`}).join(''));},
  openEditAdmin(id,encodedName,role='admin'){if(profile?.role!=='super_admin'&&id!==session?.user?.id)return ui.showToast('غير مصرح','error');$('edit-admin-original').value=id;$('edit-admin-username').value=decodeURIComponent(encodedName);$('edit-admin-pass').value='';$('edit-admin-original').dataset.role=role;ui.openModal('edit-admin-modal');},
  async saveEditAdmin(){try{const id=value('edit-admin-original'),full_name=value('edit-admin-username'),password=value('edit-admin-pass'),role=$('edit-admin-original').dataset.role||'admin';if(!full_name)throw new Error('أدخل اسم المشرف');if(password&&password.length<6)throw new Error('كلمة المرور قصيرة');await window.auth.manage({action:'update',user_id:id,full_name,role,password:password||undefined});if(adminsCache)adminsCache=adminsCache.map(p=>p.id===id?{...p,full_name}:p);this.renderAdminManagementList(false);ui.closeModal('edit-admin-modal');ui.showToast('حُفظت بيانات المشرف','success');}catch(e){ui.showToast(errText(e),'error');}},
  async deleteAdmin(id,encodedName){if(!id||id===session?.user?.id)return ui.showToast('لا يمكن حذف حسابك الحالي','warning');const name=decodeURIComponent(encodedName);if(!confirm(`حذف المشرف ${name}؟`))return;try{await window.auth.manage({action:'delete',user_id:id});if(adminsCache)adminsCache=adminsCache.filter(p=>p.id!==id);this.renderAdminManagementList(false);ui.showToast('حُذف المشرف','success');}catch(e){ui.showToast(errText(e),'error');}},confirmDeleteAdmin(){}
};

async function boot(){
  const finishLoading = () => { if ($('loader')) $('loader').style.display = 'none'; };
  if(localStorage.getItem('seminars-theme')==='dark')ui.toggleDarkMode();
  if(!configured){finishLoading();return;}
  try{
    let seminarsLoadedByDashboard=false;
    const {data:{session:savedSession}}=await supabase.auth.getSession();session=savedSession;
    const cachedRole=localStorage.getItem(staffRoleKey);
    if(savedSession&&['admin','super_admin'].includes(cachedRole)){show('admin-view');finishLoading();}
    else if(savedSession&&cachedRole==='scanner'){show('landing-section');finishLoading();setTimeout(()=>window.admin.openScanner(),0);}
    else finishLoading();
    await refreshProfile();
    if(session&&['admin','super_admin'].includes(profile?.role)){await window.admin.initDashboard();seminarsLoadedByDashboard=true;}
    else if(session&&profile?.role==='scanner'&&!document.querySelector('#scanner-modal.active'))await window.admin.openScanner();
    supabase.auth.onAuthStateChange((event,newSession)=>{session=newSession;if(event==='SIGNED_OUT'){profile=null;localStorage.removeItem(staffRoleKey);}});
    if(!seminarsLoadedByDashboard)await loadSeminars();
    initPushNotifications().catch(e=>console.warn('push init',e));
    if(!realtimeChannel)realtimeChannel=supabase.channel('seminars-live').on('postgres_changes',{event:'*',schema:'public',table:'seminars'},payload=>{applySeminarRealtime(payload);scheduleSeminarsRealtime();}).on('postgres_changes',{event:'*',schema:'public',table:'bookings'},()=>{if(currentSeminar)scheduleBookingsRealtime();}).subscribe(status=>{realtimeChannelJoined=status==='SUBSCRIBED';});
    if(!bookingBroadcastChannel)bookingBroadcastChannel=supabase.channel('bookings-public').on('broadcast',{event:'booking_changed'},({payload})=>{const seminarId=payload?.record?.seminar_id||payload?.old_record?.seminar_id;if(currentSeminar&&seminarId===currentSeminar.id)scheduleBookingsRealtime();}).subscribe(status=>{bookingBroadcastJoined=status==='SUBSCRIBED';});
  }catch(e){ui.showToast(errText(e),'error');}
  finally{finishLoading();}
}
CapacitorApp.addListener('backButton',backOrExit);
document.addEventListener('DOMContentLoaded',()=>{
  registerVisibilityListener();
  const input=$('new-file'),zone=$('drop-zone-area');
  const choose=file=>{if(!file)return;selectedAttachmentFile=file;setText('selected-file-name',file.name);zone?.classList.add('has-link');};
  input?.addEventListener('change',e=>choose(e.target.files?.[0]));
  zone?.addEventListener('dragover',e=>{e.preventDefault();zone.classList.add('dragover');});
  zone?.addEventListener('dragleave',()=>zone.classList.remove('dragover'));
  zone?.addEventListener('drop',e=>{e.preventDefault();zone.classList.remove('dragover');choose(e.dataTransfer?.files?.[0]);});
  boot();
});
