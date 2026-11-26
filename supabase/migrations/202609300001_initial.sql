create extension if not exists pgcrypto;

create type public.app_role as enum ('super_admin','admin','scanner');
create type public.booking_status as enum ('confirmed','cancelled');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role public.app_role not null default 'scanner',
  created_at timestamptz not null default now()
);

create table public.seminars (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 180),
  description text not null default '',
  speaker text not null default '',
  event_date date not null,
  event_time time not null,
  location text not null default '',
  attachment_path text,
  attachment_url text,
  use_vip_layout boolean not null default true,
  capacity integer not null default 90 check (capacity between 1 and 1000),
  is_published boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  seminar_id uuid not null references public.seminars(id) on delete cascade,
  seat text not null check (seat ~ '^[A-Z][0-9]{1,3}$'),
  student_name text not null check (char_length(student_name) between 2 and 120),
  student_id text not null check (char_length(student_id) between 2 and 40),
  department text not null,
  study_level text not null,
  owner_email text not null,
  qr_token_hash text not null,
  cancellation_token_hash text not null,
  status public.booking_status not null default 'confirmed',
  attended_at timestamptz,
  checked_in_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index bookings_active_seat_uq on public.bookings(seminar_id, seat) where status = 'confirmed';
create unique index bookings_active_student_uq on public.bookings(seminar_id, lower(student_id)) where status = 'confirmed';

create table public.waitlist (
  id uuid primary key default gen_random_uuid(),
  seminar_id uuid not null references public.seminars(id) on delete cascade,
  student_name text not null,
  student_id text not null,
  department text not null,
  study_level text not null,
  owner_email text not null,
  access_token_hash text not null,
  created_at timestamptz not null default now(),
  unique (seminar_id, student_id),
  unique (seminar_id, owner_email)
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create or replace function public.current_role() returns public.app_role
language sql stable security definer set search_path = public
as $$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce(public.current_role() in ('super_admin','admin'), false) $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public
as $$ begin
  insert into public.profiles(id,email,full_name,role)
  values(new.id,new.email,coalesce(new.raw_user_meta_data->>'full_name',''),
    case when not exists(select 1 from public.profiles) then 'super_admin'::public.app_role else 'scanner'::public.app_role end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();

create or replace function public.book_seat(
  p_seminar_id uuid, p_seat text, p_student_name text, p_student_id text,
  p_department text, p_study_level text, p_owner_email text
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_booking public.bookings; v_qr text := encode(gen_random_bytes(32),'hex'); v_cancel text := encode(gen_random_bytes(32),'hex');
begin
  if not exists(select 1 from public.seminars where id=p_seminar_id and is_published) then raise exception 'الندوة غير متاحة'; end if;
  insert into public.bookings(seminar_id,seat,student_name,student_id,department,study_level,owner_email,qr_token_hash,cancellation_token_hash)
  values(p_seminar_id,upper(trim(p_seat)),trim(p_student_name),trim(p_student_id),trim(p_department),trim(p_study_level),lower(trim(p_owner_email)),
    encode(digest(v_qr,'sha256'),'hex'),encode(digest(v_cancel,'sha256'),'hex')) returning * into v_booking;
  return jsonb_build_object('booking_id',v_booking.id,'qr_payload','SEMINAR:'||v_booking.id||':'||v_qr,'cancellation_token',v_cancel,'seat',v_booking.seat);
exception when unique_violation then raise exception 'المقعد أو الرقم الجامعي محجوز مسبقًا'; end $$;

create or replace function public.cancel_booking(p_booking_id uuid,p_token text) returns boolean
language plpgsql security definer set search_path=public, extensions as $$
begin
  update public.bookings set status='cancelled',updated_at=now()
  where id=p_booking_id and status='confirmed' and cancellation_token_hash=encode(digest(p_token,'sha256'),'hex');
  if not found then raise exception 'رابط الإلغاء غير صالح أو الحجز ملغى'; end if;
  return true;
end $$;

create or replace function public.join_waitlist(
  p_seminar_id uuid,p_student_name text,p_student_id text,p_department text,p_study_level text,p_owner_email text
) returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_row public.waitlist; v_token text:=encode(gen_random_bytes(32),'hex');
begin
  insert into public.waitlist(seminar_id,student_name,student_id,department,study_level,owner_email,access_token_hash)
  values(p_seminar_id,trim(p_student_name),trim(p_student_id),trim(p_department),trim(p_study_level),lower(trim(p_owner_email)),encode(digest(v_token,'sha256'),'hex')) returning * into v_row;
  return jsonb_build_object('waitlist_id',v_row.id,'access_token',v_token);
exception when unique_violation then raise exception 'أنت مسجل في قائمة الانتظار مسبقًا'; end $$;

create or replace function public.check_in(p_qr_payload text) returns jsonb
language plpgsql security definer set search_path=public,extensions as $$
declare v_parts text[]; v_booking public.bookings; v_token text;
begin
  if public.current_role() not in ('super_admin','admin','scanner') then raise exception 'غير مصرح'; end if;
  v_parts:=string_to_array(p_qr_payload,':');
  if array_length(v_parts,1)<>3 or v_parts[1]<>'SEMINAR' then raise exception 'رمز QR غير صالح'; end if;
  v_token:=v_parts[3];
  select * into v_booking from public.bookings where id=v_parts[2]::uuid and status='confirmed' for update;
  if not found or v_booking.qr_token_hash<>encode(digest(v_token,'sha256'),'hex') then raise exception 'التذكرة غير صالحة'; end if;
  if v_booking.attended_at is not null then raise exception 'تم استخدام التذكرة مسبقًا'; end if;
  update public.bookings set attended_at=now(),checked_in_by=auth.uid(),updated_at=now() where id=v_booking.id;
  insert into public.audit_log(actor_id,action,entity_type,entity_id) values(auth.uid(),'check_in','booking',v_booking.id);
  return jsonb_build_object('booking_id',v_booking.id,'student_name',v_booking.student_name,'seat',v_booking.seat,'seminar_id',v_booking.seminar_id);
end $$;

create or replace function public.public_seminar_stats(p_seminar_id uuid) returns jsonb
language sql stable security definer set search_path=public as $$
select jsonb_build_object('booked',count(*) filter(where status='confirmed'),'waitlist',(select count(*) from public.waitlist w where w.seminar_id=p_seminar_id))
from public.bookings where seminar_id=p_seminar_id $$;

alter table public.profiles enable row level security;
alter table public.seminars enable row level security;
alter table public.bookings enable row level security;
alter table public.waitlist enable row level security;
alter table public.audit_log enable row level security;

create policy profiles_self_or_admin_read on public.profiles for select to authenticated using(id=auth.uid() or public.is_admin());
create policy profiles_superadmin_update on public.profiles for update to authenticated using(public.current_role()='super_admin') with check(public.current_role()='super_admin');
create policy seminars_public_read on public.seminars for select using(is_published or public.is_admin());
create policy seminars_admin_insert on public.seminars for insert to authenticated with check(public.is_admin());
create policy seminars_admin_update on public.seminars for update to authenticated using(public.is_admin()) with check(public.is_admin());
create policy seminars_admin_delete on public.seminars for delete to authenticated using(public.is_admin());
create policy bookings_staff_read on public.bookings for select to authenticated using(public.current_role() in ('super_admin','admin','scanner'));
create policy bookings_admin_delete on public.bookings for delete to authenticated using(public.is_admin());
create policy waitlist_staff_read on public.waitlist for select to authenticated using(public.current_role() in ('super_admin','admin','scanner'));
create policy waitlist_admin_delete on public.waitlist for delete to authenticated using(public.is_admin());
create policy audit_admin_read on public.audit_log for select to authenticated using(public.is_admin());

grant execute on function public.book_seat(uuid,text,text,text,text,text,text) to anon,authenticated;
grant execute on function public.cancel_booking(uuid,text) to anon,authenticated;
grant execute on function public.join_waitlist(uuid,text,text,text,text,text) to anon,authenticated;
grant execute on function public.public_seminar_stats(uuid) to anon,authenticated;
grant execute on function public.check_in(text) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('seminar-attachments','seminar-attachments',true,10485760,array['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict(id) do nothing;
create policy attachments_public_read on storage.objects for select using(bucket_id='seminar-attachments');
create policy attachments_admin_insert on storage.objects for insert to authenticated with check(bucket_id='seminar-attachments' and public.is_admin());
create policy attachments_admin_update on storage.objects for update to authenticated using(bucket_id='seminar-attachments' and public.is_admin());
create policy attachments_admin_delete on storage.objects for delete to authenticated using(bucket_id='seminar-attachments' and public.is_admin());

alter publication supabase_realtime add table public.seminars;
alter publication supabase_realtime add table public.bookings;
