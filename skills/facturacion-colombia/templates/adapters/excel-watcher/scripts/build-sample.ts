// Generates sample/invoices-template.xlsx — the default-mapping reference.
// Run after editing this script:  npm run build-sample

import ExcelJS from 'exceljs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '..', 'sample', 'invoices-template.xlsx');

async function main() {
  const wb = new ExcelJS.Workbook();
  wb.creator = '@scalia/adapter-excel-watcher';
  wb.created = new Date('2026-04-24T00:00:00Z');

  const sheet = wb.addWorksheet('Facturas');
  sheet.columns = [
    { header: 'Prefijo', key: 'prefix', width: 10 },
    { header: 'Número', key: 'number', width: 10 },
    { header: 'Fecha de emisión', key: 'issued_at', width: 22 },
    { header: 'NIT cliente', key: 'customer_nit', width: 16 },
    { header: 'Razón social cliente', key: 'customer_razon_social', width: 32 },
    { header: 'NIT emisor', key: 'issuer_nit', width: 16 },
    { header: 'Razón social emisor', key: 'issuer_razon_social', width: 32 },
    { header: 'Tipo', key: 'kind', width: 12 },
    { header: 'Descripción', key: 'description', width: 36 },
    { header: 'Cantidad', key: 'quantity', width: 10 },
    { header: 'Precio unitario COP', key: 'unit_price', width: 18 },
    { header: 'IVA %', key: 'iva_percent', width: 8 },
  ];
  sheet.getRow(1).font = { bold: true };

  // Example invoice with 3 lines — exercises the row-grouping logic.
  const issuedAt = new Date('2026-04-24T15:00:00Z');
  const baseRow = {
    prefix: 'FE',
    number: 1001,
    issued_at: issuedAt,
    customer_nit: '901456789-2',
    customer_razon_social: 'Distribuidora Ejemplo S.A.S.',
    issuer_nit: '900123456-7',
    issuer_razon_social: 'Comercializadora Demo S.A.S.',
    kind: 'invoice',
  };
  sheet.addRow({ ...baseRow, description: 'Servicio de consultoría — abril', quantity: 10, unit_price: 150_000, iva_percent: 19 });
  sheet.addRow({ ...baseRow, description: 'Capacitación equipo (2 sesiones)', quantity: 2, unit_price: 400_000, iva_percent: 19 });
  sheet.addRow({ ...baseRow, description: 'Soporte técnico mensual', quantity: 1, unit_price: 250_000, iva_percent: 19 });

  await mkdir(dirname(OUT), { recursive: true });
  await wb.xlsx.writeFile(OUT);
  console.log(`Wrote ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
