-- CreateEnum
CREATE TYPE "DocumentKind" AS ENUM ('invoice', 'credit_note', 'debit_note');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('draft', 'signed', 'submitted', 'accepted', 'rejected', 'contingency');

-- CreateTable
CREATE TABLE "Invoice" (
    "id" UUID NOT NULL,
    "kind" "DocumentKind" NOT NULL,
    "prefix" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "status" "InvoiceStatus" NOT NULL,
    "cufe" TEXT,
    "customer_nit" TEXT NOT NULL,
    "total_cop" DECIMAL(20,2) NOT NULL,
    "canonical" JSONB NOT NULL,
    "signed_xml" BYTEA,
    "pdf" BYTEA,
    "dian_response" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceStatusHistory" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "status" "InvoiceStatus" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "detail" TEXT,

    CONSTRAINT "InvoiceStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Event" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "instance_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyKey" (
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "response" JSONB NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("scope","key")
);

-- CreateIndex
CREATE INDEX "Invoice_status_issued_at_idx" ON "Invoice"("status", "issued_at" DESC);

-- CreateIndex
CREATE INDEX "Invoice_issued_at_idx" ON "Invoice"("issued_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_prefix_number_key" ON "Invoice"("prefix", "number");

-- CreateIndex
CREATE INDEX "InvoiceStatusHistory_invoice_id_at_idx" ON "InvoiceStatusHistory"("invoice_id", "at");

-- CreateIndex
CREATE INDEX "Event_occurred_at_idx" ON "Event"("occurred_at" DESC);

-- CreateIndex
CREATE INDEX "Event_type_idx" ON "Event"("type");

-- CreateIndex
CREATE INDEX "IdempotencyKey_expires_at_idx" ON "IdempotencyKey"("expires_at");

-- AddForeignKey
ALTER TABLE "InvoiceStatusHistory" ADD CONSTRAINT "InvoiceStatusHistory_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
