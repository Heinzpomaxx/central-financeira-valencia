/**
 * Arquivos bancários: retorno CNAB 240 (padrão FEBRABAN; layout conferido com o Multipag Bradesco)
 * e extrato OFX. A central apenas LÊ esses arquivos; nunca envia ordens de pagamento ao banco.
 *
 * Banco Inter: não achamos manual público de retorno CNAB 240 de pagamentos para a conta PJ. Use o extrato OFX
 * (ou, no futuro, a API de extrato do Inter, só leitura) e o comprovante para confirmar pagamentos do Inter.
 *
 * Os arquivos de exemplo gerados por `gerarRetornoCnab240` são FICTÍCIOS (para testes e demonstração).
 * Antes de produção, validar com um retorno real de cada banco: cada banco tem particularidades no layout.
 */
import type { Ator } from "../auditoria";
import { auditar } from "../auditoria";
import { db as dbPadrao, type DbLike } from "../db";
import { sha256 } from "../cripto";
import { dia, iso, diferencaDias, brl } from "../datas";
import { confirmarPorBanco, rejeitarPagamento } from "../dominio/contas";

export const BANCOS: Record<string, string> = {
  "237": "Bradesco", "077": "Banco Inter", "77": "Banco Inter", "748": "Sicredi", "756": "Sicoob", // bancos que aparecem nos pagamentos do SSW
};

export type MovimentoLido = {
  data: Date; valor: number; descricao: string; codigoRef: string | null; ocorrencia: string | null;
  situacao: "EFETIVADO" | "AGENDADO" | "REJEITADO"; motivo?: string; codigoBarras?: string | null;
};

/**
 * Códigos de ocorrência do retorno (posições 231–240, até 5 códigos de 2 caracteres), padrão FEBRABAN.
 * Textos conforme a "Tabela de ocorrências para o retorno – Multipag" do Bradesco (versão com Pix).
 * Código não listado aparece como "consultar o manual do banco" e o pagamento NÃO é dado como pago.
 */
export const OCORRENCIAS: Record<string, string> = {
  "00": "Crédito ou Débito Efetivado",
  "01": "Insuficiência de Fundos - Débito não Efetuado",
  "02": "Crédito ou Débito Cancelado pelo Pagador/Credor",
  "03": "Débito Autorizado pela Agência - Efetuado",
  BD: "Inclusão Efetuada com Sucesso (agendado; será efetivado mediante consulta de saldo)",
  BE: "Alteração Efetuada com Sucesso (continua agendado)",
  BF: "Exclusão Efetuada com Sucesso (compromisso excluído; não será pago)",
  HA: "Lote Não Aceito",
  HF: "Conta Corrente da Empresa com Saldo Insuficiente",
  PA: "Pix não efetivado - Tente mais tarde",
  PB: "Transação interrompida devido a erro no PSP do Recebedor",
};
/** Pagamento efetivamente realizado. */
export const CODIGOS_EFETIVADO = ["00", "03"];
/** Aceito pelo banco e aguardando a data/saldo: ainda NÃO é pago. */
export const CODIGOS_AGENDADO = ["BD", "BE"];

function dataDDMMAAAA(s: string): Date | null {
  if (!/^\d{8}$/.test(s) || s === "00000000") return null;
  return dia(`${s.slice(4, 8)}-${s.slice(2, 4)}-${s.slice(0, 2)}`);
}
const num = (s: string) => Number(s.trim() || "0") / 100;
const pos = (l: string, ini: number, fim: number) => l.slice(ini - 1, fim);

/**
 * Lê um retorno CNAB 240 (segmentos A — crédito/TED/Pix, J — boletos, O — tributos/concessionárias com código de barras,
 * N — tributos sem código de barras). Posições conforme o Manual Multipag Bradesco 240 (FEBRABAN).
 */
export function lerCnab240(texto: string): { banco: string; movimentos: MovimentoLido[]; avisos: string[] } {
  const linhas = texto.split(/\r?\n/).filter((l) => l.trim());
  const avisos: string[] = [];
  if (!linhas.length) throw new Error("Arquivo vazio.");
  const header = linhas[0];
  if (header.length < 240 || pos(header, 8, 8) !== "0") throw new Error("Não é um arquivo CNAB 240 (header de arquivo não encontrado).");
  const banco = pos(header, 1, 3);
  const movimentos: MovimentoLido[] = [];
  for (const [i, l] of linhas.entries()) {
    if (l.length < 240) { avisos.push(`Linha ${i + 1} com ${l.length} posições (esperado 240) ignorada.`); continue; }
    if (pos(l, 8, 8) !== "3") continue;
    const seg = pos(l, 14, 14);
    const ocorr = pos(l, 231, 240).trim();
    const codigos: string[] = ocorr.match(/.{1,2}/g) ?? [];
    let mov: Omit<MovimentoLido, "situacao" | "ocorrencia" | "motivo"> | null = null;
    if (seg === "A") {
      mov = {
        codigoRef: pos(l, 74, 93).trim() || null,
        data: dataDDMMAAAA(pos(l, 155, 162)) ?? dataDDMMAAAA(pos(l, 94, 101))!,
        valor: num(pos(l, 163, 177)) || num(pos(l, 120, 134)),
        descricao: `Pagamento a ${pos(l, 44, 73).trim()}`,
      };
    } else if (seg === "J") {
      if (pos(l, 18, 19) === "52") continue; // J-52 é complemento (sacador/pagador)
      mov = {
        codigoRef: pos(l, 183, 202).trim() || null, codigoBarras: pos(l, 18, 61).trim(),
        data: dataDDMMAAAA(pos(l, 145, 152))!, valor: num(pos(l, 153, 167)),
        descricao: `Boleto ${pos(l, 62, 91).trim()}`,
      };
    } else if (seg === "O") {
      // Tributos/concessionárias com código de barras (44 posições).
      mov = {
        codigoRef: pos(l, 123, 142).trim() || null, codigoBarras: pos(l, 18, 61).trim(),
        data: dataDDMMAAAA(pos(l, 100, 107))!, valor: num(pos(l, 108, 122)),
        descricao: `Tributo/concessionária ${pos(l, 62, 91).trim()}`,
      };
    } else if (seg === "N") {
      // Tributos sem código de barras (DARF, GPS, GARE etc.).
      mov = {
        codigoRef: pos(l, 18, 37).trim() || null,
        data: dataDDMMAAAA(pos(l, 88, 95))!, valor: num(pos(l, 96, 110)),
        descricao: `Tributo ${pos(l, 58, 87).trim()}`,
      };
    } else continue;
    if (!mov.data) { avisos.push(`Linha ${i + 1}: data inválida, ignorada.`); continue; }
    const efetivado = codigos.some((c) => CODIGOS_EFETIVADO.includes(c));
    const agendado = !efetivado && codigos.some((c) => CODIGOS_AGENDADO.includes(c));
    const situacao = efetivado ? "EFETIVADO" : agendado ? "AGENDADO" : "REJEITADO";
    movimentos.push({
      ...mov, ocorrencia: ocorr, situacao,
      motivo: situacao === "REJEITADO" ? codigos.map((c) => OCORRENCIAS[c] ?? `Ocorrência ${c} (consultar o manual do banco)`).join("; ") : undefined,
    });
  }
  return { banco, movimentos, avisos };
}

/** Lê extrato OFX (SGML ou XML). Considera só débitos, que é o que interessa ao contas a pagar. */
export function lerOfx(texto: string): { banco: string; movimentos: MovimentoLido[] } {
  const banco = (texto.match(/<BANKID>\s*([^<\r\n]+)/i)?.[1] ?? "").trim();
  const blocos = texto.split(/<STMTTRN>/i).slice(1);
  const movimentos: MovimentoLido[] = [];
  const campo = (b: string, t: string) => b.match(new RegExp(`<${t}>\\s*([^<\\r\\n]+)`, "i"))?.[1]?.trim() ?? "";
  for (const b of blocos) {
    const valor = Number(campo(b, "TRNAMT").replace(",", "."));
    if (!(valor < 0)) continue;
    const dt = campo(b, "DTPOSTED");
    movimentos.push({
      data: dia(`${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}`), valor: Math.abs(valor),
      descricao: campo(b, "MEMO") || campo(b, "NAME") || "Débito", codigoRef: campo(b, "CHECKNUM") || campo(b, "REFNUM") || null,
      ocorrencia: campo(b, "FITID") || null, situacao: "EFETIVADO",
    });
  }
  return { banco, movimentos };
}

export type ResultadoArquivo = { arquivoId: string; total: number; confirmados: number; rejeitados: number; agendados: number; semVinculo: number; divergentes: number; avisos: string[] };

/**
 * Processa um arquivo bancário: grava os movimentos, concilia com os pagamentos da central e
 * trata rejeições. O mesmo arquivo (mesmo hash) não é processado duas vezes.
 */
export async function processarArquivoBancario(
  empresaId: string, ator: Ator, nome: string, conteudo: Buffer, db: typeof dbPadrao = dbPadrao,
): Promise<ResultadoArquivo> {
  const texto = conteudo.toString("latin1");
  const hash = sha256(conteudo);
  if (await db.arquivoBancario.findUnique({ where: { empresaId_sha256: { empresaId, sha256: hash } } })) {
    throw new Error("Este arquivo já foi importado antes.");
  }
  const ehOfx = /OFXHEADER|<OFX>/i.test(texto);
  const lido = ehOfx ? { ...lerOfx(texto), avisos: [] as string[] } : lerCnab240(texto);
  const nomeBanco = BANCOS[lido.banco] ?? BANCOS[lido.banco.replace(/^0+(?=\d)/, "")] ?? (lido.banco || "Banco não identificado");
  return db.$transaction(async (db) => {
  const arq = await db.arquivoBancario.create({
    data: { empresaId, tipo: ehOfx ? "OFX" : "CNAB240", banco: nomeBanco, nome, sha256: hash, enviadoPor: ator.nome ?? "?", resumo: {} },
  });
  const r: ResultadoArquivo = { arquivoId: arq.id, total: lido.movimentos.length, confirmados: 0, rejeitados: 0, agendados: 0, semVinculo: 0, divergentes: 0, avisos: lido.avisos };

  for (const m of lido.movimentos) {
    const mov = await db.movimentoBancario.create({
      data: { empresaId, arquivoId: arq.id, banco: nomeBanco, data: m.data, valor: m.valor, descricao: m.descricao, codigoRef: m.codigoRef, ocorrencia: m.ocorrencia, situacao: m.situacao },
    });
    const pg = await localizarPagamento(db, empresaId, m);
    if (!pg) { r.semVinculo++; continue; }
    if (m.situacao === "REJEITADO") { await rejeitarPagamento(db, ator, pg.id, m.motivo ?? "Rejeitado pelo banco"); r.rejeitados++; continue; }
    if (m.situacao === "AGENDADO") {
      if (pg.situacao === "PROGRAMADO") {
        await db.pagamento.update({ where: { id: pg.id }, data: { situacao: "ENVIADO_BANCO" } });
        await db.conta.update({ where: { id: pg.contaId }, data: { situacao: "AGUARDANDO_CONFIRMACAO" } });
      }
      r.agendados++; continue;
    }
    const res = await confirmarPorBanco(db, ator, pg.id, { id: mov.id, valor: m.valor, data: m.data, origem: ehOfx ? "OFX" : "CNAB240" });
    if (res === "CONFIRMADO") r.confirmados++; else if (res === "DIVERGENTE") r.divergentes++;
  }
  await db.arquivoBancario.update({ where: { id: arq.id }, data: { resumo: r as never } });
  await auditar(db, ator, "ARQUIVO_BANCARIO_IMPORTADO", "ArquivoBancario", arq.id, null, { nome, banco: nomeBanco, ...r });
  return r;
  }, { timeout: 120_000 });
}

/** Vínculo: 1) "seu número" = código do pagamento; 2) valor + data (±3 dias) com candidato único. */
async function localizarPagamento(db: DbLike, empresaId: string, m: MovimentoLido) {
  if (m.codigoRef) {
    const pg = await db.pagamento.findFirst({ where: { codigo: m.codigoRef, conta: { empresaId } } });
    if (pg) return pg;
  }
  const candidatos = await db.pagamento.findMany({
    where: { conta: { empresaId }, situacao: { in: ["PROGRAMADO", "ENVIADO_BANCO"] }, valorProgramado: { gte: m.valor - 0.005, lte: m.valor + 0.005 } },
  });
  const perto = candidatos.filter((p) => Math.abs(diferencaDias(p.dataProgramada, m.data)) <= 3);
  return perto.length === 1 ? perto[0] : null;
}

/** Vínculo manual de um movimento sem correspondência automática. */
export async function vincularManual(ator: Ator, movimentoId: string, pagamentoId: string, db: typeof dbPadrao = dbPadrao) {
  const mov = await db.movimentoBancario.findUniqueOrThrow({ where: { id: movimentoId } });
  if (mov.conciliado) throw new Error("Movimento já conciliado.");
  return confirmarPorBanco(db, ator, pagamentoId, { id: mov.id, valor: Number(mov.valor), data: mov.data, origem: "VINCULO_MANUAL" });
}

// ───────────────────────── Gerador de arquivos FICTÍCIOS ─────────────────────────

const pad = (v: string | number, n: number, c = " ", esq = false) => {
  const s = String(v).slice(0, n);
  return esq ? s.padStart(n, c) : s.padEnd(n, c);
};
const nz = (v: number | string, n: number) => pad(v, n, "0", true);
const ddmmaaaa = (d: Date) => iso(d).split("-").reverse().join("");

/** Monta uma linha de 240 posições a partir de trechos [início(1-based), texto]. */
function linha(trechos: [number, string][]) {
  const arr = Array(240).fill(" ");
  for (const [ini, txt] of trechos) for (let i = 0; i < txt.length; i++) arr[ini - 1 + i] = txt[i];
  return arr.join("");
}

export type ItemRetorno = { tipo: "A" | "J"; codigo: string; favorecido: string; valor: number; data: Date; ocorrencia: string; codigoBarras?: string };

/** Gera um retorno CNAB 240 FICTÍCIO para testes e demonstração. */
export function gerarRetornoCnab240(bancoCodigo: "237" | "077", itens: ItemRetorno[]): string {
  const ls: string[] = [];
  ls.push(linha([[1, bancoCodigo], [4, "0000"], [8, "0"], [18, "2"], [19, "12345678000190"], [73, pad("TRANSPORTADORA VALENCIA FICTICIA", 30)], [103, pad(BANCOS[bancoCodigo].toUpperCase(), 30)], [143, "2"]]));
  ls.push(linha([[1, bancoCodigo], [4, "0001"], [8, "1"], [9, "C"]]));
  itens.forEach((it, i) => {
    const seq = nz(i + 1, 5);
    if (it.tipo === "A") {
      ls.push(linha([[1, bancoCodigo], [4, "0001"], [8, "3"], [9, seq], [14, "A"], [44, pad(it.favorecido, 30)], [74, pad(it.codigo, 20)], [94, ddmmaaaa(it.data)], [102, "BRL"], [120, nz(Math.round(it.valor * 100), 15)], [155, ddmmaaaa(it.data)], [163, nz(Math.round(it.valor * 100), 15)], [231, pad(it.ocorrencia, 10)]]));
    } else {
      ls.push(linha([[1, bancoCodigo], [4, "0001"], [8, "3"], [9, seq], [14, "J"], [18, pad(it.codigoBarras ?? "0".repeat(44), 44)], [62, pad(it.favorecido, 30)], [92, ddmmaaaa(it.data)], [100, nz(Math.round(it.valor * 100), 15)], [145, ddmmaaaa(it.data)], [153, nz(Math.round(it.valor * 100), 15)], [183, pad(it.codigo, 20)], [231, pad(it.ocorrencia, 10)]]));
    }
  });
  ls.push(linha([[1, bancoCodigo], [4, "0001"], [8, "5"], [18, nz(itens.length + 2, 6)]]));
  ls.push(linha([[1, bancoCodigo], [4, "9999"], [8, "9"], [18, nz(1, 6)], [24, nz(itens.length + 4, 6)]]));
  return ls.join("\r\n") + "\r\n";
}

/** Gera um extrato OFX FICTÍCIO. */
export function gerarOfx(bancoCodigo: string, debitos: { data: Date; valor: number; memo: string; id: string }[]): string {
  const trn = debitos.map((d) => `<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>${iso(d.data).replace(/-/g, "")}120000\n<TRNAMT>-${d.valor.toFixed(2)}\n<FITID>${d.id}\n<MEMO>${d.memo}\n</STMTTRN>`).join("\n");
  return `OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n\n<OFX>\n<BANKMSGSRSV1><STMTTRNRS><STMTRS>\n<CURDEF>BRL\n<BANKACCTFROM>\n<BANKID>${bancoCodigo}\n<ACCTID>00012345\n</BANKACCTFROM>\n<BANKTRANLIST>\n${trn}\n</BANKTRANLIST>\n</STMTRS></STMTTRNRS></BANKMSGSRSV1>\n</OFX>\n`;
}

export { brl };
