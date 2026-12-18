/**
 * Arquivo no layout do "RELATORIO DE DESPESAS" do SSW (ssw0099), com dados FICTÍCIOS.
 * Cabeçalho, régua, larguras das colunas e resumo final seguem a exportação real; empresa, fornecedores,
 * documentos, notas e valores são inventados.
 */
export type ParcelaFicticia = {
  num: string; parcela: number; evento: string; historico: string; doc: string; nome: string; nf: string;
  valor: number; venc: string; prev?: string; uni: string; sit: "PEND" | "LIQU" | "CANC";
  pag?: { banco: string; agencia: string; conta: string; forma: string; fav?: string; valor?: number; bomPara: string; extrato: string; conciliado?: boolean };
};

const brl = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const R = (s: string, n: number) => s.slice(0, n).padStart(n);
const E = (s: string, n: number) => s.slice(0, n).padEnd(n);

const REGUA = "---------+-------------------+------------------------------+--------------------------+----------+----------+----------+----------+----------+--------+--------+--------+---+----+---";
const CAB1 = "NUMLANCTO EVENTO              HISTORICO DESPESA              FORNECEDOR                    NFISCAL      VALOR      JUROS   DESCONTO  VLR FINAL VENCIMEN PREV PGT  APROVAC UNI SITU ARQ";
const CAB2 = "                              BAN  AGEN  CONTA  FORMALIQUID  FAVORECIDO                      VALOR    BOMPARA DATAEXTRAT SIT CONCIL";

function cabecalho(pagina: number) {
  return [
    `${E("TRANSPORTADORA FICTICIA LTDA", 174)}PAG: ${String(pagina).padStart(3)}`,
    `${E("ssw0099", 88)}${E("RELATORIO DE DESPESAS", 76)}18/12/26 13:50`,
    "INCLUSAO..: 01/01/26 A 18/12/26",
    REGUA, CAB1, CAB2, REGUA,
  ];
}

export function linhaParcela(p: ParcelaFicticia): string[] {
  const principal = [
    R(`${p.num}-${String(p.parcela).padStart(2, "0")}`, 9), " ",
    E(p.evento, 19), " ", E(p.historico, 30), " ",
    E(`${p.doc.padStart(14, "0")} ${p.nome.slice(0, 11)}`, 26), " ",
    R(p.nf, 10), " ", R(brl(p.valor), 10), " ", R("0,00", 10), " ", R("0,00", 10), " ", R(brl(p.valor), 10), " ",
    p.venc, " ", p.prev ?? p.venc, " ", " ".repeat(8), " ", E(p.uni, 3), " ", E(p.sit, 4), "  ",
  ].join("");
  if (!p.pag) return [principal];
  const g = p.pag;
  const fav = g.fav ? E(g.fav, 26) : " ".repeat(26);
  const pagamento = [
    " ".repeat(30), R(g.banco, 3), " ", R(g.agencia, 5), "  ", E(g.conta, 9), E(g.forma, 11), fav,
    R(brl(g.valor ?? p.valor), 10), "    ", g.bomPara, "   ", g.extrato, " ", g.conciliado === false ? "" : "CONCILIADO",
  ].join("");
  return [principal, pagamento];
}

/** Monta o arquivo como o SSW exporta (ISO-8859-1, CRLF, quebra de página com form feed e o resumo final). */
export function relatorioDespesas(parcelas: ParcelaFicticia[], o: { porPagina?: number; ajustarTotal?: number; semTotalDespesas?: boolean } = {}): Buffer {
  const porPagina = o.porPagina ?? 50;
  const linhas: string[] = [""];
  let pagina = 1;
  linhas.push(...cabecalho(pagina));
  parcelas.forEach((p, i) => {
    const [principal, pagamento] = linhaParcela(p);
    linhas.push(principal);
    if ((i + 1) % porPagina === 0) linhas.push("\f", ...cabecalho(++pagina)); // pagamento pode cair na página seguinte
    if (pagamento) linhas.push(pagamento);
  });
  const soma = (s: string) => parcelas.filter((p) => p.sit === s).reduce((a, p) => a + p.valor, 0);
  const pend = soma("PEND") + (o.ajustarTotal ?? 0), liqu = soma("LIQU"), canc = soma("CANC");
  const conc = parcelas.filter((p) => p.sit === "LIQU" && p.pag && p.pag.conciliado !== false).reduce((a, p) => a + p.valor, 0);
  linhas.push(REGUA, o.semTotalDespesas ? "" : `TOTAL DESPESAS: ${brl(pend + liqu + canc)} - TOTAL LIQUIDADOS: ${brl(liqu)} - TOTAL CHEQUES NAO CONCILIADOS: 0,00 - TOTAL PAGFOR: 0,00`, REGUA,
    "PEND: Pendente, LIQU: Liquidado.", "\f", ...cabecalho(++pagina).slice(0, 3),
    "R E S U M O - POR PREVISAO DE PAGAMENTO              Valores em REAIS",
    "--------+---------------+--------------+--------------+--------------",
    "PREV PGT        PENDENTE      LIQUIDADO          TOTAL     CONCILIADO",
    "--------+---------------+--------------+--------------+--------------",
    `TOTAL    ${R(brl(pend), 15)}${R(brl(liqu), 15)}${R(brl(pend + liqu), 15)}${R(brl(conc), 15)}`,
    "--------+---------------+--------------+--------------+--------------",
    "- Valores da coluna CONCILIADO estao incluidos na coluna LIQUIDADO");
  return Buffer.from(linhas.join("\r\n") + "\r\n", "latin1");
}
