# Control-Plane Contract — Design Notes

This is the companion to `control-plane-contract.openapi.yaml`. The OpenAPI file is the canonical contract; this document explains the choices behind it. When the two disagree, the YAML wins.

## Purpose

Every per-client invoicing service that the `facturacion-colombia` skill generates exposes the same authenticated HTTP surface under `/cp/v1/*`. The future Scalia fleet UI speaks this surface; future Scalia skills (nómina electrónica, RADIAN, contabilidad) compose against it by adding their own domain subtree under the same root.

This is not a public API. It is the control plane between consultants and the systems they operate on clients' behalf. Authentication is per-instance; visibility is for the consultant fleet, not for end customers.

The contract is locked carefully because once N client instances are deployed in the field, breaking changes are infeasible. The design rule is **additive forever inside v1**: new endpoints, new fields, new optional parameters, and new event types are all non-breaking. Anything that would remove a field, change a semantic, or alter a status code requires `/cp/v2/`, with v1 supported for a deprecation window.

## The eight design choices

### 1. Cursor pagination

Collection endpoints (`/invoices`, `/events`) accept `cursor` and `limit`. Responses include `next_cursor`, `null` when the page is the last. There is no `total_count`.

The cursor is opaque base64 that encodes `(sort_key, id)` for the last item on the previous page. Sort order is fixed at `(issued_at desc, id desc)` and cannot be changed in v1. Filters compose with AND. If a client changes filters mid-pagination, it must restart from `cursor=null`.

Offset pagination was rejected for two reasons. Invoices are append-mostly and the fleet UI will refresh frequently — offsets skew when new invoices arrive between page fetches. And DIAN mandates 5-year retention, so individual instances can hold 100k–1M+ records over their lifetime; deep `OFFSET 50000` queries get expensive while cursor pagination stays O(limit).

The cost is no jump-to-page-N navigation. Acceptable for an audit-style log, where filters (status, date range) substitute.

### 2. RFC 7807 problem+json for errors

Errors are returned as `application/problem+json` per RFC 7807, with three Scalia-specific extension members.

| Member | Purpose |
|---|---|
| `code` | Stable, machine-readable error code. The integration point for consumers — match on `code`, not on `status` or `type` URI. |
| `instance` | Per-request opaque identifier. Equals the `X-Request-Id` response header. Use it when correlating logs or opening a support ticket. |
| `errors` | Field-level violations for 400 validation responses. Each entry has `field`, `code`, and `message`. Empty or omitted otherwise. |

`type` is a URI under `https://scalia.co/errors/{code}`. The URI may not yet resolve to live documentation in v1.0; the URI shape is the stable part.

Custom error envelopes were rejected because they would have to be re-explained for every future Scalia skill's contract. RFC 7807 is widely supported by OpenAPI tooling, NestJS filters, and code-generators, so its adoption is essentially free.

### 3. Idempotency on `POST /invoices/{id}/retry`

Two layers of guarantees.

The **resource state machine** does most of the work. Only invoices in `failed`, `rejected`, or timed-out `submitted` are retryable. An `accepted` invoice is a no-op that returns the existing CUFE and submission record. Non-retryable transitions return 409 with a `Problem` whose `code` is `invoice_not_retryable` and whose `detail` names the current state.

The **`Idempotency-Key` header** is optional and Stripe-shaped. When supplied, the same `(invoice id, key)` tuple within 24 hours returns the result of the first call without enqueueing a second submission to DIAN. This protects against the rare race where two simultaneous retries both find the invoice in a retryable state.

What this contract does *not* dedupe: events. The event log is append-only, and any future webhook delivery may produce duplicates under retry. The fleet UI must dedup events by `event.id`.

### 4. Single per-instance API key

Authentication is `X-Control-Plane-Key`, a per-instance secret generated at deployment and stored in the client's `.env` (gitignored). One key per instance, full access. There are no `/auth/*` endpoints in v1.

Instance identity is exposed via `GET /info`, which doubles as an auth-verification endpoint: a successful 200 confirms the caller's key works.

Rotation in v1 is operational, not API-driven: issue a new key, restart the instance, update the fleet registry. This is acceptable while the fleet is small; future v1.x can add scoped keys (`scope: full` vs `read-only`) and rotation endpoints. Adding scope later is additive — keys without a scope claim default to `full`, so v1.0 keys keep working under future versions.

### 5. URL-prefix versioning

Versioning is `/cp/v1/...`. v1 is permanently additive: new endpoints, new optional fields, new query parameters with defaults, and new event types are non-breaking and ship without a version bump. Field removal, semantic changes to existing endpoints, and altered status codes require `/cp/v2/`.

URL-prefix versioning was preferred over header-based versioning because logs, traces, runbooks, curl examples, and OpenAPI-generated clients all show the version without correlation. The cost is that v2 will need parallel paths during deprecation; the benefit is operational visibility every day until then.

### 6. Webhook taxonomy now, delivery later

The contract defines outbound event payloads under OpenAPI 3.1's top-level `webhooks:` section. v1 instances surface these events only via `GET /events` (pull). Future v1.x releases may add HTTP delivery to a configured URL; the payload shape is locked now so retrofitting delivery is purely an implementation concern.

The taxonomy in v1.0:

| Event | Fires when |
|---|---|
| `invoice.accepted` | DIAN accepts an invoice submission. |
| `invoice.rejected` | DIAN rejects an invoice submission. |
| `invoice.contingency_used` | An invoice is issued under contingency mode (CUDE). |
| `cert.expiring` | Certificate crosses the 90, 30, or 7-day threshold (once per threshold). |
| `numbering_range.exhausting` | Active range falls to 10% or fewer numbers remaining (once per range). |
| `webhook.test` | Synthetic event triggered by `POST /webhooks/test`. |

`POST /webhooks/test` exists in v1 as a connectivity probe — the fleet UI calls it to verify the instance can reach back. The body specifies `url` and an optional `secret`; the instance posts a `webhook.test` payload, signs it with HMAC-SHA256 if `secret` is set, and returns the delivery result.

### 7. Multi-skill composition under the same `/cp/v1` root

Future Scalia skills (nómina, RADIAN, contabilidad) compose against this contract by adding their own domain subtree, not by forking the prefix.

| Concern | Owner |
|---|---|
| `/cp/v1/health` | Shared. Aggregates checks across all installed skills in an instance. |
| `/cp/v1/info` | Shared. `installed_skills` lists every skill present on the instance. |
| `/cp/v1/events` | Shared. Unified stream; event types are skill-prefixed (`invoice.*`, future `payroll.*`, `radian.*`). |
| `/cp/v1/auth/*` | Reserved root-level. Future-only. |
| `/cp/v1/invoices`, `/queue`, `/webhooks/test` | This skill. |
| `/cp/v1/payroll/*` | Future nómina skill. |
| `/cp/v1/radian/*` | Future RADIAN skill. |
| `/cp/v1/accounting/*` | Future contabilidad skill. |

Each skill ships its own OpenAPI file. The fleet UI's codegen merges them at build time. Conflicts are impossible by construction: domain subtrees are disjoint, and shared concerns are extended additively (new event types, new `info` fields, new `health.checks` entries).

Instances built by *this* skill always report `installed_skills: ["facturacion-colombia"]`. Multi-skill instances are out of scope for this skill — they are an integration concern for whoever builds the second skill.

### 8. Multi-instance multiplexing is a UI concern

The contract does nothing special for fan-out. Each instance is self-contained: it has its own URL, its own API key, its own `instance_id`. The fleet UI holds a registry of `(url, key)` tuples and queries each in parallel.

The single contract-level concession that makes UI multiplexing clean is **self-identifying responses**: `X-Instance-Id` is present on every `/cp/v1/*` response, equal to `info.instance_id`. The fleet UI can merge results from N instances without re-attaching identity to each row.

Aggregation, parallelism, caching, and rate budgeting are the UI's problem.

## Auth model in detail

The skill generates one secret per instance at deployment time. The generation script returns it to the consultant as part of its output and writes it to the client's `.env` file (which is gitignored). The skill does not retain a copy.

In runtime, every `/cp/v1/*` request must carry the secret in `X-Control-Plane-Key`. Missing or incorrect keys return 401 with `code: unauthorized`. There is no key-prefix scheme, no JWT, no OAuth flow — this is a control surface, not a public API, and complexity here would buy nothing.

Rotation is operational: generate a new secret, update the `.env`, restart the instance, update the consultant's fleet registry. Until v1.x adds rotation endpoints, this is the only path.

A read-only fleet observer is conceivable in the future: a key that can call `/health`, `/info`, `/queue`, `/invoices`, `/events` but not `/invoices/{id}/retry` or `/webhooks/test`. The contract does not commit to this in v1.0; when it ships, it lands as an additive `scope` claim on keys, defaulting to `full` for all existing keys.

## Pagination convention in detail

`cursor` is opaque base64. Implementations encode `(issued_at, id)` of the last item on the previous page. Clients must not parse it; they must round-trip it verbatim.

`limit` defaults to 50 and maxes at 200. Out-of-range values return 400 with `code: validation_failed` and an `errors` entry pointing at the `limit` field. The default of 50 is small enough that a fleet UI dashboard can fetch a useful slice in one round trip; the max of 200 is large enough for occasional bulk reads without a dozen pages.

Filters (`status`, `from`, `to`, `type`, `since`) compose with AND. They cannot change mid-pagination — the cursor encodes a snapshot of the filter set. If the client wants different filters, it must restart from `cursor=null`.

There is no `total_count`. Computing one over a 5-year-deep table is expensive enough to be worth avoiding by default. If a future version needs it, it lands as an explicit `?with_total=true` query parameter.

## Error contract in detail

Match on `code`. Always.

`code` is the stable identifier. The list of codes is documented in the OpenAPI spec via `Problem` examples on each error response; new codes are additive across v1. `status` and `type` are correlated with `code` but should not be the integration point — `status` collapses many distinct conditions onto the same number, and `type` URIs may move.

`title` is human-readable but stable per `code`. `detail` is human-readable and may vary per occurrence (e.g. it can include the specific bad parameter value). Consumers should display `detail` to operators and key off `code` programmatically.

`instance` equals the `X-Request-Id` response header. It is the single value to search for in logs when investigating a failed call.

`errors` populates only on validation failures (400). Each entry names the offending field and the violation.

## Idempotency in detail

The `Idempotency-Key` header is honored only on `POST /invoices/{id}/retry`. Other mutations are rare in v1 (the contract is read-mostly).

The TTL is 24 hours from first use. Implementations should store `(key, invoice_id, response)` for the TTL window and replay the cached response on subsequent calls with the same tuple, regardless of the current state of the invoice. After the TTL, the key is forgotten and a new submission can occur if the state machine permits.

Without the header, the resource state machine still prevents double-submission to DIAN: an `accepted` invoice cannot be retried, and a `submitted` invoice in flight returns the in-progress status rather than enqueueing a second submission.

What is *not* idempotent: events. The event log is append-only. Any future delivery layer may produce duplicates under retry. The fleet UI deduplicates by `event.id`.

## Versioning rule in detail

The promise: any client written against v1.0.0 keeps working against v1.x.x. This holds across every change the contract may receive in v1, no matter how many. The cost of this promise is paid on the implementation side: changes that would break it are deferred to v2.

The shape of additive changes is constrained.

- New endpoints can ship at any time. Old clients ignore them.
- New optional query parameters can ship with sensible defaults. Old clients omit them.
- New optional response fields can ship at any time. Old clients ignore them under JSON's open-by-default reading.
- New enum values can ship for fields documented as "open" (`InvoiceStatus`, event `type`). Consumers must treat unknown values as opaque — preserve and skip rather than reject. Fields documented as "closed" (e.g. `mode: pruebas | produccion`) cannot grow without v2.
- New event types can ship at any time and are surfaced via existing `/events` and webhooks plumbing.
- New error codes can ship. Consumers matching on unknown `code` should fall back to status-class behavior.

What requires v2:
- Removing or renaming a field.
- Changing a field's semantics or type.
- Changing a status code for an existing condition.
- Removing an endpoint.
- Tightening a documented "open" enum into a closed one.

When v2 ships, v1 is supported for a deprecation window communicated via the fleet UI and the consultant docs. Both versions run side-by-side under their respective prefixes.

## Webhook taxonomy now, delivery later — in detail

Defining the taxonomy now sets every implementation on the same payload shapes. Defining delivery later avoids building queue infrastructure, retry policy, signing, and dead-letter handling before the fleet UI exists to consume them.

In v1.0 the only outbound endpoint is `POST /webhooks/test`. It posts a `webhook.test` payload to the supplied URL and returns the delivery result. This is a connectivity probe, not a delivery primitive.

Future delivery (v1.x or later) will accept a configured URL per instance and POST every emitted event there with a signed body and a documented retry policy. When that ships, the receiver shape is already known — the same payloads exposed today via `/events`.

## Reserved-but-unused surface

These exist in the spec to anchor future implementations to consistent shapes, even though v1.0 does not exercise them.

| Surface | What it is | What v1.0 does |
|---|---|---|
| `403 Forbidden` | Auth valid but action forbidden. | Never returned. Reserved for future scoped keys. |
| `410 Gone` | Resource purged from the instance. | Never returned. v1 does not purge invoices. |
| `429 Too Many Requests` | Rate limit exceeded. | Never returned. Spec carries the shape (with `Retry-After` header) so future enforcement is a no-op for compliant clients. |
| `installed_skills` field on `/info` | Multi-skill instances. | Always `["facturacion-colombia"]` in v1.0. |
| `service.url` placeholder | Deployment URL. | Set per-instance at scaffolding time; the spec template only documents the variable. |

## Out of scope

- Webhook delivery infrastructure (HTTP POST runner, retry policy, signing, dead-letter queue) — future v1.x.
- The fleet UI itself — separate project that consumes this contract.
- Real `dian-core` implementation — separate project, separate timeline; the skill ships against stub interfaces.
- Telemetry push / fleet registry endpoints — telemetry was explicitly omitted from v1; the cp/* surface is the canonical visibility layer.
- Key rotation endpoints — future v1.x additive.
- Multi-skill instance composition (this skill always ships `installed_skills: ["facturacion-colombia"]`).
- The NestJS controllers that implement this contract — Step 6 in the build order. The contract is the input to that step, not its output.
