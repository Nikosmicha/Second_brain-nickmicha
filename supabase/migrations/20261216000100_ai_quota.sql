-- Atomic per-user daily AI quota, callable only by the server (service role).
create function public.consume_ai_call(p_user uuid, p_limit integer)
returns integer
language sql volatile security definer set search_path = ''
as $$
  insert into public.ai_usage (user_id, day, calls) values (p_user, current_date, 1)
  on conflict (user_id, day) do update set calls = public.ai_usage.calls + 1
  where public.ai_usage.calls < p_limit
  returning calls;
$$;
revoke all on function public.consume_ai_call(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_ai_call(uuid, integer) to service_role;
