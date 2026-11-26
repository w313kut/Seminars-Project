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
  select use_vip_layout into v_vip_enabled
  from public.seminars where id=p_seminar_id and is_published;
  if not found then raise exception 'الندوة غير متاحة'; end if;
  if v_vip_enabled and v_seat ~ '^[AB][0-9]+$' then
    raise exception 'مقاعد VIP مخصصة وغير متاحة للحجز';
  end if;
  insert into public.bookings(seminar_id,seat,student_name,student_id,department,study_level,owner_email,device_id,qr_token_hash,cancellation_token_hash)
  values(p_seminar_id,v_seat,trim(p_student_name),trim(p_student_id),trim(p_department),trim(p_study_level),lower(trim(p_owner_email)),p_device_id,
    encode(digest(v_qr,'sha256'),'hex'),encode(digest(v_cancel,'sha256'),'hex')) returning * into v_booking;
  return jsonb_build_object('booking_id',v_booking.id,'qr_payload','SEMINAR:'||v_booking.id||':'||v_qr,'cancellation_token',v_cancel,'seat',v_booking.seat);
exception when unique_violation then raise exception 'هذا الهاتف أو الرقم الجامعي أو المقعد لديه حجز مسبق'; end $$;

grant execute on function public.book_seat(uuid,text,text,text,text,text,text,uuid) to anon,authenticated;
