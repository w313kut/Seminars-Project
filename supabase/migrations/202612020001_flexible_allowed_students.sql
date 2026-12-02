create or replace function public.normalize_student_id(p_val text)
returns text language sql immutable as $$
  select lower(
    regexp_replace(
      translate(coalesce(p_val, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
      '\s+', '', 'g'
    )
  )
$$;

create or replace function public.normalize_ar_name(p_val text)
returns text language sql immutable as $$
  select trim(lower(
    regexp_replace(
      regexp_replace(
        translate(
          regexp_replace(
            coalesce(p_val, ''),
            E'[\u064B-\u065F\u0670\u0640\u200B-\u200F\u202A-\u202E\uFEFF]', '', 'g'
          ),
          'أإآٱةىؤئ',
          'ااااهيوي'
        ),
        '\s+', ' ', 'g'
      ),
      'عبد\s+ال', 'عبدال', 'g'
    )
  ))
$$;

-- Allow multiple students to share the same student_id (e.g. unified code) as long as their names differ
alter table public.allowed_students drop constraint if exists allowed_students_student_id_key;
drop index if exists public.allowed_students_student_id_key;
drop index if exists public.allowed_students_id_name_uq;
create unique index allowed_students_id_name_uq
on public.allowed_students (
  public.normalize_student_id(student_id),
  public.normalize_ar_name(full_name)
);

-- Allow bookings with shared student_id for different student names, while still blocking duplicate bookings by the same student
drop index if exists public.bookings_active_student_uq;
create unique index bookings_active_student_uq
on public.bookings (
  seminar_id,
  public.normalize_student_id(student_id),
  public.normalize_ar_name(student_name)
)
where status = 'confirmed';

create or replace function public.import_allowed_students(p_students jsonb)
returns integer language plpgsql security definer set search_path=public as $$
declare v_count integer;
begin
  if not public.is_admin() then raise exception 'غير مصرح برفع ملف الطلاب'; end if;
  if jsonb_typeof(p_students)<>'array' or jsonb_array_length(p_students)=0 then raise exception 'ملف الطلاب فارغ'; end if;

  delete from public.allowed_students where id is not null;
  insert into public.allowed_students(student_id, full_name, imported_by)
  select distinct on (public.normalize_student_id(clean_id), public.normalize_ar_name(clean_name))
    clean_id,
    clean_name,
    auth.uid()
  from (
    select
      public.normalize_student_id(item.student_id) as clean_id,
      regexp_replace(trim(coalesce(item.full_name, '')), '\s+', ' ', 'g') as clean_name
    from jsonb_to_recordset(p_students) as item(student_id text, full_name text)
  ) prepared
  where char_length(clean_id) between 2 and 40
    and char_length(clean_name) between 2 and 160;

  get diagnostics v_count = row_count;
  insert into public.audit_log(actor_id, action, entity_type, metadata)
  values(auth.uid(), 'import_students', 'allowed_students', jsonb_build_object('count', v_count));
  return v_count;
end $$;

revoke all on function public.import_allowed_students(jsonb) from public, anon;
grant execute on function public.import_allowed_students(jsonb) to authenticated;

create or replace function public.book_seat(
  p_seminar_id uuid, p_seat text, p_student_name text, p_student_id text,
  p_department text, p_study_level text, p_owner_email text, p_device_id uuid
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_booking public.bookings;
  v_qr text := encode(gen_random_bytes(32), 'hex');
  v_cancel text := encode(gen_random_bytes(32), 'hex');
  v_vip_enabled boolean;
  v_seat text := upper(trim(p_seat));
  v_norm_id text := public.normalize_student_id(p_student_id);
  v_norm_name text := trim(public.normalize_ar_name(p_student_name));
  v_word_count integer := coalesce(array_length(string_to_array(v_norm_name, ' '), 1), 0);
begin
  select use_vip_layout into v_vip_enabled from public.seminars where id = p_seminar_id and is_published;
  if not found then raise exception 'الندوة غير متاحة'; end if;

  if not exists(
    select 1 from public.allowed_students s
    where public.normalize_student_id(s.student_id) = v_norm_id
      and (
        trim(public.normalize_ar_name(s.full_name)) = v_norm_name
        or (v_word_count >= 3 and trim(public.normalize_ar_name(s.full_name)) like v_norm_name || ' %')
      )
  ) then
    raise exception 'الاسم أو الرقم الجامعي غير موجود في قائمة الطلاب المعتمدة';
  end if;

  if v_vip_enabled and v_seat ~ '^[AB][0-9]+$' then
    raise exception 'مقاعد VIP مخصصة وغير متاحة للحجز';
  end if;

  insert into public.bookings(
    seminar_id, seat, student_name, student_id, department, study_level,
    owner_email, device_id, qr_token_hash, cancellation_token_hash
  )
  values(
    p_seminar_id, v_seat, regexp_replace(trim(p_student_name), '\s+', ' ', 'g'),
    v_norm_id, trim(p_department), trim(p_study_level),
    lower(trim(p_owner_email)), p_device_id,
    encode(digest(v_qr, 'sha256'), 'hex'),
    encode(digest(v_cancel, 'sha256'), 'hex')
  )
  returning * into v_booking;

  return jsonb_build_object(
    'booking_id', v_booking.id,
    'qr_payload', 'SEMINAR:' || v_booking.id || ':' || v_qr,
    'cancellation_token', v_cancel,
    'seat', v_booking.seat
  );
exception when unique_violation then
  raise exception 'هذا الهاتف أو الطالب أو المقعد لديه حجز مسبق';
end $$;

grant execute on function public.book_seat(uuid,text,text,text,text,text,text,uuid) to anon, authenticated;
