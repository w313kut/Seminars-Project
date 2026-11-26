import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { importPKCS8, SignJWT } from 'npm:jose@5';

const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type'};

Deno.serve(async(req)=>{
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  try{
    const url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!,service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const caller=createClient(url,anon,{global:{headers:{Authorization:req.headers.get('Authorization')||''}}});
    const {data:{user}}=await caller.auth.getUser();
    if(!user)throw new Error('غير مصرح');
    const admin=createClient(url,service);
    const {data:profile}=await admin.from('profiles').select('role').eq('id',user.id).single();
    if(!['admin','super_admin'].includes(profile?.role||''))throw new Error('غير مصرح');
    const {seminar_id}=await req.json();
    const {data:seminar,error:seminarError}=await admin.from('seminars').select('id,title,event_date,event_time,location').eq('id',seminar_id).single();
    if(seminarError||!seminar)throw seminarError||new Error('الندوة غير موجودة');
    const {data:devices,error:devicesError}=await admin.from('push_devices').select('token').eq('enabled',true);
    if(devicesError)throw devicesError;
    if(!devices?.length)return Response.json({ok:true,sent:0},{headers:cors});
    const account=JSON.parse(atob(Deno.env.get('FIREBASE_SERVICE_ACCOUNT')||'e30='));
    if(!account.project_id||!account.client_email||!account.private_key)throw new Error('إعداد Firebase غير مكتمل');
    const now=Math.floor(Date.now()/1000),key=await importPKCS8(account.private_key,'RS256');
    const assertion=await new SignJWT({scope:'https://www.googleapis.com/auth/firebase.messaging'}).setProtectedHeader({alg:'RS256',typ:'JWT'}).setIssuer(account.client_email).setSubject(account.client_email).setAudience('https://oauth2.googleapis.com/token').setIssuedAt(now).setExpirationTime(now+3600).sign(key);
    const tokenResponse=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
    const oauth=await tokenResponse.json();
    if(!tokenResponse.ok||!oauth.access_token)throw new Error('تعذر الاتصال بخدمة الإشعارات');
    let sent=0;
    await Promise.all(devices.map(async({token})=>{
      const response=await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,{method:'POST',headers:{authorization:`Bearer ${oauth.access_token}`,'content-type':'application/json'},body:JSON.stringify({message:{token,notification:{title:'ندوة جديدة',body:seminar.title},data:{seminar_id:String(seminar.id)},android:{priority:'high',ttl:'0s',direct_boot_ok:true,notification:{channel_id:'seminars_v3',sound:'default',default_sound:true,default_vibrate_timings:true,notification_priority:'PRIORITY_MAX',visibility:'PUBLIC'}}}})});
      if(response.ok){sent++;return;}
      const failure=await response.text();
      if(failure.includes('UNREGISTERED')||failure.includes('INVALID_ARGUMENT'))await admin.from('push_devices').update({enabled:false,updated_at:new Date().toISOString()}).eq('token',token);
    }));
    return Response.json({ok:true,sent},{headers:cors});
  }catch(error){return Response.json({error:String(error?.message||error)},{status:400,headers:cors});}
});
