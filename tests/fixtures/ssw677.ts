/**
 * Arquivo no formato do relatório 677 do SSW ("CONSULTA DE PRODUTOS DO CONTAS A PAGAR"), com dados FICTÍCIOS.
 * O cabeçalho é o mesmo da exportação real; fornecedores, CNPJs, notas e valores são inventados.
 */
export const CABECALHO_677 = "2;FILIAL;CNPJ_FILIAL;EVENTO;NUM_LANCAMENTO;DATA_INCLUSAO;CNPJ_FORNECEDOR;NOME_FORNECEDOR;UF_FORNECEDOR;CIDADE_FORNECEDOR;SERIE_NOTA_FISCAL;NOTA_FISCAL;DATA_EMISSAO;DATA_ENTRADA;MODELO_DOC_FISCAL;NCM;COD_PRODUTO;DESCRICAO_PRODUTO;QUANTIDADE;UNID_MEDIDA;PRECO_UNITARIO;VALOR_TOTAL;CFOP_SAIDA;CFOP_ENTRADA;CST_ICMS;BASE_ICMS;ALIQ_ICMS;VALOR_ICMS;BASE_DIFAL;ALIQ_DIFAL;VALOR_DIFAL;BASE_ICMS_ST;ALIQ_ICMS_ST;VALOR_ICMS_ST;COD_ANP;DESCRICAO_ANP;BASE_ICMS_MONOFASICO;ALIQ_ICMS_MONOFASICO;VALOR_ICMS_MONOFASICO;CST_IPI;BASE_IPI;ALIQ_IPI;VALOR_IPI;CST_PIS_COFINS;BASE_PIS_COFINS;ALIQ_PIS;PIS;ALIQ_COFINS;COFINS;CRED_PIS_COFINS;CST_IBS_CBS;CLASS_TRIBUT_IBS_CBS;BASE_IBS_CBS;ALIQ_IBS_MUNICIPAL;IBS_MUNICIPAL;ALIQ_IBS_ESTADUAL;IBS_ESTADUAL;ALIQ_CBS;CBS;CHAVE_NFE;";

type Item = Partial<Record<string, string>>;
const COLS = CABECALHO_677.split(";");

/** Monta o arquivo como o SSW exporta: ISO-8859-1, ";" e CRLF, valores com espaços à esquerda. */
export function arquivo677(itens: Item[]): Buffer {
  const linhas = ["1;CONSULTA DE PRODUTOS DO CONTAS A PAGAR", CABECALHO_677];
  for (const it of itens) {
    const campos = COLS.map((c, i) => (i === 0 ? "3" : c === "" ? "" : it[c] ?? ""));
    linhas.push(campos.join(";"));
  }
  linhas.push("9");
  return Buffer.from(linhas.join("\r\n") + "\r\n", "latin1");
}

export const item = (p: { sigla: string; numero: string; doc: string; nome: string; evento: string; inclusao: string; nf: string; valor: string; produto?: string; cnpjFilial?: string }): Item => ({
  FILIAL: p.sigla, CNPJ_FILIAL: p.cnpjFilial ?? "00.000.000/0001-91", EVENTO: p.evento, NUM_LANCAMENTO: `      ${p.numero}`, DATA_INCLUSAO: p.inclusao,
  CNPJ_FORNECEDOR: p.doc, NOME_FORNECEDOR: p.nome, UF_FORNECEDOR: "PR", CIDADE_FORNECEDOR: "LONDRINA", SERIE_NOTA_FISCAL: "1",
  NOTA_FISCAL: p.nf, DATA_EMISSAO: p.inclusao, DATA_ENTRADA: p.inclusao, MODELO_DOC_FISCAL: "55", DESCRICAO_PRODUTO: p.produto ?? "ITEM",
  QUANTIDADE: "        1,000", UNID_MEDIDA: "UN", PRECO_UNITARIO: `      ${p.valor}`, VALOR_TOTAL: `      ${p.valor}`,
});

/** CNPJ fictício com dígitos verificadores corretos, a partir de 12 dígitos (raiz + ordem). */
export function cnpjFicticio(base12: string): string {
  const dv = (b: string) => {
    const pesos = b.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = [...b].reduce((s, d, i) => s + Number(d) * pesos[i], 0) % 11;
    return r < 2 ? "0" : String(11 - r);
  };
  const b13 = base12 + dv(base12);
  return b13 + dv(b13);
}
