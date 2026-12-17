-- CreateEnum
CREATE TYPE "GrowthExperimentType" AS ENUM ('HOOK_AB', 'DURATION', 'FORMAT', 'THUMBNAIL', 'CTA', 'VISUAL_STYLE');

-- CreateEnum
CREATE TYPE "GrowthExperimentStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED', 'CANCELED');

-- CreateEnum
CREATE TYPE "GrowthMetricKind" AS ENUM ('RATIO', 'CONTINUOUS', 'COUNT');

-- CreateEnum
CREATE TYPE "GrowthObservationProvenance" AS ENUM ('MANUAL', 'VERIFIED_INTERNAL', 'EXTERNAL_SYNC');

-- CreateEnum
CREATE TYPE "GrowthRecommendationStatus" AS ENUM ('PROPOSED', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED', 'OVERRIDDEN', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "GrowthRecommendationTarget" AS ENUM ('HOOK_PLAYBOOK', 'DURATION_PACING', 'FORMAT_MIX', 'THUMBNAIL_SYSTEM', 'CTA_PATTERN', 'VISUAL_STYLE_RULE', 'BRAND_BRAIN_CHANGE', 'CREATIVE_DNA_CHANGE');

-- CreateTable
CREATE TABLE "GrowthExperiment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "type" "GrowthExperimentType" NOT NULL,
    "status" "GrowthExperimentStatus" NOT NULL DEFAULT 'DRAFT',
    "hypothesis" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "primaryMetric" TEXT NOT NULL,
    "metricKind" "GrowthMetricKind" NOT NULL DEFAULT 'RATIO',
    "secondaryMetrics" JSONB NOT NULL DEFAULT '[]',
    "platform" TEXT NOT NULL DEFAULT '',
    "campaignId" TEXT,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "minimumSamplePerVariant" INTEGER NOT NULL DEFAULT 100,
    "confidenceLevel" DOUBLE PRECISION NOT NULL DEFAULT 0.95,
    "minimumLiftAbsolute" DOUBLE PRECISION NOT NULL DEFAULT 0.02,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdBy" TEXT NOT NULL,
    "activatedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrowthExperiment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GrowthVariant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "experimentId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "isControl" BOOLEAN NOT NULL DEFAULT false,
    "summary" TEXT NOT NULL DEFAULT '',
    "configuration" JSONB NOT NULL DEFAULT '{}',
    "contentId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrowthVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GrowthObservation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "experimentId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "metricKey" TEXT NOT NULL,
    "provenance" "GrowthObservationProvenance" NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "numerator" DOUBLE PRECISION,
    "denominator" DOUBLE PRECISION,
    "value" DOUBLE PRECISION NOT NULL,
    "sampleSize" INTEGER NOT NULL DEFAULT 0,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "windowEnd" TIMESTAMP(3) NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "sourceLabel" TEXT NOT NULL,
    "sourceRef" TEXT,
    "idempotencyKey" TEXT,
    "isPartial" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT NOT NULL DEFAULT '',
    "recordedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GrowthObservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GrowthRecommendation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "experimentId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "target" "GrowthRecommendationTarget" NOT NULL,
    "status" "GrowthRecommendationStatus" NOT NULL DEFAULT 'PROPOSED',
    "proposedRule" TEXT NOT NULL,
    "evidenceSummary" TEXT NOT NULL,
    "linkedObservationIds" JSONB NOT NULL DEFAULT '[]',
    "requiresBrandApproval" BOOLEAN NOT NULL DEFAULT false,
    "brandChangeApproved" BOOLEAN NOT NULL DEFAULT false,
    "overrideValue" TEXT,
    "decisionNote" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GrowthRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GrowthExperiment_organizationId_status_updatedAt_idx" ON "GrowthExperiment"("organizationId", "status", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "GrowthExperiment_organizationId_type_updatedAt_idx" ON "GrowthExperiment"("organizationId", "type", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "GrowthExperiment_organizationId_createdAt_id_idx" ON "GrowthExperiment"("organizationId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "GrowthVariant_organizationId_experimentId_sortOrder_idx" ON "GrowthVariant"("organizationId", "experimentId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "GrowthVariant_experimentId_key_key" ON "GrowthVariant"("experimentId", "key");

-- CreateIndex
CREATE INDEX "GrowthObservation_organizationId_experimentId_observedAt_idx" ON "GrowthObservation"("organizationId", "experimentId", "observedAt" DESC);

-- CreateIndex
CREATE INDEX "GrowthObservation_experimentId_variantId_metricKey_windowStar_idx" ON "GrowthObservation"("experimentId", "variantId", "metricKey", "windowStart", "windowEnd");

-- CreateIndex
CREATE UNIQUE INDEX "GrowthObservation_organizationId_experimentId_idempotencyKe_key" ON "GrowthObservation"("organizationId", "experimentId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "GrowthRecommendation_organizationId_status_updatedAt_idx" ON "GrowthRecommendation"("organizationId", "status", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "GrowthRecommendation_organizationId_experimentId_createdAt_idx" ON "GrowthRecommendation"("organizationId", "experimentId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "GrowthExperiment" ADD CONSTRAINT "GrowthExperiment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrowthVariant" ADD CONSTRAINT "GrowthVariant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrowthVariant" ADD CONSTRAINT "GrowthVariant_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "GrowthExperiment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrowthObservation" ADD CONSTRAINT "GrowthObservation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrowthObservation" ADD CONSTRAINT "GrowthObservation_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "GrowthExperiment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrowthObservation" ADD CONSTRAINT "GrowthObservation_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "GrowthVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrowthRecommendation" ADD CONSTRAINT "GrowthRecommendation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GrowthRecommendation" ADD CONSTRAINT "GrowthRecommendation_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "GrowthExperiment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
