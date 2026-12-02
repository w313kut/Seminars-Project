-- Allow admins to remove the uploaded students list and persist the uploaded file name

drop policy if exists allowed_students_admin_delete on public.allowed_students;
create policy allowed_students_admin_delete on public.allowed_students
for delete to authenticated using (public.is_admin());

drop function if exists public.import_allowed_students(jsonb);
create or replace function public.import_allowed_students(p_students jsonb, p_file_name text default null)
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
  values(
    auth.uid(),
    'import_students',
    'allowed_students',
    jsonb_build_object('count', v_count, 'file_name', nullif(trim(coalesce(p_file_name, '')), ''))
  );
  return v_count;
end $$;

revoke all on function public.import_allowed_students(jsonb, text) from public, anon;
grant execute on function public.import_allowed_students(jsonb, text) to authenticated;

create or replace function public.clear_allowed_students()
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin() then raise exception 'غير مصرح بإزالة ملف الطلاب'; end if;
  delete from public.allowed_students where id is not null;
  insert into public.audit_log(actor_id, action, entity_type, metadata)
  values(auth.uid(), 'clear_students', 'allowed_students', jsonb_build_object('count', 0));
  return true;
end $$;

revoke all on function public.clear_allowed_students() from public, anon;
grant execute on function public.clear_allowed_students() to authenticated;
