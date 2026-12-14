-- Dose Log: medicines list and its change log (the Meds tab).
-- Run once in Supabase > SQL Editor (after 13-integrity.sql). Safe to run again.
--
-- A reference for the family: what each medicine is, when it's taken, what it's for,
-- and whether a GP or pharmacist has confirmed it. Repeat-prescription paperwork is
-- often out of date, so nothing counts as confirmed until someone records who confirmed it.
--
-- Who can do what (the database enforces it):
--   - Admins add, edit and remove medicines and change-log entries.
--   - Family can read both.
--   - The Home-screen phone ('dad', shown as "Logs doses") can't see either, for now.

create table if not exists public.medicines (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(name) between 1 and 120),
  strength          text check (char_length(strength) <= 60),
  what_for          text check (char_length(what_for) <= 200),
  -- when it's taken: any of morning, lunch, tea, bed, as_needed, monthly
  slots             text[] not null default '{}'
                    check (slots <@ array['morning','lunch','tea','bed','as_needed','monthly']::text[]),
  dose_instructions text check (char_length(dose_instructions) <= 300),
  status            text not null default 'taking'
                    check (status in ('taking', 'reducing', 'stopped', 'paperwork_only')),
  confirmed_by      text check (confirmed_by in ('gp', 'pharmacist', 'hospital')),   -- null = not confirmed
  confirmed_on      date,
  prescribed_by     text check (char_length(prescribed_by) <= 120),
  started_on        date,
  notes             text check (char_length(notes) <= 2000),
  created_by        text default lower(auth.jwt() ->> 'email'),
  edited_by         text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists medicines_name_idx on public.medicines (lower(name));

create table if not exists public.medicine_changes (
  id            uuid primary key default gen_random_uuid(),
  medicine_id   uuid references public.medicines (id) on delete set null,
  medicine_name text not null check (char_length(medicine_name) between 1 and 180),  -- kept if the medicine is removed
  happened_on   date not null default current_date,
  what          text not null check (char_length(what) between 1 and 1000),
  source        text check (char_length(source) <= 120),       -- e.g. GP, pharmacist, hospital letter
  written_by    text default lower(auth.jwt() ->> 'email'),
  created_at    timestamptz not null default now()
);
create index if not exists medicine_changes_when_idx on public.medicine_changes (happened_on desc, created_at desc);
create index if not exists medicine_changes_med_idx on public.medicine_changes (medicine_id);

-- ---------- Access ----------

alter table public.medicines        enable row level security;
alter table public.medicine_changes enable row level security;
revoke all on public.medicines, public.medicine_changes from anon;
grant select, insert, update, delete on public.medicines, public.medicine_changes to authenticated;
grant all on public.medicines, public.medicine_changes to service_role;

drop policy if exists "family reads medicines"   on public.medicines;
drop policy if exists "admin adds medicines"     on public.medicines;
drop policy if exists "admin edits medicines"    on public.medicines;
drop policy if exists "admin removes medicines"  on public.medicines;
create policy "family reads medicines"  on public.medicines for select to authenticated
  using (public.is_member() and not public.is_logger());
create policy "admin adds medicines"    on public.medicines for insert to authenticated with check (public.is_admin());
create policy "admin edits medicines"   on public.medicines for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin removes medicines" on public.medicines for delete to authenticated using (public.is_admin());

drop policy if exists "family reads medicine changes"   on public.medicine_changes;
drop policy if exists "admin adds medicine changes"     on public.medicine_changes;
drop policy if exists "admin edits medicine changes"    on public.medicine_changes;
drop policy if exists "admin removes medicine changes"  on public.medicine_changes;
create policy "family reads medicine changes"  on public.medicine_changes for select to authenticated
  using (public.is_member() and not public.is_logger());
create policy "admin adds medicine changes"    on public.medicine_changes for insert to authenticated with check (public.is_admin());
create policy "admin edits medicine changes"   on public.medicine_changes for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin removes medicine changes" on public.medicine_changes for delete to authenticated using (public.is_admin());

-- ---------- Who changed it ----------

drop trigger if exists medicines_stamp_author on public.medicines;
create trigger medicines_stamp_author before insert or update on public.medicines
  for each row execute function public.stamp_author('created_by');

drop trigger if exists medicine_changes_stamp_author on public.medicine_changes;
create trigger medicine_changes_stamp_author before insert or update on public.medicine_changes
  for each row execute function public.stamp_author('written_by');

create or replace function public.medicines_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.edited_by := lower(auth.jwt() ->> 'email');
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists medicines_touch on public.medicines;
create trigger medicines_touch before insert or update on public.medicines
  for each row execute function public.medicines_touch();

-- ---------- Automatic change-log lines ----------
-- Adding a medicine, changing its status, strength or timing, or recording who
-- confirmed it each writes one line to the change log, so the history can't be skipped.

create or replace function public.medicines_log_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  label  text := new.name || coalesce(' ' || new.strength, '');
  who    text := lower(auth.jwt() ->> 'email');
  status_name jsonb := '{"taking":"Taking","reducing":"Reducing","stopped":"Stopped","paperwork_only":"On paperwork, not taking"}';
  conf_name   jsonb := '{"gp":"GP","pharmacist":"pharmacist","hospital":"hospital"}';
  lines  text[] := '{}';
begin
  if tg_op = 'INSERT' then
    lines := lines || ('Added to the list as ' || (status_name ->> new.status) || '.');
  else
    if new.status is distinct from old.status then
      lines := lines || ('Status: ' || (status_name ->> old.status) || ' → ' || (status_name ->> new.status) || '.');
    end if;
    if new.strength is distinct from old.strength then
      lines := lines || ('Strength: ' || coalesce(old.strength, 'none') || ' → ' || coalesce(new.strength, 'none') || '.');
    end if;
    if new.slots is distinct from old.slots then
      lines := lines || ('Timing changed: ' || coalesce(nullif(array_to_string(new.slots, ', '), ''), 'none') || '.');
    end if;
    if new.dose_instructions is distinct from old.dose_instructions then
      lines := lines || ('Instructions: ' || coalesce(new.dose_instructions, 'none') || '.');
    end if;
  end if;
  if new.confirmed_by is not null and (tg_op = 'INSERT' or new.confirmed_by is distinct from old.confirmed_by
                                       or new.confirmed_on is distinct from old.confirmed_on) then
    lines := lines || ('Confirmed by ' || (conf_name ->> new.confirmed_by)
                       || coalesce(' on ' || to_char(new.confirmed_on, 'DD Mon YYYY'), '') || '.');
  end if;
  if tg_op = 'UPDATE' and new.confirmed_by is null and old.confirmed_by is not null then
    lines := lines || 'Marked as not confirmed.'::text;
  end if;

  if array_length(lines, 1) > 0 then
    insert into public.medicine_changes (medicine_id, medicine_name, what, source, written_by)
    values (new.id, label, array_to_string(lines, ' '),
            case when new.confirmed_by is not null and (tg_op = 'INSERT' or new.confirmed_by is distinct from old.confirmed_by)
                 then conf_name ->> new.confirmed_by end,
            who);
  end if;
  return new;
end;
$$;
revoke all on function public.medicines_log_change() from public, anon, authenticated;

drop trigger if exists medicines_log_change on public.medicines;
create trigger medicines_log_change after insert or update on public.medicines
  for each row execute function public.medicines_log_change();

-- ---------- Live updates ----------

do $$
begin
  alter publication supabase_realtime add table public.medicines;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.medicine_changes;
exception when duplicate_object then null;
end $$;
