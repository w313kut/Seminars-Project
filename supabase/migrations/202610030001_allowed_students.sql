create table if not exists public.allowed_students (
  id uuid primary key default gen_random_uuid(),
  student_id text not null,
  full_name text not null,
  imported_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint allowed_students_student_id_key unique (student_id),
  constraint allowed_students_name_length check (char_length(full_name) between 2 and 160),
  constraint allowed_students_id_length check (char_length(student_id) between 2 and 40)
);

alter table public.allowed_students enable row level security;
drop policy if exists allowed_students_admin_read on public.allowed_students;
create policy allowed_students_admin_read on public.allowed_students
for select to authenticated using (public.is_admin());

create or replace function public.import_allowed_students(p_students jsonb)
returns integer language plpgsql security definer set search_path=public as $$
declare v_count integer;
begin
  if not public.is_admin() then raise exception 'غير مصرح برفع ملف الطلاب'; end if;
  if jsonb_typeof(p_students)<>'array' or jsonb_array_length(p_students)=0 then raise exception 'ملف الطلاب فارغ'; end if;

  delete from public.allowed_students where id is not null;
  insert into public.allowed_students(student_id,full_name,imported_by)
  select trim(item.student_id),regexp_replace(trim(item.full_name),'\s+',' ','g'),auth.uid()
  from jsonb_to_recordset(p_students) as item(student_id text,full_name text)
  where trim(coalesce(item.student_id,''))<>'' and trim(coalesce(item.full_name,''))<>''
  on conflict(student_id) do update set full_name=excluded.full_name,imported_by=auth.uid(),updated_at=now();

  get diagnostics v_count=row_count;
  insert into public.audit_log(actor_id,action,entity_type,metadata)
  values(auth.uid(),'import_students','allowed_students',jsonb_build_object('count',v_count));
  return v_count;
end $$;

revoke all on function public.import_allowed_students(jsonb) from public,anon;
grant execute on function public.import_allowed_students(jsonb) to authenticated;

create or replace function public.book_seat(
  p_seminar_id uuid, p_seat text, p_student_name text, p_student_id text,
  p_department text, p_study_level text, p_owner_email text, p_device_id uuid
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_booking public.bookings;
  v_qr text := encode(gen_random_bytes(32),'hex');
  v_cancel text := encode(gen_random_bytes(32),'hex');
  v_vip_enabled boolean;
  v_seat text := upper(trim(p_seat));
begin
  select use_vip_layout into v_vip_enabled from public.seminars where id=p_seminar_id and is_published;
  if not found then raise exception 'الندوة غير متاحة'; end if;
  if not exists(
    select 1 from public.allowed_students s
    where lower(trim(s.student_id))=lower(trim(p_student_id))
      and lower(regexp_replace(trim(s.full_name),'\s+',' ','g'))=lower(regexp_replace(trim(p_student_name),'\s+',' ','g'))
  ) then raise exception 'الاسم أو الرقم الجامعي غير موجود في قائمة الطلاب المعتمدة'; end if;
  if v_vip_enabled and v_seat ~ '^[AB][0-9]+$' then raise exception 'مقاعد VIP مخصصة وغير متاحة للحجز'; end if;
  insert into public.bookings(seminar_id,seat,student_name,student_id,department,study_level,owner_email,device_id,qr_token_hash,cancellation_token_hash)
  values(p_seminar_id,v_seat,trim(p_student_name),trim(p_student_id),trim(p_department),trim(p_study_level),lower(trim(p_owner_email)),p_device_id,
    encode(digest(v_qr,'sha256'),'hex'),encode(digest(v_cancel,'sha256'),'hex')) returning * into v_booking;
  return jsonb_build_object('booking_id',v_booking.id,'qr_payload','SEMINAR:'||v_booking.id||':'||v_qr,'cancellation_token',v_cancel,'seat',v_booking.seat);
exception when unique_violation then raise exception 'هذا الهاتف أو الرقم الجامعي أو المقعد لديه حجز مسبق'; end $$;

grant execute on function public.book_seat(uuid,text,text,text,text,text,text,uuid) to anon,authenticated;
