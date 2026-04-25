# Migrating a Client off a Proveedor Tecnológico

Read this when Phase 1 discovery shows the client's current `dian.modo_actual` is `proveedor_tecnologico`. The migration path has specific gotchas the fresh-habilitación path doesn't, and skipping any of them costs the client invoices, days of downtime, or audit exposure.

This is a strategy doc — read it once before the engagement, not during. The day-by-day timeline at the bottom is the working artifact.

## What changes when migrating versus a fresh habilitación

A migrating client already has responsabilidad 52 in their RUT, an active certificate (maybe), and one or more numbering ranges associated with their old provider's software in the DIAN portal. Their habilitación record points to the provider's software identifier, not ours. None of this is wrong — it just means we're changing things, not creating them.

The five points where migrations differ:

1. **Mode change in the DIAN portal**, not initial registration. The consultant logs into Habilitación and switches `Modo de operación` from "Proveedor Tecnológico" to "Software de Factura Electrónica," then re-runs set de pruebas with our software.
2. **Numbering range continuation or new prefix.** The old prefix (commonly `FE`, `FV`, etc., assigned to the PT) is the most common source of cutover bugs. Almost always: request a new prefix.
3. **Certificate may not transfer.** Low-end PTs sometimes signed with their *own* certificate on the client's behalf. That certificate doesn't follow the client out the door.
4. **Historical invoice retention.** DIAN requires 5 years of XML retention. The PT's archive must be exported before the contract ends, ideally before cutover.
5. **Cutover timing.** Existing invoice flow can't pause while we set up — the company keeps issuing invoices through the PT until the day we flip.

## Cutover vs. parallel operation

Two workable strategies. Pick at the start of the engagement; mixing is worse than either.

| Strategy | Description | When to use | Cost |
|---|---|---|---|
| **Clean cutover** | Old provider issues invoices through D-1 23:59. Our system issues from D 00:00 onward. Hard switchover. | Most clients, especially monthly-batch operations or those with predictable end-of-month cycles. The default. | Single point of failure on cutover day. If our system fails to come up cleanly, the company can't issue invoices that day. |
| **Parallel operation** | Both systems can issue invoices for an N-day window. The company manually picks which to use per invoice during the window. | Continuous high-volume operations where downtime is unacceptable, or when the client is risk-averse and wants a fallback. | Operationally awkward. Two source-of-truth systems for a window. Reconciliation overhead. Easy to issue duplicate numbering if the prefix is shared. |

Parallel operation **requires a different prefix per system** (see numbering options below) — otherwise both systems can issue invoice `FE 1234` on the same day and DIAN rejects the second.

The default recommendation is clean cutover with a one-week buffer (D-7 to D-1) where set de pruebas is complete, the system is deployed and idling on `MODE=produccion` but with the source adapter disabled, and the only thing happening is verifying that nothing breaks. Parallel operation is reserved for clients who explicitly request it after understanding the trade-off.

## Numbering range options

The client has at least one active range associated with the old provider. Three options for the new system:

| Option | What it means | When to use | Recommendation |
|---|---|---|---|
| **New prefix, new range** | Request a new prefix from MUISCA (e.g., old `FE`, new `FV` or `FED`). Old range remains assigned to the PT but inactive on our side. | Almost always. Default for both cutover and parallel strategies. | **Recommended.** |
| **Same prefix, continue numbering** | Use the same prefix; pick up the next unused number in the existing range. | Only if the client has a strong business reason (e.g., legal continuity argument, customer-facing communications already reference `FE`). Requires the old provider to fully stop issuing under that prefix before our system starts. | Avoid unless explicitly required. |
| **Same prefix, new range** | Request a new range with the same prefix from a different number window. | Rarely. The MUISCA portal handles this fine but the operational distinction between "old range" and "new range" with the same prefix is invisible to recipients and invites confusion. | Avoid. |

The new-prefix option eliminates ambiguity. There is never a question about which system "owns" a given number, customer-facing identifiers visibly mark when the migration happened (useful for support tickets later), and reconciliation between old and new systems is trivial. The small cost of asking customers to expect a new invoice prefix going forward is dwarfed by the operational simplicity gained.

The MUISCA range request takes 1–3 business days to be approved and active. Submit it at least 5 business days before cutover.

## Certificate sourcing edge cases

Three patterns observed in real migrations:

**The client owns their certificate, used by the PT.** The PT had access to the client's `.p12`, used it to sign on the client's behalf, and the client retains the file. This is the clean case — the certificate carries over to our system. Confirm with the consultant that the client (not the PT) holds the password.

**The PT signed with their own certificate.** Common for low-end providers. The PT operated under the client's NIT but with the PT's own corporate certificate, taking advantage of DIAN's PT-mode allowance. That certificate does not transfer; the PT will not (and legally cannot) hand it over. The client must purchase their own certificate from an ONAC-authorized CA. Treat as a hard prerequisite — do not begin Phase 3 (generation) until the new certificate is in hand. Cost: 200,000–500,000 COP/year. Lead time: 3–10 business days from order to issuance.

**The client has a certificate from before they used the PT, never updated.** Check the expiration date. If it expires within 6 months, recommend renewal before cutover so we don't immediately need to schedule a rotation. Renewal is faster than first-time issuance (1–3 days) when going through the same CA.

In all three cases, the discovery phase asks for the certificate's CA and expiration date. Verify both against the actual `.p12` file once the consultant has it (`openssl pkcs12 -in cert.p12 -info -nokeys` is enough to confirm).

## Historical invoice retention

DIAN requires the client to retain their issued XML invoices for 5 years from the issue date. Migrating clients have an archive sitting on the old provider's servers that, by contract end, becomes inaccessible. Export it before the PT contract terminates.

Export options vary by provider:

- **Siigo, Alegra**: portal-based bulk download (often paginated, can be slow for clients with 10k+ invoices). Some have an export API.
- **World Office, Loggro**: typically SFTP or scheduled email reports if requested in advance.
- **Smaller providers**: sometimes only manual one-by-one download from the portal. Plan accordingly — may take days.

The client is responsible for the archive. Our system can ingest historical XML files into its storage backend so search and audit queries cover the full 5-year window across both old and new invoices, but ingestion is non-blocking for cutover and typically lands on D+7 to D+14.

If the client cannot get an export from the PT before contract end (rare but happens with disputes), the consultant should escalate to legal. DIAN has been clear that retention is the *issuer's* responsibility, not the PT's, but extracting an archive from a hostile former provider is a legal problem, not a technical one.

## Step-by-step migration timeline

Calendar-relative, working backward from cutover day (D=0). Days listed are the latest each step can begin without delaying cutover. Steps with significant lead time have hard dates; steps without can compress.

| Day | Activity | Owner | Blocking? |
|---|---|---|---|
| **D-30** | Phase 1 discovery complete. `client.yaml` written. Migration strategy chosen (cutover vs. parallel). PT contract end-date confirmed. | Consultant + Claude | Yes — sets the rest of the timeline |
| **D-25** | Certificate acquired if not already held. Order placed with ONAC-authorized CA (Andes SCD, Certicámara, GSE). | Client (consultant facilitates) | Yes — blocks Phase 3 |
| **D-22** | PT historical-archive export requested. SFTP credentials, API tokens, or portal-export schedule confirmed with the PT. | Consultant | No — non-blocking; can run in parallel |
| **D-20** | Phase 2 plan written and approved by consultant. New prefix and numbering range identified. | Consultant + Claude | Yes |
| **D-18** | MUISCA new-prefix range request submitted. Expect 1–3 business days for approval. | Consultant | Yes — blocks Phase 5 |
| **D-15** | Phase 3 generation: per-client repo scaffolded, deployed to staging, `/cp/health` returns green against habilitación environment. | Claude + consultant | Yes |
| **D-13** | Certificate received and installed in `.secrets/`. Verified via `openssl pkcs12 -info`. Password stored in `.env`. | Consultant | Yes |
| **D-12** | New numbering range approved in MUISCA. Range associated with our software in the Habilitación portal. | Consultant | Yes |
| **D-10 to D-3** | Phase 4 set de pruebas. 2 facturas + 1 NC + 1 ND minimum, plus client-specific scenarios from `casos_especiales`. Iterate until all pass. | Consultant runs, Claude diagnoses | Yes |
| **D-3** | Phase 5 habilitación mode change. Consultant logs into Habilitación, changes `Modo de operación` to "Software de Factura Electrónica," confirms HABILITADO status returns. | Consultant | Yes |
| **D-2** | Production-environment configuration verified: `MODE=produccion` set in `.env` but source adapter still disabled. Production cert installed (if different from habilitación cert). DIAN production endpoints reachable from the deployment. | Consultant | Yes |
| **D-1** | Pre-cutover checklist run end-to-end. Single test invoice issued manually against production with a low-stakes test recipient (often the client's own fiscal address). Verify CUFE accepted, PDF generated, XML stored. | Consultant | Yes |
| **D-1 23:59** | PT system stops issuing invoices. Final batch reconciled. PT contract may continue for archive access — check the contract. | Client + consultant | Yes |
| **D 00:00** | Cutover. Source adapter enabled. First real invoice flows through the new system. | Automatic, monitored | Yes |
| **D+1** | First-day monitoring. Watch `/cp/queue` for backlog growth, `/cp/events` for rejections, `/cp/health` for cert/DIAN/DB green. Acknowledge every alert in the consultant's notification channel. | Consultant | Yes |
| **D+2** | 48-hour mark. If no rejections and queue depth stable, declare cutover successful. Document any production-only issues encountered. | Consultant | No |
| **D+7 to D+14** | Historical archive ingestion. Pull XML files exported from the PT into the new system's storage backend. Index for search. Validate retention compliance. | Consultant | No |

The hard chain is: certificate (D-25) → MUISCA range (D-18 → D-12) → set de pruebas (D-10 → D-3) → habilitación mode change (D-3) → cutover (D=0). Anything that slips this chain pushes cutover. Discovery (D-30) and historical archive (D+7 onward) are flexible; everything in between is not.

A clean migration runs 30 days end-to-end. Compressed migrations (no certificate needed, MUISCA range already requested, simple casos_especiales) can finish in 14 days. Migrations with complications (certificate disputes, MUISCA backlog, retention export problems) routinely run 45–60 days.

## Common pitfalls

- **Forgetting the MUISCA range request.** Set de pruebas can complete and habilitación can return HABILITADO, but if the production range isn't associated with our software in MUISCA, the first real invoice gets rejected. The pre-cutover checklist (D-2) catches this; the cutover-day surprise is unforgiving.
- **Cutover on a Monday after a long weekend.** DIAN's helpdesk closes weekends. If anything breaks, you have no escalation path until Tuesday morning. Cut over on Tuesday or Wednesday whenever possible.
- **Using the PT's certificate "just for the migration."** Don't. The PT's certificate is theirs; using it under the client's NIT after switching to desarrollo propio creates a chain-of-custody problem during any future audit. Wait for the client's own certificate.
- **Cutting over before the PT contract ends.** The PT may continue to issue invoices the client doesn't know about (some have automated recurring-invoice features). Confirm with the client that the PT system is fully stopped before D 00:00.
- **Ignoring the 48-hour DIAN reconciliation window for contingency.** If DIAN is unreachable on cutover day, the system enters contingency mode. Contingency invoices must be reconciled with DIAN within 48 hours. Cutover during a known DIAN-maintenance window invites this scenario.
- **Telling the client "we can backdate invoices to fill the gap."** Cannot be done. Anexo Técnico 1.9 requires the issue date to equal the day of expedition. Any gap in invoicing must be communicated to customers, not papered over.
