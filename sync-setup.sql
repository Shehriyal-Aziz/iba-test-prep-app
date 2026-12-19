-- IBA MCQ app: cloud sync for bookmarks + notes
-- Run ONCE in Supabase -> SQL Editor.
-- The table has Row Level Security ON and NO policies, so nobody can read it
-- directly. The only way in is the two functions below, and they need your
-- secret sync code (24+ random characters) to touch a row.

create table if not exists public.mcq_sync (
  code        text primary key check (length(code) between 20 and 64),
  data        jsonb not null default '{}'::jsonb,   -- { "mcq-math-bm-5": {"v":"1","t":1766000000000}, ... }
  updated_at  timestamptz not null default now()
);
alter table public.mcq_sync enable row level security;

create or replace function public.mcq_pull(p_code text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select coalesce((select data from public.mcq_sync where code = p_code), '{}'::jsonb);
$$;

create or replace function public.mcq_push(p_code text, p_patch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if p_code is null or length(p_code) < 20 or length(p_code) > 64 then
    raise exception 'invalid code';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'invalid patch';
  end if;
  if octet_length(p_patch::text) > 400000 then
    raise exception 'patch too large';
  end if;

  insert into public.mcq_sync (code) values (p_code) on conflict (code) do nothing;

  -- per key: the entry with the newest timestamp "t" wins (deletes are {"v":null})
  update public.mcq_sync s
     set updated_at = now(),
         data = (
           select coalesce(jsonb_object_agg(k, e), '{}'::jsonb)
           from (
             select distinct on (k) k, e
             from (
               select key as k, value as e from jsonb_each(s.data)
               union all
               select key as k, value as e from jsonb_each(p_patch)
             ) u
             order by k, coalesce((e->>'t')::bigint, 0) desc
           ) m
         )
   where s.code = p_code
  returning s.data into result;

  return result;
end;
$$;

revoke all on function public.mcq_pull(text) from public;
revoke all on function public.mcq_push(text, jsonb) from public;
grant execute on function public.mcq_pull(text) to anon, authenticated;
grant execute on function public.mcq_push(text, jsonb) to anon, authenticated;
