const cors = {
  "Access-Control-Allow-Origin": "null",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}


async function callRpc<T>(url: string, apiKey: string, name: string, args: Record<string, unknown>) {
  const response = await fetch(url.replace(/\/$/, "") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const payload = response.ok ? await response.json().catch(() => null) : null;
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    return { data: null as T | null, error: new Error(name + " returned HTTP " + response.status + (detail ? ": " + detail.slice(0, 300) : "")) };
  }
  return { data: payload as T, error: null };
}

const encoder = new TextEncoder();
function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function signBody(body: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body))));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const endpoint = Deno.env.get("IDENTITY_WORKER_URL");
  const eventSecret = Deno.env.get("IDENTITY_EVENT_SECRET");
  if (!url || !serviceKey || !endpoint || !eventSecret) {
    return response({ error: "Server configuration incomplete" }, 500);
  }

  // This function is deployed without gateway JWT verification. Authenticate
  // the caller with the secret API key in apikey; sb_secret keys are not JWTs.
  if (req.headers.get("apikey") !== serviceKey) {
    return response({ error: "Unauthorized" }, 401);
  }

  try {
    const { data: events, error } = await callRpc<Array<Record<string, unknown>>>(url, serviceKey, "pemenangan_identity_claim_events", { p_limit: 25 });
    if (error) throw new Error("Outbox claim failed: " + error.message);

    let delivered = 0;
    let failed = 0;
    for (const event of events ?? []) {
      const payload = event.payload as Record<string, unknown>;
      const eventBody = event.event_type === "account.upsert"
        ? {
            event_id: event.event_id,
            type: event.event_type,
            account: {
              id: payload.petugas_id,
              nama: payload.nama,
              username: payload.username,
              peran: payload.peran,
              mode: payload.mode ?? null,
              wilayah: payload.wilayah ?? null,
              status: payload.status,
            },
          }
        : {
            event_id: event.event_id,
            type: event.event_type,
            petugas_id: payload.petugas_id,
          };
      const body = JSON.stringify(eventBody);
      try {
        const signature = await signBody(body, eventSecret);
        const upstream = await fetch(endpoint.replace(/\/$/, "") + "/internal/account-sync", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Identity-Signature": signature },
          body,
        });
        if (!upstream.ok) throw new Error("Identity endpoint returned HTTP " + upstream.status);
        const ack = await callRpc<unknown>(url, serviceKey, "pemenangan_identity_ack_event", {
          p_event_id: event.event_id, p_error: null,
        });
        if (ack.error) throw new Error("Outbox ack failed: " + ack.error.message);
        delivered++;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Unknown dispatch error";
        await callRpc<unknown>(url, serviceKey, "pemenangan_identity_ack_event", {
          p_event_id: event.event_id, p_error: message,
        });
        failed++;
      }
    }
    return response({ claimed: (events ?? []).length, delivered, failed });
  } catch (err) {
    console.error("pemenangan-identity-dispatch:", err);
    return response({ error: "Dispatch failed" }, 500);
  }
});
