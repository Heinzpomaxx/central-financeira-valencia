/**
 * Relatório 677 do SSW: "CONSULTA DE PRODUTOS DO CONTAS A PAGAR" (arquivo CSV com extensão .sswweb).
 *
 * Formato conferido com uma exportação real da Valência (dez/2026):
 * - texto ISO-8859-1, separador ";", fim de linha CRLF;
 * - cada linha começa com o tipo de registro: 1 = título, 2 = cabeçalho, 3 = dados, 9 = fim;
 * - uma linha por PRODUTO; um lançamento (NUM_LANCAMENTO) pode ter vários produtos;
 * - valores com vírgula decimal e espaços à esquerda; datas dd/mm/aa.
 *
 * O relatório NÃO traz vencimento, parcelas nem situação do pagamento. Por isso ele não cria contas sozinho:
 * os lançamentos ficam numa fila ("aguardando vencimento") e viram conta quando alguém informa o vencimento,
 * ou são vinculados a uma conta que já existe na central.
 */
import Papa from "papaparse";
import type { DbLike } from "../db";
import { db as dbPadrao } from "../db";
import { auditar, type Ator } from "../auditoria";
import { soDigitos, criarConta } from "../dominio/contas";
import { RegraNegocio } from "../permissoes";
import { abrirAlerta, resolverAusentes } from "../dominio/alertas";
import { documentoValido, formatarDocumento } from "../documentos";
import { dia, diferencaDias, hojeSP, iso, somarDias, brl } from "../datas";
import { lerValor } from "./ssw";
import { resolverFilialSsw, type FilialResolvida } from "../dominio/filiais";

export const TITULO_677 = "CONSULTA DE PRODUTOS DO CONTAS A PAGAR";

/** Identificador da conta criada a partir de um lançamento: unidade + número (o número sozinho pode repetir entre unidades). */
export const idSswDoLancamento = (sigla: string, numero: string) => `${sigla}-${numero}`;

/** UTF-8 quando o arquivo é UTF-8 válido; senão ISO-8859-1 (o que o SSW exporta). */
export function decodificar(conteudo: Buffer): string {
  const utf8 = conteudo.toString("utf8");
  return (utf8.includes("\uFFFD") ? conteudo.toString("latin1") : utf8).replace(/^\uFEFF/, "");
}

export function ehRelatorio677(texto: string): boolean {
  const primeira = texto.slice(0, 200).split(/\r?\n/)[0] ?? "";
  return primeira.replace(/"/g, "").toUpperCase().startsWith(`1;${TITULO_677}`);
}

function data2(v: string): Date | null {
  const m = v.trim().match(/^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const ano = m[3].length === 2 ? `20${m[3]}` : m[3];
  const d = dia(`${ano}-${m[2]}-${m[1]}`);
  return isNaN(d.getTime()) ? null : d;
}

export type Lancamento677 = {
  sigla: string; numero: string; cnpjFilial: string;
  documentoFornecedor: string; documentoValido: boolean; nomeFornecedor: string; ufFornecedor: string; cidadeFornecedor: string;
  eventoCodigo: string; eventoNome: string;
  notaFiscal: string; serie: string; modeloDoc: string; chaveNfe: string;
  emissao: Date | null; entrada: Date | null; inclusao: Date;
  valor: number; itens: number; linha: number;
};

const CAMPOS = ["FILIAL", "CNPJ_FILIAL", "EVENTO", "NUM_LANCAMENTO", "DATA_INCLUSAO", "CNPJ_FORNECEDOR", "NOME_FORNECEDOR", "VALOR_TOTAL"] as const;

export function lerRelatorio677(texto: string): { lancamentos: Lancamento677[]; rejeitadas: { linha: number; motivo: string }[]; linhasLidas: number } {
  const linhas = Papa.parse<string[]>(texto, { delimiter: ";", skipEmptyLines: true }).data;
  const iCab = linhas.findIndex((l) => l[0]?.trim() === "2");
  if (iCab < 0) throw new Error("Cabeçalho do relatório 677 (linha tipo 2) não encontrado.");
  const cab = linhas[iCab].map((c) => c.trim().toUpperCase());
  const faltando = CAMPOS.filter((c) => !cab.includes(c));
  if (faltando.length) throw new Error(`Colunas obrigatórias ausentes no relatório 677: ${faltando.join(", ")}.`);
  const col = (l: string[], nome: string) => { const i = cab.indexOf(nome); return i >= 0 ? (l[i] ?? "").trim() : ""; };

  const porChave = new Map<string, Lancamento677>();
  const rejeitadas: { linha: number; motivo: string }[] = [];
  let linhasLidas = 0;
  for (let i = iCab + 1; i < linhas.length; i++) {
    const l = linhas[i];
    if (l[0]?.trim() !== "3") continue;
    linhasLidas++;
    const sigla = col(l, "FILIAL").toUpperCase(), numero = col(l, "NUM_LANCAMENTO").replace(/^0+(?=\d)/, "");
    const valor = lerValor(col(l, "VALOR_TOTAL")), inclusao = data2(col(l, "DATA_INCLUSAO"));
    const problemas: string[] = [];
    if (!sigla) problemas.push("sem unidade (FILIAL)");
    if (!numero) problemas.push("sem número do lançamento");
    if (valor === null || valor < 0) problemas.push("valor inválido");
    if (!inclusao) problemas.push("data de inclusão inválida");
    if (problemas.length) { rejeitadas.push({ linha: i + 1, motivo: problemas.join(", ") }); continue; }
    const chave = `${sigla}|${numero}`;
    const existente = porChave.get(chave);
    if (existente) { existente.valor = Math.round((existente.valor + valor!) * 100) / 100; existente.itens++; continue; }
    const evento = col(l, "EVENTO");
    const m = evento.match(/^\s*(\d+)\s*-\s*(.+)$/);
    const doc = soDigitos(col(l, "CNPJ_FORNECEDOR"));
    porChave.set(chave, {
      sigla, numero, cnpjFilial: soDigitos(col(l, "CNPJ_FILIAL")),
      documentoFornecedor: doc, documentoValido: documentoValido(doc), nomeFornecedor: col(l, "NOME_FORNECEDOR"),
      ufFornecedor: col(l, "UF_FORNECEDOR"), cidadeFornecedor: col(l, "CIDADE_FORNECEDOR"),
      eventoCodigo: m ? m[1] : evento, eventoNome: m ? m[2].trim() : evento,
      notaFiscal: col(l, "NOTA_FISCAL").replace(/^0+(?=\d)/, ""), serie: col(l, "SERIE_NOTA_FISCAL"), modeloDoc: col(l, "MODELO_DOC_FISCAL"),
      chaveNfe: soDigitos(col(l, "CHAVE_NFE")),
      emissao: data2(col(l, "DATA_EMISSAO")), entrada: data2(col(l, "DATA_ENTRADA")), inclusao: inclusao!,
      valor: valor!, itens: 1, linha: i + 1,
    });
  }
  return { lancamentos: [...porChave.values()], rejeitadas, linhasLidas };
}

export type Resultado677 = {
  importacaoId: string; linhasLidas: number; lancamentos: number; novos: number; atualizados: number; pendentes: number;
  historico: number; vinculados: number; fornecedoresNovos: number; siglasSemFilial: string[]; rejeitadas: number;
};

/**
 * Grava os lançamentos do relatório 677. Não cria contas e não altera dados bancários.
 * Lançamentos incluídos no SSW antes de `desde` entram como HISTORICO (não viram pendência).
 */
export async function importarRelatorio677(
  empresaId: string, ator: Ator, arquivo: string, texto: string, desde: Date, db: typeof dbPadrao = dbPadrao,
): Promise<Resultado677> {
  const { lancamentos, rejeitadas, linhasLidas } = lerRelatorio677(texto);
  const importacao = await db.importacao.create({ data: { empresaId, origem: "SSW_677", arquivo, usuarioId: ator.id } });
  try {
    const r = await db.$transaction(async (tx) => {
      const filiais = await tx.filial.findMany({ where: { empresaId }, select: { id: true, nome: true, cnpj: true, siglasSsw: true } });
      const resolvidas = new Map<string, FilialResolvida>(); // por sigla|CNPJ do estabelecimento
      const filialDe = (l: Lancamento677) => {
        const k = `${l.sigla}|${l.cnpjFilial}`;
        if (!resolvidas.has(k)) resolvidas.set(k, resolverFilialSsw(filiais, l.sigla, l.cnpjFilial));
        return resolvidas.get(k)!;
      };

      // Fornecedores com CNPJ/CPF válido: cria o que não existe (só nome e documento; nunca dados bancários).
      const docs = [...new Set(lancamentos.filter((l) => l.documentoValido).map((l) => l.documentoFornecedor))];
      const cadastrados = await tx.fornecedor.findMany({ where: { empresaId, documento: { in: docs } } });
      const existentes = new Map(cadastrados.map((f) => [f.documento, f.id]));
      // O relatório de despesas do SSW corta o nome do fornecedor; o 677 traz o nome inteiro: completa o cadastro.
      const nomeInteiro = new Map(lancamentos.filter((l) => l.documentoValido).map((l) => [l.documentoFornecedor, l.nomeFornecedor]));
      for (const f of cadastrados) {
        const inteiro = nomeInteiro.get(f.documento);
        if (inteiro && inteiro.length > f.nome.length && inteiro.startsWith(f.nome)) {
          await tx.fornecedor.update({ where: { id: f.id }, data: { nome: inteiro } });
          await auditar(tx, ator, "FORNECEDOR_NOME_COMPLETADO", "Fornecedor", f.id, { nome: f.nome }, { nome: inteiro, origem: "relatório 677 do SSW" });
        }
      }
      let fornecedoresNovos = 0;
      for (const l of lancamentos) {
        if (!l.documentoValido || existentes.has(l.documentoFornecedor)) continue;
        const f = await tx.fornecedor.create({ data: { empresaId, documento: l.documentoFornecedor, nome: l.nomeFornecedor || `Fornecedor ${l.documentoFornecedor}` } });
        existentes.set(l.documentoFornecedor, f.id); fornecedoresNovos++;
      }

      const atuais = new Map((await tx.lancamentoSsw.findMany({ where: { empresaId } })).map((x) => [`${x.sigla}|${x.numero}`, x]));
      let novos = 0, atualizados = 0, vinculados = 0;
      const divergencias: { tipo: string; idSsw?: string; linha?: number; detalhe: string }[] = [];
      for (const l of lancamentos) {
        const filialId = filialDe(l).filialId;
        const dados = {
          filialId, cnpjFilial: l.cnpjFilial || null, documentoFornecedor: l.documentoFornecedor, nomeFornecedor: l.nomeFornecedor, ufFornecedor: l.ufFornecedor || null,
          cidadeFornecedor: l.cidadeFornecedor || null, eventoCodigo: l.eventoCodigo, eventoNome: l.eventoNome,
          notaFiscal: l.notaFiscal || null, serie: l.serie || null, modeloDoc: l.modeloDoc || null, chaveNfe: l.chaveNfe || null,
          emissao: l.emissao, entrada: l.entrada, inclusao: l.inclusao, valor: l.valor, itens: l.itens, importacaoId: importacao.id,
        };
        const atual = atuais.get(`${l.sigla}|${l.numero}`);
        if (atual) {
          const mudou = Math.abs(Number(atual.valor) - l.valor) > 0.005 || atual.filialId !== filialId || atual.cnpjFilial !== dados.cnpjFilial || atual.itens !== l.itens || atual.notaFiscal !== dados.notaFiscal;
          if (mudou) {
            await tx.lancamentoSsw.update({ where: { id: atual.id }, data: dados });
            atualizados++;
            if (atual.situacao === "VINCULADO" && Math.abs(Number(atual.valor) - l.valor) > 0.005) {
              divergencias.push({ tipo: "ALTERADA", idSsw: `${l.sigla} ${l.numero}`, linha: l.linha,
                detalhe: `Valor do lançamento no SSW mudou de ${brl(atual.valor)} para ${brl(l.valor)} depois de virar conta. Confira a conta na central.` });
            }
          }
          continue;
        }
        // Já existe conta na central para este lançamento? (mesmo número do SSW, ou mesmo fornecedor e nota fiscal)
        const fornecedorId = l.documentoValido ? existentes.get(l.documentoFornecedor) : undefined;
        const conta = await tx.conta.findFirst({
          where: {
            empresaId, situacao: { not: "CANCELADA" }, lancamentoSsw: null,
            OR: [
              { idSsw: idSswDoLancamento(l.sigla, l.numero) },
              // Número sozinho (planilha comum do SSW) só vale se a conta for da mesma filial da unidade.
              ...(filialId ? [{ idSsw: l.numero, filialId }] : []),
              ...(fornecedorId && l.notaFiscal ? [{ fornecedorId, OR: [{ numeroNotaFiscal: l.notaFiscal }, { numeroDocumento: l.notaFiscal }] }] : []),
            ],
          },
          select: { id: true },
        });
        const situacao = conta ? "VINCULADO" : l.inclusao < desde ? "HISTORICO" : "PENDENTE";
        await tx.lancamentoSsw.create({ data: { ...dados, empresaId, sigla: l.sigla, numero: l.numero, situacao, contaId: conta?.id ?? null } });
        novos++;
        if (conta) vinculados++;
      }

      const semFilial = new Map<string, number>();
      const conflitos = new Map<string, { n: number; filial: string; cnpjCadastrado: string; cnpjSsw: string }>();
      for (const l of lancamentos) {
        const r = filialDe(l);
        if (r.filialId) continue;
        if (r.conflito) {
          const k = `${l.sigla}|${l.cnpjFilial}`;
          const c = conflitos.get(k) ?? { n: 0, ...r.conflito, cnpjSsw: l.cnpjFilial };
          c.n++; conflitos.set(k, c);
        } else semFilial.set(l.sigla, (semFilial.get(l.sigla) ?? 0) + 1);
      }
      for (const [sigla, n] of semFilial) {
        divergencias.push({ tipo: "UNIDADE_SEM_FILIAL", idSsw: sigla,
          detalhe: `${n} lançamento(s) da unidade ${sigla} do SSW. Informe em Cadastros › Filiais a qual filial essa sigla pertence (ou cadastre o CNPJ do estabelecimento).` });
      }
      for (const [k, c] of conflitos) {
        const sigla = k.split("|")[0];
        divergencias.push({ tipo: "CNPJ_FILIAL_DIVERGENTE", idSsw: sigla,
          detalhe: `${c.n} lançamento(s) da unidade ${sigla} vieram com o CNPJ ${formatarDocumento(c.cnpjSsw)}, mas a sigla está na filial ${c.filial}, de CNPJ ${formatarDocumento(c.cnpjCadastrado)}. Eles ficam sem filial até alguém conferir o cadastro.` });
      }
      const genericos = lancamentos.filter((l) => !l.documentoValido);
      if (genericos.length) {
        const nomes = [...new Set(genericos.map((l) => l.nomeFornecedor))].slice(0, 3).join(", ");
        divergencias.push({ tipo: "FORNECEDOR_GENERICO",
          detalhe: `${genericos.length} lançamento(s) com CPF/CNPJ genérico ou inválido no SSW (${nomes}). Ao criar a conta, informe o fornecedor de verdade.` });
      }
      for (const r of rejeitadas) divergencias.push({ tipo: "REJEITADA", linha: r.linha, detalhe: r.motivo });
      if (divergencias.length) await tx.divergenciaImportacao.createMany({ data: divergencias.map((d) => ({ ...d, importacaoId: importacao.id })) });

      const contagem = await tx.lancamentoSsw.groupBy({ by: ["situacao"], where: { empresaId }, _count: true });
      const total = (s: string) => contagem.find((c) => c.situacao === s)?._count ?? 0;
      await tx.importacao.update({ where: { id: importacao.id }, data: {
        finalizadaEm: new Date(), sucesso: true, novas: novos, alteradas: atualizados, inalteradas: lancamentos.length - novos - atualizados, rejeitadas: rejeitadas.length,
      } });
      const res: Resultado677 = {
        importacaoId: importacao.id, linhasLidas, lancamentos: lancamentos.length, novos, atualizados, pendentes: total("PENDENTE"), historico: total("HISTORICO"),
        vinculados, fornecedoresNovos, siglasSemFilial: [...new Set([...semFilial.keys(), ...[...conflitos.keys()].map((k) => k.split("|")[0])])].sort(), rejeitadas: rejeitadas.length,
      };
      await auditar(tx, ator, "IMPORTACAO_SSW_677", "Importacao", importacao.id, null, { arquivo, desde: iso(desde), ...res });
      return res;
    }, { timeout: 120_000, maxWait: 10_000 });
    return r;
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await db.importacao.update({ where: { id: importacao.id }, data: { finalizadaEm: new Date(), sucesso: false, erro } });
    await abrirAlerta(db, { empresaId, tipo: "SSW_FALHA", gravidade: "CRITICA", chave: `ssw677:${importacao.id}`,
      titulo: "Falha ao importar o relatório 677 do SSW", detalhe: `${arquivo}: ${erro}. Nada foi gravado; tente de novo.` });
    throw e;
  }
}

/** Lançamento do SSW parado na fila (sem conta e sem decisão) há mais de `dias` dias vira alerta. */
export async function verificarLancamentosPendentes(db: DbLike, empresaId: string, agora: Date, dias = 3) {
  const hoje = hojeSP(agora);
  const parados = await db.lancamentoSsw.findMany({
    where: { empresaId, situacao: "PENDENTE", inclusao: { lte: somarDias(hoje, -dias) } },
    select: { inclusao: true, valor: true },
  });
  const chave = `ssw677:pendentes:${empresaId}`;
  if (parados.length) {
    const maisAntigo = parados.reduce((a, p) => (p.inclusao < a ? p.inclusao : a), parados[0].inclusao);
    const total = parados.reduce((s, p) => s + Number(p.valor), 0);
    await abrirAlerta(db, { empresaId, tipo: "LANCAMENTO_SSW_PENDENTE", gravidade: diferencaDias(hoje, maisAntigo) > 10 ? "CRITICA" : "ATENCAO", chave,
      titulo: `${parados.length} lançamento(s) do SSW sem vencimento na central`,
      detalhe: `Somam ${brl(total)}. O mais antigo foi lançado no SSW há ${diferencaDias(hoje, maisAntigo)} dias. Abra Integração SSW › Lançamentos e informe o vencimento (ou registre por que não precisa de conta).` },
      { reabrir: true });
  }
  await resolverAusentes(db, empresaId, "LANCAMENTO_SSW_PENDENTE", parados.length ? new Set([chave]) : new Set());
  return parados.length;
}

// ───────────────────────── Fila de lançamentos ─────────────────────────

export type DadosContaDoLancamento = {
  vencimento: Date; categoriaId: string; filialId?: string | null; documento?: string | null; nomeFornecedor?: string | null;
  descricao?: string | null; valor?: number | null; justificativaDuplicidade?: string | null;
};

function empresaDo(ator: Ator): string {
  if (!ator.empresaId) throw new RegraNegocio("Usuário sem empresa.");
  return ator.empresaId;
}

async function emTransacao<T>(db: DbLike, fn: (tx: DbLike) => Promise<T>): Promise<T> {
  if (typeof (db as { $connect?: unknown }).$connect === "function") return (db as typeof dbPadrao).$transaction((tx) => fn(tx));
  return fn(db);
}

/** Cria a conta a partir de um lançamento do SSW, com o vencimento informado por uma pessoa. */
export async function criarContaDoLancamento(db: DbLike, ator: Ator, lancamentoId: string, d: DadosContaDoLancamento) {
  return emTransacao(db, async (tx) => {
    const l = await tx.lancamentoSsw.findFirst({ where: { id: lancamentoId, empresaId: empresaDo(ator) } });
    if (!l) throw new RegraNegocio("Lançamento não encontrado.");
    if (l.situacao === "VINCULADO") throw new RegraNegocio("Este lançamento já virou conta.");
    const filialId = l.filialId ?? d.filialId;
    if (!filialId) throw new RegraNegocio(`Informe a filial: a unidade ${l.sigla} do SSW ainda não está ligada a nenhuma filial.`);
    const categoria = await tx.categoria.findFirst({ where: { id: d.categoriaId, empresaId: empresaDo(ator) } });
    if (!categoria) throw new RegraNegocio("Escolha a categoria.");

    let documento = l.documentoFornecedor, nome = l.nomeFornecedor;
    if (!documentoValido(documento)) {
      documento = soDigitos(d.documento ?? "");
      nome = (d.nomeFornecedor ?? "").trim();
      if (!documentoValido(documento) || !nome) throw new RegraNegocio(`No SSW o fornecedor está como "${l.nomeFornecedor}" (${l.documentoFornecedor}). Informe o CNPJ/CPF e o nome do fornecedor de verdade.`);
    }
    const fornecedor = (await tx.fornecedor.findFirst({ where: { empresaId: empresaDo(ator), documento } }))
      ?? await tx.fornecedor.create({ data: { empresaId: empresaDo(ator), documento, nome } });

    const conta = await criarConta(tx, ator, {
      empresaId: empresaDo(ator), filialId, fornecedorId: fornecedor.id, categoriaId: categoria.id,
      descricao: d.descricao?.trim() || `${l.eventoNome} — ${nome}`,
      numeroDocumento: l.notaFiscal, numeroNotaFiscal: l.notaFiscal, emissao: l.emissao,
      valor: d.valor && d.valor > 0 ? d.valor : Number(l.valor), vencimento: d.vencimento,
      origem: "SSW", idSsw: idSswDoLancamento(l.sigla, l.numero), situacaoSsw: `Lançamento ${l.sigla} ${l.numero}`,
    }, { justificativaDuplicidade: d.justificativaDuplicidade ?? null });

    // Aprende a categoria do evento do SSW para sugerir da próxima vez.
    for (const c of await tx.categoria.findMany({ where: { empresaId: empresaDo(ator), eventosSsw: { has: l.eventoCodigo }, id: { not: categoria.id } } })) {
      await tx.categoria.update({ where: { id: c.id }, data: { eventosSsw: c.eventosSsw.filter((e) => e !== l.eventoCodigo) } });
    }
    if (!categoria.eventosSsw.includes(l.eventoCodigo)) await tx.categoria.update({ where: { id: categoria.id }, data: { eventosSsw: [...categoria.eventosSsw, l.eventoCodigo] } });

    await tx.lancamentoSsw.update({ where: { id: l.id }, data: { situacao: "VINCULADO", contaId: conta.id, decididoPorId: ator.id, decididoEm: new Date(), motivo: null } });
    await auditar(tx, ator, "LANCAMENTO_SSW_VINCULADO", "LancamentoSsw", l.id, { situacao: l.situacao }, { situacao: "VINCULADO", contaId: conta.id, vencimento: iso(d.vencimento) });
    return conta;
  });
}

/** Registra que o lançamento não precisa de conta na central (ex.: tarifa debitada automaticamente). Exige motivo. */
export async function ignorarLancamento(db: DbLike, ator: Ator, lancamentoId: string, motivo: string) {
  if ((motivo ?? "").trim().length < 5) throw new RegraNegocio("Explique em poucas palavras por que este lançamento não precisa de conta.");
  return emTransacao(db, async (tx) => {
    const l = await tx.lancamentoSsw.findFirst({ where: { id: lancamentoId, empresaId: empresaDo(ator) } });
    if (!l) throw new RegraNegocio("Lançamento não encontrado.");
    if (l.situacao === "VINCULADO") throw new RegraNegocio("Este lançamento já virou conta.");
    await tx.lancamentoSsw.update({ where: { id: l.id }, data: { situacao: "IGNORADO", motivo: motivo.trim(), decididoPorId: ator.id, decididoEm: new Date() } });
    await auditar(tx, ator, "LANCAMENTO_SSW_IGNORADO", "LancamentoSsw", l.id, { situacao: l.situacao }, { situacao: "IGNORADO", motivo: motivo.trim() });
  });
}

/** Devolve para a fila um lançamento ignorado ou marcado como histórico (ex.: conta antiga que ainda está em aberto). */
export async function reabrirLancamento(db: DbLike, ator: Ator, lancamentoId: string) {
  return emTransacao(db, async (tx) => {
    const l = await tx.lancamentoSsw.findFirst({ where: { id: lancamentoId, empresaId: empresaDo(ator) } });
    if (!l) throw new RegraNegocio("Lançamento não encontrado.");
    if (l.situacao === "VINCULADO" || l.situacao === "PENDENTE") throw new RegraNegocio("Só lançamentos ignorados ou do histórico voltam para a fila.");
    await tx.lancamentoSsw.update({ where: { id: l.id }, data: { situacao: "PENDENTE", motivo: null, decididoPorId: ator.id, decididoEm: new Date() } });
    await auditar(tx, ator, "LANCAMENTO_SSW_REABERTO", "LancamentoSsw", l.id, { situacao: l.situacao, motivo: l.motivo }, { situacao: "PENDENTE" });
  });
}

/** Filtro da fila usado pela tela e pela ação em lote (precisam contar igual). */
export function filtroLancamentos(f: { empresaId: string; situacao: "PENDENTE" | "VINCULADO" | "IGNORADO" | "HISTORICO"; filiais: string[] | null; sigla?: string; termo?: string }) {
  const termo = f.termo?.trim();
  return {
    empresaId: f.empresaId, situacao: f.situacao,
    ...(f.filiais ? { OR: [{ filialId: { in: f.filiais } }, { filialId: null }] } : {}),
    ...(f.sigla ? { sigla: f.sigla } : {}),
    ...(termo ? { AND: [{ OR: [
      { nomeFornecedor: { contains: termo, mode: "insensitive" as const } }, { eventoNome: { contains: termo, mode: "insensitive" as const } },
      { numero: termo }, { notaFiscal: termo.replace(/^0+/, "") }, { documentoFornecedor: { contains: termo.replace(/\D/g, "") || "—" } },
    ] }] } : {}),
  };
}
