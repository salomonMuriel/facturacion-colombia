# DIAN Operating Modes

DIAN recognizes three modes for issuing facturas electrónicas. Understanding which is which — and which one this skill implements — matters because consultants get this wrong and clients pay the price.

## The three modes

### 1. Software Propio (a.k.a. Desarrollo Propio)

The company designs and operates its own electronic invoicing software. **The company is the obligor**; there's no provider in between. Each company self-certifies its software through DIAN's *set de pruebas*.

This is what this skill implements. From DIAN's perspective:
- Each client is operating their own in-house system
- The fact that a consultant helped build it (using this skill) is irrelevant to DIAN
- The client's NIT and certificate are what identify the issuer
- Each new software (or major change) requires re-running set de pruebas

Cost to client: certificate (~200-500k COP/year) + your consulting fees + their hosting. No per-invoice fees to anyone.

### 2. Proveedor Tecnológico (PT)

A third-party company certified by DIAN to issue invoices on behalf of *other* companies. Siigo, Alegra, Loggro, World Office in PT mode, etc.

Becoming a PT requires:
- *Responsabilidad 39* on the RUT (Proveedor de Servicios Tecnológicos)
- Meeting the conditions of Article 616-4 of the Estatuto Tributario
- Specific technical and financial requirements (capital mínimo, etc.)
- More demanding documentation in habilitación

This is what you DO NOT want to become. The certification is expensive and the legal liability is significant. Charging clients monthly fees to issue invoices on their behalf is the PT business model.

### 3. Facturación Gratuita DIAN

DIAN's free portal for low-volume issuers. The DIAN-issued certificate is free for users of this mode (and ONLY for users of this mode). Limited to manual entry through the web portal — not designed for programmatic submission at scale.

Useful as a fallback if a client temporarily can't operate desarrollo propio (cert expired, software down, etc.). Otherwise not relevant to this skill.

## Why desarrollo propio for SMBs

The client owns their software (or rather, owns an instance the consultant deployed for them). They're not locked into a provider's pricing. When the provider raises prices or DIAN updates the spec, the consultant updates `dian-core` once and rolls it out to the fleet.

The set de pruebas is real work but it's a one-time per-deployment thing, automated by this skill's pruebas runner. After that, the system runs autonomously.

## What changes when DIAN updates the spec

Anexo Técnico updates (1.8 → 1.9, future 2.0) are handled at the `@yourco/dian-core` package level. Each generated client repo pins to a specific version. When dian-core releases a new Anexo-compliant version:

1. Test it against habilitación environment in the dian-core repo
2. Roll out to one pilot client first
3. Each subsequent client updates by bumping the pin in their `client.yaml` and re-running pruebas

Clients on Siigo/Alegra get this update "for free" because their provider handles it — but they pay for that convenience monthly. Desarrollo propio clients get it through their consultant's update cadence, which is usually faster than the providers anyway.

## What this means for the discovery

When discovery asks `dian.modo_actual`, the answer determines the migration path:

- `software_propio` already → the client may have an old in-house system being replaced. Treat as fresh setup, but their existing certificate and numbering ranges carry over.
- `proveedor_tecnologico` → migration. See `reference/migration-from-provider.md`. They have certificate and numbering ranges already, but their habilitación points to the provider's software, not ours.
- `gratuito` → they have responsabilidad 52 but their cert is the free DIAN cert (unusable for desarrollo propio). They must purchase a paid cert.
- `ninguno` → fresh registration. The longest path; includes RUT update with responsabilidad 52.
