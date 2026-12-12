import { appForRole, mapIdentityEvent, normalize, verifyEventSignature } from "../src/contract.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function assertThrows(fn: () => unknown, message: string) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  assert(threw, message);
}

Deno.test("role mapping grants only intended app scopes", () => {
  assert(appForRole("Tim Pemenangan") === "team", "Team role must map to team app");
  assert(appForRole("Koordinator Team Pemenangan") === "monitor", "Coordinator must map to monitor app");
  assert(appForRole("Calon Kepala Desa") === "monitor", "Candidate must map to monitor app");
  assert(appForRole("Admin Pusat") === "monitor", "Admin pusat must map to monitor app");
  assert(appForRole("Petugas KPPS") === null, "KPPS must not map to either isolated app");
  assert(appForRole("Admin") === null, "Generic admin must not be granted a scope");
});

Deno.test("role normalization is case and whitespace insensitive", () => {
  assert(normalize("  TIM   PEMENANGAN ") === "tim pemenangan", "Role normalization failed");
});

Deno.test("upsert event maps only approved identity fields", () => {
  const mapped = mapIdentityEvent({
    event_id: "event-1",
    type: "account.upsert",
    account: {
      id: "PTG-001", nama: "Petugas Uji", username: "uji01", peran: "Tim Pemenangan",
      mode: "team-pemenangan", wilayah: "TPS 001", status: "Aktif",
      password: "must-not-copy", password_hash: "must-not-copy", password_secret_id: "must-not-copy",
    },
  });
  assert(mapped.type === "account.upsert", "Expected upsert event");
  assert(mapped.account.id === "PTG-001", "Account ID missing");
  assert(!("password" in mapped.account), "Password must never enter identity payload");
  assert(!("password_hash" in mapped.account), "Password hash must never enter identity payload");
  assert(!("password_secret_id" in mapped.account), "Vault secret ID must never enter identity payload");
});

Deno.test("password, revoke and delete events require only petugas_id", () => {
  for (const type of ["account.password_changed", "account.revoke", "account.delete"] as const) {
    const event = mapIdentityEvent({ event_id: "evt-" + type, type, petugas_id: "PTG-002" });
    assert(event.type === type, "Event type mismatch");
    assert(event.petugas_id === "PTG-002", "Account ID mismatch");
  }
});

Deno.test("invalid event payloads are rejected", () => {
  assertThrows(() => mapIdentityEvent(null), "Null event must fail");
  assertThrows(() => mapIdentityEvent({ type: "account.delete", petugas_id: "PTG-1" }), "Missing event ID must fail");
  assertThrows(() => mapIdentityEvent({ event_id: "x", type: "account.delete" }), "Missing petugas ID must fail");
  assertThrows(() => mapIdentityEvent({ event_id: "x", type: "account.upsert", account: { id: "PTG-1" } }), "Incomplete account must fail");
  assertThrows(() => mapIdentityEvent({ event_id: "x", type: "unknown" }), "Unknown event type must fail");
});

Deno.test("HMAC signature accepts exact body and rejects tampering", async () => {
  const raw = JSON.stringify({ event_id: "evt-1", type: "account.delete", petugas_id: "PTG-1" });
  const secret = "test-only-independent-secret";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const signature = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  assert(await verifyEventSignature(raw, signature, secret), "Valid signature should pass");
  assert(!(await verifyEventSignature(raw + " ", signature, secret)), "Modified body must fail");
  assert(!(await verifyEventSignature(raw, signature, "wrong-secret")), "Wrong secret must fail");
  assert(!(await verifyEventSignature(raw, "not-a-signature", secret)), "Malformed signature must fail");
});
