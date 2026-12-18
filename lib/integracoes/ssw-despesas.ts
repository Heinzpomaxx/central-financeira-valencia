/**
 * "RELATORIO DE DESPESAS" do SSW (programa ssw0099), exportado como .sswweb.
 *
 * Formato conferido com uma exportação real da Valência (dez/2026):
 * - texto de largura fixa em ISO-8859-1, linhas CRLF, quebra de página (form feed) com o cabeçalho repetido;
 * - uma linha por PARCELA: "NUMLANCTO" vem como 1234-01 (lançamento 1234, parcela 01), com evento, histórico,
 *   fornecedor (CNPJ/CPF com 14 dígitos + nome cortado em 11 letras), nota, valores, VENCIMEN, PREV PGT, UNI e SITU
 *   (PEND = pendente, LIQU = liquidado, CANC = cancelado);
 * - parcela liquidada tem uma segunda linha com banco, agência, conta, forma de liquidação, favorecido, valor,
 *   "bom para", data do extrato e "CONCILIADO";
 * - no fim, resumos por evento e por previsão de pagamento, com a linha TOTAL (pendente, liquidado, total, conciliado)
 *   e "TOTAL DESPESAS" (inclui as canceladas). A leitura confere a soma das parcelas com esses totais: se não bater,
 *   o arquivo é recusado (layout diferente ou arquivo cortado) e nada é gravado.
 *
 * O número do lançamento é o mesmo do relatório 677 e é único entre as unidades.
 */
import { abrirAlerta, resolverAusentes } from "../dominio/alertas";
import { auditar, type Ator } from "../auditoria";
import { db as dbPadrao, type DbLike } from "../db";
import { brl, dia, iso, fmtDia } from "../datas";
import { cnpjValido, cpfValido } from "../documentos";
import {
  criarConta, editarConta, verificarDuplicidade, registrarBaixaExterna, PagamentoEmAndamento, SITUACOES_ABERTAS,
} from "../dominio/contas";
import { resolverFilialSsw } from "../dominio/filiais";
import { idSswDoLancamento } from "./ssw677";
import { falhaImportacao } from "./ssw";

export const PROGRAMA_DESPESAS = "ssw0099";
export const TITULO_DESPESAS = "RELATORIO DE DESPESAS";

/** Nomes dos bancos pelo código que o SSW mostra na linha de pagamento. */
export const NOME_BANCO_SSW: Record<string, string> = {
  "237": "Bradesco", "77": "Banco Inter", "077": "Banco Inter", "748": "Sicredi", "756": "Sicoob", "1": "Banco do Brasil", "001": "Banco do Brasil",
  "104": "Caixa", "341": "Itaú", "33": "Santander", "033": "Santander",
};
export const nomeBancoSsw = (codigo: string) => NOME_BANCO_SSW[codigo] ?? `Banco ${codigo} (SSW)`;

/** Identificador da parcela na central: unidade-lançamento-parcela (ex.: GRU-12345-01). */
export const idSswDaParcela = (sigla: string, numero: string, parcela: number) => `${sigla}-${numero}-${String(parcela).padStart(2, "0")}`;

export type SituacaoDespesa = "PEND" | "LIQU" | "CANC";
export type PagamentoDespesa = {
  banco: string; agencia: string; conta: string; forma: string; favorecido: string; valor: number;
  bomPara: Date | null; dataExtrato: Date | null; conciliado: boolean;
};
export type ParcelaDespesa = {
  linha: number; sigla: string; numero: string; parcela: number;
  documento: string; documentoValido: boolean; nomeFornecedor: string;
  eventoCodigo: string; eventoNome: string; historico: string; notaFiscal: string;
  valor: number; juros: number; desconto: number; valorFinal: number;
  vencimento: Date; previsao: Date | null; situacao: SituacaoDespesa; pagamento: PagamentoDespesa | null;
};
export type TotaisDespesas = { pendente: number; liquidado: number; total: number; conciliado: number; despesas: number | null };

export function ehRelatorioDespesas(texto: string): boolean {
  const inicio = texto.slice(0, 2000);
  return inicio.includes(PROGRAMA_DESPESAS) && inicio.toUpperCase().includes(TITULO_DESPESAS);
}

const num = (s: string) => {
  const t = s.trim();
  if (!t) return 0;
  const n = Number(t.replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(n)) throw new Error(`valor "${t}" ilegível`);
  return n;
};
function data(s: string): Date | null {
  const m = s.trim().match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
  if (!m) return null;
  const d = dia(`20${m[3]}-${m[2]}-${m[1]}`);
  return isNaN(d.getTime()) || iso(d).slice(8, 10) !== m[1] ? null : d;
}
const r2 = (n: number) => Math.round(n * 100) / 100;

/** CNPJ (14 dígitos) ou CPF (o SSW completa o CPF com zeros à esquerda até 14 dígitos). */
export function documentoDoSsw(bruto: string): { documento: string; valido: boolean } {
  const d = bruto.replace(/\D/g, "");
  if (cnpjValido(d)) return { documento: d, valido: true };
  if (d.length === 14 && d.startsWith("000") && cpfValido(d.slice(3))) return { documento: d.slice(3), valido: true };
  if (d.length === 11 && cpfValido(d)) return { documento: d, valido: true };
  return { documento: d, valido: false };
}

type Colunas = { inicio: number; fim: number; rotulo: string }[];

/** Colunas da linha principal pela régua "-----+-----+..." e pelos rótulos do cabeçalho logo abaixo dela. */
function colunasDoCabecalho(regua: string, cabecalho: string): Colunas {
  const limites = [0, ...[...regua].flatMap((c, i) => (c === "+" ? [i + 1] : [])), Math.max(regua.length, cabecalho.length) + 20];
  const cols: Colunas = [];
  for (let i = 0; i < limites.length - 1; i++) {
    const rotulo = cabecalho.slice(limites[i], limites[i + 1]).trim().split(/\s+/)[0] ?? "";
    cols.push({ inicio: limites[i], fim: limites[i + 1], rotulo: rotulo.toUpperCase() });
  }
  return cols;
}

const OBRIGATORIAS = ["NUMLANCTO", "EVENTO", "HISTORICO", "FORNECEDOR", "NFISCAL", "VALOR", "JUROS", "DESCONTO", "VLR", "VENCIMEN", "PREV", "UNI", "SITU"];

export function lerRelatorioDespesas(texto: string): {
  parcelas: ParcelaDespesa[]; periodo: { de: Date; ate: Date } | null; totais: TotaisDespesas; avisos: string[];
} {
  if (!ehRelatorioDespesas(texto)) throw new Error("Não é o Relatório de Despesas do SSW (ssw0099).");
  const linhas = texto.replace(/\f/g, "\n").split(/\r?\n/);

  // Cabeçalho das colunas: régua seguida da linha "NUMLANCTO ..." e da linha do pagamento "BAN AGEN CONTA ..."
  const iCab = linhas.findIndex((l, i) => /^-+\+/.test(l) && /^NUMLANCTO\b/.test(linhas[i + 1] ?? ""));
  if (iCab < 0) throw new Error("Cabeçalho das colunas (NUMLANCTO) não encontrado.");
  const cols = colunasDoCabecalho(linhas[iCab], linhas[iCab + 1]);
  const faltando = OBRIGATORIAS.filter((r) => !cols.some((c) => c.rotulo === r));
  if (faltando.length) throw new Error(`Colunas esperadas não encontradas: ${faltando.join(", ")}. O layout do relatório mudou?`);
  const col = (l: string, rotulo: string) => { const c = cols.find((x) => x.rotulo === rotulo)!; return l.slice(c.inicio, c.fim).trim(); };
  const cabPag = linhas[iCab + 2] ?? "";
  const pos = (r: string) => cabPag.indexOf(r);
  const [pAgen, pConta, pForma, pFav] = [pos("AGEN"), pos("CONTA"), pos("FORMALIQUID"), pos("FAVORECIDO")];
  if ([pAgen, pConta, pForma, pFav].some((p) => p < 0)) throw new Error("Cabeçalho da linha de pagamento (BAN AGEN CONTA FORMALIQUID FAVORECIDO) não encontrado.");

  const periodoM = texto.match(/INCLUSAO\.*:\s*(\d{2}\/\d{2}\/\d{2})\s+A\s+(\d{2}\/\d{2}\/\d{2})/);
  const periodo = periodoM && data(periodoM[1]) && data(periodoM[2]) ? { de: data(periodoM[1])!, ate: data(periodoM[2])! } : null;

  const parcelas: ParcelaDespesa[] = [];
  const avisos: string[] = [];
  let atual: ParcelaDespesa | null = null;
  let totais: TotaisDespesas | null = null;
  let totalDespesas: number | null = null;
  for (let i = 0; i < linhas.length; i++) {
    const l = linhas[i];
    const m = l.match(/^\s*(\d+)-(\d+)\s/);
    if (m && l.length > 100) {
      const venc = data(col(l, "VENCIMEN"));
      const sit = col(l, "SITU").toUpperCase();
      const forn = col(l, "FORNECEDOR");
      const fm = forn.match(/^(\d{11,14})\s*(.*)$/);
      const ev = col(l, "EVENTO").match(/^(\d+)\s*(.*)$/);
      if (!venc || !["PEND", "LIQU", "CANC"].includes(sit) || !fm) {
        avisos.push(`Linha ${i + 1}: lançamento ${m[1]}-${m[2]} ilegível (vencimento, situação ou fornecedor).`);
        atual = null;
        continue;
      }
      const doc = documentoDoSsw(fm[1]);
      atual = {
        linha: i + 1, sigla: col(l, "UNI").toUpperCase(), numero: m[1].replace(/^0+(?=\d)/, ""), parcela: Number(m[2]),
        documento: doc.documento, documentoValido: doc.valido, nomeFornecedor: fm[2].trim(),
        eventoCodigo: ev ? ev[1] : col(l, "EVENTO"), eventoNome: ev ? ev[2].trim() : "", historico: col(l, "HISTORICO"),
        notaFiscal: col(l, "NFISCAL").replace(/^0+(?=\d)/, ""),
        valor: num(col(l, "VALOR")), juros: num(col(l, "JUROS")), desconto: num(col(l, "DESCONTO")), valorFinal: num(col(l, "VLR")),
        vencimento: venc, previsao: data(col(l, "PREV")), situacao: sit as SituacaoDespesa, pagamento: null,
      };
      parcelas.push(atual);
      continue;
    }
    // Linha de pagamento da parcela anterior (pode vir depois de uma quebra de página)
    const banco = l.slice(0, pAgen - 1).trim();
    if (atual && /^\d{1,3}$/.test(banco) && l.length > pFav) {
      const resto = l.slice(pFav).match(/^(.*?)\s*([\d.]+,\d{2})\s+(\d{2}\/\d{2}\/\d{2})?\s*(\d{2}\/\d{2}\/\d{2})?\s*(\S+)?\s*$/);
      if (!resto) { avisos.push(`Linha ${i + 1}: linha de pagamento ilegível.`); continue; }
      atual.pagamento = {
        banco, agencia: l.slice(pAgen - 1, pConta).trim(), conta: l.slice(pConta, pForma).trim(), forma: l.slice(pForma, pFav).trim(),
        favorecido: resto[1].trim(), valor: num(resto[2]), bomPara: data(resto[3] ?? ""), dataExtrato: data(resto[4] ?? ""),
        conciliado: (resto[5] ?? "").toUpperCase() === "CONCILIADO",
      };
      continue;
    }
    const t = l.match(/^TOTAL\s+([\d.]+,\d{2})\s+([\d.]+,\d{2})\s+([\d.]+,\d{2})\s+([\d.]+,\d{2})\s*$/);
    if (t) { totais = { pendente: num(t[1]), liquidado: num(t[2]), total: num(t[3]), conciliado: num(t[4]), despesas: null }; atual = null; continue; }
    const td = l.match(/^TOTAL DESPESAS:\s*([\d.]+,\d{2})/);
    if (td) { totalDespesas = num(td[1]); atual = null; continue; }
    if (/^R E S U M O/.test(l)) atual = null;
  }
  if (!totais) throw new Error("O resumo final (linha TOTAL) não está no arquivo. Exporte o relatório completo, até a última página.");
  if (totalDespesas === null) throw new Error("A linha \"TOTAL DESPESAS\" não está no arquivo. Exporte o relatório completo, até a última página.");
  totais.despesas = totalDespesas;

  // Conferência com os totais do próprio relatório
  const soma = (s: SituacaoDespesa) => r2(parcelas.filter((p) => p.situacao === s).reduce((a, p) => a + p.valorFinal, 0));
  const erros: string[] = [];
  if (Math.abs(soma("PEND") - totais.pendente) > 0.01) erros.push(`pendentes somam ${brl(soma("PEND"))}, o relatório diz ${brl(totais.pendente)}`);
  if (Math.abs(soma("LIQU") - totais.liquidado) > 0.01) erros.push(`liquidadas somam ${brl(soma("LIQU"))}, o relatório diz ${brl(totais.liquidado)}`);
  if (Math.abs(soma("PEND") + soma("LIQU") + soma("CANC") - totalDespesas) > 0.01) {
    erros.push(`todas as parcelas somam ${brl(soma("PEND") + soma("LIQU") + soma("CANC"))}, o relatório diz ${brl(totalDespesas)}`);
  }
  if (avisos.length) erros.push(`${avisos.length} linha(s) ilegível(is): ${avisos.slice(0, 3).join(" ")}`);
  if (erros.length) throw new Error(`A leitura não confere com os totais do relatório (${erros.join("; ")}). Nada foi importado.`);
  return { parcelas, periodo, totais, avisos };
}

// ───────────────────────── Importação ─────────────────────────

export type ResultadoDespesas = {
  importacaoId: string; parcelas: number; contasNovas: number; contasAlteradas: number; inalteradas: number;
  baixadas: number; pagasNoSswSemBaixa: number; canceladasNoSsw: number; pendentesAntigas: number; genericos: number;
  historico: number; filaVinculada: number; filaEncerrada: number; filaReaberta: number; siglasSemFilial: string[];
};

type Divergencia = { tipo: string; idSsw?: string; linha?: number; detalhe: string };

function genericosSemFila(parcelas: ParcelaDespesa[], vencidasDesde: Date, naFila: Set<string>) {
  return parcelas.filter((p) => p.situacao === "PEND" && !p.documentoValido && p.vencimento >= vencidasDesde && !naFila.has(`${p.sigla}|${p.numero}`));
}

/**
 * Grava o relatório de despesas. Não paga nada e não altera dados bancários de fornecedores.
 * - Parcela PENDENTE com fornecedor de verdade vira conta (fluxo normal: alçadas, avisos, escalonamento).
 *   Pendente que venceu antes de `vencidasDesde` não vira conta: entra numa lista para conferir no SSW.
 * - Parcela LIQUIDADA de conta aberta na central: com a baixa por conciliação ligada (Configurações) e a linha
 *   "CONCILIADO" com data do extrato, a conta é baixada com essa evidência; senão, só avisa.
 * - Parcela CANCELADA de conta aberta: avisa (cancelar é decisão de alguém).
 * - Lançamentos da fila do 677 são ligados às contas criadas, ou encerrados quando o SSW mostra tudo pago/cancelado.
 */
export async function importarRelatorioDespesas(
  empresaId: string, ator: Ator & { id: string }, arquivo: string, texto: string, opcoes: { vencidasDesde: Date },
  db: typeof dbPadrao = dbPadrao,
): Promise<ResultadoDespesas> {
  const importacao = await db.importacao.create({ data: { empresaId, origem: "SSW_DESPESAS", arquivo, usuarioId: ator.id } });
  try {
    const lido = lerRelatorioDespesas(texto);
    const r = await db.$transaction((tx) => gravar(tx, empresaId, ator, arquivo, importacao.id, lido, opcoes), { timeout: 600_000, maxWait: 10_000 });
    await resolverAusentes(db, empresaId, "SSW_FALHA", new Set());
    await resolverAusentes(db, empresaId, "SSW_SEM_IMPORTACAO", new Set());
    return r;
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await falhaImportacao(db, empresaId, importacao.id, `${arquivo}: ${erro}`);
    throw e;
  }
}

async function gravar(
  tx: DbLike, empresaId: string, ator: Ator & { id: string }, arquivo: string, importacaoId: string,
  lido: ReturnType<typeof lerRelatorioDespesas>, opcoes: { vencidasDesde: Date },
): Promise<ResultadoDespesas> {
  const { parcelas, periodo, totais } = lido;
  const cfg = await tx.configuracao.findUnique({ where: { empresaId } });
  const baixaPorConciliacao = cfg?.baixaPorConciliacaoSsw ?? true;
  const filiais = await tx.filial.findMany({ where: { empresaId }, select: { id: true, nome: true, cnpj: true, siglasSsw: true } });
  const filialDe = new Map<string, string | null>();
  for (const s of new Set(parcelas.map((p) => p.sigla))) filialDe.set(s, resolverFilialSsw(filiais, s, null).filialId);

  // Parcelas por lançamento (para o total de parcelas e para a fila do 677)
  const porLancamento = new Map<string, ParcelaDespesa[]>();
  for (const p of parcelas) {
    const k = `${p.sigla}|${p.numero}`;
    porLancamento.set(k, [...(porLancamento.get(k) ?? []), p]);
  }
  const totalParcelas = (p: ParcelaDespesa) => Math.max(...porLancamento.get(`${p.sigla}|${p.numero}`)!.map((x) => x.parcela));

  // Contas já conhecidas: pelo ID da parcela ou pelo ID antigo do lançamento (contas criadas pela fila do 677)
  const ids = [...new Set(parcelas.flatMap((p) => [idSswDaParcela(p.sigla, p.numero, p.parcela), idSswDoLancamento(p.sigla, p.numero)]))];
  const contas = new Map<string, { id: string; situacao: string; valor: unknown; vencimento: Date; idSsw: string | null; situacaoSsw: string | null }>();
  for (let i = 0; i < ids.length; i += 5000) {
    for (const c of await tx.conta.findMany({ where: { empresaId, idSsw: { in: ids.slice(i, i + 5000) } }, select: { id: true, situacao: true, valor: true, vencimento: true, idSsw: true, situacaoSsw: true } })) contas.set(c.idSsw!, c);
  }

  // Fornecedores: nomes completos vêm do cadastro ou do 677 (aqui o SSW corta o nome em 11 letras)
  const docs = [...new Set(parcelas.filter((p) => p.documentoValido).map((p) => p.documento))];
  const fornecedores = new Map((await tx.fornecedor.findMany({ where: { empresaId, documento: { in: docs } }, select: { id: true, documento: true } })).map((f) => [f.documento, f.id]));
  const nomes677 = new Map((await tx.lancamentoSsw.findMany({ where: { empresaId, documentoFornecedor: { in: docs } }, select: { documentoFornecedor: true, nomeFornecedor: true }, distinct: ["documentoFornecedor"] })).map((x) => [x.documentoFornecedor, x.nomeFornecedor]));

  // Categoria pelo evento do SSW (aprendida na fila do 677) ou "A classificar"
  const categorias = await tx.categoria.findMany({ where: { empresaId }, select: { id: true, nome: true, eventosSsw: true } });
  const aClassificar = categorias.find((c) => c.nome === "A classificar")?.id
    ?? (await tx.categoria.create({ data: { empresaId, nome: "A classificar", grupo: "A classificar" } })).id;
  const categoriaDo = (evento: string) => categorias.find((c) => c.eventosSsw.includes(evento))?.id ?? aClassificar;

  const div: Divergencia[] = [];
  const res: Omit<ResultadoDespesas, "importacaoId"> = {
    parcelas: parcelas.length, contasNovas: 0, contasAlteradas: 0, inalteradas: 0, baixadas: 0, pagasNoSswSemBaixa: 0, canceladasNoSsw: 0,
    pendentesAntigas: 0, genericos: 0, historico: 0, filaVinculada: 0, filaEncerrada: 0, filaReaberta: 0, siglasSemFilial: [],
  };
  const semFilial = new Map<string, number>();
  const genericos = new Map<string, number>();
  const contaDoLancamento = new Map<string, string>(); // sigla|numero → primeira conta (para a fila do 677)

  for (const p of parcelas) {
    const id = idSswDaParcela(p.sigla, p.numero, p.parcela);
    const filialId = filialDe.get(p.sigla) ?? null;
    if (!filialId) { semFilial.set(p.sigla, (semFilial.get(p.sigla) ?? 0) + 1); continue; }
    const total = totalParcelas(p);
    let conta = contas.get(id);
    if (!conta && total === 1) {
      const antiga = contas.get(idSswDoLancamento(p.sigla, p.numero));
      if (antiga) {
        await tx.conta.update({ where: { id: antiga.id }, data: { idSsw: id, parcela: 1, totalParcelas: 1 } });
        conta = { ...antiga, idSsw: id };
        contas.set(id, conta);
      }
    } else if (!conta && contas.has(idSswDoLancamento(p.sigla, p.numero)) && p.parcela === 1) {
      div.push({ tipo: "PARCELAS_SSW", idSsw: `${p.sigla} ${p.numero}`, linha: p.linha,
        detalhe: `Na central há uma conta única para este lançamento, mas no SSW ele tem ${total} parcelas. As parcelas não foram criadas: confira a conta ${idSswDoLancamento(p.sigla, p.numero)}.` });
    }
    if (!conta && contas.has(idSswDoLancamento(p.sigla, p.numero)) && total > 1) continue;
    const situacaoSsw = p.situacao === "PEND" ? "Pendente no SSW" : p.situacao === "LIQU"
      ? `Liquidada no SSW${p.pagamento ? ` (${nomeBancoSsw(p.pagamento.banco)}${p.pagamento.dataExtrato ? `, extrato ${fmtDia(p.pagamento.dataExtrato)}` : ""}${p.pagamento.conciliado ? ", conciliada" : ""})` : ""}`
      : "Cancelada no SSW";

    if (p.situacao === "PEND") {
      if (conta) {
        if (conta.situacao === "PAGA" || conta.situacao === "CANCELADA") {
          if (Math.abs(Number(conta.valor) - p.valorFinal) > 0.005 || iso(conta.vencimento) !== iso(p.vencimento)) {
            div.push({ tipo: "CONFLITO_ENCERRADA", idSsw: id, linha: p.linha, detalhe: `Conta ${conta.situacao === "PAGA" ? "paga" : "cancelada"} na central, mas pendente no SSW (${brl(p.valorFinal)}, vence ${fmtDia(p.vencimento)}). Confira.` });
          }
          res.inalteradas++;
          contaDoLancamento.set(`${p.sigla}|${p.numero}`, contaDoLancamento.get(`${p.sigla}|${p.numero}`) ?? conta.id);
          continue;
        }
        const mud: string[] = []; const patch: Record<string, unknown> = {};
        if (Math.abs(Number(conta.valor) - p.valorFinal) > 0.005) { mud.push(`valor ${brl(Number(conta.valor))} → ${brl(p.valorFinal)}`); patch.valor = p.valorFinal; }
        if (iso(conta.vencimento) !== iso(p.vencimento)) { mud.push(`vencimento ${fmtDia(conta.vencimento)} → ${fmtDia(p.vencimento)}`); patch.vencimento = p.vencimento; }
        if (mud.length) {
          try {
            await editarConta(tx, ator, conta.id, patch as never);
            div.push({ tipo: "ALTERADA", idSsw: id, linha: p.linha, detalhe: mud.join("; ") });
            res.contasAlteradas++;
          } catch (e) {
            if (!(e instanceof PagamentoEmAndamento)) throw e;
            div.push({ tipo: "CONFLITO_PAGAMENTO", idSsw: id, linha: p.linha, detalhe: `Mudou no SSW (${mud.join("; ")}), mas há pagamento enviado ao banco com o valor antigo. Não aplicado: confira com o banco.` });
          }
        } else res.inalteradas++;
        if (conta.situacaoSsw !== situacaoSsw) await tx.conta.update({ where: { id: conta.id }, data: { situacaoSsw } });
        contaDoLancamento.set(`${p.sigla}|${p.numero}`, contaDoLancamento.get(`${p.sigla}|${p.numero}`) ?? conta.id);
        continue;
      }
      if (p.vencimento < opcoes.vencidasDesde) {
        res.pendentesAntigas++;
        div.push({ tipo: "PENDENTE_ANTIGA_SSW", idSsw: id, linha: p.linha,
          detalhe: `Pendente no SSW desde ${fmtDia(p.vencimento)}: ${p.nomeFornecedor}, ${brl(p.valorFinal)} (${p.eventoNome || p.eventoCodigo}). Não virou conta: dê baixa no SSW se já foi paga, ou lance na central se ainda deve.` });
        continue;
      }
      if (!p.documentoValido) { res.genericos++; genericos.set(p.nomeFornecedor, (genericos.get(p.nomeFornecedor) ?? 0) + 1); continue; }
      let fornecedorId = fornecedores.get(p.documento);
      if (!fornecedorId) {
        fornecedorId = (await tx.fornecedor.create({ data: { empresaId, documento: p.documento, nome: nomes677.get(p.documento) ?? p.nomeFornecedor } })).id;
        fornecedores.set(p.documento, fornecedorId);
      }
      const suspeitas = await verificarDuplicidade(tx, empresaId, { fornecedorId, numeroDocumento: p.notaFiscal || null, valor: p.valorFinal, vencimento: p.vencimento, parcela: p.parcela });
      const nova = await criarConta(tx, ator, {
        empresaId, filialId, fornecedorId, categoriaId: categoriaDo(p.eventoCodigo),
        descricao: [p.historico, p.eventoNome].filter(Boolean).join(" — ") || `Lançamento ${p.sigla} ${p.numero}`,
        numeroDocumento: p.notaFiscal || null, numeroNotaFiscal: p.notaFiscal || null, valor: p.valorFinal, vencimento: p.vencimento,
        parcela: p.parcela, totalParcelas: total, origem: "SSW", idSsw: id, situacaoSsw,
      }, suspeitas.length ? { justificativaDuplicidade: `Importado do SSW (${id}) com suspeita de duplicidade — revisar` } : {});
      if (suspeitas.length) div.push({ tipo: "SUSPEITA_DUPLICIDADE", idSsw: id, linha: p.linha, detalhe: suspeitas.map((s) => s.descricao).join("; ") });
      contas.set(id, { id: nova.id, situacao: nova.situacao, valor: nova.valor, vencimento: nova.vencimento, idSsw: id, situacaoSsw });
      contaDoLancamento.set(`${p.sigla}|${p.numero}`, contaDoLancamento.get(`${p.sigla}|${p.numero}`) ?? nova.id);
      res.contasNovas++;
      continue;
    }

    if (!conta) { res.historico++; continue; } // pago ou cancelado no SSW e nunca esteve na central: só histórico
    contaDoLancamento.set(`${p.sigla}|${p.numero}`, contaDoLancamento.get(`${p.sigla}|${p.numero}`) ?? conta.id);
    if (conta.situacaoSsw !== situacaoSsw) await tx.conta.update({ where: { id: conta.id }, data: { situacaoSsw } });
    if (!SITUACOES_ABERTAS.includes(conta.situacao as never)) { res.inalteradas++; continue; }

    if (p.situacao === "CANC") {
      res.canceladasNoSsw++;
      div.push({ tipo: "CANCELADA_NO_SSW", idSsw: id, linha: p.linha, detalhe: `Cancelada no SSW e aberta na central (${brl(p.valorFinal)}). Confirme o cancelamento na central (não é automático).` });
      continue;
    }
    // LIQU
    const pg = p.pagamento;
    const pago = pg ? pg.valor || p.valorFinal : 0;
    if (pg && pago + 0.005 < Number(conta.valor)) {
      // Pago a menor: não baixa (pode haver saldo em aberto), igual à confirmação pelo banco
      res.pagasNoSswSemBaixa++;
      div.push({ tipo: "PAGA_A_MENOR_NO_SSW", idSsw: id, linha: p.linha,
        detalhe: `Liquidada no SSW por ${brl(pago)}, mas a conta na central é de ${brl(Number(conta.valor))}. Conta mantida em aberto: confira se há saldo a pagar.` });
      continue;
    }
    if (baixaPorConciliacao && pg?.conciliado && pg.dataExtrato) {
      const semAprovacao = conta.situacao === "AGUARDANDO_APROVACAO";
      await registrarBaixaExterna(tx, ator, conta.id, {
        banco: nomeBancoSsw(pg.banco), valorPago: pago, dataEfetiva: pg.dataExtrato, dataProgramada: pg.bomPara ?? pg.dataExtrato,
        evidencia: "SSW_CONCILIADO",
        detalhe: `${nomeBancoSsw(pg.banco)} ag. ${pg.agencia} cc ${pg.conta}, ${pg.forma.toLowerCase()}, extrato de ${fmtDia(pg.dataExtrato)}, conciliado no SSW`,
      });
      res.baixadas++;
      if (semAprovacao) div.push({ tipo: "PAGA_SEM_APROVACAO", idSsw: id, linha: p.linha, detalhe: `Paga no SSW (${brl(pago)} em ${fmtDia(pg.dataExtrato)}) antes da aprovação na central.` });
    } else {
      res.pagasNoSswSemBaixa++;
      div.push({ tipo: "PAGA_NO_SSW", idSsw: id, linha: p.linha,
        detalhe: pg?.conciliado
          ? `Liquidada e conciliada no SSW (${nomeBancoSsw(pg.banco)}, extrato ${pg.dataExtrato ? fmtDia(pg.dataExtrato) : "sem data"}). A baixa automática está desligada: confirme o pagamento na central.`
          : `Liquidada no SSW, mas sem conciliação com o extrato. Confirme o pagamento na central com o comprovante.` });
    }
  }

  // Fila do 677: liga à conta criada, encerra o que o SSW mostra pago/cancelado e põe na fila (com o vencimento)
  // o que continua pendente sem conta (fornecedor genérico). HISTORICO é só "anterior à data de corte" do 677, não
  // decisão de alguém: volta para a fila se o SSW mostra parcela em aberto. IGNORADO (decisão de alguém) fica como está.
  const naFila = new Set<string>();
  const chaves = [...porLancamento.keys()].map((k) => k.split("|"));
  const lancs = [];
  for (let i = 0; i < chaves.length; i += 2000) {
    lancs.push(...await tx.lancamentoSsw.findMany({
      where: { empresaId, situacao: { in: ["PENDENTE", "HISTORICO"] }, OR: chaves.slice(i, i + 2000).map(([sigla, numero]) => ({ sigla, numero })) },
      select: { id: true, sigla: true, numero: true, situacao: true, contaId: true },
    }));
  }
  const contasLigadas = new Set((await tx.lancamentoSsw.findMany({ where: { empresaId, contaId: { not: null } }, select: { contaId: true } })).map((x) => x.contaId!));
  const agora = new Date();
  for (const l of lancs) {
    const k = `${l.sigla}|${l.numero}`;
    const ps = porLancamento.get(k)!;
    const contaId = contaDoLancamento.get(k);
    if (contaId && !contasLigadas.has(contaId)) {
      await tx.lancamentoSsw.update({ where: { id: l.id }, data: { situacao: "VINCULADO", contaId, decididoPorId: ator.id, decididoEm: agora, motivo: "Ligado pelo relatório de despesas do SSW" } });
      contasLigadas.add(contaId);
      res.filaVinculada++;
      continue;
    }
    const abertas = ps.filter((p) => p.situacao === "PEND" && p.vencimento >= opcoes.vencidasDesde);
    if (abertas.length) {
      const prox = abertas.reduce((a, p) => (p.vencimento < a ? p.vencimento : a), abertas[0].vencimento);
      await tx.lancamentoSsw.update({ where: { id: l.id }, data: { vencimento: prox, ...(l.situacao === "HISTORICO" ? { situacao: "PENDENTE", motivo: null, decididoPorId: null, decididoEm: null } : {}) } });
      naFila.add(k);
      if (l.situacao === "HISTORICO") res.filaReaberta++;
    } else if (l.situacao === "PENDENTE" && ps.every((p) => p.situacao !== "PEND")) {
      const motivo = ps.every((p) => p.situacao === "CANC") ? "Cancelado no SSW (relatório de despesas)" : "Liquidado no SSW (relatório de despesas)";
      await tx.lancamentoSsw.update({ where: { id: l.id }, data: { situacao: "HISTORICO", motivo, decididoPorId: ator.id, decididoEm: agora } });
      res.filaEncerrada++;
    } else if (l.situacao === "PENDENTE") {
      const pend = ps.filter((p) => p.situacao === "PEND");
      await tx.lancamentoSsw.update({ where: { id: l.id }, data: { vencimento: pend.reduce((a, p) => (p.vencimento < a ? p.vencimento : a), pend[0].vencimento) } });
    }
  }
  // Fornecedor genérico sem lançamento do 677 para pôr na fila: lista parcela a parcela
  for (const p of genericosSemFila(parcelas, opcoes.vencidasDesde, naFila)) {
    div.push({ tipo: "FORNECEDOR_GENERICO", idSsw: idSswDaParcela(p.sigla, p.numero, p.parcela), linha: p.linha,
      detalhe: `Pendente no SSW com CPF/CNPJ genérico (${p.nomeFornecedor}), ${brl(p.valorFinal)}, vence ${fmtDia(p.vencimento)}. Importe o relatório 677 para ela entrar na fila, ou lance a conta com o fornecedor de verdade.` });
  }

  for (const [sigla, n] of semFilial) div.push({ tipo: "UNIDADE_SEM_FILIAL", idSsw: sigla, detalhe: `${n} parcela(s) da unidade ${sigla} do SSW. Informe em Cadastros › Filiais a qual filial essa sigla pertence.` });
  if (genericos.size) {
    div.push({ tipo: "FORNECEDOR_GENERICO", detalhe: `${res.genericos} parcela(s) pendente(s) com CPF/CNPJ genérico no SSW (${[...genericos.keys()].slice(0, 3).join(", ")}). Não viram conta sozinhas: as que têm lançamento do 677 estão na fila de lançamentos do SSW, já com o vencimento, para alguém informar o fornecedor de verdade; as outras estão listadas abaixo.` });
  }
  if (div.length) for (let i = 0; i < div.length; i += 1000) await tx.divergenciaImportacao.createMany({ data: div.slice(i, i + 1000).map((d) => ({ ...d, importacaoId })) });
  res.siglasSemFilial = [...semFilial.keys()].sort();

  await tx.importacao.update({ where: { id: importacaoId }, data: {
    finalizadaEm: new Date(), sucesso: true, novas: res.contasNovas, alteradas: res.contasAlteradas + res.baixadas, inalteradas: res.inalteradas,
    rejeitadas: semFilial.size ? [...semFilial.values()].reduce((a, b) => a + b, 0) : 0,
  } });
  const r: ResultadoDespesas = { importacaoId, ...res };
  await auditar(tx, ator, "IMPORTACAO_SSW_DESPESAS", "Importacao", importacaoId, null, {
    arquivo, periodo: periodo ? `${iso(periodo.de)} a ${iso(periodo.ate)}` : null, totais, vencidasDesde: iso(opcoes.vencidasDesde), baixaPorConciliacao, ...r,
  });
  if (res.pendentesAntigas) {
    await abrirAlerta(tx, { empresaId, tipo: "SSW_PENDENTE_ANTIGA", gravidade: "ATENCAO", chave: `ssw-despesas:antigas:${empresaId}`,
      titulo: `${res.pendentesAntigas} parcela(s) pendente(s) e vencida(s) há tempo no SSW`,
      detalhe: `A importação de ${fmtDia(new Date())} achou parcelas que o SSW mostra em aberto com vencimento antes de ${fmtDia(opcoes.vencidasDesde)}. Elas não viraram conta. Veja a lista em Integração SSW › Importações e dê baixa no SSW ou lance na central.` },
      { reabrir: true });
  } else {
    await resolverAusentes(tx, empresaId, "SSW_PENDENTE_ANTIGA", new Set());
  }
  return r;
}
