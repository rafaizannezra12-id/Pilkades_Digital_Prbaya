create or replace function public.pilkades_public_dps_recap()
returns jsonb
language sql
security definer
set search_path = public
as $function$
with base as (
  select
    data->'row' as r,
    coalesce(nullif(btrim(data->'row'->>'klpDusun'), ''), 'Tidak diketahui') as dusun,
    coalesce(nullif(btrim(data->'row'->>'kategoriData'), ''), 'Tidak dikategorikan') as kategori,
    coalesce(nullif(btrim(data->'row'->>'jk'), ''), 'Tidak diketahui') as jk,
    nullif(btrim(data->'row'->>'_alasan'), '') as alasan,
    upper(btrim(coalesce(data->'row'->>'kategoriData', ''))) as kategori_key,
    upper(btrim(coalesce(data->'row'->>'ket', ''))) as ket_key,
    nullif(btrim(coalesce(data->'row'->>'disabilitas', '')), '') as disabilitas_value
  from public.pilkades_operational_data
  where dataset_key = 'dps' and is_deleted = false
),
summary as (
  select
    count(*)::int as total_record,
    count(*) filter (where alasan is null)::int as tanpa_alasan,
    count(*) filter (where alasan is not null)::int as bermasalah,
    count(*) filter (where dusun = 'Tidak diketahui')::int as dusun_tidak_diketahui,
    count(*) filter (where jk = 'Tidak diketahui')::int as jk_tidak_diketahui
  from base
),
dusun_grouped as (
  select
    dusun as nama,
    count(*)::int as jml,
    count(*) filter (where upper(btrim(jk)) in ('L','LAKI-LAKI','LAKI LAKI'))::int as l,
    count(*) filter (where upper(btrim(jk)) in ('P','PEREMPUAN'))::int as p,
    count(*) filter (where kategori_key = 'PEMILIH BARU')::int as pemilih_baru,
    count(*) filter (where ket_key = 'LN')::int as ln,
    count(*) filter (where disabilitas_value is not null)::int as disabilitas,
    count(*) filter (where ket_key = 'PINDAH DOMISILI')::int as pindah_domisili,
    count(*) filter (where ket_key = 'MENINGGAL')::int as meninggal,
    count(*) filter (where alasan is null)::int as tanpa_alasan,
    count(*) filter (where alasan is not null)::int as bermasalah
  from base
  group by dusun
),
dusun_rows as (
  select
    nama, jml, l, p,
    (jml - pemilih_baru - ln - disabilitas)::int as dp4,
    pemilih_baru, ln, disabilitas, pindah_domisili, meninggal,
    (jml - pindah_domisili - meninggal)::int as tot_dps,
    tanpa_alasan, bermasalah,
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
kategori_rows as (
  select kategori as nama, count(*)::int as total,
    count(*) filter (where alasan is null)::int as tanpa_alasan,
    count(*) filter (where alasan is not null)::int as bermasalah
  from base group by kategori order by kategori
),
jk_rows as (
  select jk as nama, count(*)::int as total
  from base group by jk order by jk
),
alasan_rows as (
  select alasan as nama, count(*)::int as total
  from base where alasan is not null group by alasan order by count(*) desc, alasan
)
select jsonb_build_object(
  'total_record', summary.total_record,
  'tanpa_alasan', summary.tanpa_alasan,
  'bermasalah', summary.bermasalah,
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
  'jenis_masalah', coalesce((select jsonb_agg(to_jsonb(alasan_rows)) from alasan_rows), '[]'::jsonb)
)
from summary cross join totals;
$function$;