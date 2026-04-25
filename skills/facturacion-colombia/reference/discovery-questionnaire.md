# Phase 1 — Discovery Questionnaire

Conduct this interview with the consultant. Ask **one logical group at a time**, never dump all questions. After each group, write what you learned to `client.yaml` in the working directory and confirm with the consultant before moving on.

The output schema is at the bottom of this file.

## Conversational rules

- Use Spanish field names in the YAML (matches DIAN terminology) but converse in whatever language the consultant uses
- When an answer implies a follow-up (e.g. "we use Odoo" → which version, which database, on-premise or hosted), ask the follow-up before moving to the next group
- If an answer reveals a hard prerequisite is missing (no NIT, no certificate plan, etc.), STOP and tell the consultant what to resolve before continuing
- Never invent answers. If unclear, ask.

## Group 1 — Identidad fiscal del cliente

Ask the consultant:

1. **NIT** (with verification digit, e.g. `900.123.456-7`)
2. **Razón social** as registered in RUT
3. **Tipo de contribuyente**: persona natural / persona jurídica
4. **Régimen**: responsable de IVA / no responsable de IVA
5. **Responsabilidades RUT** — read off the codes on their RUT, especially: 5 (impuesto sobre la renta), 7 (retención en la fuente), 9 (retención IVA), 11 (gran contribuyente), 14 (autorretenedor), 37 (obligado a facturar), 52 (facturador electrónico), 42 (obligado a llevar contabilidad)
6. **Municipio principal de operación** (needed for ReteICA — different rates per municipio)
7. **Actividades económicas CIIU** (top 1-3 codes from RUT)

If responsabilidad 52 is **not** in the RUT, the client is not yet a facturador electrónico. The skill can still proceed, but Phase 5 (habilitación walkthrough) will include the initial registration steps. Note this in `client.yaml` as `dian.estado_inicial: no_registrado`.

If responsabilidad 52 IS already in the RUT, the client is currently operating with some mode. Continue to Group 2 to find out which.

## Group 2 — Estado DIAN actual

Ask:

1. **Modo de operación actual** in DIAN's Habilitación portal:
   - Software propio (already self-certified — rare for SMBs)
   - Proveedor Tecnológico (Siigo, Alegra, Loggro, World Office, otro)
   - Facturación Gratuita DIAN
   - Ninguno (not yet habilitado)
2. If Proveedor Tecnológico: **which one**, and **what's the contract end date** (relevant for cutover timing)
3. **Certificado de firma digital**:
   - Already has one? From which CA? Expiration date?
   - Does the consultant have access to the `.p12`/`.pfx` file and password?
   - If on Facturación Gratuita with the free DIAN cert: that cert CANNOT be used for desarrollo propio. They must purchase a paid cert. Flag this.
4. **Rangos de numeración actuales**:
   - Prefijo (e.g. `FE`, `FV`, `SETP` for test)
   - Rango (from-to numbers)
   - Vigencia (resolution date and expiration)
   - Number of remaining unused invoices in the range

If the client has no certificate AND no plan to buy one, STOP. Tell the consultant: "The client must purchase a digital certificate from an ONAC-authorized CA before we can proceed. Recommended: Andes SCD (~200k COP/year), Certicámara, or GSE. Resume discovery once the cert is in hand."

If the client is on a Proveedor Tecnológico and wants to migrate, set `migration: true` in client.yaml and reference the migration runbook in the plan.

## Group 3 — Sistema de origen de facturas

This determines which adapter the skill will scaffold.

Ask: **"How does the company create invoices today, before any DIAN submission?"**

Map the answer to one of these adapters:

| Answer | Adapter | Follow-ups to ask |
|---|---|---|
| Odoo | `odoo` | Version (15/16/17), on-premise or odoo.com hosted, database name, do they have admin API access |
| Siigo (and migrating) | `siigo-importer` | Can they export invoices to Excel/CSV from Siigo's reports? How often? |
| Alegra (and migrating) | `alegra-importer` | Same as Siigo. Alegra also has a read API — note if they want to use it |
| World Office | `world-office-importer` | What export format does WO offer them? |
| Excel templates | `excel-watcher` | Where is the file stored? (local, Google Drive, OneDrive, Dropbox, network share) Is there one file per invoice or one master file? |
| Word documents | `excel-watcher` with conversion step | Strongly suggest moving to Excel — Word parsing is fragile. If they refuse, note it as a known risk |
| Handwritten / nada | `manual-entry-ui` | How many people will enter invoices? Do they need multi-user with login, or single-user is fine? |
| Custom in-house ERP | Case by case | Get details on what the ERP exposes (DB read access? API? CSV export?) — this becomes a custom adapter |

Each adapter under `templates/adapters/` ships with its own README documenting source-system quirks and the specific follow-up questions to ask. Once you've identified which adapter applies, open that adapter's README before continuing.

## Group 4 — Volumen y operación

Ask:

1. **Volumen mensual** approximate number of invoices/month
2. **Patrón de emisión**:
   - Throughout the day as sales happen
   - Batch at end of day
   - Weekly batch
3. **Quien opera**:
   - Automatic on creation in source system (recommended for high volume)
   - Manual trigger by an operator (recommended for low volume)
   - Mixed (e.g. automatic for sales, manual for credit notes)
4. **Notificaciones**:
   - Email per invoice to the receiver? (DIAN doesn't require it but most clients want it)
   - Internal alerts to the consultant on errors? (Yes — strongly recommended)
   - Who gets the alerts (email, Slack webhook, both)?
5. **Horario de operación**: 24/7 or business hours only

## Group 5 — Casos especiales

Ask whether any of these apply. Each one requires a specific scenario in the set de pruebas:

- [ ] **Exportación**: invoices to clients abroad, foreign currency
- [ ] **Exenta / excluida de IVA**: specific products/services without IVA
- [ ] **AIU** (Administración, Imprevistos, Utilidad — common in construction, services)
- [ ] **Mandatos**: invoicing on behalf of third parties
- [ ] **Retenciones aplicadas en factura**: ReteFuente, ReteIVA, ReteICA
- [ ] **Anticipos**: advance payments
- [ ] **Cuotas de manejo / propinas / recargos**
- [ ] **Notas crédito y débito**: how often, typical reasons
- [ ] **Documento equivalente POS** (different anexo técnico — may need separate handling)
- [ ] **Factura como título valor (RADIAN)**: is the client doing factoring? This adds the event flow (acuse de recibo, recibo del bien, aceptación)

For each checked item, add to `client.yaml` under `casos_especiales` and add a corresponding scenario in `tests/set-de-pruebas/`.

## Group 6 — Datos del consultor y deployment

Ask:

1. **Consultor identification** for the fleet registry (consultant ID, contact email)
2. **Deployment target**:
   - Hostname/IP of the VPS
   - Docker available? (assume yes; if not, the skill produces a non-Docker deployment script too)
   - Caddy or nginx for TLS? (Caddy default in templates)
   - Domain name to use (e.g. `factura-cliente123.consultora.com`)
3. **Storage backend** for signed XMLs and PDFs:
   - Local volume on the VPS
   - S3-compatible object store (recommended for compliance — invoices must be stored 5 years)
   - Both
4. **Database**: postgres assumed. Confirm or override.
5. **API key** for control plane: generate now or consultant provides

## Output: client.yaml schema

```yaml
client:
  nit: "900123456-7"
  razon_social: "Comercializadora Ejemplo S.A.S."
  tipo: persona_juridica            # or persona_natural
  regimen: responsable_iva           # or no_responsable_iva
  responsabilidades_rut: [5, 7, 37, 52]
  municipio_principal:
    codigo_dane: "11001"             # Bogotá
    nombre: "Bogotá D.C."
  actividades_ciiu: ["4711", "4791"]

dian:
  estado_inicial: habilitado         # or registrado, or no_registrado
  modo_actual: proveedor_tecnologico # or software_propio, gratuito, ninguno
  proveedor_actual:                  # null if not on a provider
    nombre: "Siigo"
    fin_contrato: "2026-08-31"
  certificado:
    ca: "Andes SCD"
    archivo: ".secrets/cert.p12"     # path; password lives in .env
    vence: "2026-12-15"
  rangos_numeracion:
    - prefijo: "FE"
      desde: 1
      hasta: 5000
      resolucion: "18764000001234"
      vence: "2027-01-15"
      restantes: 2847                # at time of discovery

migration:
  desde: "Siigo"                     # null if not migrating
  estrategia: cutover_limpio         # or paralelo, gradual

origen_facturas:
  adapter: odoo                      # one of: odoo, siigo-importer, alegra-importer, world-office-importer, excel-watcher, manual-entry-ui, custom
  odoo:                              # one sub-block per adapter, only the chosen one is filled
    version: "17"
    hosting: on_premise
    db_name: "ejemplo_prod"
    api_url: "https://erp.ejemplo.com"
    api_credentials_env: ODOO_API_KEY  # env var name, not the key itself
  # siigo_importer: ...
  # alegra_importer: ...
  # excel_watcher: ...
  # manual_entry_ui: ...

operacion:
  volumen_mensual_aprox: 800
  patron: continuo                   # or batch_diario, batch_semanal
  trigger: automatico                # or manual, mixto
  notificaciones:
    email_receptor: true
    alertas_consultor:
      - email: "ops@consultora.com"
      - slack_webhook_env: SLACK_OPS_WEBHOOK
  horario: 24_7                      # or horario_comercial

casos_especiales:
  exportacion: false
  exenta_iva: false
  aiu: false
  mandatos: false
  retenciones_en_factura:
    rete_fuente: true
    rete_iva: false
    rete_ica: true
  anticipos: false
  notas_credito_debito:
    frecuencia: ocasional             # or frecuente, raro, nunca
  documento_equivalente_pos: false
  radian_titulo_valor: false

deployment:
  consultor_id: "consultoria-abc-001"
  contacto: "ops@consultora.com"
  host: "vps3.consultora.com"
  domain: "factura-ejemplo.consultora.com"
  docker: true
  proxy: caddy
  storage:
    local: true
    s3:
      enabled: true
      bucket_env: STORAGE_S3_BUCKET
  database: postgres
  control_plane:
    api_key_env: CONTROL_PLANE_API_KEY

dian_core:
  version: "2.1.0"                   # pinned at discovery time
  anexo_tecnico: "1.9"
```

## After discovery

When the YAML is complete and the consultant has reviewed it, proceed to Phase 2 (plan) using `reference/plan-template.md`. Do not start generating code until the consultant approves the plan.
