# @scalia/dian-core

The DIAN-facing library that the `facturacion-colombia` skill's generated services consume. UBL 2.1 builder, XAdES-EPES signer, SOAP client for `SendBillSync`/`SendBillAsync`/`GetStatus`, CUFE generator/validator, PDF representation generator, contingency mode, RADIAN event documents.

## Status

**Placeholder.** Building this package is a separate project on a separate timeline from the skill build. The directory exists in the monorepo so versioning and interface co-evolution stay coherent, but no source has been written yet.

The skill ships against stub interfaces in `src/index.ts` (to be drafted alongside the control-plane contract design) so its templates compile. Real implementations land later.

## Why we're building this ourselves

The closest existing Node port is `lopezsoft/ubl21dian` (npm: `dian-sdk-node`). Wrapping it was rejected:

- 1-maintainer dependency is unacceptable risk for the entire compliance story.
- We need to control update cadence — we can't wait on an upstream maintainer when DIAN ships Anexo Técnico 2.0.
- The signing/SOAP infrastructure is foundational for the planned future skills (nómina electrónica, RADIAN, contabilidad). It needs to be ours.
- Building it forces us to actually understand DIAN's quirks instead of treating them as a black box.

The interface mirrors `dian-sdk-node`'s `DianClient` shape closely enough that the skill's templates would work against either — escape hatch if our own build hits a blocker.

## Reading list

Before writing any code in this package, read `../../skills/facturacion-colombia/reference/dian-core-references.md`. It maps the specific dian-core sub-problems (XAdES, CUFE, contingency, SOAP, PDF) to which OSS implementation studied them best and what to lift architecturally vs. cross-check for correctness.

All the reference repos are MIT-licensed. **Read them, don't copy code from them.** Build clean from DIAN's official documentation (Anexo Técnico 1.9, Caja de Herramientas, Resolución 000165/2023) with the OSS repos as guides for "how others solved this."

## License

`UNLICENSED`. Proprietary to Scalia.
