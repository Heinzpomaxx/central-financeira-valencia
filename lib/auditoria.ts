import { createHash } from "node:crypto";
import type { DbLike } from "./db";

export type Ator = { id?: string | null; nome?: string | null; empresaId?: string | null; ip?: string | null };
export const SISTEMA: Ator = { id: null, nome: "Sistema (rotina automática)" };

function limpar(v: unknown): unknown {
  return v === undefined ? null : JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
}

/** JSON com chaves em ordem alfabética: o PostgreSQL (jsonb) não preserva a ordem, e o hash precisa ser reproduzível. */
export function canonico(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

/**
 * Registra um evento na trilha de auditoria. A tabela é somente-inserção (trigger no banco)
 * e cada registro carrega o hash do anterior, então qualquer adulteração quebra a cadeia.
 */
export async function auditar(
  db: DbLike,
  ator: Ator,
  acao: string,
  entidade: string,
  entidadeId: string | null,
  antes?: unknown,
  depois?: unknown,
): Promise<void> {
  // Fora de uma transação, abre uma: o lock só serializa a cadeia enquanto a transação existir.
  // O cliente de transação do Prisma não tem $connect; o cliente principal tem.
  if (typeof (db as { $connect?: unknown }).$connect === "function") {
    return (db as unknown as { $transaction: (fn: (tx: DbLike) => Promise<void>) => Promise<void> }).$transaction((tx) => auditar(tx, ator, acao, entidade, entidadeId, antes, depois));
  }
  await db.$executeRawUnsafe("SELECT pg_advisory_xact_lock(424242)");
  const ultimo = await db.auditoria.findFirst({ orderBy: { id: "desc" }, select: { hash: true } });
  const hashAnterior = ultimo?.hash ?? "GENESIS";
  const criadoEm = new Date();
  const corpo = { empresaId: ator.empresaId ?? null, usuarioId: ator.id ?? null, acao, entidade, entidadeId, antes: limpar(antes), depois: limpar(depois), criadoEm: criadoEm.toISOString() };
  const hash = createHash("sha256").update(hashAnterior + canonico(corpo)).digest("hex");
  await db.auditoria.create({
    data: {
      empresaId: ator.empresaId ?? null,
      usuarioId: ator.id ?? null,
      usuarioNome: ator.nome ?? null,
      acao, entidade, entidadeId,
      antes: (corpo.antes ?? undefined) as never,
      depois: (corpo.depois ?? undefined) as never,
      ip: ator.ip ?? null,
      criadoEm, hashAnterior, hash,
    },
  });
}

/** Recalcula a cadeia e devolve o primeiro registro adulterado, se houver. */
export async function verificarCadeia(db: DbLike): Promise<{ ok: boolean; total: number; quebraEm?: string }> {
  const regs = await db.auditoria.findMany({ orderBy: { id: "asc" } });
  let anterior = "GENESIS";
  for (const r of regs) {
    const corpo = { empresaId: r.empresaId, usuarioId: r.usuarioId, acao: r.acao, entidade: r.entidade, entidadeId: r.entidadeId, antes: r.antes ?? null, depois: r.depois ?? null, criadoEm: r.criadoEm.toISOString() };
    const h = createHash("sha256").update(anterior + canonico(corpo)).digest("hex");
    if (r.hashAnterior !== anterior || r.hash !== h) return { ok: false, total: regs.length, quebraEm: r.id.toString() };
    anterior = r.hash;
  }
  return { ok: true, total: regs.length };
}
