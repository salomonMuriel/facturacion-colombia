# Handoff: facturacion-colombia Skill

This document is context for Claude Code to continue building a Claude skill for deploying electronic invoicing systems to Colombian SMBs. A previous Claude Opus session did the planning and started drafting; you're picking up from there.

## Read this first

You are building a **Claude skill** — a folder containing a `SKILL.md` and supporting files that, when loaded into a Claude session, lets that Claude orchestrate a complex workflow. Skills follow Anthropic's skill-creator conventions: SKILL.md has YAML frontmatter (`name`, `description`) followed by markdown instructions, with bundled `reference/`, `templates/`, `scripts/`, and `examples/` directories loaded on demand via progressive disclosure.

**The skill being built does not itself submit invoices to DIAN.** It scaffolds a per-client NestJS service that consumes the sibling `@scalia/dian-core` package at `packages/dian-core/`. The skill's job is discovery → code generation → deployment scaffolding → walking the consultant through DIAN habilitación. dian-core is built on a separate timeline (notes below in §6).

## 1. The business context

Colombia requires *facturación electrónica* — every invoice must be submitted to DIAN (the tax authority) as a digitally-signed UBL 2.1 XML document. DIAN recognizes three operating modes:

1. **Software propio (desarrollo propio)** — company self-certifies its own invoicing software. No middleman. This is what the skill targets.
2. **Proveedor Tecnológico (PT)** — third-party certified providers (Siigo, Alegra, Loggro) charge SMBs monthly fees to submit on their behalf.
3. **Facturación Gratuita DIAN** — DIAN's free portal, manual entry only, designed for very low volume.

Most Colombian SMBs are on a PT and paying significant monthly fees. The user is a consultancy that wants to migrate clients off PTs onto desarrollo propio, where each client owns and operates their own software (instance built by the consultancy). No per-invoice fees, no provider lock-in.

**Self-certification is real and supported by DIAN.** It is not a workaround. Each client passes DIAN's automated *set de pruebas* (test suite) once per software version, then submits directly to DIAN's SOAP web service under their own NIT and certificate.

The user explicitly considered "reverse-engineering DIAN's free portal" earlier in planning. **Do not pursue that path** — it's automating circumvention of access controls on a tax authority's system, with real legal exposure. The previous Claude pushed back on this and the user agreed to use desarrollo propio instead. If the user re-raises the reverse-engineering idea, push back the same way.

## 2. The vision and why architecture matters

This skill is **the first of a planned set of Claude skills covering all areas of a Colombian SMB's operations** (nómina electrónica, RADIAN, contabilidad, etc.). The user is building a consultant network that uses these skills to deploy and operate fleets of per-client systems.

A future centralized UI will monitor and control all these per-client deployments across all skill domains. Therefore: **every system this skill generates must expose a fixed control-plane HTTP contract** (`/cp/*` endpoints) that the future UI will speak. Defining this contract carefully now is the highest-leverage decision in the project. See §5.

## 3. Decisions already made

These are settled. Don't relitigate unless you find a concrete blocker:

| Decision | Choice | Why |
|---|---|---|
| Operating mode | Desarrollo propio (self-certification) | Avoids PT certification cost and legal liability |
| Stack for generated services | Node.js + NestJS | User's stated preference |
| Deployment model | Consultant-hosted, one instance per client | User's stated preference |
| Habilitación scope | Skill assumes client arrives habilitado, but **does** include set de pruebas runbook (every new software must pass pruebas, even for migrations) | DIAN re-certifies on operating mode change |
| DIAN core | Sibling `@scalia/dian-core` package, pinned per-client | Allows independent update cadence |
| Discovery format | YAML (`client.yaml`) | Human-readable, version-controllable |
| Phases | 6: Discovery → Plan → Generate → Pruebas → Habilitación → Cutover | Linear with explicit consultant approval gates |

## 4. What's already drafted

In `started-files/`:

- **`SKILL.md`** — the main skill entry point, fully drafted. YAML frontmatter with name and description, then the body covering when to use, hard prerequisites, the 6-phase flow, and the file structure. Use this as-is unless you find issues.
- **`discovery-questionnaire.md`** — Phase 1 reference, fully drafted. Six question groups with conversational rules and the complete `client.yaml` output schema.
- **`operating-modes.md`** — reference doc explaining the three DIAN modes and why we pick desarrollo propio.

A fourth file (`migration-from-provider.md`) was started but cut off mid-draft. You'll need to finish it. The cutoff was in the "Step-by-step migration timeline" table — continue from day -9 onward.

## 5. The control-plane contract — design this carefully

Every generated service exposes the same authenticated HTTP API. **This is the foundation for the future centralized UI and for future skills (nómina, RADIAN, etc.) to compose.** Get it right.

Minimum surface (refine, don't shrink):

```
GET  /cp/health          — service up, DB up, DIAN reachable, cert valid,
                           days until cert expiry, numbering range remaining
GET  /cp/info            — client NIT, skill version, dian-core version,
                           deployed timestamp, adapter type, mode (pruebas/produccion)
GET  /cp/invoices        — paginated list (status, from, to filters)
                           statuses: draft, signed, submitted, accepted, rejected, contingency
GET  /cp/invoices/:id    — full record incl. signed XML, PDF, DIAN response, CUFE
POST /cp/invoices/:id/retry — for failed submissions
GET  /cp/queue           — pending/failed counts
GET  /cp/events          — append-only event log
POST /cp/webhooks/test   — connectivity verification for the future UI
```

**Output an OpenAPI 3.1 spec** (`reference/control-plane-contract.openapi.yaml`) as the canonical contract. The skill enforces this contract — the NestJS template implements it identically across all clients.

Auth: per-instance API key in `X-Control-Plane-Key` header. Generated at deployment, stored in the client's `.env`, returned to the consultant as part of the generation output.

Think about: pagination convention (cursor vs offset), error response shape, idempotency keys for retries, rate limiting, and how a future UI multiplexes across many instances. Write design notes alongside the OpenAPI spec.

## 6. The dian-core package — sibling package, built by Scalia, not wrapped

`@scalia/dian-core` is a sibling package living at `packages/dian-core/` in this monorepo. **Scalia builds it themselves** — it is not a wrapper around any existing library. Building it remains out of scope for the skill build itself (this skill consumes it; building it is a separate project on a separate timeline), but it lives in the same repo so versioning and interface co-evolution stay coherent.

### Why build it ourselves (and not wrap `dian-sdk-node`)

The closest existing Node port is `lopezsoft/ubl21dian` (npm: `dian-sdk-node`). Wrapping it was considered and rejected:

- It's a small project (≈3 stars, 1 maintainer). Concentrating Scalia's entire compliance story on a single-maintainer dependency is unacceptable risk.
- We need to control update cadence. When DIAN ships Anexo Técnico 2.0 we cannot wait on an upstream maintainer.
- The signing/SOAP infrastructure is foundational for the planned future skills (nómina electrónica, RADIAN, contabilidad). It needs to be ours.
- Building it forces us to actually understand DIAN's quirks instead of treating them as a black box. That understanding pays dividends every time something fails in pruebas.

### Reference implementations to study

All MIT-licensed. Read them, learn from them, mirror their architecture. **Do not copy code verbatim** — build clean from DIAN's official documentation (Anexo Técnico 1.9, Caja de Herramientas, Resolución 000165/2023) with these as guides for "how others solved this."

| Repo | Language | Use as |
|---|---|---|
| `lopezsoft/ubl21dian` (npm: `dian-sdk-node`) | TypeScript | Primary architectural reference. Facade + Command pattern is good. `SendTestSetAsyncCommand` shows the set-de-pruebas flow. Release notes (e.g. v3.6.2 truncation-vs-rounding fix) document the kind of subtle correctness issues to watch. |
| `bit4bit/facho` | Python | Spec-correctness oracle. When Anexo Técnico is ambiguous, check how facho handled it. Most spec-faithful of the four. |
| `stenfrank/ubl21dian` | PHP | Battle-tested original the Node port descends from. Cross-reference when the Node port looks suspicious. |
| `helbertDev3c/tc-ubl21dian` | PHP | Same family as stenfrank, broader user base. Cross-check. |

A separate doc, `skills/facturacion-colombia/reference/dian-core-references.md`, maps specific dian-core problems to which repo to study for that problem.

### Escape hatch

The `DianClient` interface that the skill's templates compile against should mirror `dian-sdk-node`'s shape closely enough that the templates would work against either. If our own dian-core hits an unexpected blocker mid-build, the skill can temporarily depend on `dian-sdk-node` to unblock while ours catches up.

### What dian-core does

- **UBL 2.1 builder** per Anexo Técnico 1.9 — handles factura de venta, nota crédito, nota débito, documento soporte. All IVA/INC/ReteFuente/ReteIVA/ReteICA combinations.
- **XAdES-EPES signer** — signs XML with the client's `.p12`/`.pfx` certificate per DIAN's signing policy. Highest technical risk; mature reference implementations are in Java and PHP. **Likely to use a Java helper subprocess.** The dian-core public interface must not leak whether signing happens in-process or via subprocess — that's an implementation detail dian-core must remain free to change.
- **SOAP client** — submits to DIAN's `SendBillSync` / `SendBillAsync` / `GetStatus` endpoints (both habilitación and producción environments). Handles WSSE security headers.
- **CUFE generator + validator** — computes CUFE locally and verifies DIAN's response.
- **PDF representation generator** — required by DIAN; must include CUFE QR code and specific fields.
- **Contingency mode** — when DIAN unreachable, generate with contingency CUDE, queue for later (within 48h window).
- **Event documents** — acuse de recibo, recibo del bien/servicio, aceptación expresa/tácita (for RADIAN título-valor flow).

### Anexo Técnico 1.9 specifics dian-core must respect

- Currency must be COP for the invoice; foreign currency goes in separate `TotalesCop` module
- Issue date must equal day of expedition (no backdating/post-dating)
- New tax codes: INPP, IBUA, ICUI (healthy taxes)
- Operation types 22 and 32 (notes without referenced documents) eliminated — every note must reference an existing invoice via NumFac/CUFE/Fecha emisión
- Contingency retry policy: retry after 5s, two more attempts at 5s intervals, after 15s total expedite without prior validation

Reference: DIAN's "Caja de Herramientas" at https://www.dian.gov.co/impuestos/factura-electronica/documentacion/Paginas/documentacion-tecnica.aspx and Anexo Técnico 1.9 PDF.

### What stays the same

- The skill's templates assume `import { DianClient, UblBuilder, XadesSigner } from '@scalia/dian-core'` works.
- dian-core has independent versioning, CHANGELOG, and release cadence. Generated client repos pin a specific dian-core version in `client.yaml`.
- Building dian-core is a separate project; this skill build does not wait on it. Until dian-core is ready, the skill ships with stub interfaces in `packages/dian-core/src/index.ts` (`throw new Error('not implemented in skill scope')`) so the skill's templates compile.

## 7. What to build — full task list

### 7.1 Finish the reference docs

- [ ] `reference/migration-from-provider.md` — finish the cut-off draft. Cover: parallel vs cutover strategies (decision already framed in started draft), numbering range options (new prefijo recommended), certificate sourcing edge cases (PT cert may not transfer), historical invoice retention (5-year requirement), step-by-step timeline (continue from day -9).
- [ ] `reference/plan-template.md` — Phase 2 output format. The skill produces a written plan based on `client.yaml` for the consultant to approve before code generation. Should state: chosen adapter, target environment progression, special cases requiring pruebas scenarios, manual steps for the consultant, estimated time/iterations.
- [ ] `reference/generation.md` — Phase 3 step-by-step generation procedure. How `scripts/generate.ts` assembles the per-client repo from templates + client.yaml.
- [ ] `reference/control-plane-contract.md` + `reference/control-plane-contract.openapi.yaml` — see §5.
- [ ] `reference/pruebas-runbook.md` — Phase 4. How the consultant runs `npm run pruebas` against DIAN's habilitación environment. Standard scenarios (2 facturas, 1 NC, 1 ND) plus optional ones based on `casos_especiales`.
- [ ] `reference/pruebas-troubleshooting.md` — common failures and fixes. Schema validation errors, signature errors, range mismatch, etc.
- [ ] `reference/habilitacion-walkthrough.md` — Phase 5. Click-by-click DIAN portal walkthrough. Two flows: new habilitación and mode change (for migrations).
- [ ] `reference/cutover.md` — Phase 6. Going to producción. Pre-flight checklist, single-invoice smoke test, source adapter activation, 48-hour monitoring.
- [ ] `reference/anexo-tecnico-1.9-essentials.md` — key facts the generated code must respect (the bullets in §6 above, expanded).
- [ ] `reference/dian-core-references.md` — maps dian-core sub-problems (XAdES, CUFE, contingency, SOAP, etc.) to the OSS implementations that solved them well. Reading list for whoever picks up dian-core.
- [ ] Adapter-specific reference docs ship as the README *inside* each `templates/adapters/<name>/` directory, not as separate files in `reference/`. Each covers: data model, extraction approach, follow-up discovery questions, mapping to canonical invoice format, known gotchas.

### 7.2 NestJS base template

Build `templates/nest-base/` — the skeleton common to all generated services. Use NestJS 10+ with TypeScript. Modules:

```
src/
├── main.ts
├── app.module.ts
├── canonical/         — canonical invoice TS types + Zod validators
├── adapter/           — abstract Adapter interface (each concrete adapter implements it)
├── dian/              — thin wrapper around @scalia/dian-core
├── control-plane/     — implements the OpenAPI contract from §5
├── storage/           — signed XML, PDF, CUFE log; pluggable (local FS / S3)
├── notifications/     — email, slack webhook
├── persistence/       — Prisma schema for invoices, events, queue
└── common/            — auth guards, logging, error handling
```

Deliver as a working NestJS app with seed data. The adapter directory should be empty — adapters are added by the generation step based on `client.yaml`.

### 7.3 Adapters

Build at least the first three; the rest can be stubbed:

- [ ] `templates/adapters/excel-watcher/` — watches a directory or cloud-storage folder for new XLSX files, parses them per a configured schema, emits canonical invoices. Simplest adapter; build first.
- [ ] `templates/adapters/manual-entry-ui/` — minimal Vue/React form (pick one) for clients with no digital system. Multi-user with simple auth.
- [ ] `templates/adapters/odoo/` — Odoo XML-RPC client polling for new validated invoices. Versions 15-17 supported.
- [ ] `templates/adapters/siigo-importer/` — scheduled CSV/Excel import from Siigo's user-exportable reports.
- [ ] `templates/adapters/alegra-importer/` — Alegra has a documented API for reading invoices; use it.
- [ ] `templates/adapters/world-office-importer/` — WO export format varies; capture the most common.

Each adapter:
- Implements the abstract `Adapter` interface from `nest-base`
- Has its own config schema validated against `client.yaml`'s adapter sub-block
- Emits canonical invoices to the same internal queue regardless of source
- Has its own README in the adapter directory

### 7.4 Deployment templates

- [ ] `templates/deployment/docker-compose.yml.template` — service + postgres + (optional) S3-compatible local store (minio for dev)
- [ ] `templates/deployment/Caddyfile.template` — TLS via Let's Encrypt, reverse proxy to NestJS
- [ ] `templates/deployment/env.example.template` — all required env vars with comments. Includes: cert password, DB URL, S3 creds, control-plane API key, Slack webhook, etc.

### 7.5 Per-client runbook

- [ ] `templates/runbook.template.md` — README rendered into each generated client repo. Operational guide for THIS specific client: how to deploy, how to rotate the cert when it expires, how to request a new numbering range, how to check `/cp/health`, what to do when invoices fail.

### 7.6 Pruebas scenarios

- [ ] `templates/pruebas-scenarios/` — JSON or TS files describing each test scenario. Standard scenarios always run; optional scenarios are toggled by `casos_especiales` in `client.yaml`. Each scenario has: input canonical invoice, expected DIAN response category, validation assertions.

### 7.7 The generator

- [ ] `scripts/generate.ts` — reads `client.yaml`, validates it (`scripts/validate-config.ts`), assembles a per-client repo from `templates/`, renders all `*.template` files via a templating engine (handlebars or eta — pick one), writes to a target directory, prints next steps.
- [ ] `scripts/validate-config.ts` — pre-generation sanity checks: NIT format, certificate file exists, no secrets in YAML, dian-core version is one the skill knows about, etc.

### 7.8 Examples

- [ ] `examples/client-odoo-medium.md` — worked example: 2000 invoices/month, Odoo 17, with retentions and credit notes. Shows the full discovery → plan → generation flow.
- [ ] `examples/client-excel-micro.md` — worked example: 30 invoices/month, Excel templates, no retentions. Shows the simplest path.
- [ ] `examples/client-migrating-from-siigo.md` — worked example of the migration runbook in action.

## 8. Suggested build order

1. **Read** the started SKILL.md, discovery-questionnaire.md, operating-modes.md to internalize the design.
2. **Finish** migration-from-provider.md.
3. **Design** the control-plane contract (§5). Write the OpenAPI spec and design notes. Ask the user for review before proceeding — this contract affects everything downstream and the future UI.
4. **Build** `templates/nest-base/` to a runnable state. Implements the OpenAPI contract end-to-end with stub adapter and stub dian-core.
5. **Build** `templates/adapters/excel-watcher/` (simplest adapter), wire it through the base template, run end-to-end with stub dian-core.
6. **Build** `scripts/generate.ts` and `scripts/validate-config.ts`. Test with a hand-written `client.yaml`.
7. **Write** the remaining reference docs (plan-template, generation, pruebas-runbook, habilitacion-walkthrough, cutover, anexo-tecnico-essentials).
8. **Build** remaining adapters (manual-entry-ui, then odoo, then siigo/alegra/world-office importers).
9. **Write** examples.
10. **Test** the skill end-to-end: load it into a fresh Claude session and have Claude run the discovery → plan → generation flow on a fictional client. Watch what breaks. Iterate.

## 9. Decisions resolved in conversation

The original open-questions list has been resolved. These are the locked-in choices:

| Decision | Choice | Notes |
|---|---|---|
| Templating engine | **Handlebars** | Logic-less templates produce predictable, reviewable generated code. |
| Validation library | **Zod** | Schemas-as-types; shared between the NestJS service (via `nestjs-zod`) and the generator script. |
| Manual-entry-ui framework | **React (SPA bundled into the NestJS container)** | Not a separate Next.js app. NestJS serves the SPA as static assets and exposes the internal endpoints the form posts to. |
| Chassis for generated services | **NestJS** | Fleet uniformity > per-client lightness. The cp/* contract is easier to enforce + OpenAPI-generate from NestJS. |
| ORM | **Prisma** | Schema-first, fully-typed client, reliable migrations. Pairs cleanly via `nestjs-prisma`. |
| Org / npm scope | **`@scalia`** | Used for `@scalia/dian-core` and any other workspace packages. |
| License | **`UNLICENSED`** | Proprietary for both the skill and generated client repos. No `LICENSE` file. |
| Telemetry (v1) | **Omitted** | The cp/* control plane is the canonical visibility layer. Templates ship a commented `# FLEET_REGISTRY_URL=…` env stub for future opt-in push telemetry; no code path reads it in v1. |

## 10. Out of scope for this skill

Don't build these — they're separate projects:

- The `@scalia/dian-core` package itself (sibling package at `packages/dian-core/`, built on a separate timeline — see §6)
- The future centralized consultant UI (consumes the control-plane contract from N instances)
- The fleet registry (separate service tracking which clients are deployed where)
- Other domain skills (nómina electrónica, RADIAN, contabilidad)
- DIAN PT certification (different path the user explicitly is NOT taking)

## 11. Skill packaging and testing

When done:
1. Test by loading the skill into a Claude session and running it on a fictional discovery scenario
2. Use `python -m scripts.package_skill <path>` from the skill-creator skill to produce a `.skill` file
3. Iterate based on what trips up Claude in actual use

The skill-creator skill at `/mnt/skills/examples/skill-creator/SKILL.md` documents the full create → test → eval → iterate loop.

## 12. Tone and editorial guidance

The skill operates in Spanish/English mixed contexts (consultants converse in Spanish or English; DIAN terminology is always Spanish). The drafted SKILL.md uses Spanish field names in YAML and English explanatory prose. Maintain this convention.

The previous Claude was direct about pushing back on the reverse-engineering idea. Maintain that posture: the skill is a real solution, not a workaround, and the legitimacy of desarrollo propio is its biggest selling point to clients.

Be skeptical of any feature that would weaken the consultant's ability to maintain compliance. When in doubt, defer to the consultant (who can talk to a contador) rather than encoding tax logic in the skill itself.

## Files included in this handoff

- `HANDOFF.md` (this file)
- `skills/facturacion-colombia/SKILL.md` — the main skill file
- `skills/facturacion-colombia/reference/discovery-questionnaire.md` — Phase 1 reference
- `skills/facturacion-colombia/reference/operating-modes.md` — operating modes reference
- `skills/facturacion-colombia/reference/migration-from-provider.md` — migration runbook (Phase 1 sub-flow)
- `skills/facturacion-colombia/reference/dian-core-references.md` — OSS reading list for whoever picks up dian-core
- `packages/dian-core/` — sibling package placeholder; built on a separate timeline
