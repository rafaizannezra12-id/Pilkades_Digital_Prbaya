# Pemenangan Identity Bridge (isolated development scaffold)

This is an additive, non-production Cloudflare Worker scaffold for a dedicated identity bridge. It does not modify the existing Supabase Edge Functions, protected applications, production secrets, or any deployed service.

## Runtime contract

- `POST /v1/login`: accepts `{username,password,app:"team"|"monitor"}`. Looks up the active profile in the parent Supabase `petugas` table and calls only `verifikasi_password_petugas(p_petugas_id,p_password)`. It never reads `petugas_kredensial.password_hash` and never reads decrypted Vault passwords.
- `POST /v1/session/check`: accepts `{app:"team"|"monitor"}` and validates an opaque 15-minute token against the dedicated D1 session registry, requested app scope, role, and mirrored account status.
- `POST /v1/logout`: revokes the current token.
- `POST /internal/account-sync`: accepts HMAC-signed events with a unique `event_id`: `account.upsert`, `account.password_changed`, `account.revoke`, and `account.delete`. Duplicate event IDs are ignored. This is not connected to the parent app yet.

## D1

Apply `schema.sql` to a newly created, dedicated D1 database only after explicit approval. Never point this binding at an existing production database.

## Required Worker secrets/bindings

- `DB`: dedicated D1 database binding.
- `SUPABASE_URL`: parent project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: server-side secret only; never expose to browser/mobile.
- `IDENTITY_EVENT_SECRET`: independent random secret shared with the future parent outbox publisher.
- `ALLOWED_ORIGINS`: comma-separated exact app origins. Do not use wildcard origins with credentialed requests.

## Security notes and known next steps

- Session tokens are random opaque values; only SHA-256 hashes are stored.
- Tokens expire in 15 minutes. Clients must call session check every 10–15 seconds while active and lock protected screens if validation cannot be completed for 30 seconds.
- Account changes must be sent by a transactional outbox in the parent app. Until that producer is implemented and verified, account changes other than login-time profile refresh are not guaranteed to propagate immediately.
- Role and scope are re-evaluated from the parent profile at login. Any changed mirrored profile field (including role or region) revokes existing sessions; password-change events also revoke sessions.
- The HMAC event endpoint uses the dedicated identity event secret. The parent event producer must sign the exact raw request body. Each event must include a unique `event_id`; processed IDs are persisted to reject retries/replays.
- The Worker currently supports only the identity boundary. Team and Monitor still need their own independent databases/APIs and one-way Team-to-Monitor aggregation.
- Do not deploy or create cloud resources until the owner explicitly approves resource provisioning and production integration.

## Role mapping

- `tim pemenangan` -> Team app.
- `koordinator team pemenangan`, `calon kepala desa`, `admin pusat` -> Monitor app.

## Automated tests

Run locally with Deno 2:

```sh
deno check src/index.ts
deno test tests
```

GitHub Actions workflow `.github/workflows/pemenangan-identity-tests.yml` runs the type check and contract tests on changes to this service. These are unit/contract tests only; they do not replace D1 integration tests or a full end-to-end test against a disposable Supabase project.
