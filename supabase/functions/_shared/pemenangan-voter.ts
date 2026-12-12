export function maskNik(raw: unknown): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length < 8) return "";
  return digits.slice(0, 4) + "*".repeat(Math.max(1, digits.length - 8)) + digits.slice(-4);
}

export function minimalVoter(
  source: Record<string, unknown>,
  tpsById: Map<string, { number: number; label: string }>,
) {
  const tpsId = String(source.tpsId ?? source.tps_id ?? source.tps ?? "");
  const tps = tpsById.get(tpsId);
  return {
    nama: source.nama ?? "",
    nik: maskNik(source.nik),
    dusun: source.dusun ?? "",
    alamat: source.alamat ?? "",
    tpsId,
    tpsNumber: tps?.number ?? 0,
    tpsLabel: tps?.label ?? "",
  };
}
