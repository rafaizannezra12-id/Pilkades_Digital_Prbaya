# Parent account outbox — review proposal

This directory contains a **proposal only**. It is not applied to Supabase and does not replace or edit the deployed `login-username` function.

## What it does

- Database triggers enqueue profile changes from `public.petugas`: insert and relevant updates produce `account.upsert`.
- Deleting an account produces `account.delete` using the deleted row ID.
- Inserts/updates of `petugas_kredensial.password_hash` enqueue `account.password_changed` with only `petugas_id`.
- The outbox never stores passwords, password hashes, Vault IDs, or decrypted secrets.
- A separate Edge Function claims batches, signs the exact JSON body with HMAC-SHA256, sends it to the isolated identity Worker, then acknowledges success or schedules retry with backoff.

## Important implementation notes before approval

1. The proposal now includes the `AFTER DELETE ON public.petugas` trigger and uses the dedicated `pemenangan_private` schema to avoid changing privileges on a generic `private` schema.
2. The identity Worker maps `payload.petugas_id` into its internal account `id` field and accepts `account.password_changed` and `account.delete` events.
3. Set Edge Function secrets only after explicit approval: `IDENTITY_WORKER_URL` and `IDENTITY_EVENT_SECRET`. Keep the Supabase service-role key server-side only.
4. Invoke the dispatcher only from the trusted Identity Worker scheduler using server-side service-role authorization; do not call it from browser/mobile clients.
5. Keep Edge Function JWT verification enabled. Do not expose an unauthenticated public trigger.
6. Verify retry, duplicate delivery, account deletion, status disable, role/scope change, and password change in a non-production test environment before production approval.

## Files

- `supabase/proposals/pemenangan-identity-outbox.sql`: review-only DDL proposal.
- `supabase/functions/pemenangan-identity-dispatch/index.ts`: draft dispatcher.

No migration has been applied and no Edge Function has been deployed.
