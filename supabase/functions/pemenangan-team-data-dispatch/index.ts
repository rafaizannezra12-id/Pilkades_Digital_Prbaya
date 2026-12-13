import { minimalTps, minimalVoter } from "../_shared/pemenangan-voter.ts";

const encoder = new TextEncoder();
const PAGE_SIZE = 250;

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

async function parentRequest(url: string, serviceKey: string) {
  return await fetch(url, {
    headers: { apikey: serviceKey, authorization: "Bearer " + serviceKey },
  });
}

async function loadTps(supabaseUrl: string, serviceKey: string) {
  const query = new URLSearchParams({
    select: "record_key,data",
    dataset_key: "eq.daftar_tps",
    is_deleted: "eq.false",
    order: "record_key.asc",
    limit: "100",
  });
  const response = await parentRequest(supabaseUrl + "/rest/v1/pilkades_operational_data?" + query, serviceKey);
  if (!response.ok) throw new Error("parent_tps_export_failed_http_" + response.status);
  const rows = await response.json() as Array<{ record_key: string; data: Record<string, unknown> }>;
  const byId = new Map<string, { number: number; label: string }>();
  const numbers = new Set<number>();
  const records = rows.map((row) => {
    const tps = minimalTps(row.data ?? {}, row.record_key);
    if (byId.has(tps.tps_id) || numbers.has(tps.tps_number)) throw new Error("parent_tps_reference_duplicate");
    byId.set(tps.tps_id, { number: tps.tps_number, label: tps.tps_label });
    numbers.add(tps.tps_number);
    return tps;
  });
  if (!records.length || records.length !== rows.length) throw new Error("parent_tps_reference_empty_or_invalid");
  return { records, byId };
}

async function getExpectedCount(supabaseUrl: string, serviceKey: string) {
  const query = new URLSearchParams({
    select: "record_key",
    dataset_key: "eq.dpt_aktif",
    is_deleted: "eq.false",
    limit: "1",
  });
  const response = await fetch(supabaseUrl + "/rest/v1/pilkades_operational_data?" + query, {
    headers: { apikey: serviceKey, authorization: "Bearer " + serviceKey, Prefer: "count=exact" },
  });
  if (!response.ok) throw new Error("parent_dpt_preflight_failed_http_" + response.status);
  const rows = await response.json() as Array<{ record_key: string }>;
  const parts = (response.headers.get("content-range") || "").split("/");
  const count = parts.length === 2 ? Number(parts[1]) : 0;
  if (!rows.length || !Number.isSafeInteger(count) || count < 1) {
    throw new Error("parent_dpt_snapshot_empty_or_exact_count_unavailable");
  }
  return count;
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
  if (!supabaseUrl || !teamWorkerUrl || !importSecret) {
    return json({ error: "server_configuration_incomplete" }, 500);
  }

  try {
    const input = await req.json().catch(() => ({})) as {
      action?: string; batch_id?: string; offset?: number; expected_count?: number;
    };
    const action = input.action;

    if (action === "gender_page") {
      const offset = input.offset;
      const expectedCount = input.expected_count;
      if (!Number.isSafeInteger(offset) || (offset as number) < 0 ||
          !Number.isSafeInteger(expectedCount) || (expectedCount as number) < 1) {
        return json({ error: "invalid_gender_page_request" }, 400);
      }
      const currentCount = await getExpectedCount(supabaseUrl, serviceKey);
      if (currentCount !== expectedCount) throw new Error("parent_dpt_count_changed_during_gender_refresh");
      const query = new URLSearchParams({
        select: "record_key,data",
        dataset_key: "eq.dpt_aktif",
        is_deleted: "eq.false",
        order: "record_key.asc",
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      const source = await parentRequest(supabaseUrl + "/rest/v1/pilkades_operational_data?" + query, serviceKey);
      if (!source.ok) throw new Error("parent_dpt_gender_export_failed_http_" + source.status);
      const rows = await source.json() as Array<{ record_key: string; data: Record<string, unknown> }>;
      if (!rows.length || (offset as number) >= expectedCount) throw new Error("parent_dpt_gender_page_empty_or_out_of_range");
      const records = rows.map((row) => {
        if (!row.record_key) throw new Error("parent_dpt_gender_record_key_missing");
        const raw = String(row.data?.jenisKelamin ?? row.data?.jenis_kelamin ?? row.data?.jk ?? "").trim().toUpperCase();
        const jenisKelamin = ["L", "LAKI-LAKI", "LAKI LAKI"].includes(raw) ? "L"
          : ["P", "PEREMPUAN"].includes(raw) ? "P" : "";
        return { record_key: row.record_key, jenisKelamin };
      });
      if ((offset as number) + records.length > expectedCount) throw new Error("parent_dpt_gender_page_exceeds_expected_count");
      const complete = (offset as number) + records.length === expectedCount;
      const body = JSON.stringify({ records, complete });
      const delivered = await fetch(teamWorkerUrl + "/internal/import/voter-gender", {
        method: "POST",
        headers: { "content-type": "application/json", "x-team-import-signature": await sign(body, importSecret) },
        body,
      });
      if (!delivered.ok) {
        const detail = (await delivered.text()).slice(0, 1000);
        throw new Error("team_voter_gender_update_failed_http_" + delivered.status + ":" + detail);
      }
      const downstream = await delivered.json().catch(() => ({})) as Record<string, unknown>;
      return json({
        success: true, action: "gender_page", offset, records_sent: records.length,
        next_offset: (offset as number) + records.length, expected_records: expectedCount,
        complete, downstream,
      });
    }

    if (action === "initialize") {
      const [{ records: tpsRecords }, expectedVoterCount] = await Promise.all([
        loadTps(supabaseUrl, serviceKey),
        getExpectedCount(supabaseUrl, serviceKey),
      ]);
      const batchId = crypto.randomUUID();
      const body = JSON.stringify({
        batch_id: batchId,
        expected_voter_count: expectedVoterCount,
        expected_tps_count: tpsRecords.length,
        records: tpsRecords,
      });
      const response = await fetch(teamWorkerUrl + "/internal/import/tps", {
        method: "POST",
        headers: { "content-type": "application/json", "x-team-import-signature": await sign(body, importSecret) },
        body,
      });
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 1000);
        throw new Error("team_tps_import_failed_http_" + response.status + ":" + detail);
      }
      return json({
        success: true, action: "initialized", batch_id: batchId,
        expected_records: expectedVoterCount, tps_records: tpsRecords.length, page_size: PAGE_SIZE,
      });
    }

    if (action === "page") {
      const batchId = String(input.batch_id ?? "");
      const offset = input.offset;
      const expectedCount = input.expected_count;
      if (!/^[0-9a-f-]{36}$/i.test(batchId) ||
          !Number.isSafeInteger(offset) || (offset as number) < 0 ||
          !Number.isSafeInteger(expectedCount) || (expectedCount as number) < 1) {
        return json({ error: "invalid_page_request" }, 400);
      }

      const [tps, currentCount] = await Promise.all([
        loadTps(supabaseUrl, serviceKey),
        getExpectedCount(supabaseUrl, serviceKey),
      ]);
      if (currentCount !== expectedCount) throw new Error("parent_dpt_count_changed_during_dispatch");

      const query = new URLSearchParams({
        select: "record_key,data",
        dataset_key: "eq.dpt_aktif",
        is_deleted: "eq.false",
        order: "record_key.asc",
        limit: String(PAGE_SIZE),
        offset: String(offset),
      });
      const source = await parentRequest(supabaseUrl + "/rest/v1/pilkades_operational_data?" + query, serviceKey);
      if (!source.ok) throw new Error("parent_dpt_export_failed_http_" + source.status);
      const rows = await source.json() as Array<{ record_key: string; data: Record<string, unknown> }>;
      if (!rows.length || (offset as number) >= expectedCount) throw new Error("parent_dpt_page_empty_or_out_of_range");

      const records = rows.map((row) => {
        if (!row.record_key) throw new Error("parent_dpt_record_key_missing");
        return { record_key: row.record_key, data: minimalVoter(row.data ?? {}, tps.byId) };
      });
      if ((offset as number) + records.length > expectedCount) throw new Error("parent_dpt_page_exceeds_expected_count");
      const complete = (offset as number) + records.length === expectedCount;
      const body = JSON.stringify({
        batch_id: batchId, expected_count: expectedCount, records, complete,
      });
      const delivered = await fetch(teamWorkerUrl + "/internal/import/voters", {
        method: "POST",
        headers: { "content-type": "application/json", "x-team-import-signature": await sign(body, importSecret) },
        body,
      });
      if (!delivered.ok) {
        const detail = (await delivered.text()).slice(0, 1000);
        throw new Error("team_voter_batch_failed_http_" + delivered.status + ":" + detail);
      }
      const downstream = await delivered.json().catch(() => ({})) as Record<string, unknown>;
      return json({
        success: true, action: "page", batch_id: batchId, offset,
        records_sent: records.length, next_offset: (offset as number) + records.length,
        expected_records: expectedCount, complete, downstream,
      });
    }

    return json({ error: "unsupported_action" }, 400);
  } catch (error) {
    console.error("pemenangan-team-data-dispatch", error);
    return json({ error: error instanceof Error ? error.message : "dispatch_failed" }, 500);
  }
});
