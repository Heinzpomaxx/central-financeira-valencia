import { randomBytes } from "node:crypto";
import type { DbLike } from "../db";
import { auditar, type Ator } from "../auditoria";
import { carregarFeriados, vencimentoEfetivo } from "../feriados";
import { diferencaDias, iso, somarDias, competencia as compDe, brl } from "../datas";
import { NIVEL_PERFIL, RegraNegocio, AcessoNegado, type PapelSimples, maiorNivel } from "../permissoes";
import { abrirAlerta } from "./alertas";
import type { SituacaoConta, Perfil, Prioridade, Criticidade, OrigemConta } from "@/generated/prisma/enums";

export const SITUACOES_ABERTAS: SituacaoConta[] = [
  "AGUARDANDO_APROVACAO", "APROVADA", "PROGRAMADA", "AGUARDANDO_CONFIRMACAO", "EM_CONTESTACAO",
];

export const NOME_SITUACAO: Record<SituacaoConta, string> = {
  AGUARDANDO_APROVACAO: "Aguardando aprovação",
  APROVADA: "Aprovada",
  PROGRAMADA: "Programada para pagamento",
  AGUARDANDO_CONFIRMACAO: "Aguardando confirmação bancária",
  PAGA: "Paga",
  EM_CONTESTACAO: "Em contestação",
  CANCELADA: "Cancelada",
};

export type CondicaoPrazo = "A_VENCER" | "VENCE_HOJE" | "VENCIDA" | "ENCERRADA";
export const NOME_PRAZO: Record<CondicaoPrazo, string> = {
  A_VENCER: "A vencer", VENCE_HOJE: "Vence hoje", VENCIDA: "Vencida", ENCERRADA: "Encerrada",
};

/** Prazo é calculado a partir do vencimento efetivo; nunca é gravado como situação. */
export function condicaoPrazo(c: { situacao: SituacaoConta; vencimentoEfetivo: Date }, hoje: Date): CondicaoPrazo {
  if (c.situacao === "PAGA" || c.situacao === "CANCELADA") return "ENCERRADA";
  const d = diferencaDias(c.vencimentoEfetivo, hoje);
  if (d < 0) return "VENCIDA";
  if (d === 0) return "VENCE_HOJE";
  return "A_VENCER";
}

export function normalizarDocumento(s?: string | null) {
  return (s ?? "").replace(/[^0-9A-Za-z]/g, "").replace(/^0+/, "").toUpperCase();
}
export function soDigitos(s?: string | null) {
  return (s ?? "").replace(/\D/g, "");
}

// ───────────────────────── Duplicidade ─────────────────────────

export type SuspeitaDuplicidade = { contaId: string; tipo: "DOCUMENTO" | "VALOR_VENCIMENTO" | "ID_SSW"; descricao: string };

export async function verificarDuplicidade(
  db: DbLike,
  empresaId: string,
  d: { fornecedorId: string; numeroDocumento?: string | null; valor: number; vencimento: Date; parcela?: number | null },
  excluirId?: string,
): Promise<SuspeitaDuplicidade[]> {
  const candidatas = await db.conta.findMany({
    where: {
      empresaId, fornecedorId: d.fornecedorId, situacao: { not: "CANCELADA" },
      ...(excluirId ? { id: { not: excluirId } } : {}),
    },
    select: { id: true, numeroDocumento: true, valor: true, vencimento: true, parcela: true, descricao: true },
  });
  const doc = normalizarDocumento(d.numeroDocumento);
  const out: SuspeitaDuplicidade[] = [];
  for (const c of candidatas) {
    const mesmaParcela = !d.parcela || !c.parcela || d.parcela === c.parcela;
    if (doc && normalizarDocumento(c.numeroDocumento) === doc && mesmaParcela) {
      out.push({ contaId: c.id, tipo: "DOCUMENTO", descricao: `Mesmo fornecedor e documento ${c.numeroDocumento} (${c.descricao})` });
      continue;
    }
    const mesmoValor = Math.abs(Number(c.valor) - d.valor) < 0.005;
    if (mesmoValor && Math.abs(diferencaDias(c.vencimento, d.vencimento)) <= 5 && mesmaParcela) {
      out.push({ contaId: c.id, tipo: "VALOR_VENCIMENTO", descricao: `Mesmo fornecedor, valor ${brl(d.valor)} e vencimento próximo (${iso(c.vencimento)})` });
    }
  }
  return out;
}

export class DuplicidadeSuspeita extends RegraNegocio {
  constructor(public suspeitas: SuspeitaDuplicidade[]) {
    super("Possível lançamento duplicado. Confirme com uma justificativa para continuar.");
    this.name = "DuplicidadeSuspeita";
  }
}

// ───────────────────────── Vencimento efetivo ─────────────────────────

export async function calcularVencimentoEfetivo(db: DbLike, filialId: string, categoriaId: string, venc: Date) {
  const [filial, categoria] = await Promise.all([
    db.filial.findUniqueOrThrow({ where: { id: filialId } }),
    db.categoria.findUniqueOrThrow({ where: { id: categoriaId } }),
  ]);
  const feriados = await carregarFeriados(db, venc, venc);
  return vencimentoEfetivo(venc, categoria.regraDiaNaoUtil, { uf: filial.uf, municipio: filial.municipio }, feriados);
}

/** Recalcula o vencimento efetivo de todas as contas abertas (após alterar feriados ou regras). */
export async function recalcularVencimentos(db: DbLike, empresaId: string) {
  const contas = await db.conta.findMany({
    where: { empresaId, situacao: { in: SITUACOES_ABERTAS } },
    include: { filial: true, categoria: true },
  });
  if (!contas.length) return 0;
  const min = contas.reduce((a, c) => (c.vencimento < a ? c.vencimento : a), contas[0].vencimento);
  const max = contas.reduce((a, c) => (c.vencimento > a ? c.vencimento : a), contas[0].vencimento);
  // Folga para os lados: antecipar/postergar pode sair do intervalo dos vencimentos.
  const feriados = await carregarFeriados(db, somarDias(min, -15), somarDias(max, 15));
  let alteradas = 0;
  for (const c of contas) {
    const ef = vencimentoEfetivo(c.vencimento, c.categoria.regraDiaNaoUtil, { uf: c.filial.uf, municipio: c.filial.municipio }, feriados);
    if (iso(ef) !== iso(c.vencimentoEfetivo)) {
      await db.conta.update({ where: { id: c.id }, data: { vencimentoEfetivo: ef } });
      alteradas++;
    }
  }
  return alteradas;
}

// ───────────────────────── Criação ─────────────────────────

export type DadosConta = {
  empresaId: string;
  filialId: string;
  fornecedorId: string;
  categoriaId: string;
  centroCustoId?: string | null;
  descricao: string;
  numeroDocumento?: string | null;
  numeroNotaFiscal?: string | null;
  valor: number;
  emissao?: Date | null;
  vencimento: Date;
  parcela?: number | null;
  totalParcelas?: number | null;
  linhaDigitavel?: string | null;
  prioridade?: Prioridade;
  criticidade?: Criticidade;
  responsavelId?: string | null;
  substitutoId?: string | null;
  origem?: OrigemConta;
  idSsw?: string | null;
  situacaoSsw?: string | null;
  recorrenciaId?: string | null;
  competencia?: string | null;
};

async function regrasAplicaveis(db: DbLike, d: { empresaId: string; valor: number; categoriaId: string; filialId: string }) {
  const regras = await db.regraAprovacao.findMany({ where: { empresaId: d.empresaId, ativa: true } });
  const aplic = regras.filter((r) =>
    d.valor >= Number(r.valorMinimo) && (!r.categoriaId || r.categoriaId === d.categoriaId) && (!r.filialId || r.filialId === d.filialId));
  // um registro por nível, com o perfil mais exigente
  const porNivel = new Map<number, { nivel: number; perfilMinimo: Perfil; nome: string }>();
  for (const r of aplic) {
    const atual = porNivel.get(r.nivel);
    if (!atual || NIVEL_PERFIL[r.perfilMinimo] > NIVEL_PERFIL[atual.perfilMinimo]) {
      porNivel.set(r.nivel, { nivel: r.nivel, perfilMinimo: r.perfilMinimo, nome: r.nome });
    }
  }
  return [...porNivel.values()].sort((a, b) => a.nivel - b.nivel);
}

export async function criarConta(
  db: DbLike, ator: Ator, d: DadosConta,
  opts: { justificativaDuplicidade?: string | null; ignorarDuplicidade?: boolean } = {},
) {
  if (!(d.valor > 0)) throw new RegraNegocio("O valor deve ser maior que zero.");
  if (!d.descricao?.trim()) throw new RegraNegocio("Informe a descrição.");

  let suspeitas: SuspeitaDuplicidade[] = [];
  if (!opts.ignorarDuplicidade) {
    suspeitas = await verificarDuplicidade(db, d.empresaId, d);
    if (suspeitas.length && !opts.justificativaDuplicidade?.trim()) throw new DuplicidadeSuspeita(suspeitas);
  }

  const vencEf = await calcularVencimentoEfetivo(db, d.filialId, d.categoriaId, d.vencimento);
  const niveis = await regrasAplicaveis(db, d);
  // Sem responsável informado: usa os responsáveis padrão da filial.
  if (!d.responsavelId || !d.substitutoId) {
    const f = await db.filial.findUnique({ where: { id: d.filialId } });
    d = { ...d, responsavelId: d.responsavelId ?? f?.responsavelPadraoId ?? null, substitutoId: d.substitutoId ?? f?.substitutoPadraoId ?? null };
  }

  const conta = await db.conta.create({
    data: {
      empresaId: d.empresaId, filialId: d.filialId, fornecedorId: d.fornecedorId, categoriaId: d.categoriaId,
      centroCustoId: d.centroCustoId ?? null, descricao: d.descricao.trim(),
      numeroDocumento: d.numeroDocumento ?? null, numeroNotaFiscal: d.numeroNotaFiscal ?? null,
      valor: d.valor, emissao: d.emissao ?? null, vencimento: d.vencimento, vencimentoEfetivo: vencEf,
      parcela: d.parcela ?? null, totalParcelas: d.totalParcelas ?? null, linhaDigitavel: d.linhaDigitavel ?? null,
      prioridade: d.prioridade ?? "MEDIA", criticidade: d.criticidade ?? "NORMAL",
      responsavelId: d.responsavelId ?? null, substitutoId: d.substitutoId ?? null,
      origem: d.origem ?? "MANUAL", idSsw: d.idSsw ?? null, situacaoSsw: d.situacaoSsw ?? null,
      recorrenciaId: d.recorrenciaId ?? null, competencia: d.competencia ?? compDe(d.vencimento),
      duplicidadeJustificativa: suspeitas.length ? opts.justificativaDuplicidade ?? null : null,
      situacao: niveis.length ? "AGUARDANDO_APROVACAO" : "APROVADA",
      criadoPorId: ator.id ?? null,
      aprovacoes: { create: niveis.map((n) => ({ nivel: n.nivel, regraNome: n.nome, perfilMinimo: n.perfilMinimo })) },
    },
  });

  await auditar(db, ator, "CONTA_CRIADA", "Conta", conta.id, null, conta);
  if (suspeitas.length) {
    await abrirAlerta(db, {
      empresaId: d.empresaId, tipo: "DUPLICIDADE", gravidade: "ATENCAO", chave: `dup:${conta.id}`, contaId: conta.id, filialId: d.filialId,
      titulo: `Lançamento confirmado apesar de suspeita de duplicidade`,
      detalhe: `${suspeitas.map((s) => s.descricao).join("; ")}. Justificativa: ${opts.justificativaDuplicidade ?? "importação automática"}`,
    });
  }
  return conta;
}

// ───────────────────────── Edição ─────────────────────────

export class PagamentoEmAndamento extends RegraNegocio {}

export async function editarConta(db: DbLike, ator: Ator, id: string, mudancas: Partial<DadosConta>) {
  const antes = await db.conta.findUniqueOrThrow({ where: { id } });
  if (antes.situacao === "PAGA" || antes.situacao === "CANCELADA") throw new RegraNegocio("Conta encerrada não pode ser alterada.");
  const venc = mudancas.vencimento ?? antes.vencimento;
  const filialId = mudancas.filialId ?? antes.filialId;
  const categoriaId = mudancas.categoriaId ?? antes.categoriaId;
  const valor = mudancas.valor ?? Number(antes.valor);
  const valorMudou = Math.abs(valor - Number(antes.valor)) > 0.005;
  // Valor, categoria e filial decidem as alçadas.
  const regraMudou = valorMudou || categoriaId !== antes.categoriaId || filialId !== antes.filialId;
  if (valorMudou && (await db.pagamento.count({ where: { contaId: id, situacao: "ENVIADO_BANCO" } }))) {
    throw new PagamentoEmAndamento("Há um pagamento já enviado ao banco com o valor antigo. Resolva no banco e registre a rejeição ou a confirmação antes de mudar o valor.");
  }
  const vencEf = await calcularVencimentoEfetivo(db, filialId, categoriaId, venc);
  const { empresaId: _e, ...resto } = mudancas;
  let depois = await db.conta.update({
    where: { id },
    data: { ...resto, vencimentoEfetivo: vencEf, versao: { increment: 1 } } as never,
  });
  let novaSituacao: SituacaoConta = antes.situacao;
  let cancelarProgramados = valorMudou;
  // Mudou algo que define a alçada depois da aprovação: refaz a aprovação conforme as regras atuais.
  if (regraMudou && ["APROVADA", "PROGRAMADA"].includes(antes.situacao)) {
    const niveis = await regrasAplicaveis(db, { empresaId: antes.empresaId, valor, categoriaId, filialId });
    if (niveis.length) {
      await db.aprovacao.deleteMany({ where: { contaId: id, decisao: null } });
      await db.aprovacao.createMany({ data: niveis.map((n) => ({ contaId: id, nivel: n.nivel, regraNome: `${n.nome} (reaprovação por alteração)`, perfilMinimo: n.perfilMinimo })) });
      novaSituacao = "AGUARDANDO_APROVACAO";
      cancelarProgramados = true;
    }
  }
  // Pagamento programado com valor antigo (ou sem aprovação válida) não pode seguir.
  if (cancelarProgramados) {
    const n = await db.pagamento.updateMany({ where: { contaId: id, situacao: "PROGRAMADO" }, data: { situacao: "CANCELADO", motivoRejeicao: "Conta alterada depois da programação" } });
    if (n.count && novaSituacao === "PROGRAMADA") novaSituacao = "APROVADA";
  }
  if (novaSituacao !== antes.situacao) depois = await db.conta.update({ where: { id }, data: { situacao: novaSituacao } });
  await auditar(db, ator, "CONTA_ALTERADA", "Conta", id, antes, depois);
  return depois;
}

// ───────────────────────── Aprovação ─────────────────────────

export async function decidirAprovacao(
  db: DbLike, ator: Ator & { id: string }, papeis: PapelSimples[], contaId: string,
  decisao: "APROVADA" | "RECUSADA", comentario?: string,
) {
  const conta = await db.conta.findUniqueOrThrow({ where: { id: contaId }, include: { aprovacoes: { orderBy: { nivel: "asc" } } } });
  if (conta.situacao !== "AGUARDANDO_APROVACAO") throw new RegraNegocio("Esta conta não está aguardando aprovação.");
  const pendente = conta.aprovacoes.find((a) => !a.decisao);
  if (!pendente) throw new RegraNegocio("Não há etapa de aprovação pendente.");
  if (conta.criadoPorId === ator.id) throw new AcessoNegado("Quem lançou a conta não pode aprová-la (segregação de funções).");
  // Só conta a rodada atual: numa reaprovação, quem aprovou a versão anterior pode aprovar de novo (um nível só).
  const inicioRodada = Math.min(...conta.aprovacoes.filter((a) => !a.decisao).map((a) => a.criadoEm.getTime()));
  if (conta.aprovacoes.some((a) => a.usuarioId === ator.id && a.criadoEm.getTime() >= inicioRodada)) throw new AcessoNegado("A mesma pessoa não pode aprovar dois níveis da mesma conta.");
  if (maiorNivel(papeis, conta.filialId) < NIVEL_PERFIL[pendente.perfilMinimo]) {
    throw new AcessoNegado("Sua alçada não cobre este nível de aprovação.");
  }
  if (decisao === "RECUSADA" && !comentario?.trim()) throw new RegraNegocio("Informe o motivo da recusa.");

  await db.aprovacao.update({ where: { id: pendente.id }, data: { decisao, usuarioId: ator.id, comentario: comentario ?? null, decididaEm: new Date() } });
  const restantes = conta.aprovacoes.filter((a) => !a.decisao && a.id !== pendente.id);
  let novaSituacao: SituacaoConta = conta.situacao;
  if (decisao === "RECUSADA") novaSituacao = "EM_CONTESTACAO";
  else if (!restantes.length) novaSituacao = "APROVADA";
  if (novaSituacao !== conta.situacao) await db.conta.update({ where: { id: contaId }, data: { situacao: novaSituacao } });
  await auditar(db, ator, decisao === "APROVADA" ? "APROVACAO_CONCEDIDA" : "APROVACAO_RECUSADA", "Conta", contaId,
    { situacao: conta.situacao }, { situacao: novaSituacao, nivel: pendente.nivel, comentario });
  return novaSituacao;
}

// ───────────────────────── Pagamentos ─────────────────────────

export function novoCodigoPagamento() {
  return "CFV" + randomBytes(6).toString("hex").toUpperCase();
}

export async function programarPagamento(db: DbLike, ator: Ator & { id: string }, contaId: string, p: { data: Date; banco: string }) {
  const conta = await db.conta.findUniqueOrThrow({ where: { id: contaId } });
  if (conta.situacao !== "APROVADA") throw new RegraNegocio("Só é possível programar contas aprovadas.");
  const pg = await db.pagamento.create({
    data: { contaId, codigo: novoCodigoPagamento(), banco: p.banco, dataProgramada: p.data, valorProgramado: conta.valor, criadoPorId: ator.id },
  });
  await db.conta.update({ where: { id: contaId }, data: { situacao: "PROGRAMADA" } });
  await auditar(db, ator, "PAGAMENTO_PROGRAMADO", "Conta", contaId, { situacao: conta.situacao }, { situacao: "PROGRAMADA", pagamento: pg });
  return pg;
}

/** O financeiro informa que enviou/agendou no banco. Ainda NÃO é pagamento realizado. */
export async function marcarEnviadoAoBanco(db: DbLike, ator: Ator & { id: string }, pagamentoId: string) {
  const pg = await db.pagamento.findUniqueOrThrow({ where: { id: pagamentoId } });
  if (pg.situacao !== "PROGRAMADO") throw new RegraNegocio("Pagamento não está programado.");
  await db.pagamento.update({ where: { id: pagamentoId }, data: { situacao: "ENVIADO_BANCO" } });
  await db.conta.update({ where: { id: pg.contaId }, data: { situacao: "AGUARDANDO_CONFIRMACAO" } });
  await auditar(db, ator, "PAGAMENTO_ENVIADO_BANCO", "Conta", pg.contaId, null, { pagamentoId });
}

async function baixarConta(db: DbLike, ator: Ator, pagamentoId: string, valorPago: number, dataEfetiva: Date, evidencia: string, movimentoId?: string | null) {
  const pg = await db.pagamento.findUniqueOrThrow({ where: { id: pagamentoId }, include: { conta: true } });
  const acrescimo = Math.max(0, Math.round((valorPago - Number(pg.valorProgramado)) * 100) / 100);
  const atrasoDias = diferencaDias(dataEfetiva, pg.conta.vencimentoEfetivo);
  await db.pagamento.update({
    where: { id: pagamentoId },
    data: {
      situacao: "CONFIRMADO", valorPago, dataEfetiva, evidencia, movimentoId: movimentoId ?? undefined,
      juros: acrescimo > 0 && atrasoDias > 0 ? acrescimo : 0, multa: 0,
    },
  });
  await db.conta.update({ where: { id: pg.contaId }, data: { situacao: "PAGA" } });
  await db.alerta.updateMany({
    where: { contaId: pg.contaId, resolvidoEm: null, tipo: { in: ["PAGAMENTO_REJEITADO", "PAGAMENTO_SEM_CONFIRMACAO", "SEM_DOCUMENTO", "SEM_RESPONSAVEL"] } },
    data: { resolvidoEm: new Date(), resolvidoPor: "Sistema", resolucao: "Conta paga e conciliada" },
  });
  await auditar(db, ator, "CONTA_PAGA", "Conta", pg.contaId, { situacao: pg.conta.situacao }, { situacao: "PAGA", valorPago, dataEfetiva: iso(dataEfetiva), evidencia });
  if (acrescimo > 0) {
    await abrirAlerta(db, {
      empresaId: pg.conta.empresaId, tipo: "DIVERGENCIA_VALOR", gravidade: "ATENCAO", chave: `div:${pagamentoId}`, contaId: pg.contaId,
      titulo: "Pago com valor acima do programado",
      detalhe: `Programado ${brl(pg.valorProgramado)}, pago ${brl(valorPago)} (acréscimo de ${brl(acrescimo)}${atrasoDias > 0 ? `, ${atrasoDias} dia(s) de atraso` : ""}).`,
    });
  }
}

/**
 * Baixa com evidência de outro sistema (ex.: parcela liquidada e conciliada com o extrato no SSW).
 * Não movimenta dinheiro: registra que o pagamento já aconteceu. Usa o pagamento em aberto da conta, se houver.
 */
export async function registrarBaixaExterna(
  db: DbLike, ator: Ator & { id: string }, contaId: string,
  p: { banco: string; valorPago: number; dataEfetiva: Date; dataProgramada: Date; evidencia: string; detalhe: string },
) {
  const conta = await db.conta.findUniqueOrThrow({ where: { id: contaId } });
  if (!SITUACOES_ABERTAS.includes(conta.situacao)) throw new RegraNegocio("Conta já encerrada.");
  if (p.valorPago + 0.005 < Number(conta.valor)) throw new RegraNegocio("Valor pago menor que o da conta: a baixa externa não encerra conta com saldo.");
  const aberto = await db.pagamento.findFirst({ where: { contaId, situacao: { in: ["PROGRAMADO", "ENVIADO_BANCO"] } }, orderBy: { criadoEm: "desc" } });
  const pg = aberto ?? await db.pagamento.create({
    data: { contaId, codigo: novoCodigoPagamento(), banco: p.banco, dataProgramada: p.dataProgramada, valorProgramado: conta.valor, criadoPorId: ator.id },
  });
  await db.pagamento.update({ where: { id: pg.id }, data: { confirmadoPorId: ator.id } });
  await baixarConta(db, ator, pg.id, p.valorPago, p.dataEfetiva, p.evidencia);
  await auditar(db, ator, "BAIXA_POR_EVIDENCIA_EXTERNA", "Conta", contaId, { situacao: conta.situacao }, { evidencia: p.evidencia, detalhe: p.detalhe, valorPago: p.valorPago, dataEfetiva: iso(p.dataEfetiva) });
  return pg.id;
}

/**
 * Confirmação manual com comprovante anexado. Acima do limite de conferência dupla,
 * a conta só vira Paga quando outra pessoa conferir.
 */
export async function confirmarPagamentoManual(
  db: DbLike, ator: Ator & { id: string }, pagamentoId: string, p: { valorPago: number; dataEfetiva: Date },
) {
  const pg = await db.pagamento.findUniqueOrThrow({ where: { id: pagamentoId }, include: { conta: { include: { anexos: true } } } });
  if (!["PROGRAMADO", "ENVIADO_BANCO"].includes(pg.situacao)) throw new RegraNegocio("Pagamento não está pendente.");
  if (!pg.conta.anexos.some((a) => a.tipo === "COMPROVANTE")) throw new RegraNegocio("Anexe o comprovante antes de confirmar o pagamento.");
  const cfg = await db.configuracao.findUnique({ where: { empresaId: pg.conta.empresaId } });
  const limite = Number(cfg?.limiteConferenciaDupla ?? 5000);
  if (p.valorPago >= limite) {
    await db.pagamento.update({ where: { id: pagamentoId }, data: { situacao: "ENVIADO_BANCO", confirmadoPorId: ator.id, valorPago: p.valorPago, dataEfetiva: p.dataEfetiva, evidencia: "COMPROVANTE" } });
    await db.conta.update({ where: { id: pg.contaId }, data: { situacao: "AGUARDANDO_CONFIRMACAO" } });
    await auditar(db, ator, "PAGAMENTO_AGUARDA_CONFERENCIA", "Conta", pg.contaId, null, { valorPago: p.valorPago });
    return { conferenciaPendente: true };
  }
  await db.pagamento.update({ where: { id: pagamentoId }, data: { confirmadoPorId: ator.id } });
  await baixarConta(db, ator, pagamentoId, p.valorPago, p.dataEfetiva, "COMPROVANTE");
  return { conferenciaPendente: false };
}

export async function conferirPagamento(db: DbLike, ator: Ator & { id: string }, pagamentoId: string) {
  const pg = await db.pagamento.findUniqueOrThrow({ where: { id: pagamentoId } });
  if (!pg.confirmadoPorId || pg.situacao !== "ENVIADO_BANCO" || pg.valorPago === null) throw new RegraNegocio("Não há confirmação aguardando conferência.");
  if (pg.confirmadoPorId === ator.id) throw new AcessoNegado("A conferência precisa ser feita por outra pessoa.");
  await db.pagamento.update({ where: { id: pagamentoId }, data: { conferidoPorId: ator.id } });
  await baixarConta(db, ator, pagamentoId, Number(pg.valorPago), pg.dataEfetiva!, "COMPROVANTE_CONFERIDO");
}

/** Confirmação vinda do banco (CNAB/OFX/API). */
export async function confirmarPorBanco(db: DbLike, ator: Ator, pagamentoId: string, mov: { id: string; valor: number; data: Date; origem: string }) {
  const pg = await db.pagamento.findUniqueOrThrow({ where: { id: pagamentoId }, include: { conta: true } });
  if (pg.situacao === "CONFIRMADO") return "JA_CONFIRMADO";
  const programado = Number(pg.valorProgramado);
  if (mov.valor + 0.005 < programado) {
    await abrirAlerta(db, {
      empresaId: pg.conta.empresaId, tipo: "DIVERGENCIA_VALOR", gravidade: "CRITICA", chave: `div-menor:${pagamentoId}`, contaId: pg.contaId,
      titulo: "Banco pagou valor menor que o programado",
      detalhe: `Programado ${brl(programado)}, banco informa ${brl(mov.valor)} em ${iso(mov.data)}. Conta mantida em aberto para análise.`,
    });
    return "DIVERGENTE";
  }
  await db.movimentoBancario.update({ where: { id: mov.id }, data: { conciliado: true } });
  await baixarConta(db, ator, pagamentoId, mov.valor, mov.data, mov.origem, mov.id);
  return "CONFIRMADO";
}

export async function rejeitarPagamento(db: DbLike, ator: Ator, pagamentoId: string, motivo: string) {
  const pg = await db.pagamento.findUniqueOrThrow({ where: { id: pagamentoId }, include: { conta: true } });
  if (pg.situacao === "REJEITADO") return;
  await db.pagamento.update({ where: { id: pagamentoId }, data: { situacao: "REJEITADO", motivoRejeicao: motivo } });
  await db.conta.update({ where: { id: pg.contaId }, data: { situacao: "APROVADA" } });
  await auditar(db, ator, "PAGAMENTO_REJEITADO", "Conta", pg.contaId, { situacao: pg.conta.situacao }, { situacao: "APROVADA", motivo });
  await abrirAlerta(db, {
    empresaId: pg.conta.empresaId, tipo: "PAGAMENTO_REJEITADO", gravidade: "CRITICA", chave: `rej:${pagamentoId}`, contaId: pg.contaId, filialId: pg.conta.filialId,
    titulo: `Pagamento rejeitado: ${pg.conta.descricao}`,
    detalhe: `O banco ${pg.banco} rejeitou o pagamento ${pg.codigo} de ${brl(pg.valorProgramado)} (vencimento ${iso(pg.conta.vencimentoEfetivo)}). Motivo: ${motivo}. A conta voltou para "Aprovada" e precisa ser programada de novo.`,
  });
}

// ───────────────────────── Outras transições ─────────────────────────

export async function cancelarConta(db: DbLike, ator: Ator, contaId: string, motivo: string) {
  if (!motivo?.trim()) throw new RegraNegocio("Informe o motivo do cancelamento.");
  const c = await db.conta.findUniqueOrThrow({ where: { id: contaId } });
  if (c.situacao === "PAGA") throw new RegraNegocio("Conta paga não pode ser cancelada.");
  await db.conta.update({ where: { id: contaId }, data: { situacao: "CANCELADA" } });
  await db.alerta.updateMany({ where: { contaId, resolvidoEm: null }, data: { resolvidoEm: new Date(), resolvidoPor: ator.nome ?? "Sistema", resolucao: "Conta cancelada" } });
  await auditar(db, ator, "CONTA_CANCELADA", "Conta", contaId, { situacao: c.situacao }, { situacao: "CANCELADA", motivo });
}

export async function contestarConta(db: DbLike, ator: Ator, contaId: string, motivo: string) {
  if (!motivo?.trim()) throw new RegraNegocio("Informe o motivo da contestação.");
  const c = await db.conta.findUniqueOrThrow({ where: { id: contaId } });
  if (!SITUACOES_ABERTAS.includes(c.situacao)) throw new RegraNegocio("Conta encerrada.");
  await db.conta.update({ where: { id: contaId }, data: { situacao: "EM_CONTESTACAO" } });
  await auditar(db, ator, "CONTA_CONTESTADA", "Conta", contaId, { situacao: c.situacao }, { situacao: "EM_CONTESTACAO", motivo });
}

export async function retomarConta(db: DbLike, ator: Ator, contaId: string) {
  const c = await db.conta.findUniqueOrThrow({ where: { id: contaId }, include: { aprovacoes: true } });
  if (c.situacao !== "EM_CONTESTACAO") throw new RegraNegocio("A conta não está em contestação.");
  const pend = c.aprovacoes.some((a) => !a.decisao || a.decisao === "RECUSADA");
  if (pend) {
    await db.aprovacao.updateMany({ where: { contaId, decisao: "RECUSADA" }, data: { decisao: null, usuarioId: null, decididaEm: null } });
  }
  const nova: SituacaoConta = pend ? "AGUARDANDO_APROVACAO" : "APROVADA";
  await db.conta.update({ where: { id: contaId }, data: { situacao: nova } });
  await auditar(db, ator, "CONTA_RETOMADA", "Conta", contaId, { situacao: c.situacao }, { situacao: nova });
}

/** Única forma de calar os alertas de uma conta sem pagamento: exceção formal e autorizada. */
export async function registrarExcecao(db: DbLike, ator: Ator & { id: string }, contaId: string, motivo: string) {
  if (!motivo?.trim() || motivo.trim().length < 10) throw new RegraNegocio("Descreva o motivo da exceção (mínimo 10 caracteres).");
  const ex = await db.excecao.create({ data: { contaId, motivo: motivo.trim(), solicitadaPor: ator.nome ?? ator.id, autorizadaPor: ator.nome ?? ator.id } });
  await auditar(db, ator, "EXCECAO_REGISTRADA", "Conta", contaId, null, ex);
  return ex;
}

export function proximaParcela(venc: Date, n: number): Date {
  const a = venc.getUTCFullYear(), m = venc.getUTCMonth() + n, d = venc.getUTCDate();
  const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m, Math.min(d, ultimo)));
}

export { somarDias };
