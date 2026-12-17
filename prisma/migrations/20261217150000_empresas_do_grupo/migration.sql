-- Empresas do grupo (pessoas jurídicas): cada filial passa a pertencer a uma.

-- CreateTable
CREATE TABLE "EmpresaGrupo" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "razaoSocial" TEXT,
    "cnpjRaiz" TEXT,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmpresaGrupo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmpresaGrupo_empresaId_nome_key" ON "EmpresaGrupo"("empresaId", "nome");

-- AddForeignKey
ALTER TABLE "EmpresaGrupo" ADD CONSTRAINT "EmpresaGrupo_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Dados existentes: uma empresa do grupo por ambiente, com o nome e a raiz do CNPJ do ambiente; todas as filiais vão para ela.
INSERT INTO "EmpresaGrupo" ("id", "empresaId", "nome", "cnpjRaiz")
SELECT 'eg_' || e."id", e."id", e."nome",
       CASE WHEN e."cnpj" ~ '^[0-9]{14}$' AND e."cnpj" <> '00000000000000' THEN substring(e."cnpj" from 1 for 8) ELSE NULL END
FROM "Empresa" e;

-- AlterTable
ALTER TABLE "Filial" ADD COLUMN "empresaGrupoId" TEXT;
UPDATE "Filial" SET "empresaGrupoId" = 'eg_' || "empresaId";
ALTER TABLE "Filial" ALTER COLUMN "empresaGrupoId" SET NOT NULL;

-- CNPJ da filial: somente dígitos, vazio vira nulo, único por ambiente.
UPDATE "Filial" SET "cnpj" = NULLIF(regexp_replace(coalesce("cnpj", ''), '[^0-9]', '', 'g'), '');
CREATE UNIQUE INDEX "Filial_empresaId_cnpj_key" ON "Filial"("empresaId", "cnpj");

-- AddForeignKey
ALTER TABLE "Filial" ADD CONSTRAINT "Filial_empresaGrupoId_fkey" FOREIGN KEY ("empresaGrupoId") REFERENCES "EmpresaGrupo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "LancamentoSsw" ADD COLUMN "cnpjFilial" TEXT;
