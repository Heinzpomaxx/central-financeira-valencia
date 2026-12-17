import path from "node:path";
/** Pasta dos anexos (boletos, notas, comprovantes). Em produção, aponte para um volume com backup. */
export const PASTA_ANEXOS = process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "anexos");
