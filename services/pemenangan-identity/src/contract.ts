export type IdentityApp = "team" | "monitor";
export type IdentityAccount = {
  id: string;
  nama: string;
  username: string;
  peran: string;
  mode: string | null;
  wilayah: string | null;
  status: string;
};

export const normalize = (value: unknown) =>
  String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");

export function appForRole(role: string): IdentityApp | null {
  if (normalize(role) === "tim pemenangan") return "team";
  if (["koordinator team pemenangan", "koordinator team pemantau", "calon kepala desa", "admin pusat", "pemantau", "pemantau calon", "pemantau pemenangan"].includes(normalize(role))) return "monitor";
  return null;
}

export type IdentityEvent =
  | { event_id: string; type: "account.upsert"; account: IdentityAccount }
  | { event_id: string; type: "account.password_changed" | "account.delete" | "account.revoke"; petugas_id: string };

export function mapIdentityEvent(input: unknown): IdentityEvent {
  if (!input || typeof input !== "object") throw new Error("invalid_event");
  const event = input as Record<string, unknown>;
  const eventId = typeof event.event_id === "string" ? event.event_id.trim() : "";
  if (!eventId || eventId.length > 128) throw new Error("event_id_required");
  if (event.type === "account.upsert") {
    const raw = event.account && typeof event.account === "object" ? event.account as Record<string, unknown> : {};
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    const nama = typeof raw.nama === "string" ? raw.nama : "";
    const username = typeof raw.username === "string" ? raw.username : "";
    const peran = typeof raw.peran === "string" ? raw.peran : "";
    const status = typeof raw.status === "string" ? raw.status : "";
    if (!id || !nama || !username || !peran || !status) throw new Error("invalid_account_payload");
    return {
      event_id: eventId,
      type: "account.upsert",
      account: {
        id, nama, username, peran, status,
        mode: typeof raw.mode === "string" ? raw.mode : null,
        wilayah: typeof raw.wilayah === "string" ? raw.wilayah : null,
      },
    };
  }
  if (["account.password_changed", "account.delete", "account.revoke"].includes(String(event.type))) {
    const petugasId = typeof event.petugas_id === "string" ? event.petugas_id.trim() : "";
    if (!petugasId) throw new Error("petugas_id_required");
    return { event_id: eventId, type: event.type as "account.password_changed" | "account.delete" | "account.revoke", petugas_id: petugasId };
  }
  throw new Error("invalid_event");
}

export async function verifyEventSignature(raw: string, supplied: string, secret: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/i.test(supplied) || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signature = Uint8Array.from(supplied.match(/../g)!.map((part) => parseInt(part, 16)));
  return await crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(raw));
}
