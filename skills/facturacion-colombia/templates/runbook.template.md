# {{client.razon_social}} — facturación electrónica runbook

Day-2 operations for the per-client invoicing instance scaffolded by the `facturacion-colombia` skill.

**Ownership.** You — {{client.razon_social}} (NIT `{{client.nit}}`) — are the issuer from DIAN's perspective. Your consultant operates this instance on your behalf. Most procedures below are run by the consultant; the few that require client involvement (digital certificate, MUISCA portal, operating-mode flips) are flagged inline.

| | |
|---|---|
| Client | {{client.razon_social}} |
| NIT | `{{client.nit}}` |
| Instance host | `{{deployment.host}}` |
| Public domain | `{{deployment.domain}}` |
| Control-plane URL | `https://{{deployment.domain}}/cp/v1` |
| Instance ID | `{{instance_id}}` |
| Source adapter | `{{adapter.name}}` |
| dian-core version | `{{dian_core.version}}` (vendored at `vendor/dian-core/`) |
| Skill version at scaffold | `{{skill_version}}` |
| Scaffolded at | `{{generated_at}}` |
| Consultant contact | `{{deployment.contacto}}` |

---

## Quick reference

| Need | Where |
|---|---|
| Control-plane bearer key | `.env` → `CONTROL_PLANE_API_KEY` |
| Postgres password | `.env` → `POSTGRES_PASSWORD` |
| Digital certificate (.p12) | `.secrets/cert.p12` (read-only mount) |
| Application logs | `docker compose logs -f app` |
| Postgres CLI | `docker compose exec postgres psql -U postgres facturacion` |
| cp/v1 OpenAPI contract | Scalia repo: `skills/facturacion-colombia/reference/control-plane-contract.openapi.yaml` |
| Skill flow + phases | Scalia repo: `skills/facturacion-colombia/SKILL.md` |

---

## First-time setup on the host

1. Place this generated repo on `{{deployment.host}}`.
2. The generator wrote `.env` with `CONTROL_PLANE_API_KEY` and `POSTGRES_PASSWORD` already populated. Treat it as a secret — gitignored, never committed.
3. Drop the digital certificate at `.secrets/cert.p12` and set `DIAN_CERT_PASSWORD` in `.env`.
   *(Until `@scalia/dian-core` ships, `DIAN_CORE_STUB=true` means the cert isn't read; this step is required only at cutover.)*
4. Bring the stack up:

    ```bash
    docker compose up -d
    ```

5. Smoke-test:

    ```bash
    export KEY=$(grep '^CONTROL_PLANE_API_KEY=' .env | cut -d= -f2-)
    export HOST=https://{{deployment.domain}}/cp/v1

    curl -s -H "X-Control-Plane-Key: $KEY" $HOST/health | jq
    curl -s -H "X-Control-Plane-Key: $KEY" $HOST/info   | jq
    ```

   `/info` should report `instance_id={{instance_id}}`, `client_nit={{client.nit}}`, `mode=pruebas`.

---

## Operating the cp/v1 control plane

Every example assumes:

```bash
export KEY=$(grep '^CONTROL_PLANE_API_KEY=' .env | cut -d= -f2-)
export HOST=https://{{deployment.domain}}/cp/v1
```

**Auth.** Every `/cp/v1/*` request requires `X-Control-Plane-Key: $KEY`. Missing or wrong key returns `401` `application/problem+json`.

### Health and identity

```bash
curl -s -H "X-Control-Plane-Key: $KEY" $HOST/health | jq
curl -s -H "X-Control-Plane-Key: $KEY" $HOST/info   | jq
```

`/health` returns aggregate `status` (`ok` / `degraded` / `down`) plus per-check booleans (`db`, `dian_reachable`, `cert_valid`) and, when `@scalia/dian-core` provides them, `cert_days_until_expiry` and `numbering_range_remaining`. `/info` doubles as an auth check — a 200 confirms the bearer key is valid.

### Listing invoices

```bash
# Most recent 50.
curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/invoices" | jq

# Failed only, last 20.
curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/invoices?status=failed&limit=20" | jq

# Date range (issued_at half-open: from inclusive, to exclusive).
curl -s -H "X-Control-Plane-Key: $KEY" \
  "$HOST/invoices?from=2026-04-01T00:00:00Z&to=2026-05-01T00:00:00Z" | jq

# Pagination — feed next_cursor back.
curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/invoices?cursor=$CURSOR&limit=50" | jq
```

Sort order is fixed at `(issued_at desc, id desc)`. Filters compose with AND.

### Single invoice (full record)

```bash
curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/invoices/$ID" | jq
```

Returns canonical payload, signed UBL XML (base64), PDF (base64), CUFE, DIAN response, and the audit `status_history`.

To extract the signed XML:

```bash
curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/invoices/$ID" \
  | jq -r '.signed_xml_base64' | base64 -d > $ID.xml
```

### Queue depth

```bash
curl -s -H "X-Control-Plane-Key: $KEY" $HOST/queue | jq
```

Counts: `pending`, `signing`, `submitting`, `failed`, `contingency`. `oldest_pending_seconds` is the age of the oldest non-terminal item — a rising value here is the leading indicator of a stuck pipeline.

### Events

`/cp/v1/events` is the canonical observability channel. v1 has no Slack / email / outbound webhook delivery — pull from here.

```bash
# Most recent 50.
curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/events" | jq

# Filter by type prefix (repeat for OR).
curl -s -H "X-Control-Plane-Key: $KEY" \
  "$HOST/events?type=invoice.rejected&type=adapter.invoice_failed" | jq

# Since a timestamp.
curl -s -H "X-Control-Plane-Key: $KEY" \
  "$HOST/events?since=2026-04-25T00:00:00Z" | jq
```

Event types currently emitted: `invoice.accepted`, `invoice.rejected`, `invoice.contingency_used`, `cert.expiring` (90/30/7-day thresholds), `numbering_range.exhausting` (≤10% remaining), `adapter.invoice_failed` (per-row parse error), `adapter.file_failed` (whole-artifact ingest error), `webhook.test`.

### Webhook reverse-connectivity test

```bash
curl -s -X POST -H "X-Control-Plane-Key: $KEY" -H 'content-type: application/json' \
  -d '{"url":"https://your-receiver.example/scalia-test"}' \
  $HOST/webhooks/test | jq
```

The instance POSTs a synthetic `webhook.test` event to the URL and reports delivery status. v1 does not enable scheduled outbound delivery — this endpoint exists so the future fleet UI can verify connectivity ahead of time.

---

## Common operations

### Retry a failed invoice

1. Find candidates:

    ```bash
    curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/invoices?status=failed&limit=20" \
      | jq '.items[] | {id, prefix, number, customer_nit, total_cop}'
    ```

2. Inspect the DIAN response:

    ```bash
    curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/invoices/$ID" \
      | jq '.dian_response, .status_history'
    ```

3. Retry with an idempotency key (replays within 24 h return the first call's result):

    ```bash
    curl -s -X POST -H "X-Control-Plane-Key: $KEY" \
      -H "Idempotency-Key: $(uuidgen)" \
      "$HOST/invoices/$ID/retry" | jq
    ```

Only `failed`, `rejected`, and timed-out `submitted` invoices are retryable. Retrying an `accepted` invoice is a no-op (returns the existing record). Other states return `409` `invoice_not_retryable`. If DIAN is unreachable at retry time, the response is `503` `dian_unavailable` — the invoice may have entered contingency mode; re-fetch `/invoices/{id}` to see the current state.

### Rotate the digital certificate

> **Client involvement required.** The certificate is bound to the client's NIT and issued by an ONAC-authorized CA (Andes SCD, Certicámara, GSE, etc.). Renewal happens with the CA, not Scalia.

1. The client requests a new `.p12` from the CA before the existing certificate expires.
2. On the host:

    ```bash
    cp .secrets/cert.p12 .secrets/cert.p12.previous
    cp /path/to/new-cert.p12 .secrets/cert.p12
    # Update DIAN_CERT_PASSWORD in .env if the password changed.
    docker compose restart app
    ```

3. Confirm:

    ```bash
    curl -s -H "X-Control-Plane-Key: $KEY" $HOST/health \
      | jq '{cert_valid: .checks.cert_valid, days_until_expiry: .cert_days_until_expiry}'
    ```

The instance emits `cert.expiring` events at 90, 30, and 7 days remaining. Schedule the rotation when the 30-day event lands; do not wait for the 7-day event.

### Refresh the numbering range (resolución de facturación)

> **Client involvement required.** Numbering ranges are issued by DIAN through MUISCA against the client's NIT. The consultant cannot request a range on the client's behalf without a NIT-level login.

1. The client (or consultant with delegated access) requests a new range in MUISCA: select **Numeración de facturación → Solicitar rango**, choose prefix and quantity, accept the resolution number DIAN issues.
2. Update `dian.rangos_numeracion` in `client.yaml` with the new range (`prefijo`, `desde`, `hasta`, `resolucion`, `vence`).
3. Re-run the generator against the updated `client.yaml` (out-of-place into a staging directory), diff to confirm only range-related deltas, and copy the changes into the live deployment.
4. Restart:

    ```bash
    docker compose restart app
    ```

5. Verify:

    ```bash
    curl -s -H "X-Control-Plane-Key: $KEY" $HOST/health \
      | jq '.numbering_range_remaining'
    ```

The instance emits `numbering_range.exhausting` at ≤10% remaining. Triggering the MUISCA request at that threshold leaves margin for processing time (typically 1–3 business days).

### Pruebas → producción cutover

> **Client involvement required.** Cutover is irreversible from DIAN's audit perspective — every produccion invoice is permanent.

Preconditions (verify all before flipping):

- DIAN portal shows the client's facturador status as **HABILITADO**.
- Production numbering range is associated and active in MUISCA.
- Production digital certificate is installed at `.secrets/cert.p12` (not the test cert).
- Set de pruebas passed end-to-end (`npm run pruebas` clean, or equivalent) on the staging instance.

Flip:

```bash
# In .env:
DIAN_MODE=produccion
DIAN_CORE_STUB=false

docker compose up -d --force-recreate app
```

Smoke-test with one low-stakes real invoice (small total, internal customer) issued through the source adapter. Confirm:

```bash
curl -s -H "X-Control-Plane-Key: $KEY" "$HOST/invoices?limit=1" \
  | jq '.items[0] | {id, status, cufe}'
```

Expect `status=accepted` and a non-empty `cufe`.

Monitor for 48 hours via `$HOST/queue` (queue depth not climbing) and `$HOST/events?type=invoice.rejected` (no rejections, or rejections you can explain). After 48 clean hours, the client is live.

### Rotate the control-plane API key

The bearer key has a single effective scope (full access) in v1. Rotate by setting a new value:

```bash
# Generate a fresh key.
NEW_KEY=$(openssl rand -base64 36 | tr -d '=' | tr '/+' '_-')

# Update .env.
sed -i.bak "s|^CONTROL_PLANE_API_KEY=.*|CONTROL_PLANE_API_KEY=$NEW_KEY|" .env && rm .env.bak

docker compose restart app
```

The old key is invalid on restart. Update the fleet registry / consultant key store immediately so the centralized UI doesn't lock itself out.

### Read logs

The chassis logs JSON via pino. Pipe through `jq` for readability:

```bash
docker compose logs -f app | jq -R 'fromjson? // .'
```

Filter by request ID (every cp/v1 response carries `X-Request-Id`, echoed in `Problem.instance` for errors):

```bash
docker compose logs --no-color app | jq -R 'fromjson? // empty | select(.req.id == "$REQ_ID")'
```

---

## Backups

What to back up:

- **Postgres data.** Holds invoices, status history, events, idempotency-key cache. Authoritative — recoverable from nowhere else.
- **`.env`.** Holds `CONTROL_PLANE_API_KEY`, `POSTGRES_PASSWORD`, `DIAN_CERT_PASSWORD`. Without it, the instance cannot start and the fleet UI cannot reach it.
- **`.secrets/`.** Digital certificate. Replaceable from the CA but at non-trivial cost and only with the client's involvement.

How:

```bash
# Postgres dump.
docker compose exec -T postgres pg_dump -U postgres facturacion \
  | gzip > backup-$(date +%Y%m%d).sql.gz

# Secrets bundle (encrypt at rest — pick your own passphrase or use age/sops).
tar czf - .env .secrets/ | gpg -c > secrets-$(date +%Y%m%d).tar.gz.gpg
```

Cadence: daily Postgres dumps, weekly secrets bundle, retained for at least the DIAN audit horizon (5 years for fiscal documents). Store offsite from the host.

Restore drill:

```bash
docker compose down
docker volume rm $(docker volume ls -q | grep facturacion-{{client.nit}}_postgres-data)
docker compose up -d postgres
gunzip -c backup-YYYYMMDD.sql.gz | docker compose exec -T postgres psql -U postgres facturacion
docker compose up -d
curl -s -H "X-Control-Plane-Key: $KEY" $HOST/health | jq
```

Run a restore drill at least once during habilitación; do not discover the procedure during an outage.

---

## Something looks wrong

| Symptom | First action |
|---|---|
| `/health` `status=down`, `db=false` | `docker compose ps postgres` — restart if unhealthy. Check `POSTGRES_PASSWORD` matches `DATABASE_URL`. |
| `/health` `status=degraded`, `dian_reachable=false` | Likely transient DIAN outage. `dian_reachable` is a lagged probe — issuance may still succeed. Wait, then `/queue` to confirm submissions are draining. |
| `/health` `cert_valid=false` | Cert expired, password wrong, or `.p12` missing. See **Rotate the digital certificate**. |
| `/health` `cert_days_until_expiry < 30` | Schedule rotation now. The instance fires `cert.expiring` at 30 and 7 days; do not wait for 7. |
| `/health` `numbering_range_remaining` low (≤10%) | Schedule MUISCA range request. See **Refresh the numbering range**. |
| `/queue` `oldest_pending_seconds` rising over hours | Sign or submit worker is stuck. `docker compose logs --tail=200 app | jq -R 'fromjson? // empty | select(.level >= 40)'` for warnings/errors. Common causes: pg-boss connection lost, DIAN SOAP timeout, malformed canonical from adapter. |
| Invoice stuck in `submitting` longer than ~10 min | DIAN was unreachable at submission time; the invoice is retryable. `POST /invoices/$ID/retry` with an `Idempotency-Key`. |
| Invoice in `failed` or `rejected` | `GET /invoices/$ID` and read `dian_response.reason_code` + `reason_message`. Rejection codes are documented in DIAN's Anexo Técnico 1.9 (consult your consultant). |
| Adapter ingest noise | `GET $HOST/events?type=adapter.invoice_failed&type=adapter.file_failed`. Per-row failures point at the source row; whole-file failures are moved to the adapter's `failed/` location for inspection. |
| `401 unauthorized` from a request you expect to work | Bearer key wrong. Re-export `KEY` from `.env`, confirm with `curl -s -H "X-Control-Plane-Key: $KEY" $HOST/info`. |
| `429` with `Retry-After` | Rate limit. v1 reserves the response shape but does not enforce a limit; if you see this, a future v1.x has been deployed — back off per `Retry-After`. |

For any failure mode not covered here, capture `X-Request-Id` from the response, the corresponding log line (`req.id` filter above), and forward to the consultant.

---

## When to call your consultant

Anything that touches:

- The DIAN portal (habilitación, mode change, fecha de inicio de operación, rangos in MUISCA).
- The digital certificate (.p12 file, password, CA renewal).
- Operating-mode flips (`DIAN_MODE` from `pruebas` to `produccion`, or back).
- The control-plane API key (rotation, fleet-registry update).
- Anything requiring NIT-level credentials.

Day-to-day: `{{deployment.contacto}}`.

---

## References

- **cp/v1 contract (canonical):** Scalia repo, `skills/facturacion-colombia/reference/control-plane-contract.openapi.yaml`. v1 is permanently additive — endpoints documented here will not be removed or changed in shape.
- **End-to-end onboarding flow:** Scalia repo, `skills/facturacion-colombia/SKILL.md`.
- **dian-core:** `vendor/dian-core/` in this repo, pinned to `{{dian_core.version}}`. Real signing/SOAP is enabled by setting `DIAN_CORE_STUB=false` once `@scalia/dian-core` ships.
