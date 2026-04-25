# facturacion-colombia

A monorepo containing two related Scalia projects: a Claude skill that scaffolds per-client electronic invoicing systems for Colombian SMBs, and the sibling `dian-core` package those generated systems consume.

## What's here

```
facturacion-colombia/
├── HANDOFF.md                       Full project context — read this first
├── packages/
│   └── dian-core/                   Sibling library (built on a separate timeline)
└── skills/
    └── facturacion-colombia/        The Claude skill
        ├── SKILL.md                 Skill entry point (loaded by Claude)
        ├── reference/               Phase-specific runbooks and policy docs
        ├── templates/               NestJS base + adapters + deployment files
        ├── scripts/                 Generator + config validator
        └── examples/                Worked examples for testing the skill
```

## The skill: `skills/facturacion-colombia/`

A Claude skill that walks a Scalia consultant through onboarding a Colombian SMB to electronic invoicing under DIAN's *desarrollo propio* (self-certification) operating mode. Six phases: discovery → plan → generate → set de pruebas → habilitación → cutover. The skill produces a per-client NestJS service the consultant deploys; from DIAN's perspective the client is the issuer running their own software.

The skill itself ships nothing to DIAN. It's an orchestrator: it conducts a structured discovery interview, generates a per-client repo from templates, and gives the consultant runbooks for the steps only humans can do (DIAN portal clicks, certificate handling, set-de-pruebas execution).

Read `skills/facturacion-colombia/SKILL.md` for the skill itself, or `HANDOFF.md` for the full project context (business case, architecture decisions, build order).

## The sibling library: `packages/dian-core/`

`@scalia/dian-core` does the actual DIAN-facing work: UBL 2.1 building, XAdES-EPES signing, SOAP submission, CUFE generation, PDF rendering, contingency mode, event documents. The skill's templates assume `import { DianClient, UblBuilder, XadesSigner } from '@scalia/dian-core'` works.

**Status: placeholder.** Building dian-core is a separate project on a separate timeline. Until it ships, the skill ships against stub interfaces. See `HANDOFF.md` §6 for the build-not-wrap rationale and reading list, and `skills/facturacion-colombia/reference/dian-core-references.md` for the OSS implementations to study.

## Working in this repo

This is an npm workspaces monorepo. Workspace roots are `packages/*` and `skills/*`.

```bash
npm install                               # install workspace deps
```

Each workspace has its own README with workspace-specific instructions.

## Why this exists

Most Colombian SMBs are paying significant monthly fees to a Proveedor Tecnológico (Siigo, Alegra, Loggro, etc.) to issue invoices on their behalf. DIAN sanctions a third option — *desarrollo propio*, where the company self-certifies its own software and submits directly. No middleman, no per-invoice fees. Scalia migrates clients from PTs to desarrollo propio: client owns the certificate and NIT, Scalia operates the deployment on their behalf.

This skill is the first of a planned set covering all areas of a Colombian SMB's operations (nómina electrónica, RADIAN, contabilidad). All future skills compose against the same control-plane HTTP contract that this one's generated services expose.

## License

`UNLICENSED`. Proprietary to Scalia.
