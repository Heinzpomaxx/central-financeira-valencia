import { db } from "./db";
import { filtroFilial } from "./auth/sessao";
import { hojeSP, somarDias, dia } from "./datas";
import { SITUACOES_ABERTAS } from "./dominio/contas";
import type { Prisma } from "@/generated/prisma/client";
import type { SituacaoConta } from "@/generated/prisma/enums";
import { maiorNivel, NIVEL_PERFIL, type PapelSimples } from "./permissoes";

export type FiltrosContas = {
  q?: string; filial?: string; categoria?: string; fornecedor?: string; responsavel?: string;
  situacao?: string; prazo?: string; de?: string; ate?: string; origem?: string; ordem?: string; pagina?: string;
};

export function whereContas(empresaId: string, filiais: string[] | null, f: FiltrosContas): Prisma.ContaWhereInput {
  const hoje = hojeSP();
  const w: Prisma.ContaWhereInput = { empresaId, ...filtroFilial(filiais) };
  const and: Prisma.ContaWhereInput[] = [];
  if (f.filial) and.push({ filialId: f.filial });
  if (f.categoria) and.push({ categoriaId: f.categoria });
  if (f.fornecedor) and.push({ fornecedorId: f.fornecedor });
  if (f.responsavel) and.push({ OR: [{ responsavelId: f.responsavel }, { substitutoId: f.responsavel }] });
  if (f.origem) and.push({ origem: f.origem as never });
  if (f.situacao === "ABERTAS" || !f.situacao) and.push({ situacao: { in: SITUACOES_ABERTAS } });
  else if (f.situacao !== "TODAS") and.push({ situacao: f.situacao as SituacaoConta });
  if (f.prazo === "VENCIDA") and.push({ vencimentoEfetivo: { lt: hoje }, situacao: { in: SITUACOES_ABERTAS } });
  if (f.prazo === "HOJE") and.push({ vencimentoEfetivo: hoje });
  if (f.prazo === "7") and.push({ vencimentoEfetivo: { gte: hoje, lte: somarDias(hoje, 7) } });
  if (f.prazo === "30") and.push({ vencimentoEfetivo: { gte: hoje, lte: somarDias(hoje, 30) } });
  if (f.de) and.push({ vencimentoEfetivo: { gte: dia(f.de) } });
  if (f.ate) and.push({ vencimentoEfetivo: { lte: dia(f.ate) } });
  if (f.q?.trim()) {
    // Pesquisa "inteligente": texto livre em vários campos, valor numérico e CNPJ sem pontuação
    const q = f.q.trim();
    const digitos = q.replace(/\D/g, "");
    const valor = Number(q.replace(/[R$\s.]/g, "").replace(",", "."));
    const ors: Prisma.ContaWhereInput[] = [
      { descricao: { contains: q, mode: "insensitive" } },
      { numeroDocumento: { contains: q, mode: "insensitive" } },
      { numeroNotaFiscal: { contains: q, mode: "insensitive" } },
      { idSsw: { contains: q, mode: "insensitive" } },
      { fornecedor: { nome: { contains: q, mode: "insensitive" } } },
      { categoria: { nome: { contains: q, mode: "insensitive" } } },
      { filial: { nome: { contains: q, mode: "insensitive" } } },
    ];
    if (digitos.length >= 5) ors.push({ fornecedor: { documento: { contains: digitos } } }, { linhaDigitavel: { contains: digitos } });
    if (Number.isFinite(valor) && valor > 0 && /\d/.test(q)) ors.push({ valor: { gte: valor - 0.01, lte: valor + 0.01 } });
    and.push({ OR: ors });
  }
  if (and.length) w.AND = and;
  return w;
}

export const INCLUDE_LISTA = {
  fornecedor: true, filial: true, categoria: true, responsavel: { select: { nome: true } },
  anexos: { select: { tipo: true } },
} satisfies Prisma.ContaInclude;

/** Contas sob responsabilidade da pessoa hoje (inclusive como substituta de quem está ausente). */
export async function idsResponsabilidade(usuarioId: string) {
  const hoje = hojeSP();
  const cobrindo = await db.ausencia.findMany({ where: { substitutoId: usuarioId, inicio: { lte: hoje }, fim: { gte: hoje } } });
  return [usuarioId, ...cobrindo.map((a) => a.usuarioId)];
}

/** Aprovações em que o usuário pode decidir agora. */
export async function aprovacoesParaMim(empresaId: string, usuarioId: string, papeis: PapelSimples[], filiais: string[] | null) {
  const contas = await db.conta.findMany({
    where: { empresaId, situacao: "AGUARDANDO_APROVACAO", ...filtroFilial(filiais) },
    include: { ...INCLUDE_LISTA, aprovacoes: { orderBy: { nivel: "asc" } } },
    orderBy: { vencimentoEfetivo: "asc" },
  });
  return contas.filter((c) => {
    const pend = c.aprovacoes.find((a) => !a.decisao);
    if (!pend || c.criadoPorId === usuarioId || c.aprovacoes.some((a) => a.usuarioId === usuarioId)) return false;
    return maiorNivel(papeis, c.filialId) >= NIVEL_PERFIL[pend.perfilMinimo];
  });
}

export async function opcoesFiltro(empresaId: string, filiais: string[] | null) {
  const [fil, cat, forn, usu] = await Promise.all([
    db.filial.findMany({ where: { empresaId, ...(filiais ? { id: { in: filiais } } : {}) }, orderBy: { nome: "asc" } }),
    db.categoria.findMany({ where: { empresaId }, orderBy: { nome: "asc" } }),
    db.fornecedor.findMany({ where: { empresaId }, orderBy: { nome: "asc" } }),
    db.usuario.findMany({ where: { empresaId, ativo: true }, orderBy: { nome: "asc" } }),
  ]);
  return { filiais: fil, categorias: cat, fornecedores: forn, usuarios: usu };
}

export { SITUACOES_ABERTAS };
