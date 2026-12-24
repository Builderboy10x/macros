-- Shared barcode catalogue: products added by any MyFitnessBoy user (UK / Dubai items missing from public databases)
create table if not exists public.shared_foods (
  barcode    text primary key,
  name       text not null,
  brand      text default '',
  base       jsonb not null,          -- per 100 g: {kcal, p, c, f}
  serv       numeric default 100,     -- usual serving in grams
  serv_label text default '',
  country    text default '',
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz default now()
);
alter table public.shared_foods enable row level security;
revoke all on public.shared_foods from anon;
grant select, insert, update on public.shared_foods to authenticated;
drop policy if exists "shared_foods read" on public.shared_foods;
drop policy if exists "shared_foods insert" on public.shared_foods;
drop policy if exists "shared_foods update own" on public.shared_foods;
create policy "shared_foods read" on public.shared_foods for select to authenticated using (true);
create policy "shared_foods insert" on public.shared_foods for insert to authenticated with check (created_by = auth.uid());
create policy "shared_foods update own" on public.shared_foods for update to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid());
