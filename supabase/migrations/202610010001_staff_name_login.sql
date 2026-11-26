create unique index if not exists profiles_staff_name_unique
on public.profiles (lower(trim(full_name)))
where role in ('super_admin','admin','scanner') and trim(coalesce(full_name,''))<>'';

create or replace function public.resolve_staff_login(p_identifier text)
returns text language plpgsql stable security definer set search_path=public as $$
declare v_email text;
begin
  select email into v_email from public.profiles
  where role in ('super_admin','admin','scanner')
    and lower(trim(full_name))=lower(trim(p_identifier)) limit 1;
  if v_email is null and lower(trim(p_identifier))='admin' then v_email:='admin@seminars.local'; end if;
  if v_email is null then raise exception 'بيانات الدخول غير صحيحة'; end if;
  return v_email;
end $$;

grant execute on function public.resolve_staff_login(text) to anon,authenticated;
