-- CreateTable
CREATE TABLE "ScrapeState" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "lastFullScrape" TIMESTAMP(3),
    "lastDailyScrape" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScrapeState_pkey" PRIMARY KEY ("id")
);
