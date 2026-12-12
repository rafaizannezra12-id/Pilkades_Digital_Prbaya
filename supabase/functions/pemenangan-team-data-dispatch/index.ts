import { minimalTps, minimalVoter } from "../_shared/pemenangan-voter.ts";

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

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!serviceKey || req.headers.get("authorization") !== "Bearer " + serviceKey) {
    return json({ error: "unauthorized" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  const teamWorkerUrl = Deno.env.get("TEAM_WORKER_URL")?.replace(/\/$/, "");
  const importSecret = Deno.env.get("TEAM_IMPORT_SECRET");
  if (!supabaseUrl || !serviceKey || !teamWorkerUrl || !importSecret) {
    return json({ error: "server_configuration_incomplete" }, 500);
  }

  try {
    const tpsQuery = new URLSearchParams({
      select: "record_key,data",
      dataset_key: "eq.daftar_tps",
      is_deleted: "eq.false",
      order: "record_key.asc",
      limit: "100",
    });
    const tpsResponse = await fetch(supabaseUrl + "/rest/v1/pilkades_operational_data?" + tpsQuery, {
      headers: { apikey: serviceKey, authorization: "Bearer " + serviceKey },
    });
    if (!tpsResponse.ok) throw new Error("parent_tps_export_failed_http_" + tpsResponse.status);
    const tpsRows = await tpsResponse.json() as Array<{ record_key: string; data: Record<string, unknown> }>;
    const tpsById = new Map<string, { number: number; label: string }>();
    const tpsNumbers = new Set<number>();
    const tpsRecords = tpsRows.map((row) => {
      const tps = minimalTps(row.data ?? {}, row.record_key);
      if (tpsById.has(tps.tps_id) || tpsNumbers.has(tps.tps_number)) throw new Error("parent_tps_reference_duplicate");
      tpsById.set(tps.tps_id, { number: tps.tps_number, label: tps.tps_label });
      tpsNumbers.add(tps.tps_number);
      return tps;
    });
    if (!tpsRecords.length || tpsRecords.length !== tpsRows.length) throw new Error("parent_tps_reference_empty_or_invalid");

    // Validate the DPT source before changing the Team Worker's TPS reference.
    const preflightQuery = new URLSearchParams({
      select: "record_key",
      dataset_key: "eq.dpt_aktif",
      is_deleted: "eq.false",
      limit: "1",
    });
    const preflight = await fetch(supabaseUrl + "/rest/v1/pilkades_operational_data?" + preflightQuery, {
      headers: { apikey: serviceKey, authorization: "Bearer " + serviceKey, Prefer: "count=exact" },
    });
    if (!preflight.ok) throw new Error("parent_dpt_preflight_failed_http_" + preflight.status);
    const preflightRows = await preflight.json() as Array<{ record_key: string }>;
    const countParts = (preflight.headers.get("content-range") || "").split("/");
    const expectedVoterCount = countParts.length === 2 ? Number(countParts[1]) : 0;
    if (!preflightRows.length || !Number.isSafeInteger(expectedVoterCount) || expectedVoterCount < 1) throw new Error("parent_dpt_snapshot_empty_or_exact_count_unavailable");

    const batchId = crypto.randomUUID();
    const tpsBody = JSON.stringify({ batch_id: batchId, expected_voter_count: expectedVoterCount, expected_tps_count: tpsRecords.length, records: tpsRecords });
    const tpsSignature = await sign(tpsBody, importSecret);
    const tpsImport = await fetch(teamWorkerUrl + "/internal/import/tps", {
      method: "POST",
      headers: { "content-type": "application/json", "x-team-import-signature": tpsSignature },
      body: tpsBody,
    });
    if (!tpsImport.ok) {\n      const downstreamBody = (await tpsImport.text()).slice(0, 1000);\n      throw new Error("team_tps_import_failed_http_" + tpsImport.status + ":" + downstreamBody);\n    }

    const pageSize = 250;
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
      if (offset === 0 && rows.length === 0) throw new Error("parent_dpt_snapshot_empty_refusing_to_replace_team_dataset");
      const complete = rows.length < pageSize;
      const records = rows.map((row) => {
        if (!row.record_key) throw new Error("parent_dpt_record_key_missing");
        return { record_key: row.record_key, data: minimalVoter(row.data ?? {}, tpsById) };
      });
      const body = JSON.stringify({ batch_id: batchId, expected_count: expectedVoterCount, records, complete });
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
    if (totalSent !== expectedVoterCount) throw new Error("parent_dpt_export_count_changed_during_dispatch");
    return json({ success: true, batch_id: batchId, records_sent: totalSent, expected_records: expectedVoterCount, tps_records: tpsRecords.length, batches });
  } catch (error) {
    console.error("pemenangan-team-data-dispatch", error);
    return json({ error: error instanceof Error ? error.message : "dispatch_failed" }, 500);
  }
});
