-- AlterEnum
ALTER TYPE "TipoAlerta" ADD VALUE 'SSW_PENDENTE_ANTIGA';

-- AlterTable
ALTER TABLE "Configuracao" ADD COLUMN     "baixaPorConciliacaoSsw" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "LancamentoSsw" ADD COLUMN     "vencimento" DATE;

