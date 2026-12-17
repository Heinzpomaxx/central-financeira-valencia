import { whereUnidade } from "./dominio/filiais";
import { db } from "./db";
import { whereContas, type FiltrosContas } from "./consultas";
import { NOME_SITUACAO, SITUACOES_ABERTAS } from "./dominio/contas";
import { hojeSP, somarDias, diferencaDias, dia, iso, competencia, fmtDia } from "./datas";
import { NOME_PERFIL } from "./permissoes";

export type TipoColuna = "texto" | "moeda" | "data" | "datahora" | "numero" | "pct";
export type Coluna = { chave: string; rotulo: string; tipo?: TipoColuna };
export type Linha = Record<string, string | number | Date | null>;
export type Relatorio = { titulo: string; subtitulo: string; colunas: Coluna[]; linhas: Linha[]; totais?: Linha };

export const RELATORIOS = {
  pagas: { nome: "Contas pagas no período", descricao: "No prazo e em atraso, com juros e multa." },
  vencidas: { nome: "Contas vencidas em aberto", descricao: "O que já passou do vencimento e não tem pagamento confirmado." },
  juros: { nome: "Juros e multas pagos", descricao: "Quanto custaram os atrasos, conta a conta." },
  fornecedor: { nome: "Gastos por fornecedor", descricao: "Total lançado, pago e em aberto por fornecedor." },
  empresa: { nome: "Gastos por empresa do grupo", descricao: "Transvalen, Transdelta, CNL: total por empresa." },
  filial: { nome: "Gastos por filial", descricao: "Comparativo entre as filiais." },
  centro: { nome: "Gastos por centro de custo", descricao: "Total por centro de custo." },
  evolucao: { nome: "Evolução mensal", descricao: "Lançado, pago e juros nos últimos 12 meses." },
  previsao: { nome: "Previsão de pagamentos", descricao: "Compromissos dos próximos 90 dias, dia a dia." },
  eficiencia: { nome: "Eficiência por responsável", descricao: "Quantas contas cada pessoa pagou no prazo." },
  aprovacoes: { nome: "Histórico de aprovações", descricao: "Quem aprovou ou recusou o quê, e quando." },
  alteracoes: { nome: "Histórico de alterações", descricao: "Mudanças em contas registradas na trilha de auditoria." },
} as const;
export type TipoRelatorio = keyof typeof RELATORIOS | "contas";

export type FiltrosRelatorio = FiltrosContas & { de?: string; ate?: string; filial?: string };
type Ctx = { empresaId: string; filiais: string[] | null };

const num = (v: unknown) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

function periodo(f: FiltrosRelatorio) {
  const hoje = hojeSP();
  const ate = f.ate ? dia(f.ate) : hoje;
  const de = f.de ? dia(f.de) : dia(`${iso(ate).slice(0, 7)}-01`);
  return { de, ate, texto: `${fmtDia(de)} a ${fmtDia(ate)}` };
}

function filtroContas(ctx: Ctx, f: FiltrosRelatorio) {
  return { empresaId: ctx.empresaId, ...whereUnidade(ctx.filiais, f.filial) };
}

export async function montarRelatorio(tipo: TipoRelatorio, ctx: Ctx, f: FiltrosRelatorio): Promise<Relatorio> {
  const hoje = hojeSP();
  const p = periodo(f);
  switch (tipo) {
    case "contas": {
      const contas = await db.conta.findMany({ where: whereContas(ctx.empresaId, ctx.filiais, f), include: { fornecedor: true, filial: true, categoria: true, centroCusto: true, responsavel: true }, orderBy: { vencimentoEfetivo: "asc" }, take: 20000 });
      return {
        titulo: "Contas a pagar", subtitulo: `${contas.length} contas conforme filtros da tela`,
        colunas: [c("fornecedor", "Fornecedor"), c("cnpj", "CNPJ/CPF"), c("descricao", "Descrição"), c("documento", "Documento"), c("filial", "Filial"), c("categoria", "Categoria"), c("centro", "Centro de custo"), c("vencimento", "Vencimento", "data"), c("efetivo", "Pagar até", "data"), c("valor", "Valor", "moeda"), c("situacao", "Situação"), c("responsavel", "Responsável"), c("origem", "Origem"), c("idSsw", "ID SSW")],
        linhas: contas.map((x) => ({ fornecedor: x.fornecedor.nome, cnpj: x.fornecedor.documento, descricao: x.descricao, documento: x.numeroDocumento, filial: x.filial.nome, categoria: x.categoria.nome, centro: x.centroCusto?.nome ?? null, vencimento: x.vencimento, efetivo: x.vencimentoEfetivo, valor: num(x.valor), situacao: NOME_SITUACAO[x.situacao], responsavel: x.responsavel?.nome ?? "SEM RESPONSÁVEL", origem: x.origem, idSsw: x.idSsw })),
        totais: { fornecedor: "Total", valor: r2(contas.reduce((s, x) => s + num(x.valor), 0)) },
      };
    }
    case "pagas": {
      const pgs = await db.pagamento.findMany({ where: { situacao: "CONFIRMADO", dataEfetiva: { gte: p.de, lte: p.ate }, conta: filtroContas(ctx, f) }, include: { conta: { include: { fornecedor: true, filial: true, categoria: true } } }, orderBy: { dataEfetiva: "asc" } });
      const linhas = pgs.map((x) => {
        const atraso = Math.max(0, diferencaDias(x.dataEfetiva!, x.conta.vencimentoEfetivo));
        return { fornecedor: x.conta.fornecedor.nome, descricao: x.conta.descricao, filial: x.conta.filial.nome, categoria: x.conta.categoria.nome, vencimento: x.conta.vencimentoEfetivo, pagoEm: x.dataEfetiva, valor: num(x.valorPago), juros: num(x.juros), multa: num(x.multa), atraso, prazo: atraso ? "Em atraso" : "No prazo", evidencia: x.evidencia };
      });
      const atrasadas = linhas.filter((l) => l.atraso > 0).length;
      return {
        titulo: "Contas pagas no período", subtitulo: `${p.texto} · ${linhas.length} pagas, ${atrasadas} em atraso (${linhas.length ? Math.round((atrasadas / linhas.length) * 100) : 0}%)`,
        colunas: [c("fornecedor", "Fornecedor"), c("descricao", "Descrição"), c("filial", "Filial"), c("categoria", "Categoria"), c("vencimento", "Vencimento", "data"), c("pagoEm", "Pago em", "data"), c("valor", "Valor pago", "moeda"), c("juros", "Juros", "moeda"), c("multa", "Multa", "moeda"), c("atraso", "Dias de atraso", "numero"), c("prazo", "Prazo"), c("evidencia", "Evidência")],
        linhas, totais: { fornecedor: "Total", valor: soma(linhas, "valor"), juros: soma(linhas, "juros"), multa: soma(linhas, "multa") },
      };
    }
    case "vencidas": {
      const contas = await db.conta.findMany({ where: { ...filtroContas(ctx, f), situacao: { in: SITUACOES_ABERTAS }, vencimentoEfetivo: { lt: hoje } }, include: { fornecedor: true, filial: true, responsavel: true }, orderBy: { vencimentoEfetivo: "asc" } });
      const linhas = contas.map((x) => ({ fornecedor: x.fornecedor.nome, descricao: x.descricao, filial: x.filial.nome, vencimento: x.vencimentoEfetivo, dias: diferencaDias(hoje, x.vencimentoEfetivo), valor: num(x.valor), situacao: NOME_SITUACAO[x.situacao], responsavel: x.responsavel?.nome ?? "SEM RESPONSÁVEL" }));
      return { titulo: "Contas vencidas em aberto", subtitulo: `Posição de ${fmtDia(hoje)} · ${linhas.length} contas`, colunas: [c("fornecedor", "Fornecedor"), c("descricao", "Descrição"), c("filial", "Filial"), c("vencimento", "Venceu em", "data"), c("dias", "Dias em atraso", "numero"), c("valor", "Valor", "moeda"), c("situacao", "Situação"), c("responsavel", "Responsável")], linhas, totais: { fornecedor: "Total", valor: soma(linhas, "valor") } };
    }
    case "juros": {
      const pgs = await db.pagamento.findMany({ where: { situacao: "CONFIRMADO", dataEfetiva: { gte: p.de, lte: p.ate }, conta: filtroContas(ctx, f), OR: [{ juros: { gt: 0 } }, { multa: { gt: 0 } }] }, include: { conta: { include: { fornecedor: true, filial: true } } }, orderBy: { dataEfetiva: "asc" } });
      const linhas = pgs.map((x) => ({ fornecedor: x.conta.fornecedor.nome, descricao: x.conta.descricao, filial: x.conta.filial.nome, vencimento: x.conta.vencimentoEfetivo, pagoEm: x.dataEfetiva, juros: num(x.juros), multa: num(x.multa), total: r2(num(x.juros) + num(x.multa)) }));
      return { titulo: "Juros e multas pagos", subtitulo: p.texto, colunas: [c("fornecedor", "Fornecedor"), c("descricao", "Descrição"), c("filial", "Filial"), c("vencimento", "Vencimento", "data"), c("pagoEm", "Pago em", "data"), c("juros", "Juros", "moeda"), c("multa", "Multa", "moeda"), c("total", "Total", "moeda")], linhas, totais: { fornecedor: "Total", juros: soma(linhas, "juros"), multa: soma(linhas, "multa"), total: soma(linhas, "total") } };
    }
    case "fornecedor": case "empresa": case "filial": case "centro": {
      const contas = await db.conta.findMany({ where: { ...filtroContas(ctx, f), vencimentoEfetivo: { gte: p.de, lte: p.ate }, situacao: { not: "CANCELADA" } }, include: { fornecedor: true, filial: { include: { empresaGrupo: true } }, centroCusto: true } });
      const grupos = new Map<string, { nome: string; qtd: number; total: number; pago: number; aberto: number }>();
      for (const x of contas) {
        const nome = tipo === "fornecedor" ? x.fornecedor.nome : tipo === "empresa" ? x.filial.empresaGrupo.nome : tipo === "filial" ? x.filial.nome : (x.centroCusto ? `${x.centroCusto.codigo} · ${x.centroCusto.nome}` : "Sem centro de custo");
        const g = grupos.get(nome) ?? { nome, qtd: 0, total: 0, pago: 0, aberto: 0 };
        g.qtd++; g.total += num(x.valor);
        if (x.situacao === "PAGA") g.pago += num(x.valor); else g.aberto += num(x.valor);
        grupos.set(nome, g);
      }
      const totalGeral = [...grupos.values()].reduce((s, g) => s + g.total, 0);
      const linhas = [...grupos.values()].sort((a, b) => b.total - a.total).map((g) => ({ ...g, total: r2(g.total), pago: r2(g.pago), aberto: r2(g.aberto), pct: totalGeral ? r2((g.total / totalGeral) * 100) : 0 }));
      const rot = tipo === "fornecedor" ? "Fornecedor" : tipo === "empresa" ? "Empresa" : tipo === "filial" ? "Filial" : "Centro de custo";
      return { titulo: RELATORIOS[tipo].nome, subtitulo: `Vencimentos de ${p.texto}`, colunas: [c("nome", rot), c("qtd", "Contas", "numero"), c("total", "Total", "moeda"), c("pago", "Pago", "moeda"), c("aberto", "Em aberto", "moeda"), c("pct", "% do total", "pct")], linhas, totais: { nome: "Total", qtd: soma(linhas, "qtd"), total: soma(linhas, "total"), pago: soma(linhas, "pago"), aberto: soma(linhas, "aberto") } };
    }
    case "evolucao": {
      const inicio = dia(`${iso(somarDias(dia(`${iso(hoje).slice(0, 7)}-01`), -335)).slice(0, 7)}-01`);
      const [contas, pgs] = await Promise.all([
        db.conta.findMany({ where: { ...filtroContas(ctx, f), vencimentoEfetivo: { gte: inicio }, situacao: { not: "CANCELADA" } }, select: { valor: true, vencimentoEfetivo: true } }),
        db.pagamento.findMany({ where: { situacao: "CONFIRMADO", dataEfetiva: { gte: inicio }, conta: filtroContas(ctx, f) }, select: { valorPago: true, juros: true, multa: true, dataEfetiva: true } }),
      ]);
      const meses = new Map<string, { mes: string; lancado: number; pago: number; encargos: number }>();
      for (let d = inicio; d <= hoje; d = dia(`${iso(somarDias(d, 32)).slice(0, 7)}-01`)) meses.set(competencia(d), { mes: competencia(d), lancado: 0, pago: 0, encargos: 0 });
      for (const x of contas) { const m = meses.get(competencia(x.vencimentoEfetivo)); if (m) m.lancado += num(x.valor); }
      for (const x of pgs) { const m = meses.get(competencia(x.dataEfetiva!)); if (m) { m.pago += num(x.valorPago); m.encargos += num(x.juros) + num(x.multa); } }
      const linhas = [...meses.values()].map((m) => ({ mes: m.mes, lancado: r2(m.lancado), pago: r2(m.pago), encargos: r2(m.encargos) }));
      return { titulo: "Evolução mensal", subtitulo: "Últimos 12 meses (lançado pelo vencimento, pago pela data do pagamento)", colunas: [c("mes", "Mês"), c("lancado", "Lançado", "moeda"), c("pago", "Pago", "moeda"), c("encargos", "Juros e multas", "moeda")], linhas, totais: { mes: "Total", lancado: soma(linhas, "lancado"), pago: soma(linhas, "pago"), encargos: soma(linhas, "encargos") } };
    }
    case "previsao": {
      const fim = somarDias(hoje, 90);
      const contas = await db.conta.findMany({ where: { ...filtroContas(ctx, f), situacao: { in: SITUACOES_ABERTAS }, vencimentoEfetivo: { lte: fim } }, select: { valor: true, vencimentoEfetivo: true } });
      const dias = new Map<string, { data: Date; qtd: number; valor: number }>();
      for (const x of contas) {
        const d = x.vencimentoEfetivo < hoje ? hoje : x.vencimentoEfetivo; // vencidas entram em hoje
        const k = iso(d); const g = dias.get(k) ?? { data: d, qtd: 0, valor: 0 }; g.qtd++; g.valor += num(x.valor); dias.set(k, g);
      }
      let acum = 0;
      const linhas = [...dias.values()].sort((a, b) => a.data.getTime() - b.data.getTime()).map((g) => ({ data: g.data, qtd: g.qtd, valor: r2(g.valor), acumulado: r2((acum += g.valor)) }));
      return { titulo: "Previsão de pagamentos", subtitulo: `De ${fmtDia(hoje)} a ${fmtDia(fim)} (vencidas em aberto somadas em hoje)`, colunas: [c("data", "Data", "data"), c("qtd", "Contas", "numero"), c("valor", "Valor do dia", "moeda"), c("acumulado", "Acumulado", "moeda")], linhas, totais: { data: null, qtd: soma(linhas, "qtd"), valor: soma(linhas, "valor") } };
    }
    case "eficiencia": {
      const pgs = await db.pagamento.findMany({ where: { situacao: "CONFIRMADO", dataEfetiva: { gte: p.de, lte: p.ate }, conta: filtroContas(ctx, f) }, include: { conta: { include: { responsavel: true } } } });
      const g = new Map<string, { nome: string; qtd: number; noPrazo: number; diasAtraso: number; encargos: number }>();
      for (const x of pgs) {
        const nome = x.conta.responsavel?.nome ?? "Sem responsável";
        const e = g.get(nome) ?? { nome, qtd: 0, noPrazo: 0, diasAtraso: 0, encargos: 0 };
        const atraso = Math.max(0, diferencaDias(x.dataEfetiva!, x.conta.vencimentoEfetivo));
        e.qtd++; if (!atraso) e.noPrazo++; e.diasAtraso += atraso; e.encargos += num(x.juros) + num(x.multa);
        g.set(nome, e);
      }
      const linhas = [...g.values()].sort((a, b) => b.qtd - a.qtd).map((e) => ({ nome: e.nome, qtd: e.qtd, noPrazo: e.noPrazo, pct: r2((e.noPrazo / e.qtd) * 100), media: r2(e.diasAtraso / Math.max(1, e.qtd - e.noPrazo)), encargos: r2(e.encargos) }));
      return { titulo: "Eficiência por responsável", subtitulo: p.texto, colunas: [c("nome", "Responsável"), c("qtd", "Pagas", "numero"), c("noPrazo", "No prazo", "numero"), c("pct", "% no prazo", "pct"), c("media", "Atraso médio (dias)", "numero"), c("encargos", "Juros e multas", "moeda")], linhas };
    }
    case "aprovacoes": {
      const aps = await db.aprovacao.findMany({ where: { decididaEm: { gte: p.de, lt: somarDias(p.ate, 1) }, conta: filtroContas(ctx, f) }, include: { conta: { include: { fornecedor: true, filial: true } } }, orderBy: { decididaEm: "asc" } });
      const nomes = new Map((await db.usuario.findMany({ where: { empresaId: ctx.empresaId }, select: { id: true, nome: true } })).map((x) => [x.id, x.nome]));
      const linhas = aps.map((a) => ({ quando: a.decididaEm, fornecedor: a.conta.fornecedor.nome, descricao: a.conta.descricao, filial: a.conta.filial.nome, valor: num(a.conta.valor), nivel: a.nivel, alcada: `${a.regraNome} (${NOME_PERFIL[a.perfilMinimo]})`, decisao: a.decisao === "APROVADA" ? "Aprovada" : "Recusada", por: a.usuarioId ? nomes.get(a.usuarioId) ?? "?" : "?", comentario: a.comentario }));
      return { titulo: "Histórico de aprovações", subtitulo: p.texto, colunas: [c("quando", "Data", "datahora"), c("fornecedor", "Fornecedor"), c("descricao", "Descrição"), c("filial", "Filial"), c("valor", "Valor", "moeda"), c("nivel", "Nível", "numero"), c("alcada", "Alçada"), c("decisao", "Decisão"), c("por", "Por"), c("comentario", "Comentário")], linhas };
    }
    case "alteracoes": {
      const contasVisiveis = ctx.filiais || f.filial ? (await db.conta.findMany({ where: filtroContas(ctx, f), select: { id: true } })).map((x) => x.id) : null;
      const regs = await db.auditoria.findMany({ where: { empresaId: ctx.empresaId, entidade: "Conta", criadoEm: { gte: p.de, lt: somarDias(p.ate, 1) }, ...(contasVisiveis ? { entidadeId: { in: contasVisiveis } } : {}) }, orderBy: { id: "asc" }, take: 20000 });
      const linhas = regs.map((x) => ({ quando: x.criadoEm, usuario: x.usuarioNome, acao: x.acao, conta: x.entidadeId, antes: x.antes ? JSON.stringify(x.antes) : null, depois: x.depois ? JSON.stringify(x.depois) : null }));
      return { titulo: "Histórico de alterações em contas", subtitulo: p.texto, colunas: [c("quando", "Quando", "datahora"), c("usuario", "Usuário"), c("acao", "Ação"), c("conta", "Conta"), c("antes", "Antes"), c("depois", "Depois")], linhas };
    }
  }
}

function c(chave: string, rotulo: string, tipo: TipoColuna = "texto"): Coluna { return { chave, rotulo, tipo }; }
function soma(l: Linha[], k: string) { return r2(l.reduce((s, x) => s + num(x[k]), 0)); }
