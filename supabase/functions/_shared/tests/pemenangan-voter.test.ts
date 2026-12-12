import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { maskNik, minimalTps, minimalVoter } from "../pemenangan-voter.ts";

Deno.test("masks NIK before the snapshot leaves the parent Edge Function", () => {
  assertEquals(maskNik("5201010101011234"), "5201********1234");
  assertEquals(maskNik("12345678"), "1234*5678");
  assertEquals(maskNik("1234"), "");
});

Deno.test("snapshot payload contains only minimum voter fields", () => {
  const row = minimalVoter({
    nama: "Pemilih",
    nik: "5201010101011234",
    dusun: "Dusun A",
    alamat: "Alamat A",
    tpsId: "TPS-ID-001",
    tanggalLahir: "1990-01-01",
    nomorTelepon: "0812345678",
  }, new Map([["TPS-ID-001", { number: 1, label: "TPS 001" }]]));
  assertEquals(row.nik, "5201********1234");
  assertEquals(row.tpsNumber, 1);
  assertEquals(row.tpsLabel, "TPS 001");
  assertEquals("tanggalLahir" in row, false);
  assertEquals("nomorTelepon" in row, false);
});

Deno.test("TPS label is derived from authoritative number, not stale source label", () => {
  assertEquals(
    minimalTps({ id: "TPS-ID-001", nomor: "TPS 001", label: "TPS 002" }, "record-1"),
    { tps_id: "TPS-ID-001", tps_number: 1, tps_label: "TPS 001" },
  );
});

Deno.test("TPS master row without a valid number is rejected", () => {
  let threw = false;
  try { minimalTps({ id: "TPS-ID-001", nomor: "unknown" }, "record-1"); } catch { threw = true; }
  assertEquals(threw, true);
});
