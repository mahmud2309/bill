-- BILLFLOW 009 — organization settings (rename + approval options), admin only.
create or replace function public.update_org_settings(p_name text, p_require_manager boolean, p_finance_min numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only admins can change organization settings'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Organization name is too short'; end if;
  if coalesce(p_finance_min, 0) < 0 then raise exception 'Amount must be zero or more'; end if;
  update public.organizations
     set name = trim(p_name), require_manager_step = coalesce(p_require_manager, true),
         finance_step_min_amount = coalesce(p_finance_min, 0)
   where id = public.my_org();
end;
$$;
revoke all on function public.update_org_settings(text, boolean, numeric) from public, anon;
grant execute on function public.update_org_settings(text, boolean, numeric) to authenticated;
notify pgrst, 'reload schema';
