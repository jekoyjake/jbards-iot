-- API tokens: let an AI agent (MCP server) or a script act as the user.
-- The app creates the token in the browser and stores only its SHA-256 hash;
-- the token itself is shown once and never saved.
-- Used by the `mcp` Edge Function: Authorization: Bearer jbt_…

create table if not exists public.api_tokens (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  prefix       text not null check (char_length(prefix) <= 16),   -- first characters, to recognise it in the list
  read_only    boolean not null default false,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists api_tokens_owner_idx on public.api_tokens(owner_id);

alter table public.api_tokens enable row level security;
drop policy if exists "own api tokens" on public.api_tokens;
create policy "own api tokens" on public.api_tokens for all
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

grant select, insert, update, delete on public.api_tokens to authenticated;
revoke all on public.api_tokens from anon;
