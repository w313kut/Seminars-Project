create or replace function public.cancel_booking_by_identity(
  p_seminar_id uuid, p_owner_email text, p_student_id text
) returns boolean language plpgsql security definer set search_path=public as $$
begin
  update public.bookings
  set status='cancelled', updated_at=now()
  where seminar_id=p_seminar_id
    and status='confirmed'
    and owner_email=lower(trim(p_owner_email))
    and student_id=trim(p_student_id);
  if not found then raise exception 'لم نجد حجزًا مطابقًا'; end if;
  return true;
end $$;

grant execute on function public.cancel_booking_by_identity(uuid,text,text) to anon,authenticated;
