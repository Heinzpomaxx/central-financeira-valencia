/*
  Warnings:

  - Added the required column `perfilMinimo` to the `Aprovacao` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Aprovacao" ADD COLUMN     "perfilMinimo" "Perfil" NOT NULL;

-- AlterTable
ALTER TABLE "Notificacao" ADD COLUMN     "proximaTentativa" TIMESTAMP(3);
