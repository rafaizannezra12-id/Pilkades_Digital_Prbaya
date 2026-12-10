import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function makeToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Metode tidak diizinkan." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return reply({ error: "Konfigurasi server belum lengkap." }, 500);

    const db = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "login") {
      const username = String(body?.username || "").trim().toLowerCase();
      const password = typeof body?.password === "string" ? body.password : "";
      if (!username || !password) return reply({ error: "Username dan password wajib diisi." }, 400);

      const { data: petugas, error: profileError } = await db.from("petugas")
        .select("id, nama, username, peran, mode, wilayah, kontak, status")
        .ilike("username", username)
        .maybeSingle();

      if (profileError) {
        console.error("Lookup petugas:", profileError.message);
        return reply({ error: "Gagal membaca akun petugas." }, 500);
      }
      if (!petugas) return reply({ error: "Username atau password tidak sesuai." }, 401);
      if (String(petugas.status || "").toLowerCase() !== "aktif") {
        return reply({ error: "Akun ini nonaktif. Hubungi Admin Panitia." }, 403);
      }

      const { data: cocok, error: verifyError } = await db.rpc(
        "verifikasi_password_petugas",
        { p_petugas_id: petugas.id, p_password: password },
      );
      if (verifyError) {
        console.error("Verifikasi password:", verifyError.message);
        return reply({ error: "Verifikasi password di server gagal." }, 500);
      }
      if (cocok !== true) return reply({ error: "Username atau password tidak sesuai." }, 401);

      const token = makeToken();
      const tokenHash = await sha256(token);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const { error: sessionError } = await db.from("petugas_sesi").insert({
        petugas_id: petugas.id,
        token_hash: tokenHash,
        berlaku_sampai: expiresAt,
      });
      if (sessionError) {
        console.error("Simpan sesi:", sessionError.message);
        return reply({ error: "Password benar, tetapi sesi login gagal dibuat." }, 500);
      }

      return reply({ token, petugas });
    }

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return reply({ error: "Sesi petugas diperlukan." }, 401);

    const tokenHash = await sha256(token);
    const { data: session, error: sessionError } = await db.from("petugas_sesi")
      .select("petugas_id, berlaku_sampai, petugas:petugas_id(id, nama, username, peran, mode, wilayah, kontak, status)")
      .eq("token_hash", tokenHash)
      .gt("berlaku_sampai", new Date().toISOString())
      .maybeSingle();

    if (sessionError || !session || !session.petugas ||
        String(session.petugas.status || "").toLowerCase() !== "aktif") {
      return reply({ error: "Sesi tidak valid atau telah berakhir." }, 401);
    }

    if (action === "me") return reply({ petugas: session.petugas });
    if (action === "list") {
      const role = String(session.petugas.peran || "").toLowerCase();
      if (!role.includes("admin") && !role.includes("panitia")) {
        return reply({ error: "Hanya Panitia aktif yang boleh melihat akun petugas." }, 403);
      }
      const { data, error } = await db.from("petugas")
        .select("id, nama, username, peran, mode, wilayah, kontak, status")
        .order("dibuat_pada", { ascending: true });
      if (error) return reply({ error: "Gagal membaca akun petugas." }, 500);
      return reply({ petugas: data || [] });
    }

    return reply({ error: "Aksi tidak dikenal." }, 400);
  } catch (error) {
    console.error("login-username:", error);
    return reply({ error: "Terjadi kesalahan pada server." }, 500);
  }
});
