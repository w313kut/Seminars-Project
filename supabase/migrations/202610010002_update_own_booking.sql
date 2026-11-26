create or replace function public.update_own_booking(
  p_booking_id uuid, p_token text, p_student_name text,
  p_department text, p_study_level text
) returns boolean language plpgsql security definer set search_path=public,extensions as $$
begin
  update public.bookings set
    student_name=trim(p_student_name), department=trim(p_department),
    study_level=trim(p_study_level), updated_at=now()
  where id=p_booking_id and status='confirmed'
    and cancellation_token_hash=encode(digest(p_token,'sha256'),'hex');
  if not found then raise exception 'تعذر التحقق من ملكية الحجز'; end if;
  return true;
end $$;

grant execute on function public.update_own_booking(uuid,text,text,text,text) to anon,authenticated;
