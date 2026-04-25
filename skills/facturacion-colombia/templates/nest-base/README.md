# nest-base — chassis template

This is the per-client chassis the `facturacion-colombia` skill clones for every generated client repo. It implements the `/cp/v1/*` control-plane contract against a stub `@scalia/dian-core`, and is meant to run end-to-end on its own before any concrete adapter is plugged in.

## Local dev

Requires Node ≥ 22, npm, and a Postgres reachable at `DATABASE_URL` (Docker is the easy path).

From the monorepo root, install once for the whole workspace:

```bash
npm install
```

Then from inside `skills/facturacion-colombia/templates/nest-base/`:

```bash
docker run -d --name nb-pg -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=facturacion -p 5432:5432 postgres:16
cp .env.example .env
# INSTANCE_ID must be a valid UUID; everything else has a sensible dev default
sed -i.bak "s/^INSTANCE_ID=.*/INSTANCE_ID=$(uuidgen | tr '[:upper:]' '[:lower:]')/" .env && rm .env.bak
npm run prisma:generate
npm run prisma:deploy
npm run dev
```

`npm run dev` boots NestJS via `@swc-node/register` so decorator metadata + parameter properties (NestJS DI, the dian-core stub) work without a build step.

## Smoke against the cp/v1 contract

```bash
KEY=dev-control-plane-key

curl -s -H "X-Control-Plane-Key: $KEY" :3000/cp/v1/health  | jq
curl -s -H "X-Control-Plane-Key: $KEY" :3000/cp/v1/info    | jq
curl -s :3000/cp/v1/health   # → 401 problem+json, code=unauthorized
```

## Tests

The chassis ships a single end-to-end script that:

- loads `../../reference/control-plane-contract.openapi.yaml`
- supertests every endpoint
- validates each response against the schema with ajv
- walks a fake invoice through the full pipeline (ingest → sign → submit → accepted) against the stub adapter
- exercises auth, pagination bounds, retry-on-accepted (no-op), retry-on-non-retryable (409), and not-found

```bash
npm run test:e2e
```

Requires the same Postgres + `.env` setup as `npm run dev`.

## Pruebas runner

`scripts/run-pruebas.ts` boots the same NestJS app context (no HTTP server) and runs JSON scenarios from `PRUEBAS_DIR` through the canonical → dian → persist pipeline. With `DIAN_CORE_STUB=true`, every scenario passes — this proves wiring, not DIAN compliance. Real scenarios + real `@scalia/dian-core` land later.

```bash
npm run pruebas
# "No scenarios directory at ./pruebas-scenarios; nothing to run."
```

## Architecture

| File | Purpose |
|---|---|
| `src/main.ts` | Bootstrap; pino logger; global ProblemFilter |
| `src/app.module.ts` | Wires `CoreModule` (Prisma/Queue/Events), `DianModule`, `InvoiceModule`, `ControlPlaneModule`; configures pino genReqId to set `X-Request-Id` + `X-Instance-Id` headers |
| `src/canonical.ts` | Canonical invoice Zod schema + types (what adapters emit) |
| `src/adapter.ts` | Abstract `Adapter` interface — concrete adapters land in generator-rendered repos |
| `src/dian/dian.adapter.ts` | `DianAdapter` interface + `RealDianAdapter` (wraps `@scalia/dian-core`) + `StubDianAdapter` (synthetic CUFE, canned accepted) |
| `src/dian/dian.module.ts` | Factory picks impl from `DIAN_CORE_STUB` env |
| `src/queue.service.ts` | pg-boss wrapper; `invoice.sign` + `invoice.submit` queues |
| `src/events.service.ts` | Persists events to the `Event` table; surfaced via `/cp/v1/events` |
| `src/invoices/invoice-state.ts` | `canTransition` table + retryable-status set |
| `src/invoices/invoice.service.ts` | Ingest, transition, retry, sign job handler, submit job handler |
| `src/control-plane/` | `/cp/v1/*` controller + service + cursor pagination |
| `src/common/auth.guard.ts` | `X-Control-Plane-Key` constant-time compare |
| `src/common/problem.filter.ts` | RFC 7807 `application/problem+json`; maps every error code in the spec |

`InvoiceService` registers its sign/submit workers in `OnApplicationBootstrap`, after `QueueService` has finished starting pg-boss. Don't move worker registration into `OnModuleInit` — module init order across `@Global` boundaries isn't guaranteed.

## Deploying a real instance

When the generator wires this template into a per-client repo:

- Adapters live under `src/adapter/<name>/` and call `InvoiceService.ingest`.
- Set `DIAN_CORE_STUB=false`, supply `DIAN_CERT_PATH`, `DIAN_CERT_PASSWORD`, `DIAN_SOFTWARE_ID`, `DIAN_SOFTWARE_PIN`, and (for habilitación) `DIAN_TEST_SET_ID`.
- Provide a long-lived `CONTROL_PLANE_API_KEY` (rotated by re-deploy + fleet-registry update).

Real `@scalia/dian-core` is a separate project on its own timeline. Until it lands, every method on the `Real*` classes throws `not implemented in skill scope`.
