import type { DbLike } from "../db";
import type { TipoAlerta, Gravidade } from "@/generated/prisma/enums";

export type NovoAlerta = {
  empresaId: string; tipo: TipoAlerta; gravidade: Gravidade; chave: string;
  titulo: string; detalhe: string; contaId?: string | null; filialId?: string | null;
};

export const NOME_ALERTA: Record<TipoAlerta, string> = {
  SSW_FALHA: "Falha na integração SSW",
  SSW_SEM_IMPORTACAO: "SSW sem importação no dia",
  DUPLICIDADE: "Possível duplicidade",
  RECORRENTE_FALTANTE: "Conta recorrente não lançada",
  VALOR_FORA_PADRAO: "Valor fora do padrão",
  SEM_RESPONSAVEL: "Conta sem responsável",
  SEM_DOCUMENTO: "Conta sem documento",
  PAGAMENTO_REJEITADO: "Pagamento rejeitado pelo banco",
  PAGAMENTO_SEM_CONFIRMACAO: "Pagamento sem confirmação bancária",
  NOTIFICACAO_FALHOU: "Notificação não entregue",
  DADO_BANCARIO_ALTERADO: "Dado bancário de fornecedor alterado",
  CONCENTRACAO_PAGAMENTOS: "Concentração de pagamentos",
  DIVERGENCIA_VALOR: "Divergência de valor",
  ROTINA_ATRASADA: "Rotina automática atrasada",
  ACESSO_NEGADO: "Tentativa de acesso não autorizado",
  FERIADOS_NAO_CARREGADOS: "Feriados não carregados",
  LANCAMENTO_SSW_PENDENTE: "Lançamento do SSW sem vencimento",
  SSW_PENDENTE_ANTIGA: "Parcelas antigas em aberto no SSW",
};

/**
 * Abre um alerta (idempotente pela chave). Se já existe aberto, só atualiza o detalhe.
 * Com `reabrir`, um alerta que o próprio sistema fechou (a condição tinha sumido) volta a abrir quando a condição volta.
 * Alerta fechado por uma pessoa nunca é reaberto.
 */
export async function abrirAlerta(db: DbLike, a: NovoAlerta, opts: { reabrir?: boolean } = {}) {
  const existente = await db.alerta.findUnique({ where: { chave: a.chave } });
  if (existente && existente.resolvidoEm && opts.reabrir && existente.resolvidoPor === "Sistema") {
    const alerta = await db.alerta.update({ where: { id: existente.id }, data: {
      resolvidoEm: null, resolvidoPor: null, resolucao: null, criadoEm: new Date(), titulo: a.titulo, detalhe: a.detalhe, gravidade: a.gravidade,
    } });
    return { alerta, novo: true };
  }
  if (existente) {
    if (!existente.resolvidoEm && existente.detalhe !== a.detalhe) {
      await db.alerta.update({ where: { id: existente.id }, data: { detalhe: a.detalhe, gravidade: a.gravidade } });
    }
    return { alerta: existente, novo: false };
  }
  const alerta = await db.alerta.create({ data: { ...a, contaId: a.contaId ?? null, filialId: a.filialId ?? null } });
  return { alerta, novo: true };
}

export async function resolverAlerta(db: DbLike, id: string, por: string, resolucao: string) {
  return db.alerta.update({ where: { id }, data: { resolvidoEm: new Date(), resolvidoPor: por, resolucao } });
}

/** Resolve automaticamente os alertas abertos de um tipo cuja condição deixou de existir. */
export async function resolverAusentes(db: DbLike, empresaId: string, tipo: TipoAlerta, chavesAtivas: Set<string>, prefixo?: string) {
  const abertos = await db.alerta.findMany({ where: { empresaId, tipo, resolvidoEm: null, ...(prefixo ? { chave: { startsWith: prefixo } } : {}) } });
  const fechar = abertos.filter((x) => !chavesAtivas.has(x.chave));
  for (const x of fechar) {
    await db.alerta.update({ where: { id: x.id }, data: { resolvidoEm: new Date(), resolvidoPor: "Sistema", resolucao: "Condição deixou de existir" } });
  }
  return fechar.length;
}
