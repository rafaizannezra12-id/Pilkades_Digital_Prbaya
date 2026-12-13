import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { maskNik, safeVoter } from "../src/index.ts";

Deno.test("masks voter NIK before it enters Team D1", () => {
  assertEquals(maskNik("5201010101011234"), "5201********1234");
  assertEquals(maskNik("12345678"), "1234*5678");
  assertEquals(maskNik("1234"), "");
  assertEquals(maskNik("5201********1234"), "5201********1234");
});

Deno.test("stores only minimal voter fields and masked NIK", () => {
  const row = safeVoter({
    nama: "Contoh Pemilih",
    nik: "5201010101011234",
    dusun: "Dusun A",
    alamat: "Jalan Contoh",
    jenisKelamin: "L",
    tpsId: "TPS-ID-001",
    tpsNumber: 1,
    tanggal_lahir: "1990-01-01",
    nomor_telepon: "08123456789",
    rahasia_lain: "tidak boleh ikut",
  });
  assertEquals(row.nama, "Contoh Pemilih");
  assertEquals(row.nik, "5201********1234");
  assertEquals(row.tpsId, "TPS-ID-001");
  assertEquals(row.jenisKelamin, "L");
  assertEquals("tanggal_lahir" in row, false);
  assertEquals("nomor_telepon" in row, false);
  assertEquals("rahasia_lain" in row, false);
});

Deno.test("rejects voter without a TPS assignment", () => {
  assertThrows(() => safeVoter({ nama: "Tanpa TPS", nik: "5201010101011234" }), Error, "tps_assignment_required");
});
