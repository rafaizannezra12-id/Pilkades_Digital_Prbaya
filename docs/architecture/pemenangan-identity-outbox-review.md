# Parent account outbox — review proposal

This directory contains a **proposal only**. It is not applied to Supabase and does not replace or edit the deployed `login-username` function.

## What it does

- Database triggers enqueue profile changes from `public.petugas`: insert and relevant updates produce `account.upsert`.
- Deleting an account produces `account.delete` only if a delete trigger is added; see the implementation note below.
- Inserts/updates of `petugas_kredensial.password_hash` enqueue `account.password_changed` with only `petugas_id`.
- The outbox never stores passwords, password hashes, Vault IDs, or decrypted secrets.
- A separate Edge Function claims batches, signs the exact JSON body with HMAC-SHA256, sends it to the isolated identity Worker, then acknowledges success or schedules retry with backoff.

## Important implementation notes before approval

1. The current account-delete code deletes `petugas_kredensial` first and then `petugas`. The profile trigger must enqueue `account.delete` using `OLD.id`. Add and review that trigger before applying this proposal.
2. The identity Worker event handler must accept the exact payload shape emitted here. Confirm its `account.upsert` parser maps `petugas_id` to its internal `petugasId` and copies only the approved profile fields. Confirm it accepts `account.password_changed` and `account.delete`.
3. Add a delete trigger:
   - `AFTER DELETE ON public.petugas`
   - enqueue event type `account.delete`, `petugas_id = OLD.id`, payload `{"petugas_id": OLD.id}`.
4. Set Edge Function secrets only after the user approves resource provisioning: `IDENTITY_WORKER_URL`, `IDENTITY_EVENT_SECRET`. Existing Supabase service-role key is server-side only.
5. Invoke dispatcher using a trusted server-side scheduler with service-role authorization. Do not call it from browser/mobile clients.
6. Configure the dispatcher with JWT verification enabled. Restrict invocation to the scheduler/authorized backend; do not expose a public unauthenticated trigger.
7. Verify retry, duplicate delivery, account deletion, status disable, role/scope change, and password change in a non-production test environment before production approval.

## Files

- `supabase/proposals/pemenangan-identity-outbox.sql`: review-only DDL proposal.
- `supabase/functions/pemenangan-identity-dispatch/index.ts`: draft dispatcher.

No migration has been applied and no Edge Function has been deployed.
