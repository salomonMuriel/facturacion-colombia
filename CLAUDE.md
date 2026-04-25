# CLAUDE.md — facturacion-colombia

A Claude skill that scaffolds Colombian electronic-invoicing systems for SMBs. The skill orchestrates discovery → code generation → habilitación; the *generated* per-client repos run a NestJS chassis that submits UBL 2.1 XML to DIAN. `@scalia/dian-core` is a sibling package on its own timeline.

**Operating mode:** desarrollo propio (self-certification). NOT Proveedor Tecnológico, NOT reverse-engineering DIAN's portal.

## The 6-phase flow the skill orchestrates

1. **Discovery** — interview consultant → `client.yaml`
2. **Plan** — written, awaits consultant approval
3. **Generate** — per-client repo from templates + client.yaml
4. **Pruebas** — set de pruebas against DIAN habilitación
5. **Habilitación** — DIAN portal click-by-click
6. **Cutover** — flip `MODE=produccion`, smoke-test, monitor 48h

## Locked decisions (don't relitigate)

### Project
- npm scope: `@scalia`
- License: `UNLICENSED`, no `LICENSE` file
- Telemetry v1: **omitted** — cp/* is the canonical visibility layer
- Client owns the running per-client instance from DIAN's POV; Scalia owns templates + dian-core and operates on the client's behalf

### Stack
- Chassis: NestJS 10, Prisma 5, Zod (validators-as-types)
- Queue: pg-boss (Postgres-only — no Redis container per instance)
- Manual-entry UI adapter: React SPA bundled into the NestJS container (NOT Next.js)
- Templating: Handlebars
- Logging: nestjs-pino
- Runtime tool: `@swc-node/register` — NOT `tsx` (esbuild doesn't emit decorator metadata; NestJS DI silently fails)
- Workspace: npm-style (`"workspaces": [...]` in root); chassis depends on dian-core via `"*"`, NOT `workspace:*`

### Architectural patterns from Step 6
- **cp/v1 contract is locked.** v1 is "additive forever." Hand-written YAML at `skills/facturacion-colombia/reference/control-plane-contract.openapi.yaml` is canonical; chassis e2e test ajv-validates every response against it. **Never auto-generate the spec from `@nestjs/swagger`** — drift would be silent.
- **DianAdapter seam:** interface + DI factory picks `RealDianAdapter` (wraps `@scalia/dian-core`) vs `StubDianAdapter` from `DIAN_CORE_STUB` env. cp/* code paths never see the env flag.
- **Idempotency-Key:** Postgres `IdempotencyKey` table; lazy reap on lookup, no cron.
- **Invoice state machine:** typed `canTransition` table + `InvoiceService.transition` is the only mutation entry point. Not XState.
- **Notifications:** deferred entirely. `/cp/v1/events` is the canonical channel. Don't ship Slack / email / webhook delivery until a consumer needs it.
- **Cross-module init order:** register pg-boss workers in `OnApplicationBootstrap`, NOT `OnModuleInit`. With `@Global` modules, NestJS doesn't guarantee `onModuleInit` ordering.

### Architectural patterns from Step 7
- **Adapter packaging seam.** Adapters are files-only trees under `templates/adapters/<name>/src/` mirroring the per-client `src/adapter/<name>/` layout. Adapters import the chassis as `@scalia/facturacion-instance/adapter-sdk` — resolves via npm-workspace symlink in dev and Node package self-reference once the adapter is copied into the chassis. Adapter dirs are workspace packages only because they carry dev-only deps + an e2e harness; the generator (Step 8) copies `src/` and `README.md` and ignores `package.json`/`tsconfig.json`/`scripts/`/`sample/`/`test/`.
- **Adapter SDK barrel:** `nest-base/src/adapter-sdk.ts` is the only entry point exposed by the chassis's `"exports"` map. Re-exports `CanonicalInvoiceSchema`, `Adapter`, `InvoiceService`, `InvoiceModule`, `EventsService`, `KnownEventType`. Don't import chassis internals from adapters by relative path.
- **Adapter failure events:** `adapter.invoice_failed` (per-invoice) and `adapter.file_failed` (whole-file) are part of the cp/v1 event taxonomy. Per-invoice ingest errors and whole-file parse errors emit one of these via `EventsService`. P2002 (already-ingested) is silent — info-log only, no event.
- **Configurable column mapping (excel-watcher):** `EXCEL_WATCHER_COLUMN_MAP` is a JSON string mapping canonical fields to spreadsheet column letters. Defaults match `templates/adapters/excel-watcher/sample/invoices-template.xlsx`. Multi-line invoices = consecutive rows sharing `(prefix, number)`; first row is canonical for header fields.

## Repo layout

```
facturacion-colombia/
├── packages/
│   └── dian-core/              @scalia/dian-core — stub; built on a separate timeline
├── skills/facturacion-colombia/
│   ├── SKILL.md                skill entry point
│   ├── reference/              phase docs + the cp/v1 OpenAPI YAML (canonical)
│   ├── templates/
│   │   ├── nest-base/          chassis (Step 6 — DONE)
│   │   ├── adapters/           one folder per source-system adapter
│   │   ├── deployment/         docker-compose, Caddyfile, .env.example.template
│   │   ├── runbook.template.md per-client operational README
│   │   └── pruebas-scenarios/  JSON test scenarios
│   ├── scripts/
│   │   ├── generate.ts         the generator
│   │   └── validate-config.ts
│   └── examples/
└── HANDOFF.md                  long-form original handoff
```

## Build status

| Step | Scope | Status |
|---|---|---|
| 1–4 | Planning, scaffolding, migration runbook | DONE |
| 5 | Control-plane contract (OpenAPI + design notes) | DONE |
| 6 | nest-base chassis | DONE |
| 7 | excel-watcher adapter | DONE |
| 8 | Generator + validate-config (gate) | NEXT |
| 9 | Deployment templates (docker-compose, Caddyfile, .env.example.template) | |
| 10 | Per-client runbook (`runbook.template.md`) | |
| 11 | Pruebas scenarios | |
| 12 | Remaining reference docs (plan-template, generation, pruebas-runbook, pruebas-troubleshooting, habilitacion-walkthrough, cutover, anexo-tecnico-essentials) | |
| 13+ | Remaining adapters (manual-entry-ui first), examples, end-to-end skill testing | |

## How to work in this repo

- **Plan-mode every gated step.** High-leverage decisions (contracts, schemas, architectural seams) get their own planning round. Don't bundle Step N with Step N+1.
- **Lean by default.** A previous nest-base plan was rejected for over-engineering. When in doubt, present the leaner option. Don't ship abstractions for hypothetical future requirements.
- **Engage substantively on pushback.** "Why X not Y?" wants a defense or a real change of position, not restatement.
- **Ownership framing in runbooks/READMEs.** The client owns the running instance. Use phrasing like "you, the client, are the issuer; we operate this on your behalf."
- **Don't extend the cp/v1 contract.** Surface contradictions and stop.
- **Don't extend `CanonicalInvoiceSchema`** without surfacing it — it's the adapter contract.
- **No `.template` files inside `nest-base/`.** Per-client values are env-driven. Templating belongs to deployment templates and the generator.
- **Adapters import the chassis only via `@scalia/facturacion-instance/adapter-sdk`.** Don't reach into chassis internals by relative path; if the adapter needs something the SDK doesn't expose, add it to `nest-base/src/adapter-sdk.ts` and the `"exports"` map.

## Where to find what

| Need | File |
|---|---|
| Project context / build order | `HANDOFF.md` |
| Skill phases + flow | `skills/facturacion-colombia/SKILL.md` |
| Phase 1 questionnaire + `client.yaml` schema | `skills/facturacion-colombia/reference/discovery-questionnaire.md` |
| Why desarrollo propio | `skills/facturacion-colombia/reference/operating-modes.md` |
| Migration playbook | `skills/facturacion-colombia/reference/migration-from-provider.md` |
| cp/v1 spec (canonical) | `skills/facturacion-colombia/reference/control-plane-contract.openapi.yaml` |
| cp/v1 design notes | `skills/facturacion-colombia/reference/control-plane-contract.md` |
| dian-core OSS reading list | `skills/facturacion-colombia/reference/dian-core-references.md` |
| Chassis source | `skills/facturacion-colombia/templates/nest-base/` |
| Chassis adapter interfaces | `skills/facturacion-colombia/templates/nest-base/src/{canonical.ts,adapter.ts,invoices/invoice.service.ts}` |
| Adapter SDK barrel (importable as `@scalia/facturacion-instance/adapter-sdk`) | `skills/facturacion-colombia/templates/nest-base/src/adapter-sdk.ts` |
| First adapter (excel-watcher) | `skills/facturacion-colombia/templates/adapters/excel-watcher/` |
| dian-core stub interface | `packages/dian-core/src/index.ts` |
| Auto-memory | `~/.claude/projects/-Users-salomonmuriel-git-facturacion-colombia/memory/` |

## Memory

`MEMORY.md` in the auto-memory directory indexes everything. Especially relevant:
- `feedback_lean_scaffolding.md` — default to smallest correct structure
- `feedback_planning_workflow.md` — gated decisions get their own rounds
- `feedback_pushback_invited.md` — engage substantively
- `project_decisions.md` — locked stack/tooling + chassis runtime decisions (incl. queue, OpenAPI source, dian-core stub seam, idempotency, state machine, notifications, logging, pruebas runner, swc-node, cross-module init)
- `project_dian_core_direction.md` — Scalia builds dian-core; not wrapping `dian-sdk-node`
- `project_ownership_framing.md` — client owns the instance
