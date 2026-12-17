import type { DbLike } from "../db";
import type { Perfil } from "@/generated/prisma/enums";

export async function ausenteEm(db: DbLike, usuarioId: string, dia: Date) {
  return db.ausencia.findFirst({ where: { usuarioId, inicio: { lte: dia }, fim: { gte: dia } } });
}

/** Usuários ativos com um perfil, com acesso à filial (papel da filial ou de todas). */
export async function usuariosComPerfil(db: DbLike, empresaId: string, perfis: Perfil[], filialId?: string | null) {
  return db.usuario.findMany({
    where: {
      empresaId, ativo: true,
      papeis: { some: { perfil: { in: perfis }, OR: [{ filialId: null }, ...(filialId ? [{ filialId }] : [])] } },
    },
  });
}

/**
 * Quem deve receber os avisos de uma conta hoje: o responsável; se ausente, o substituto da conta;
 * se também ausente ou inexistente, o substituto da ausência registrada. Retorna lista vazia se ninguém estiver disponível.
 */
export async function destinatariosEfetivos(
  db: DbLike,
  conta: { responsavelId: string | null; substitutoId: string | null },
  hoje: Date,
): Promise<{ ids: string[]; motivo: string }> {
  const candidatos: { id: string; motivo: string }[] = [];
  if (conta.responsavelId) candidatos.push({ id: conta.responsavelId, motivo: "responsável" });
  if (conta.substitutoId) candidatos.push({ id: conta.substitutoId, motivo: "substituto da conta" });
  for (const c of candidatos) {
    const u = await db.usuario.findUnique({ where: { id: c.id } });
    if (!u || !u.ativo) continue;
    const aus = await ausenteEm(db, c.id, hoje);
    if (!aus) return { ids: [c.id], motivo: c.motivo };
    const sub = await db.usuario.findUnique({ where: { id: aus.substitutoId } });
    if (sub?.ativo && !(await ausenteEm(db, sub.id, hoje))) {
      return { ids: [sub.id], motivo: `substituto de férias/ausência de ${u.nome}` };
    }
  }
  return { ids: [], motivo: "ninguém disponível" };
}
