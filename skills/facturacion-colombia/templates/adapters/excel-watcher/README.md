# excel-watcher adapter

Watches a directory for `.xlsx` files, parses each one per a configurable column mapping, and feeds the resulting `CanonicalInvoice`s to the chassis's `InvoiceService.ingest`. From the chassis's perspective it's just another `Adapter`; from the client's perspective it's the cheapest possible "type your invoices in Excel and we handle the rest" path.

## When to use this adapter

- The client today maintains invoices in Excel (or a Google Sheet exported to xlsx) and you want to automate the DIAN submission without changing their habits.
- The client wants to move off a Proveedor Tecnológico but doesn't have a real ERP. Excel is the lingua franca.
- You need to integrate a system that cannot push directly to the instance — its export step is "save as XLSX." Treating that XLSX as the integration boundary is often the simplest answer.

## How it works

1. The adapter watches `EXCEL_WATCHER_DIR` for new `*.xlsx` files (case-insensitive).
2. When a new file appears, it waits for the file's size to be stable (so partially-uploaded files via rclone, Drive Desktop, or `scp` don't get read mid-write).
3. It parses the file using the configured `column_map`. **One row = one invoice line.** Rows sharing the same `(prefijo, número)` form a single multi-line invoice; the first row in the group is canonical for header fields (issuer, customer, date, kind), and subsequent rows must agree on those fields.
4. For each invoice it builds a `CanonicalInvoice` and calls `InvoiceService.ingest`, which feeds the chassis's sign → submit → accept pipeline.
5. The file is moved to `processed/<YYYY-MM-DD>/<original-name>` on success, or to `failed/<original-name>` (with a sibling `<original-name>.error.json`) on a whole-file parse error. Per-invoice errors are recorded as `adapter.invoice_failed` events on `/cp/v1/events`; whole-file errors as `adapter.file_failed`.

Already-ingested invoices (matching `(prefijo, número)` exists) are silently skipped — re-dropping the same file is safe.

## Cloud storage

The adapter watches the local filesystem only. To wire this up against Google Drive, OneDrive, Dropbox, or any other cloud folder, mount the cloud folder as a local path on the per-client VPS:

| Provider | Recommended mount tool |
|---|---|
| Google Drive | [Google Drive for Desktop](https://support.google.com/drive/answer/10838124) (Linux is in preview) or [`rclone mount`](https://rclone.org/drive/) |
| OneDrive | [`rclone mount`](https://rclone.org/onedrive/) or `onedrive` (abraunegg) |
| Dropbox | Dropbox client, or `rclone mount` |
| SMB/network share | `mount.cifs` (built into Linux) |

Point `EXCEL_WATCHER_DIR` at the mount point. With `usePolling: true` on (the default), chokidar correctly detects new files even on FUSE mounts that don't emit native filesystem events.

> **Heads-up:** cloud-mounted folders trade real-time push for predictable polling. With `EXCEL_WATCHER_POLL_MS=30000` a new file lands in the chassis within ~30 seconds of appearing in the cloud folder. Tune `EXCEL_WATCHER_POLL_MS` if you need it sooner.

## Configuration

The generator (Step 8) materializes the `client.yaml` `origen_facturas.excel_watcher` block into the env vars below. You don't usually edit them by hand.

| Env var | Required | Default | Notes |
|---|---|---|---|
| `EXCEL_WATCHER_DIR` | yes | — | absolute path; must exist before the chassis boots |
| `EXCEL_WATCHER_POLL_MS` | no | `30000` | how often chokidar scans the directory |
| `EXCEL_WATCHER_STABLE_POLLS` | no | `2` | how many polls of unchanged size before a file is considered ready |
| `EXCEL_WATCHER_COLUMN_MAP` | no | (default mapping; see below) | JSON object mapping canonical fields to column letters |
| `EXCEL_WATCHER_HEADER_ROW` | no | `1` | header row index (1-based; `0` = no header) |
| `EXCEL_WATCHER_DATA_START_ROW` | no | `2` | first data row (1-based) |
| `EXCEL_WATCHER_SHEET` | no | first sheet | override the sheet name |
| `EXCEL_WATCHER_ISSUER_NIT` | conditional | — | required if `column_map.issuer_nit` is omitted |
| `EXCEL_WATCHER_ISSUER_RAZON_SOCIAL` | conditional | — | required if `column_map.issuer_razon_social` is omitted |
| `EXCEL_WATCHER_DEFAULT_KIND` | no | `invoice` | applied when `column_map.kind` is omitted; one of `invoice`, `credit_note`, `debit_note` |

### Default column mapping

The shipped `sample/invoices-template.xlsx` uses (1-based, column letters):

| Column | Canonical field |
|---|---|
| A | `prefix` |
| B | `number` |
| C | `issued_at` (Excel date, ISO string, or any `Date.parse`-able value) |
| D | `customer.nit` |
| E | `customer.razon_social` |
| F | `issuer.nit` |
| G | `issuer.razon_social` |
| H | `kind` (`invoice` / `credit_note` / `debit_note`) |
| I | `lines[].description` |
| J | `lines[].quantity` |
| K | `lines[].unit_price_cop` |
| L | `lines[].iva_percent` |

Clients adopting the sample template need no `EXCEL_WATCHER_COLUMN_MAP` at all. Clients keeping their existing spreadsheet override the relevant entries; the value is a JSON object, e.g.:

```bash
EXCEL_WATCHER_COLUMN_MAP='{"prefix":"B","number":"C","issued_at":"A","customer_nit":"D","customer_razon_social":"E","line_description":"F","line_quantity":"G","line_unit_price_cop":"H"}'
EXCEL_WATCHER_ISSUER_NIT=900123456-7
EXCEL_WATCHER_ISSUER_RAZON_SOCIAL='Comercializadora Demo S.A.S.'
```

(Issuer columns / `kind` / `iva_percent` are omittable — the env-var defaults take over.)

### `client.yaml` block (consumed by the generator)

```yaml
origen_facturas:
  adapter: excel-watcher
  excel_watcher:
    dir: /var/lib/facturacion/incoming
    poll_ms: 30000
    stable_polls: 2
    column_map:                    # omit to use defaults
      prefix: A
      number: B
      issued_at: C
      customer_nit: D
      customer_razon_social: E
      issuer_nit: F
      issuer_razon_social: G
      kind: H
      line_description: I
      line_quantity: J
      line_unit_price_cop: K
      line_iva_percent: L
    header_row: 1
    data_start_row: 2
    sheet: Facturas                # omit to use the first sheet
    issuer_nit: "900123456-7"      # only required if column_map.issuer_nit is omitted
    issuer_razon_social: "..."     # only required if column_map.issuer_razon_social is omitted
```

## Failure surfaces

| Failure | Where it shows up |
|---|---|
| Whole file unreadable / wrong sheet / parse error | File moved to `failed/<file>`; sidecar `<file>.error.json` with the reason; `adapter.file_failed` event on `/cp/v1/events` |
| Single invoice missing required fields, or a multi-line group with mismatched header fields | Other invoices in the file still flow; the bad one becomes one `adapter.invoice_failed` event |
| Duplicate `(prefijo, número)` already in the chassis | Logged at info, no event — the dropped file is treated as already-processed for that invoice |
| Ingest succeeded but DIAN rejected (in production) | Standard chassis flow: `invoice.rejected` event with DIAN's reason code |

## Local development

From the monorepo root:

```bash
npm install
```

From this directory:

```bash
npm run build-sample   # regenerates sample/invoices-template.xlsx
npm run test:e2e       # boots chassis + adapter against your local Postgres; needs DATABASE_URL
```

The e2e test loads the chassis's `.env` for `DATABASE_URL` and overrides the rest. It exercises both the golden path (multi-line invoice → accepted) and the failed-file path (corrupt XLSX → moved to `failed/`).

## Out of scope (intentional)

- **Real-time push from cloud providers.** Use polling on a mounted folder. If real-time becomes important for a specific client, that's its own adapter (and a future skill build).
- **Per-row authentication.** This adapter assumes anyone who can write to `EXCEL_WATCHER_DIR` is authorized to issue invoices on the client's behalf. Lock the directory at the OS level.
- **Excel formula evaluation across files.** ExcelJS reads cached formula results; if the formulas reference external workbooks, the cached value is what the adapter sees.
- **Watching multiple directories.** One adapter instance, one directory. Run multiple instances if you need more.
