-- AlterTable
ALTER TABLE "Filial" ADD COLUMN     "responsavelPadraoId" TEXT,
ADD COLUMN     "substitutoPadraoId" TEXT;

-- AddForeignKey
ALTER TABLE "Filial" ADD CONSTRAINT "Filial_responsavelPadraoId_fkey" FOREIGN KEY ("responsavelPadraoId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Filial" ADD CONSTRAINT "Filial_substitutoPadraoId_fkey" FOREIGN KEY ("substitutoPadraoId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;
