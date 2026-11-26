-- Broadcast only the booking state needed to refresh seat maps. The public
-- channel never exposes student names, IDs, departments, or QR secrets.
create or replace function public.broadcast_booking_change()
returns trigger
language plpgsql
security definer
set search_path = public, realtime
as $$
declare
  v_seminar_id uuid;
  v_seat text;
  v_record jsonb;
  v_old_record jsonb;
begin
  if tg_op = 'DELETE' then
    v_seminar_id := old.seminar_id;
    v_seat := old.seat;
    v_record := '{}'::jsonb;
    v_old_record := jsonb_build_object('seminar_id', old.seminar_id, 'seat', old.seat);
  elsif tg_op = 'INSERT' then
    v_seminar_id := new.seminar_id;
    v_seat := new.seat;
    v_record := jsonb_build_object('seminar_id', new.seminar_id, 'seat', new.seat);
    v_old_record := '{}'::jsonb;
  else
    v_seminar_id := new.seminar_id;
    v_seat := new.seat;
    v_record := jsonb_build_object('seminar_id', new.seminar_id, 'seat', new.seat);
    v_old_record := jsonb_build_object('seminar_id', old.seminar_id, 'seat', old.seat);
  end if;
  perform realtime.send(
    jsonb_build_object(
      'record', v_record,
      'old_record', v_old_record,
      'operation', tg_op
    ),
    'booking_changed',
    'bookings-public',
    false
  );
  return coalesce(new, old);
end;
$$;

drop trigger if exists bookings_public_broadcast on public.bookings;
create trigger bookings_public_broadcast
after insert or update or delete on public.bookings
for each row execute function public.broadcast_booking_change();
