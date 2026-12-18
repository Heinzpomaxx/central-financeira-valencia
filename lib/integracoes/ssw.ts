/**
 * Integração com o SSW.
 *
 * Situação verificada (dez/2026): não há API pública documentada do SSW para contas a pagar.
 * O caminho do MVP é importar a planilha (Excel/CSV) exportada do relatório de contas a pagar do SSW.
 *
 * O relatório 677 do SSW (produtos do contas a pagar, sem vencimento) tem leitor próprio em ssw677.ts.
 *
 * ATENÇÃO: o layout de colunas abaixo é um LAYOUT SIMULADO, definido por nós, até recebermos uma
 * exportação real. O reconhecimento é por nome de coluna (com sinônimos), então ajustar para o arquivo
 * real é uma questão de acrescentar sinônimos em COLUNAS.
 */
import ExcelJS from "exceljs";
import Papa from "papaparse";
import type { DbLike } from "../db";
import { db as dbPadrao } from "../db";
import { auditar, type Ator, SISTEMA } from "../auditoria";
import { criarConta, editarConta, normalizarDocumento, soDigitos, verificarDuplicidade, SITUACOES_ABERTAS, PagamentoEmAndamento } from "../dominio/contas";
import { abrirAlerta, resolverAusentes } from "../dominio/alertas";
import { dia, fmtDataHoraSP, iso, brl } from "../datas";

export type CampoSsw =
  | "idSsw" | "fornecedor" | "documentoFornecedor" | "numeroDocumento" | "numeroNotaFiscal" | "descricao"
  | "valor" | "emissao" | "vencimento" | "filial" | "centroCusto" | "categoria" | "parcela" | "situacao"
  | "banco" | "agencia" | "conta" | "linhaDigitavel";

export const COLUNAS: Record<CampoSsw, string[]> = {
  idSsw: ["id lancamento", "id ssw", "identificador", "lancamento", "nr lancamento", "id"],
  fornecedor: ["fornecedor", "favorecido", "razao social", "credor"],
  documentoFornecedor: ["cnpj/cpf", "cnpj cpf", "cnpj", "cpf", "documento fornecedor"],
  numeroDocumento: ["n documento", "no documento", "numero documento", "documento", "titulo", "nr documento"],
  numeroNotaFiscal: ["n nf", "no nf", "nota fiscal", "numero nf", "nf"],
  descricao: ["descricao", "historico", "despesa", "observacao"],
  valor: ["valor", "valor titulo", "valor a pagar", "vlr"],
  emissao: ["emissao", "data emissao", "dt emissao"],
  vencimento: ["vencimento", "data vencimento", "dt vencimento", "vcto"],
  filial: ["filial", "unidade", "empresa filial"],
  centroCusto: ["centro de custo", "centro custo", "cc"],
  categoria: ["categoria", "conta contabil", "classificacao", "plano de contas", "natureza"],
  parcela: ["parcela", "n parcela", "nr parcela"],
  situacao: ["situacao", "status", "sit"],
  banco: ["banco"],
  agencia: ["agencia"],
  conta: ["conta corrente", "conta bancaria"],
  linhaDigitavel: ["linha digitavel", "codigo de barras", "cod barras"],
};

const OBRIGATORIOS: CampoSsw[] = ["idSsw", "fornecedor", "documentoFornecedor", "valor", "vencimento", "filial"];

function norm(s: unknown) {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[º°ª.]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function mapearCabecalho(cabecalho: string[]): { mapa: Partial<Record<CampoSsw, number>>; faltando: CampoSsw[] } {
  const n = cabecalho.map(norm);
  const mapa: Partial<Record<CampoSsw, number>> = {};
  for (const [campo, sinonimos] of Object.entries(COLUNAS) as [CampoSsw, string[]][]) {
    const idx = n.findIndex((h) => sinonimos.includes(h));
    if (idx >= 0) mapa[campo] = idx;
  }
  return { mapa, faltando: OBRIGATORIOS.filter((c) => mapa[c] === undefined) };
}

export function lerValor(v: unknown): number | null {
  if (typeof v === "number") return v;
  const s = String(v ?? "").replace(/R\$|\s/g, "");
  if (!s) return null;
  const num = s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
  return Number.isFinite(num) ? num : null;
}

export function lerData(v: unknown): Date | null {
  if (v instanceof Date && !isNaN(v.getTime())) return new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4}|\d{2})$/);
  if (m) return dia(`${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2]}-${m[1]}`);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return dia(`${m[1]}-${m[2]}-${m[3]}`);
  return null;
}

export async function lerPlanilha(nome: string, conteudo: Buffer): Promise<string[][]> {
  if (/\.csv$|\.txt$|\.sswweb$/i.test(nome)) {
    const utf8 = conteudo.toString("utf8");
    const texto = (utf8.includes("\uFFFD") ? conteudo.toString("latin1") : utf8).replace(/^﻿/, ""); // SSW exporta em ISO-8859-1
    const r = Papa.parse<string[]>(texto, { delimiter: "", skipEmptyLines: true });
    return r.data;
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(conteudo as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  const linhas: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals = (row.values as unknown[]).slice(1).map((c) => {
      if (c && typeof c === "object" && "result" in (c as object)) return (c as { result: unknown }).result;
      if (c && typeof c === "object" && "text" in (c as object)) return (c as { text: unknown }).text;
      return c;
    });
    linhas.push(vals as string[]);
  });
  return linhas;
}

export type LinhaSsw = {
  linha: number; idSsw: string; fornecedor: string; documentoFornecedor: string; numeroDocumento?: string; numeroNotaFiscal?: string;
  descricao: string; valor: number; emissao?: Date | null; vencimento: Date; filial: string; centroCusto?: string; categoria?: string;
  parcela?: number | null; totalParcelas?: number | null; situacao?: string; banco?: string; agencia?: string; conta?: string; linhaDigitavel?: string;
};

export function interpretarLinhas(linhas: unknown[][]): { validas: LinhaSsw[]; rejeitadas: { linha: number; idSsw?: string; motivo: string }[]; faltando: CampoSsw[] } {
  const iCab = linhas.findIndex((l) => mapearCabecalho(l.map(String)).faltando.length < OBRIGATORIOS.length - 2);
  const cab = iCab >= 0 ? linhas[iCab].map(String) : [];
  const { mapa, faltando } = mapearCabecalho(cab);
  if (iCab < 0 || faltando.length) return { validas: [], rejeitadas: [], faltando: faltando.length ? faltando : OBRIGATORIOS };
  const validas: LinhaSsw[] = [], rejeitadas: { linha: number; idSsw?: string; motivo: string }[] = [];
  const pega = (l: unknown[], c: CampoSsw) => (mapa[c] !== undefined ? l[mapa[c]!] : undefined);
  for (let i = iCab + 1; i < linhas.length; i++) {
    const l = linhas[i];
    if (!l.some((x) => String(x ?? "").trim())) continue;
    const id = String(pega(l, "idSsw") ?? "").trim();
    const valor = lerValor(pega(l, "valor"));
    const venc = lerData(pega(l, "vencimento"));
    const doc = soDigitos(String(pega(l, "documentoFornecedor") ?? ""));
    const problemas: string[] = [];
    if (!id) problemas.push("sem identificador do SSW");
    if (valor === null || valor <= 0) problemas.push("valor inválido");
    if (!venc) problemas.push("vencimento inválido");
    if (![11, 14].includes(doc.length)) problemas.push("CNPJ/CPF inválido");
    if (!String(pega(l, "filial") ?? "").trim()) problemas.push("sem filial");
    if (problemas.length) { rejeitadas.push({ linha: i + 1, idSsw: id || undefined, motivo: problemas.join(", ") }); continue; }
    const parc = String(pega(l, "parcela") ?? "").match(/(\d+)\s*(?:\/\s*(\d+))?/);
    validas.push({
      linha: i + 1, idSsw: id, fornecedor: String(pega(l, "fornecedor")).trim(), documentoFornecedor: doc,
      numeroDocumento: String(pega(l, "numeroDocumento") ?? "").trim() || undefined,
      numeroNotaFiscal: String(pega(l, "numeroNotaFiscal") ?? "").trim() || undefined,
      descricao: String(pega(l, "descricao") ?? "").trim() || String(pega(l, "fornecedor")).trim(),
      valor: valor!, emissao: lerData(pega(l, "emissao")), vencimento: venc!, filial: String(pega(l, "filial")).trim(),
      centroCusto: String(pega(l, "centroCusto") ?? "").trim() || undefined, categoria: String(pega(l, "categoria") ?? "").trim() || undefined,
      parcela: parc ? Number(parc[1]) : null, totalParcelas: parc?.[2] ? Number(parc[2]) : null,
      situacao: String(pega(l, "situacao") ?? "").trim() || undefined,
      banco: String(pega(l, "banco") ?? "").trim() || undefined, agencia: String(pega(l, "agencia") ?? "").trim() || undefined,
      conta: String(pega(l, "conta") ?? "").trim() || undefined, linhaDigitavel: soDigitos(String(pega(l, "linhaDigitavel") ?? "")) || undefined,
    });
  }
  return { validas, rejeitadas, faltando: [] };
}

function situacaoSswIndicaPago(s?: string) { return /pag|liquid|baix/i.test(s ?? ""); }
function situacaoSswIndicaCancelado(s?: string) { return /cancel|estorn|exclu/i.test(s ?? ""); }

/**
 * Importa linhas já interpretadas. Tudo ou nada: se o arquivo for inválido, nada é gravado.
 * Chave única: empresa + identificador do SSW. Reimportar o mesmo arquivo não duplica nada.
 */
export async function importarLinhas(
  empresaId: string, ator: Ator, origem: string, arquivo: string | null,
  dados: ReturnType<typeof interpretarLinhas>, db: typeof dbPadrao = dbPadrao,
) {
  const imp = await db.importacao.create({ data: { empresaId, origem, arquivo, usuarioId: ator.id ?? null } });
  if (dados.faltando.length) {
    const erro = `Colunas obrigatórias não encontradas: ${dados.faltando.join(", ")}. Nada foi importado.`;
    await falhaImportacao(db, empresaId, imp.id, erro);
    return { importacaoId: imp.id, sucesso: false, erro };
  }
  try {
    const r = await db.$transaction(async (tx) => {
      let novas = 0, alteradas = 0, inalteradas = 0;
      const div: { linha?: number; idSsw?: string; tipo: string; detalhe: string }[] = dados.rejeitadas.map((x) => ({ linha: x.linha, idSsw: x.idSsw, tipo: "REJEITADA", detalhe: x.motivo }));
      const filiais = await tx.filial.findMany({ where: { empresaId } });
      for (const l of dados.validas) {
        // A coluna "Filial" pode trazer o nome da filial na central ou a sigla da unidade no SSW (ex.: MGA).
        const filial = filiais.find((f) => norm(f.nome) === norm(l.filial)) ?? filiais.find((f) => f.siglasSsw.some((s) => s.toUpperCase() === l.filial.trim().toUpperCase()));
        if (!filial) { div.push({ linha: l.linha, idSsw: l.idSsw, tipo: "REJEITADA", detalhe: `Filial "${l.filial}" não cadastrada (nem como nome, nem como sigla do SSW)` }); continue; }
        const fornecedor = await tx.fornecedor.upsert({
          where: { empresaId_documento: { empresaId, documento: l.documentoFornecedor } },
          update: {}, create: { empresaId, nome: l.fornecedor, documento: l.documentoFornecedor },
        });
        if (l.banco && l.agencia && l.conta) await registrarDadoBancario(tx, empresaId, fornecedor.id, fornecedor.nome, { banco: l.banco, agencia: l.agencia, conta: l.conta }, "SSW");
        const categoria = l.categoria
          ? await tx.categoria.upsert({ where: { empresaId_nome: { empresaId, nome: l.categoria } }, update: {}, create: { empresaId, nome: l.categoria, grupo: "A classificar" } })
          : await tx.categoria.upsert({ where: { empresaId_nome: { empresaId, nome: "A classificar" } }, update: {}, create: { empresaId, nome: "A classificar", grupo: "A classificar" } });
        const centro = l.centroCusto ? await tx.centroCusto.findFirst({ where: { empresaId, OR: [{ codigo: l.centroCusto }, { nome: l.centroCusto }] } }) : null;

        const existente = await tx.conta.findUnique({ where: { empresaId_idSsw: { empresaId, idSsw: l.idSsw } } });
        if (!existente) {
          if (situacaoSswIndicaCancelado(l.situacao)) { inalteradas++; continue; }
          const suspeitas = await verificarDuplicidade(tx, empresaId, { fornecedorId: fornecedor.id, numeroDocumento: l.numeroDocumento, valor: l.valor, vencimento: l.vencimento, parcela: l.parcela });
          const conta = await criarConta(tx, ator, {
            empresaId, filialId: filial.id, fornecedorId: fornecedor.id, categoriaId: categoria.id, centroCustoId: centro?.id ?? null,
            descricao: l.descricao, numeroDocumento: l.numeroDocumento, numeroNotaFiscal: l.numeroNotaFiscal, valor: l.valor,
            emissao: l.emissao, vencimento: l.vencimento, parcela: l.parcela, totalParcelas: l.totalParcelas, linhaDigitavel: l.linhaDigitavel,
            origem: "SSW", idSsw: l.idSsw, situacaoSsw: l.situacao,
          }, suspeitas.length ? { justificativaDuplicidade: `Importado do SSW (${l.idSsw}) com suspeita de duplicidade — revisar` } : {});
          if (suspeitas.length) div.push({ linha: l.linha, idSsw: l.idSsw, tipo: "SUSPEITA_DUPLICIDADE", detalhe: suspeitas.map((s) => s.descricao).join("; ") });
          if (situacaoSswIndicaPago(l.situacao)) div.push({ linha: l.linha, idSsw: l.idSsw, tipo: "PAGA_NO_SSW", detalhe: `SSW indica "${l.situacao}". A central só marca como paga com retorno bancário ou comprovante (conta ${conta.id}).` });
          novas++;
          continue;
        }
        // Lançamento já conhecido: detectar alterações
        const mud: string[] = [];
        const patch: Record<string, unknown> = {};
        if (Math.abs(Number(existente.valor) - l.valor) > 0.005) { mud.push(`valor ${brl(existente.valor)} → ${brl(l.valor)}`); patch.valor = l.valor; }
        if (iso(existente.vencimento) !== iso(l.vencimento)) { mud.push(`vencimento ${iso(existente.vencimento)} → ${iso(l.vencimento)}`); patch.vencimento = l.vencimento; }
        if ((existente.numeroDocumento ?? "") !== (l.numeroDocumento ?? "")) { mud.push(`documento ${existente.numeroDocumento ?? "—"} → ${l.numeroDocumento ?? "—"}`); patch.numeroDocumento = l.numeroDocumento ?? null; }
        if (existente.descricao !== l.descricao) { mud.push("descrição"); patch.descricao = l.descricao; }
        if (existente.filialId !== filial.id) { mud.push(`filial → ${filial.nome}`); patch.filialId = filial.id; }
        const sitMudou = (existente.situacaoSsw ?? "") !== (l.situacao ?? "");

        if (situacaoSswIndicaCancelado(l.situacao) && SITUACOES_ABERTAS.includes(existente.situacao)) {
          div.push({ linha: l.linha, idSsw: l.idSsw, tipo: "CANCELADA_NO_SSW", detalhe: `SSW indica "${l.situacao}". Confirme o cancelamento na central (não é automático).` });
        }
        if (situacaoSswIndicaPago(l.situacao) && existente.situacao !== "PAGA") {
          div.push({ linha: l.linha, idSsw: l.idSsw, tipo: "PAGA_NO_SSW", detalhe: `SSW indica "${l.situacao}", mas não há confirmação bancária na central.` });
        }
        if (!mud.length && !sitMudou) { inalteradas++; continue; }
        if (mud.length && (existente.situacao === "PAGA" || existente.situacao === "CANCELADA")) {
          div.push({ linha: l.linha, idSsw: l.idSsw, tipo: "CONFLITO_ENCERRADA", detalhe: `Conta já ${existente.situacao === "PAGA" ? "paga" : "cancelada"} na central, mas mudou no SSW: ${mud.join("; ")}. Não aplicado.` });
          continue;
        }
        if (mud.length) {
          try {
            await editarConta(tx, ator, existente.id, patch as never);
            div.push({ linha: l.linha, idSsw: l.idSsw, tipo: "ALTERADA", detalhe: mud.join("; ") });
          } catch (e) {
            if (!(e instanceof PagamentoEmAndamento)) throw e;
            div.push({ linha: l.linha, idSsw: l.idSsw, tipo: "CONFLITO_PAGAMENTO", detalhe: `Mudou no SSW (${mud.join("; ")}), mas há pagamento enviado ao banco com o valor antigo. Não aplicado: confira com o banco.` });
            continue;
          }
        }
        if (sitMudou) await tx.conta.update({ where: { id: existente.id }, data: { situacaoSsw: l.situacao ?? null } });
        alteradas++;
      }
      if (div.length) await tx.divergenciaImportacao.createMany({ data: div.map((d) => ({ ...d, importacaoId: imp.id })) });
      return { novas, alteradas, inalteradas, rejeitadas: div.filter((d) => d.tipo === "REJEITADA").length };
    }, { timeout: 120_000 });
    await db.importacao.update({ where: { id: imp.id }, data: { ...r, sucesso: true, finalizadaEm: new Date() } });
    await resolverAusentes(db, empresaId, "SSW_FALHA", new Set());
    await resolverAusentes(db, empresaId, "SSW_SEM_IMPORTACAO", new Set());
    await auditar(db, ator, "IMPORTACAO_SSW", "Importacao", imp.id, null, { origem, arquivo, ...r });
    return { importacaoId: imp.id, sucesso: true, ...r };
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    await falhaImportacao(db, empresaId, imp.id, `Erro ao gravar: ${erro}. Nada foi importado.`);
    return { importacaoId: imp.id, sucesso: false, erro };
  }
}

export async function falhaImportacao(db: DbLike, empresaId: string, importacaoId: string, erro: string) {
  await db.importacao.update({ where: { id: importacaoId }, data: { sucesso: false, erro, finalizadaEm: new Date() } });
  const ultima = await db.importacao.findFirst({ where: { empresaId, sucesso: true }, orderBy: { finalizadaEm: "desc" } });
  await abrirAlerta(db, {
    empresaId, tipo: "SSW_FALHA", gravidade: "CRITICA", chave: `ssw-falha:${importacaoId}`,
    titulo: "Falha na importação do SSW",
    detalhe: `${erro} Última sincronização bem-sucedida: ${ultima ? fmtDataHoraSP(ultima.finalizadaEm) : "nunca"}. Use a importação manual de planilha ou o cadastro direto enquanto isso.`,
  });
}

export async function registrarDadoBancario(
  db: DbLike, empresaId: string, fornecedorId: string, nomeFornecedor: string,
  dados: { banco: string; agencia: string; conta: string; chavePix?: string | null }, origem: string,
) {
  const atual = await db.dadoBancarioFornecedor.findFirst({ where: { fornecedorId, ativo: true } });
  const mesmo = atual && atual.banco === dados.banco && atual.agencia === dados.agencia && atual.conta === dados.conta && (atual.chavePix ?? null) === (dados.chavePix ?? null);
  if (mesmo) return { alterado: false };
  if (atual) await db.dadoBancarioFornecedor.update({ where: { id: atual.id }, data: { ativo: false } });
  await db.dadoBancarioFornecedor.create({ data: { fornecedorId, ...dados, origem } });
  if (atual) {
    await abrirAlerta(db, {
      empresaId, tipo: "DADO_BANCARIO_ALTERADO", gravidade: "CRITICA", chave: `banco:${fornecedorId}:${dados.banco}:${dados.agencia}:${dados.conta}`,
      titulo: `Dados bancários de ${nomeFornecedor} foram alterados`,
      detalhe: `De ${atual.banco}/${atual.agencia}/${atual.conta} para ${dados.banco}/${dados.agencia}/${dados.conta} (origem: ${origem}). Confirme por telefone com o fornecedor ANTES de pagar: troca de conta é o golpe mais comum em contas a pagar.`,
    });
  }
  return { alterado: Boolean(atual) };
}

// ───────────────────────── Simulador de API do SSW (SIMULADO) ─────────────────────────

/**
 * API do SSW SIMULADA. Existe apenas para demonstrar a sincronização automática e o tratamento de falhas
 * enquanto não há confirmação de uma API real. Pode ser ligada/desligada e forçada a falhar em Integrações > SSW.
 */
export async function sincronizarSimulador(empresaId: string, agora: Date, db: typeof dbPadrao = dbPadrao) {
  const sim = await db.simuladorSsw.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } });
  if (!sim.ativo) return { executado: false };
  if (sim.forcarFalha) {
    const imp = await db.importacao.create({ data: { empresaId, origem: "SSW_SIMULADOR" } });
    await falhaImportacao(db, empresaId, imp.id, "Tempo de conexão esgotado ao consultar o SSW (falha SIMULADA).");
    return { executado: true, sucesso: false };
  }
  const linhas = await linhasDoSimulador(db, empresaId, agora);
  const r = await importarLinhas(empresaId, SISTEMA, "SSW_SIMULADOR", null, interpretarLinhas(linhas), db);
  return { executado: true, ...r };
}

/** Gera o "estado atual" do SSW simulado: as contas de origem SSW + alguns lançamentos novos determinísticos. */
async function linhasDoSimulador(db: DbLike, empresaId: string, agora: Date): Promise<unknown[][]> {
  const cab = ["ID Lançamento", "Fornecedor", "CNPJ/CPF", "Nº Documento", "Nº NF", "Descrição", "Valor", "Emissão", "Vencimento", "Filial", "Centro de Custo", "Categoria", "Parcela", "Situação"];
  const contas = await db.conta.findMany({ where: { empresaId, origem: "SSW" }, include: { fornecedor: true, filial: true, categoria: true, centroCusto: true } });
  const linhas: unknown[][] = [cab];
  for (const c of contas) {
    linhas.push([c.idSsw, c.fornecedor.nome, c.fornecedor.documento, c.numeroDocumento ?? "", c.numeroNotaFiscal ?? "", c.descricao, Number(c.valor), iso(c.emissao ?? c.vencimento), iso(c.vencimento), c.filial.nome, c.centroCusto?.codigo ?? "", c.categoria.nome, c.parcela ? `${c.parcela}/${c.totalParcelas ?? c.parcela}` : "", c.situacaoSsw ?? (c.situacao === "PAGA" ? "Liquidado" : "Em aberto")]);
  }
  // um lançamento novo por dia, determinístico
  const hoje = iso(agora).replace(/-/g, "");
  const filial = await db.filial.findFirst({ where: { empresaId, ativa: true }, orderBy: { nome: "asc" } });
  if (filial) {
    const venc = new Date(agora.getTime() + 12 * 86_400_000);
    linhas.push([`SIM-${hoje}`, "Auto Peças Rodovia Ltda (FICTÍCIO)", "11222333000181", `NF-${hoje.slice(2)}`, hoje.slice(2), "Peças de manutenção — lançamento simulado do SSW", 1875.4, iso(agora), iso(venc), filial.nome, "FROTA", "Manutenção de veículos", "1/1", "Em aberto"]);
  }
  return linhas;
}

/** Monitor: avisa se até a hora limite não houve importação bem-sucedida no dia. */
export async function verificarImportacaoDoDia(db: DbLike, empresaId: string, agora: Date, hoje: Date, hora: number) {
  const cfg = await db.configuracao.findUniqueOrThrow({ where: { empresaId } });
  const ds = hoje.getUTCDay();
  if (ds === 0 || ds === 6 || hora < cfg.horaLimiteImportacaoSsw) return false;
  const inicioDia = new Date(`${iso(hoje)}T03:00:00Z`); // 00h em São Paulo
  const ok = await db.importacao.findFirst({ where: { empresaId, sucesso: true, finalizadaEm: { gte: inicioDia } } });
  const chave = `ssw-sem-imp:${iso(hoje)}`;
  if (ok) { await resolverAusentes(db, empresaId, "SSW_SEM_IMPORTACAO", new Set()); return false; }
  const ultima = await db.importacao.findFirst({ where: { empresaId, sucesso: true }, orderBy: { finalizadaEm: "desc" } });
  await abrirAlerta(db, {
    empresaId, tipo: "SSW_SEM_IMPORTACAO", gravidade: "CRITICA", chave,
    titulo: `Nenhuma importação do SSW hoje até ${cfg.horaLimiteImportacaoSsw}h`,
    detalhe: `Contas novas lançadas no SSW podem não estar sendo monitoradas. Última sincronização bem-sucedida: ${ultima ? fmtDataHoraSP(ultima.finalizadaEm) : "nunca"}. Exporte o relatório de contas a pagar do SSW e importe em Integrações > SSW.`,
  });
  return true;
}

export { normalizarDocumento };
