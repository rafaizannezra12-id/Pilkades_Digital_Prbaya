const encoder = new TextEncoder();

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sign(raw: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(raw))));
}

function minimalVoter(source: Record<string, unknown>) {
  return {
    nama: source.nama ?? "",
    nik: source.nik ?? "",
    dusun: source.dusun ?? "",
    alamat: source.alamat ?? "",
    tpsId: source.tpsId ?? source.tps_id ?? source.tps ?? "",
    tpsLabel: source.tpsLabel ?? source.tps_label ?? "",
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const triggerSecret = Deno.env.get("TEAM_IMPORT_TRIGGER_SECRET") ?? "";
  const supplied = req.headers.get("x-team-import-trigger") ?? "";
  if (!triggerSecret || supplied !== triggerSecret) return json({ error: "unauthorized" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const teamWorkerUrl = Deno.env.get("TEAM_WORKER_URL")?.replace(/\/$/, "");
  const importSecret = Deno.env.get("TEAM_IMPORT_SECRET");
  if (!supabaseUrl || !serviceKey || !teamWorkerUrl || !importSecret) {
    return json({ error: "server_configuration_incomplete" }, 500);
  }

  try {
    const batchId = crypto.randomUUID();
    const pageSize = 500;
    let offset = 0;
    let totalSent = 0;
    let batches = 0;
    while (true) {
      const query = new URLSearchParams({
        select: "record_key,data",
        dataset_key: "eq.dpt_aktif",
        is_deleted: "eq.false",
        order: "record_key.asc",
        limit: String(pageSize),
        offset: String(offset),
      });
      const source = await fetch(supabaseUrl + "/rest/v1/pilkades_operational_data?" + query, {
        headers: { apikey: serviceKey, authorization: "Bearer " + serviceKey },
      });
      if (!source.ok) throw new Error("parent_dpt_export_failed_http_" + source.status);
      const rows = await source.json() as Array<{ record_key: string; data: Record<string, unknown> }>;
      const complete = rows.length < pageSize;
      const records = rows.map((row) => ({
        record_key: row.record_key,
        data: minimalVoter(row.data ?? {}),
      }));
      const body = JSON.stringify({ batch_id: batchId, records, complete });
      const signature = await sign(body, importSecret);
      const delivered = await fetch(teamWorkerUrl + "/internal/import/voters", {
        method: "POST",
        headers: { "content-type": "application/json", "x-team-import-signature": signature },
        body,
      });
      if (!delivered.ok) throw new Error("team_import_failed_http_" + delivered.status);
      totalSent += records.length;
      batches++;
      if (complete) break;
      offset += rows.length;
    }
    return json({ success: true, batch_id: batchId, records_sent: totalSent, batches });
  } catch (error) {
    console.error("pemenangan-team-data-dispatch", error);
    return json({ error: error instanceof Error ? error.message : "dispatch_failed" }, 500);
  }
});
