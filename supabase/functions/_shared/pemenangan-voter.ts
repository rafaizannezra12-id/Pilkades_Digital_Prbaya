export function minimalTps(source: Record<string, unknown>, recordKey: string) {
  const tpsId = String(source.id ?? "").trim() || recordKey.trim();
  const rawNumber = String(source.nomor ?? source.noTps ?? source.kode ?? "")
    .replace(/^TPS\s*/i, "")
    .trim();
  const number = Number(rawNumber);
  if (!tpsId || !Number.isSafeInteger(number) || number < 1) {
    throw new Error("invalid_parent_tps_reference");
  }
  // The source label field is inconsistent in the current master dataset.
  // Derive the display label from the authoritative numeric TPS field.
  const label = "TPS " + String(number).padStart(3, "0");
  return { tps_id: tpsId, tps_number: number, tps_label: label };
}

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
  if (!tps) throw new Error("parent_voter_has_unknown_tps_reference");
  return {
    nama: source.nama ?? "",
    nik: maskNik(source.nik),
    dusun: source.dusun ?? "",
    alamat: source.alamat ?? "",
    jenisKelamin: source.jenisKelamin ?? source.jenis_kelamin ?? source.jk ?? "",
    tpsId,
    tpsNumber: tps?.number ?? 0,
    tpsLabel: tps?.label ?? "",
  };
}
