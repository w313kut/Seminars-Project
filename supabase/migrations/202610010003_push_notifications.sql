create table if not exists public.push_devices (
  token text primary key,
  device_id text not null,
  platform text not null default 'android',
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.push_devices enable row level security;

create or replace function public.register_push_token(
  p_token text,
  p_device_id text,
  p_platform text default 'android'
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if length(trim(p_token)) < 20 or length(trim(p_device_id)) < 8 then
    raise exception 'بيانات الجهاز غير صالحة';
  end if;
  insert into public.push_devices(token,device_id,platform,enabled,updated_at)
  values(trim(p_token),trim(p_device_id),coalesce(nullif(trim(p_platform),''),'android'),true,now())
  on conflict(token) do update set
    device_id=excluded.device_id,
    platform=excluded.platform,
    enabled=true,
    updated_at=now();
  return true;
end;
$$;

revoke all on function public.register_push_token(text,text,text) from public;
grant execute on function public.register_push_token(text,text,text) to anon, authenticated;

