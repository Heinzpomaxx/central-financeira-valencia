-- CreateEnum
CREATE TYPE "SituacaoLancamentoSsw" AS ENUM ('PENDENTE', 'VINCULADO', 'IGNORADO', 'HISTORICO');

-- AlterEnum
ALTER TYPE "TipoAlerta" ADD VALUE 'LANCAMENTO_SSW_PENDENTE';

-- AlterTable
ALTER TABLE "Categoria" ADD COLUMN     "eventosSsw" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Filial" ADD COLUMN     "siglasSsw" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "LancamentoSsw" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "sigla" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "filialId" TEXT,
    "documentoFornecedor" TEXT NOT NULL,
    "nomeFornecedor" TEXT NOT NULL,
    "ufFornecedor" TEXT,
    "cidadeFornecedor" TEXT,
    "eventoCodigo" TEXT NOT NULL,
    "eventoNome" TEXT NOT NULL,
    "notaFiscal" TEXT,
    "serie" TEXT,
    "modeloDoc" TEXT,
    "chaveNfe" TEXT,
    "emissao" DATE,
    "entrada" DATE,
    "inclusao" DATE NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "itens" INTEGER NOT NULL DEFAULT 1,
    "situacao" "SituacaoLancamentoSsw" NOT NULL DEFAULT 'PENDENTE',
    "contaId" TEXT,
    "motivo" TEXT,
    "decididoPorId" TEXT,
    "decididoEm" TIMESTAMP(3),
    "importacaoId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LancamentoSsw_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LancamentoSsw_contaId_key" ON "LancamentoSsw"("contaId");

-- CreateIndex
CREATE INDEX "LancamentoSsw_empresaId_situacao_idx" ON "LancamentoSsw"("empresaId", "situacao");

-- CreateIndex
CREATE UNIQUE INDEX "LancamentoSsw_empresaId_sigla_numero_key" ON "LancamentoSsw"("empresaId", "sigla", "numero");

-- AddForeignKey
ALTER TABLE "LancamentoSsw" ADD CONSTRAINT "LancamentoSsw_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "Conta"("id") ON DELETE SET NULL ON UPDATE CASCADE;
