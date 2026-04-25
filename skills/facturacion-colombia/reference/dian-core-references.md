# dian-core: OSS implementations to study

`@scalia/dian-core` is built from DIAN's official documentation, not copied from any existing library. But several OSS implementations have done the hard work of figuring out what DIAN's docs leave ambiguous, where the spec is silent on edge cases, and which subtle correctness issues bite in production. This document maps specific dian-core sub-problems to the implementations worth studying for each.

All four references are MIT-licensed. Read them, learn from them, mirror their architectural choices where they're good. **Do not copy code verbatim.** When the spec is ambiguous, defer to whichever reference has the most production users behind it.

## The four references

| Repo | Language | Maturity | Best for |
|---|---|---|---|
| `lopezsoft/ubl21dian` (npm: `dian-sdk-node`) | TypeScript | New, low star count, single maintainer | Architectural reference. The Facade + Command pattern is good and translates directly to TypeScript. Closest in spirit to what we're building. |
| `bit4bit/facho` | Python | Mature, comprehensive | Spec-correctness oracle. Most spec-faithful of the four when the Anexo Técnico is ambiguous. |
| `stenfrank/ubl21dian` | PHP | Battle-tested, broad user base | Cross-reference for SOAP/WSSE construction. The TypeScript port descends from this. |
| `helbertDev3c/tc-ubl21dian` | PHP | Same family as stenfrank, broader fork | Secondary PHP cross-check. |

## Problem-to-reference mapping

### Library architecture (Facade + Command pattern, module structure)

Study `lopezsoft/ubl21dian`. The `DianClient` facade and per-operation Command classes (one Command per DIAN operation: send, get-status, send-test-set, etc.) is the right shape. Each Command encapsulates: build XML → sign → wrap in SOAP envelope → send → parse response → return typed result. Mirror this — keep our `DianClient` interface compatible enough that the skill's templates work against either library if we ever need the escape hatch.

### Set de pruebas command flow

Study `lopezsoft/ubl21dian`'s `SendTestSetAsyncCommand`. The set-de-pruebas flow is structurally distinct from production submission (different endpoint, test-range association, async response polling). The Node port has a working implementation; copy the *shape*, not the code.

### XAdES-EPES signing per DIAN's signing policy

The hardest piece in dian-core. DIAN's signing policy is specific (algorithms, signed properties, policy identifier, etc.) and the spec leaves room for misinterpretation. Two references:

- `lopezsoft/ubl21dian` for the TypeScript approach to assembling the XAdES properties.
- `stenfrank/ubl21dian` (PHP) for the battle-tested canonical reference. When in doubt, this is the tie-breaker.

**Likely implementation**: a Java helper subprocess invoked by a thin TypeScript wrapper. Mature XAdES-EPES libraries are in Java; pure-Node approaches are thinner and historically have produced signatures DIAN rejects. The dian-core public interface must not leak whether signing happens in-process or via subprocess.

### CUFE generation algorithm

Cross-check `bit4bit/facho` (Python) against `lopezsoft/ubl21dian` (TypeScript). CUFE is a deterministic hash over specific invoice fields; the inputs and the hash function are documented in the Anexo Técnico but the field-concatenation order and string-formatting rules are subtle. If facho and the Node port agree on a CUFE for a given input, trust it. If they disagree, dig into the spec — one of them is wrong.

### Contingency state machine and queue

Study `bit4bit/facho`. DIAN's contingency rules (5s retry, then two more at 5s intervals, then expedite without prior validation after 15s total; 48h window to reconcile contingency invoices with normal flow) are stateful and easy to get wrong. facho has the most production-tested implementation.

### SOAP envelope construction and WSSE security headers

Study `stenfrank/ubl21dian` (PHP). DIAN's SOAP/WSSE handling is rigid and the PHP implementation is the most battle-tested. Cross-check `lopezsoft/ubl21dian` for TypeScript-specific quirks (Buffer encoding, base64 padding, etc.).

### PDF representation generator

DIAN requires a PDF representation accompanying every invoice, with specific fields and a CUFE QR code. None of the four references implement this beautifully. Plan to write this from scratch using a TypeScript PDF library (e.g., `pdfmake` or `pdf-lib`) and DIAN's PDF specification directly.

### RADIAN event documents (acuse de recibo, recibo del bien, aceptación expresa/tácita)

Limited reference coverage. `lopezsoft/ubl21dian` has the start of this; `bit4bit/facho` has more. Build with both as references but expect to do significant original work.

### Subtle correctness issues to watch

`lopezsoft/ubl21dian`'s release notes are an early-warning list for the kind of bugs that bite. Specific examples worth studying:

- **v3.6.2** — truncation vs. rounding in tax-base calculations. Off-by-1-cent errors compound and cause DIAN rejection. The fix shows where to be careful.
- Subsequent releases — read the changelog before building tax-calculation code.

When facho and the Node port have both made a fix for the same bug, that's a strong signal it's a real issue and worth understanding the root cause, not just the patch.

## Anexo Técnico 1.9 ambiguities

`bit4bit/facho` is the most spec-faithful reference for ambiguous bits. Specifically:

- `TotalesCop` module structure for foreign-currency invoices
- New tax codes INPP, IBUA, ICUI (healthy-products taxes added in 1.9) — facho has the most complete handling
- Operation-type restrictions (types 22 and 32 eliminated; every nota crédito/débito must reference an existing invoice)
- Issue-date constraints (must equal day of expedition)

When the spec says "the issuer SHOULD" or "the document MAY contain", check facho.

## When NOT to trust the references

- **Authentication/credentials handling** — the references have varying approaches, some not aligned with DIAN's current Resolución 000165/2023. Build credentials handling from the resolución directly.
- **Production endpoint URLs** — DIAN has changed these multiple times. Pull from current DIAN documentation, not from any reference repo.
- **Certificate-store integration** — the references mostly assume PKCS#12 from disk. Our deployment model uses the same, but if we ever support HSMs or hosted KMS, the references won't help.

## What to do before writing dian-core code

1. Skim `lopezsoft/ubl21dian` end-to-end. Understand the Command pattern and what each Command does.
2. Skim `bit4bit/facho`'s module structure. Understand what facho considers a separate concern (signing, building, sending, etc.).
3. Read DIAN's Anexo Técnico 1.9 PDF cover-to-cover at least once.
4. Read DIAN's Caja de Herramientas page: https://www.dian.gov.co/impuestos/factura-electronica/documentacion/Paginas/documentacion-tecnica.aspx
5. Read Resolución 000165/2023 (the current operative resolution).
6. Then design the dian-core public interface — match `dian-sdk-node`'s shape closely enough for the escape hatch to remain viable.
7. Then implement, problem by problem, consulting the reference table above.
