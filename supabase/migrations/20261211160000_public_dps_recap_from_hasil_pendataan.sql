create or replace function public.pilkades_public_dps_recap()
returns jsonb
language sql
security definer
set search_path = public
as $function$
with manifest as (
  select data
  from public.pilkades_operational_data
  where dataset_key = 'hasil_pendataan'
    and record_key = 'current:manifest'
    and is_deleted = false
  order by version desc
  limit 1
),
snapshot_rows as (
  select item.value as r
  from manifest m
  join public.pilkades_operational_data chunk
    on chunk.dataset_key = 'hasil_pendataan'
   and chunk.is_deleted = false
   and chunk.record_key like (
     'current:v' || coalesce(m.data->>'generation','') || ':rows:%'
   )
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(chunk.data->'rows') = 'array'
      then chunk.data->'rows' else '[]'::jsonb end
  ) as item(value)
),
base as (
  select
    coalesce(nullif(btrim(r->>'klpDusun'), ''), 'Tidak diketahui') as dusun,
    upper(btrim(coalesce(r->>'kategoriData',''))) as kategori_key,
    coalesce(nullif(btrim(r->>'kategoriData'), ''), 'Tidak dikategorikan') as kategori,
    upper(btrim(coalesce(r->>'jk',''))) as jk_key,
    coalesce(nullif(btrim(r->>'jk'), ''), 'Tidak diketahui') as jk,
    upper(btrim(coalesce(r->>'ket',''))) as ket_key,
    nullif(btrim(coalesce(r->>'disabilitas','')), '') as disabilitas_value
  from snapshot_rows
),
dusun_grouped as (
  select
    dusun as nama,
    count(*)::int as jml,
    count(*) filter (where jk_key in ('L','LAKI-LAKI','LAKI LAKI'))::int as l,
    count(*) filter (where jk_key in ('P','PEREMPUAN'))::int as p,
    count(*) filter (where kategori_key = 'PEMILIH BARU')::int as pemilih_baru,
    count(*) filter (where ket_key = 'LN')::int as ln,
    count(*) filter (where disabilitas_value is not null)::int as disabilitas,
    count(*) filter (where ket_key = 'PINDAH DOMISILI')::int as pindah_domisili,
    count(*) filter (where ket_key = 'MENINGGAL')::int as meninggal
  from base
  group by dusun
),
dusun_rows as (
  select
    nama, jml, l, p,
    (jml - pemilih_baru - ln - disabilitas)::int as dp4,
    pemilih_baru, ln, disabilitas, pindah_domisili, meninggal,
    (jml - pindah_domisili - meninggal)::int as tot_dps,
    jml as total
  from dusun_grouped
),
totals as (
  select
    coalesce(sum(jml),0)::int as total_jml,
    coalesce(sum(l),0)::int as total_l,
    coalesce(sum(p),0)::int as total_p,
    coalesce(sum(dp4),0)::int as total_dp4,
    coalesce(sum(pemilih_baru),0)::int as total_pemilih_baru,
    coalesce(sum(ln),0)::int as total_ln,
    coalesce(sum(disabilitas),0)::int as total_disabilitas,
    coalesce(sum(pindah_domisili),0)::int as total_pindah_domisili,
    coalesce(sum(meninggal),0)::int as total_meninggal,
    coalesce(sum(tot_dps),0)::int as total_dps
  from dusun_rows
),
summary as (
  select
    count(*)::int as total_record,
    count(*) filter (where dusun = 'Tidak diketahui')::int as dusun_tidak_diketahui,
    count(*) filter (where jk = 'Tidak diketahui')::int as jk_tidak_diketahui
  from base
),
kategori_rows as (
  select kategori as nama, count(*)::int as total
  from base group by kategori order by kategori
),
jk_rows as (
  select jk as nama, count(*)::int as total
  from base group by jk order by jk
)
select jsonb_build_object(
  'snapshot_ready', summary.total_record > 0,
  'total_record', summary.total_record,
  'tanpa_alasan', summary.total_record,
  'bermasalah', 0,
  'dusun_tidak_diketahui', summary.dusun_tidak_diketahui,
  'jk_tidak_diketahui', summary.jk_tidak_diketahui,
  'jumlah_dusun', (select count(*) from dusun_rows where nama <> 'Tidak diketahui'),
  'total_jml', totals.total_jml,
  'total_l', totals.total_l,
  'total_p', totals.total_p,
  'total_dp4', totals.total_dp4,
  'total_pemilih_baru', totals.total_pemilih_baru,
  'total_ln', totals.total_ln,
  'total_disabilitas', totals.total_disabilitas,
  'total_pindah_domisili', totals.total_pindah_domisili,
  'total_meninggal', totals.total_meninggal,
  'total_dps', totals.total_dps,
  'per_dusun', coalesce((select jsonb_agg(to_jsonb(dusun_rows) order by nama) from dusun_rows), '[]'::jsonb),
  'per_kategori', coalesce((select jsonb_agg(to_jsonb(kategori_rows)) from kategori_rows), '[]'::jsonb),
  'per_jenis_kelamin', coalesce((select jsonb_agg(to_jsonb(jk_rows)) from jk_rows), '[]'::jsonb),
  'jenis_masalah', '[]'::jsonb
)
from summary cross join totals;
$function$;
