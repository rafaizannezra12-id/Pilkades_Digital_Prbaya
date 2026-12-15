-- Isolated test fixture only; never run against the production Supabase project.
do $roles$
begin
  create role anon nologin;
exception when duplicate_object then null;
end
$roles$;
do $roles$
begin
  create role authenticated nologin;
exception when duplicate_object then null;
end
$roles$;
do $roles$
begin
  create role service_role nologin bypassrls;
exception when duplicate_object then null;
end
$roles$;

create schema if not exists extensions;
create schema if not exists vault;

create table public.petugas (
  id text primary key,
  nama text not null,
  username text not null unique,
  peran text not null,
  mode text,
  wilayah text,
  kontak text,
  status text not null default 'Aktif',
  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now()
);

create table public.pilkades_operational_data (
  dataset_key text not null,
  record_key text not null,
  data jsonb not null default '{}'::jsonb,
  is_deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (dataset_key, record_key)
);

create or replace function public.atur_password_petugas(p_petugas_id text, p_password text)
returns boolean
language sql
security definer
set search_path = pg_catalog, public
as $password$
  select p_petugas_id is not null and p_password is not null and length(p_password) >= 6;
$password$;

-- Existing coordinator accounts for the explicit candidate mapping migration.
insert into public.petugas(id,nama,username,peran,mode,wilayah,status)
values
  ('ADMIN-TEST','Admin Uji','admin-test','Admin Pusat','office','Kantor Panitia','Aktif'),
  ('ADMIN-PANITIA-TEST','Administrator Panitia Uji','admin-panitia-test','Administrator Panitia','office','Kantor Panitia','Aktif'),
  ('COORD-01','Koordinator Calon 01','koord01','Koordinator Team Pemenangan','pemantau-pemenangan','Seluruh TPS','Aktif'),
  ('COORD-02','Koordinator Calon 02','koord02','Koordinator Team Pemenangan','pemantau-pemenangan','Seluruh TPS','Aktif'),
  ('CALON-01','Calon Kepala Desa 01','calon01','Calon Kepala Desa','calon','Seluruh TPS','Aktif');
