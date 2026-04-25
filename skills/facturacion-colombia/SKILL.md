---
name: facturacion-colombia
description: Deploy a per-client electronic invoicing system for Colombian SMBs that issues facturas electrónicas directly to DIAN under the desarrollo propio (self-certification) operating mode, avoiding fees from authorized providers like Siigo and Alegra. Use this skill whenever a consultant needs to onboard a new Colombian company to electronic invoicing, migrate a company off a paid provider, build a custom integration with their existing invoicing system (Odoo, Siigo exports, Alegra exports, Excel, Word, or paper), generate UBL 2.1 XML signed with XAdES per Anexo Técnico 1.9, walk a client through DIAN habilitación and the set de pruebas, or add a new client to an existing consultant-managed fleet of facturación systems. Trigger this skill on any mention of "factura electrónica", "facturación electrónica Colombia", "DIAN", "habilitación facturador", "set de pruebas", "Anexo Técnico 1.9", "desarrollo propio", "salir de Siigo/Alegra", or any Colombian electronic invoicing migration or onboarding task — even if the user hasn't named the skill explicitly.
---

# Facturación Electrónica Colombia — Consultant Skill

This skill orchestrates onboarding a Colombian SMB to electronic invoicing under the **desarrollo propio** (self-certified own-software) mode. It produces a per-client NestJS service that ingests invoices from whatever system the company already uses, builds UBL 2.1 XML per Anexo Técnico 1.9, signs it with the client's digital certificate, submits to DIAN, and exposes a standard control-plane HTTP interface for the consultant fleet.

The skill does NOT handle DIAN submission logic itself. It scaffolds a service that consumes a separately-maintained `@yourco/dian-core` npm package. The skill's job is discovery, code generation, deployment scaffolding, and walking the consultant through habilitación.

## When to use this skill

Use whenever a consultant is:
- Onboarding a new Colombian company to electronic invoicing
- Migrating a company off Siigo, Alegra, or another paid provider
- Adding a new client to an existing consultant-managed fleet
- Re-running set de pruebas after a `dian-core` version bump

Do NOT use for: companies outside Colombia, companies that want to remain on a paid provider, tax advisory questions (refer to a contador), or questions about becoming a Proveedor Tecnológico (different certification entirely — see `reference/operating-modes.md`).

## Hard prerequisites before starting

The skill confirms all of these in the discovery phase. If any are missing, the skill stops and tells the consultant what to resolve first:

1. **The client has a NIT and updated RUT** with the email field current (DIAN sends habilitación tokens to that email)
2. **The client has or will purchase a digital certificate** from an ONAC-authorized CA (Andes SCD, Certicámara, GSE, etc.). The free DIAN certificate is NOT available for desarrollo propio — only for Facturación Gratuita users. Cost is roughly 200,000–500,000 COP/year.
3. **The consultant has access to `@yourco/dian-core`** at a known version, and that version is certified against current Anexo Técnico (1.9 as of this writing)
4. **The consultant has a deployment target** (a VPS or hosted environment under the consultant's control, since the model is consultant-hosted, one instance per client)

## High-level flow

```
1. DISCOVERY      → interview consultant about client; produce client.yaml
2. PLAN           → present generation plan + manual steps to consultant; get approval
3. GENERATE       → scaffold per-client NestJS repo from templates
4. PRUEBAS        → run set de pruebas against DIAN habilitación environment
5. HABILITACIÓN   → walk consultant through DIAN portal steps for the client
6. CUTOVER        → flip from habilitación to producción, monitor first real invoices
```

Each phase has a dedicated reference file. **Read them in order; do not skip ahead.** Each phase produces artifacts the next phase depends on.

## Phase 1 — Discovery

Read `reference/discovery-questionnaire.md` and conduct the interview with the consultant. Ask one logical group of questions per turn — do not dump all questions at once. The output is a `client.yaml` written to the working directory.

The questionnaire covers:
- Identidad fiscal (NIT, razón social, régimen, responsabilidades RUT, municipio)
- Estado DIAN actual (habilitación status, current operating mode, certificate, numbering ranges)
- Sistema de origen de facturas (Odoo / Siigo export / Alegra export / Excel / Word / nada)
- Volumen, operación, casos especiales (exportación, AIU, mandatos, retenciones)
- Datos del consultor y deployment target

If the client's current mode is **Proveedor Tecnológico** (Siigo, Alegra, etc.) and they want to migrate, the answer flow branches into the migration runbook in `reference/migration-from-provider.md`. This is the most common case and has specific gotchas (the client's habilitación points to the old provider; numbering ranges may be tied to the old provider's prefix; mode change in the DIAN portal is required).

If the client has **no digital invoicing system at all**, the source adapter will be the manual-entry UI. The discovery still asks about volume and special cases since those affect the UI design.

## Phase 2 — Plan

After discovery, generate a written plan for the consultant to review BEFORE writing any code. Use `reference/plan-template.md`. The plan states:

- Which adapter will be generated (one of: odoo, siigo-importer, alegra-importer, world-office-importer, excel-watcher, manual-entry-ui)
- Which DIAN environment will be targeted first (always habilitación for set de pruebas, then producción)
- Which special cases the client mentioned that need verification in pruebas (e.g. exports, AIU, ReteICA for their municipio)
- Manual steps the consultant still needs to do (cert upload, DNS, MUISCA numbering range request, etc.)
- Estimated number of pruebas iterations (typically 2-5)
- Estimated calendar time to producción (typically 1-3 weeks for a clean migration)

Wait for explicit consultant approval before proceeding. Iterate on the plan if they want changes.

## Phase 3 — Generate

Read `reference/generation.md` for the full generation procedure. At a high level:

1. Create directory `client-{nit}-facturacion/` in the working directory
2. Copy `templates/nest-base/` verbatim
3. Copy the chosen adapter from `templates/adapters/{adapter-name}/`
4. Render `config/client.yaml` from discovery answers
5. Render `docker-compose.yml`, `Caddyfile`, `.env.example` from `templates/deployment/`
6. Render `README.md` (the operational runbook for THIS client) from `templates/runbook.template.md`
7. Render `tests/set-de-pruebas/` scenarios based on which special cases apply

The generated repo is self-contained. The consultant clones it, sets secrets in `.env`, deploys with `docker compose up`, and can immediately hit the control-plane endpoints.

The control-plane HTTP contract is fixed and identical across all generated services. See `reference/control-plane-contract.md`. This is what the future centralized consultant UI will speak. Do not modify the contract per client — adapters extend it via additional internal endpoints, never by changing the cp/* surface.

## Phase 4 — Set de pruebas

This is the certification step DIAN runs on every new desarrollo propio software, including migrations from a paid provider.

Read `reference/pruebas-runbook.md`. The generated repo includes a `pruebas` mode that:

1. Points the dian-core SOAP client at DIAN's habilitación endpoint
2. Uses test numbering ranges DIAN auto-generates when the client selects "Software de Factura Electrónica" mode in the Habilitación portal
3. Submits the standard scenarios: 2 facturas de venta, 1 nota crédito (referencing one of the facturas), 1 nota débito (referencing the other) — plus any client-specific scenarios from the plan (export, AIU, ReteFuente, etc.)
4. Validates each response, reports pass/fail per scenario

The consultant runs `npm run pruebas` and watches output. Failures usually fall into a small set of known categories — see `reference/pruebas-troubleshooting.md`.

When all scenarios pass, the consultant returns to DIAN's Habilitación portal and the system shows the status changed to **HABILITADO**.

## Phase 5 — Habilitación portal walkthrough

Read `reference/habilitacion-walkthrough.md`. This is non-technical click-by-click guidance for the consultant to operate the DIAN portal on behalf of the client. Covers:

- New habilitación: registering, selecting mode "Software de Factura Electrónica", uploading certificate, getting test ranges
- Mode change (migration from provider): logging into Habilitación, changing operating mode, re-running pruebas with the new software, associating prefixes
- Numbering range request through MUISCA after habilitación is complete
- Setting fecha de inicio de operación (this triggers automatic RUT update with Responsabilidad 52)

## Phase 6 — Cutover to producción

Read `reference/cutover.md`. The generated service has a `MODE` environment variable. Set to `pruebas` during phases 4-5; flip to `produccion` for cutover.

Cutover steps:
1. Verify habilitación shows HABILITADO in DIAN portal
2. Verify production numbering range is associated and active in MUISCA
3. Verify certificate is the production certificate (not a test one)
4. Set `MODE=produccion` in `.env` and restart
5. Issue ONE real low-stakes invoice manually and verify CUFE, accepted status, and PDF
6. Enable the source adapter (Odoo polling, Excel watcher, etc.)
7. Monitor `/cp/queue` and `/cp/events` for the first 48 hours

After 48 hours of clean operation, the client is live. Add the client's instance URL and API key to the consultant's fleet registry (out of scope for this skill — but every generated service is ready to be registered).

## Files in this skill

```
facturacion-colombia/
├── SKILL.md                              ← you are here
├── reference/
│   ├── operating-modes.md                Three DIAN modes + why we use desarrollo propio
│   ├── discovery-questionnaire.md        Phase 1 question script
│   ├── migration-from-provider.md        Sub-runbook for clients leaving Siigo/Alegra
│   ├── plan-template.md                  Phase 2 output format
│   ├── generation.md                     Phase 3 step-by-step
│   ├── control-plane-contract.md         Fixed HTTP surface every instance exposes
│   ├── pruebas-runbook.md                Phase 4 — running set de pruebas
│   ├── pruebas-troubleshooting.md        Common failure modes and fixes
│   ├── habilitacion-walkthrough.md       Phase 5 — DIAN portal click-by-click
│   ├── cutover.md                        Phase 6 — going to producción
│   ├── anexo-tecnico-1.9-essentials.md   Key facts your generated code must respect
│   └── dian-core-references.md           OSS implementations to study when building dian-core
├── templates/
│   ├── nest-base/                        NestJS skeleton common to all clients
│   ├── adapters/                         Each adapter ships with its own README documenting source-system quirks
│   │   ├── odoo/
│   │   ├── siigo-importer/
│   │   ├── alegra-importer/
│   │   ├── world-office-importer/
│   │   ├── excel-watcher/
│   │   └── manual-entry-ui/
│   ├── deployment/
│   │   ├── docker-compose.yml.template
│   │   ├── Caddyfile.template
│   │   └── env.example.template
│   ├── runbook.template.md               Per-client operational README
│   └── pruebas-scenarios/                Standard + optional pruebas test cases
├── scripts/
│   ├── generate.ts                       Assembles a client repo from templates+config
│   └── validate-config.ts                Pre-generation sanity checks on client.yaml
└── examples/
    ├── client-odoo-medium.md             Worked example: 2000 invoices/month, Odoo
    ├── client-excel-micro.md             Worked example: 30 invoices/month, Excel
    └── client-migrating-from-siigo.md    Worked example: migration from Siigo
```

## Critical rules for the skill

1. **Never claim DIAN compliance the consultant can verify.** The dian-core package's certification is what passes set de pruebas, not the skill. The skill scaffolds; pruebas certifies.

2. **Never modify the control-plane contract per client.** It's the foundation for fleet management. Add internal endpoints all you want; don't touch `/cp/*`.

3. **Never skip phase 4.** Even for migrations where the client is already habilitado, the new software must pass pruebas before producción. DIAN treats every change of operating mode as a new certification.

4. **Always pin the dian-core version in client.yaml.** When dian-core ships a new Anexo Técnico version, clients update on their own cadence. The skill does not auto-upgrade existing clients.

5. **Never persist certificate passwords in client.yaml or any committed file.** Passwords live in `.env` only, which is gitignored. The skill enforces this in `validate-config.ts`.

6. **When in doubt, defer to the consultant.** The skill produces drafts and runbooks; humans operate. Especially for any step that touches DIAN's portal or MUISCA, the skill describes the steps and the consultant performs them.
