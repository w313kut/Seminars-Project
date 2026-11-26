create or replace function public.public_occupied_seats(p_seminar_id uuid)
returns text[] language sql stable security definer set search_path=public
as $$
  select coalesce(array_agg(seat order by seat),array[]::text[])
  from public.bookings
  where seminar_id=p_seminar_id and status='confirmed';
$$;

grant execute on function public.public_occupied_seats(uuid) to anon,authenticated;
