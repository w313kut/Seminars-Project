import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const caller = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
    const { data: { user } } = await caller.auth.getUser();
    if (!user) throw new Error('غير مصرح');
    const admin = createClient(url, service);
    const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single();
    if (!['super_admin', 'admin'].includes(profile?.role || '')) throw new Error('غير مصرح بإدارة الحسابات');
    const body = await req.json();
    if (body.action === 'reset_system') {
      if (profile?.role !== 'super_admin') throw new Error('التصفير متاح للمشرف الرئيسي فقط');
      const { error: bookingError } = await admin.from('bookings').delete().not('id', 'is', null);
      if (bookingError) throw bookingError;
      const { error: waitlistError } = await admin.from('waitlist').delete().not('id', 'is', null);
      if (waitlistError) throw waitlistError;
      const { error: seminarError } = await admin.from('seminars').delete().not('id', 'is', null);
      if (seminarError) throw seminarError;
      const { error: auditError } = await admin.from('audit_log').delete().not('id', 'is', null);
      if (auditError) throw auditError;
      const { error: studentsError } = await admin.from('allowed_students').delete().not('id', 'is', null);
      if (studentsError) throw studentsError;
      return Response.json({ ok: true }, { headers: cors });
    }
    if (body.action === 'create') {
      if (!['admin', 'scanner'].includes(body.role)) throw new Error('صلاحية غير صالحة');
      const fullName = String(body.full_name || '').trim();
      if (!fullName) throw new Error('الاسم الكامل مطلوب');
      const { data: existing } = await admin.from('profiles').select('id,email').ilike('full_name', fullName).maybeSingle();
      if (existing?.id) {
        const { error: authError } = await admin.auth.admin.updateUserById(existing.id, { password: body.password });
        if (authError) throw authError;
        const { error: profileError } = await admin.from('profiles').update({ role: body.role, full_name: fullName }).eq('id', existing.id);
        if (profileError) throw profileError;
        return Response.json({ user: { id: existing.id, email: existing.email }, recovered: true }, { headers: cors });
      }
      const { data, error } = await admin.auth.admin.createUser({ email: body.email, password: body.password, email_confirm: true });
      if (error) throw error;
      const { error: pError } = await admin.from('profiles').upsert({ id: data.user.id, email: data.user.email, role: body.role, full_name: fullName }, { onConflict: 'id' });
      if (pError) { await admin.auth.admin.deleteUser(data.user.id); throw pError; }
      return Response.json({ user: { id: data.user.id, email: data.user.email } }, { headers: cors });
    }
    if (body.action === 'delete') {
      if (body.user_id === user.id) throw new Error('لا يمكن حذف حسابك الحالي');
      const { data: target } = await admin.from('profiles').select('role').eq('id', body.user_id).single();
      if (target?.role === 'super_admin') throw new Error('لا يمكن حذف المشرف الرئيسي');
      if (profile?.role !== 'super_admin' && target?.role === 'admin') throw new Error('الحذف متاح للمشرف الرئيسي فقط');
      const { error } = await admin.auth.admin.deleteUser(body.user_id);
      if (error) throw error;
      return Response.json({ ok: true }, { headers: cors });
    }
    if (body.action === 'update') {
      const { data: target } = await admin.from('profiles').select('role').eq('id', body.user_id).single();
      if (profile?.role !== 'super_admin' && body.user_id !== user.id) throw new Error('غير مصرح بتعديل هذا الحساب');
      const safeRole = target?.role === 'super_admin' ? 'super_admin' : body.role;
      const attrs: Record<string, string> = {};
      if (body.email) attrs.email = body.email;
      if (body.password) attrs.password = body.password;
      const { error } = await admin.auth.admin.updateUserById(body.user_id, attrs);
      if (error) throw error;
      const { error: pError } = await admin.from('profiles').update({ full_name: body.full_name, role: safeRole }).eq('id', body.user_id);
      if (pError) throw pError;
      return Response.json({ ok: true }, { headers: cors });
    }
    throw new Error('عملية غير معروفة');
  } catch (error) {
    return Response.json({ error: String(error.message || error) }, { status: 400, headers: cors });
  }
});
