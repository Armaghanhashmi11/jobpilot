-- AlterTable
ALTER TABLE "CandidateProfile" ADD COLUMN     "availableFrom" TIMESTAMP(3),
ADD COLUMN     "euWorkPermit" TEXT NOT NULL DEFAULT 'Nein',
ADD COLUMN     "germanLevel" TEXT NOT NULL DEFAULT 'Gute Kenntnisse (B1, B2)',
ADD COLUMN     "hoursPerWeekMax" INTEGER NOT NULL DEFAULT 40,
ADD COLUMN     "hoursPerWeekMin" INTEGER NOT NULL DEFAULT 40,
ADD COLUMN     "nationality" TEXT NOT NULL DEFAULT 'Pakistani',
ADD COLUMN     "officeCommute" TEXT NOT NULL DEFAULT 'Umzug ist eine Option',
ADD COLUMN     "remoteAnswer" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "salaryNegotiable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "skillLevels" JSONB,
ADD COLUMN     "willingToRelocate" BOOLEAN NOT NULL DEFAULT true;
