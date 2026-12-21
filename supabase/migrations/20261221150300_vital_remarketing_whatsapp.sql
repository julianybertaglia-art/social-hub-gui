create table public.vital_rm_wa_templates (
  id text primary key, name text not null unique check(name ~ '^[a-z0-9_]+$'),
  language text not null default 'pt_BR',
  category text not null check(category in ('marketing','utility')),
  body text not null, example_values jsonb not null default '[]',
  status text not null default 'draft' check(status in ('draft','submitted','approved','rejected','paused')),
  meta_id text, meta_status text, checked_at timestamptz
);
alter table public.vital_rm_wa_templates enable row level security;
revoke all on public.vital_rm_wa_templates from public, anon, authenticated;
grant select,insert,update,delete on public.vital_rm_wa_templates to service_role;
