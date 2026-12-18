/** Regras puras (sem banco): feriados, boleto, CNAB/OFX, permissões, planilha do SSW, documentos e auditoria. */
import { describe, it, expect } from "vitest";
import { pascoa, feriadosNacionais, feriadosLocais, vencimentoEfetivo, ehDiaUtil, type FeriadoInfo } from "@/lib/feriados";
import { lerLinhaDigitavel } from "@/lib/boleto";
import { lerCnab240, lerOfx, gerarRetornoCnab240, gerarOfx } from "@/lib/integracoes/bancos";
import { pode, filiaisPermitidas } from "@/lib/permissoes";
import { mapearCabecalho, interpretarLinhas, lerValor, lerData } from "@/lib/integracoes/ssw";
import { cnpjValido, cpfValido } from "@/lib/documentos";
import { decodificar, ehRelatorio677, lerRelatorio677 } from "@/lib/integracoes/ssw677";
import { arquivo677, item } from "./fixtures/ssw677";
import { resolverFilialSsw, nomeUnidade, PREFIXO_EMPRESA } from "@/lib/dominio/filiais";
import { lerRelatorioDespesas, ehRelatorioDespesas, documentoDoSsw } from "@/lib/integracoes/ssw-despesas";
import { relatorioDespesas, type ParcelaFicticia } from "./fixtures/ssw-despesas";
import { canonico } from "@/lib/auditoria";
import { dia, iso } from "@/lib/datas";

const londrina = { uf: "PR", municipio: "Londrina" };
const guarulhos = { uf: "SP", municipio: "Guarulhos" };

describe("feriados e vencimento efetivo", () => {
  it("calcula a Páscoa e os feriados móveis", () => {
    expect(iso(pascoa(2026))).toBe("2026-04-05");
    expect(iso(pascoa(2027))).toBe("2027-03-28");
    const f = feriadosNacionais(2026).map((x) => `${iso(x.data)} ${x.nome}`);
    expect(f).toContain("2026-02-16 Carnaval (segunda-feira)");
    expect(f).toContain("2026-04-03 Sexta-feira Santa");
    expect(f).toContain("2026-06-04 Corpus Christi");
    expect(f).toContain("2026-11-20 Dia Nacional de Zumbi e da Consciência Negra");
  });

  it("conta que vence no Natal: antecipa, adia ou mantém conforme a regra da categoria", () => {
    const fer = feriadosNacionais(2026);
    const natal = dia("2026-12-25"); // sexta-feira
    expect(ehDiaUtil(natal, londrina, fer)).toBe(false);
    expect(iso(vencimentoEfetivo(natal, "ANTECIPAR", londrina, fer))).toBe("2026-12-24");
    expect(iso(vencimentoEfetivo(natal, "POSTERGAR", londrina, fer))).toBe("2026-12-28"); // pula sábado e domingo
    expect(iso(vencimentoEfetivo(natal, "MANTER", londrina, fer))).toBe("2026-12-25");
  });

  it("feriado municipal vale só para a filial daquela cidade", () => {
    const fer: FeriadoInfo[] = [...feriadosNacionais(2026), { data: dia("2026-12-10"), nome: "Aniversário de Londrina", abrangencia: "MUNICIPAL", uf: "PR", municipio: "Londrina" }];
    const d = dia("2026-12-10"); // quinta-feira
    expect(ehDiaUtil(d, londrina, fer)).toBe(false);
    expect(ehDiaUtil(d, guarulhos, fer)).toBe(true);
    expect(iso(vencimentoEfetivo(d, "ANTECIPAR", londrina, fer))).toBe("2026-12-09");
    expect(iso(vencimentoEfetivo(d, "POSTERGAR", londrina, fer))).toBe("2026-12-11");
  });

  it("feriados locais conferidos: padroeiro de Londrina é móvel (Páscoa + 68) e 19/12 não é feriado no Paraná", () => {
    const l26 = feriadosLocais(2026).map((f) => `${iso(f.data)} ${f.municipio ?? f.uf}`);
    expect(l26).toContain("2026-06-12 Londrina"); // TJPR, Decreto Judiciário 621/2025
    expect(l26).toContain("2026-12-10 Londrina");
    expect(l26).toContain("2026-05-10 Maringá");
    expect(l26).toContain("2026-08-15 Maringá");
    expect(l26).toContain("2026-12-08 Guarulhos");
    expect(l26).toContain("2026-07-09 SP");
    expect(feriadosLocais(2023).some((f) => iso(f.data) === "2023-06-16" && f.municipio === "Londrina")).toBe(true);
    expect(feriadosLocais(2026).some((f) => iso(f.data).endsWith("-12-19"))).toBe(false);
  });

  it("fim de semana sem feriado", () => {
    expect(iso(vencimentoEfetivo(dia("2026-08-15"), "POSTERGAR", guarulhos, []))).toBe("2026-08-17");
  });
});

describe("leitura de boleto", () => {
  it("usa o novo fator de vencimento (base 22/02/2025)", () => {
    const linha = "2379" + "0".repeat(29) + "1665" + "0000123456";
    const r = lerLinhaDigitavel(linha)!;
    expect(r.tipo).toBe("BANCARIO");
    expect(r.banco).toBe("237");
    expect(r.valor).toBe(1234.56);
    expect(r.vencimento).toBe("2026-12-19");
  });
  it("rejeita linha com tamanho errado", () => {
    expect(lerLinhaDigitavel("123")).toBeNull();
  });
});

describe("arquivos bancários", () => {
  it("lê retorno CNAB 240: efetivado, agendado e rejeitado são coisas diferentes", () => {
    const arq = gerarRetornoCnab240("237", [
      { tipo: "A", codigo: "CFVAAA", favorecido: "FORNECEDOR A", valor: 1500.5, data: dia("2026-12-10"), ocorrencia: "00" },
      { tipo: "J", codigo: "CFVBBB", favorecido: "FORNECEDOR B", valor: 99.9, data: dia("2026-12-11"), ocorrencia: "BD" },
      { tipo: "A", codigo: "CFVCCC", favorecido: "FORNECEDOR C", valor: 10, data: dia("2026-12-12"), ocorrencia: "AG" },
    ]);
    const r = lerCnab240(arq);
    expect(r.banco).toBe("237");
    expect(r.movimentos.map((m) => [m.codigoRef, m.situacao, m.valor])).toEqual([
      ["CFVAAA", "EFETIVADO", 1500.5], ["CFVBBB", "AGENDADO", 99.9], ["CFVCCC", "REJEITADO", 10],
    ]);
    expect(r.movimentos[2].motivo).toMatch(/AG/);
  });
  it("códigos do manual Bradesco: 03 é pago, BE continua agendado, BF (excluído) não é pago", () => {
    const arq = gerarRetornoCnab240("237", [
      { tipo: "A", codigo: "CFV003", favorecido: "F", valor: 10, data: dia("2026-12-10"), ocorrencia: "03" },
      { tipo: "A", codigo: "CFVBE0", favorecido: "F", valor: 20, data: dia("2026-12-10"), ocorrencia: "BE" },
      { tipo: "A", codigo: "CFVBF0", favorecido: "F", valor: 30, data: dia("2026-12-10"), ocorrencia: "BF" },
      { tipo: "A", codigo: "CFV01H", favorecido: "F", valor: 40, data: dia("2026-12-10"), ocorrencia: "01HF" },
    ]);
    const m = lerCnab240(arq).movimentos;
    expect(m.map((x) => x.situacao)).toEqual(["EFETIVADO", "AGENDADO", "REJEITADO", "REJEITADO"]);
    expect(m[2].motivo).toMatch(/Exclusão Efetuada/);
    expect(m[3].motivo).toBe("Insuficiência de Fundos - Débito não Efetuado; Conta Corrente da Empresa com Saldo Insuficiente");
  });
  it("lê segmentos O (tributo com código de barras) e N (tributo sem código de barras) nas posições FEBRABAN", () => {
    const monta = (campos: [number, string][]) => {
      const l = Array(240).fill(" ");
      for (const [ini, v] of campos) for (let i = 0; i < v.length; i++) l[ini - 1 + i] = v[i];
      return l.join("");
    };
    const header = monta([[1, "237"], [4, "0000"], [8, "0"]]);
    const o = monta([[1, "237"], [4, "0001"], [8, "3"], [9, "00001"], [14, "O"], [18, "8".repeat(44)], [62, "SANEPAR"], [92, "10122026"], [100, "11122026"], [108, "000000000012345"], [123, "CFVO01"], [231, "00"]]);
    const n = monta([[1, "237"], [4, "0001"], [8, "3"], [9, "00002"], [14, "N"], [18, "CFVN01"], [58, "TRANSPORTADORA"], [88, "15122026"], [96, "000000000067890"], [231, "BD"]]);
    const r = lerCnab240([header, o, n].join("\n"));
    expect(r.movimentos.map((x) => [x.codigoRef, iso(x.data), x.valor, x.situacao])).toEqual([
      ["CFVO01", "2026-12-11", 123.45, "EFETIVADO"],
      ["CFVN01", "2026-12-15", 678.9, "AGENDADO"],
    ]);
  });
  it("recusa arquivo que não é CNAB 240", () => {
    expect(() => lerCnab240("qualquer coisa\n")).toThrow();
  });
  it("lê extrato OFX (só débitos)", () => {
    const r = lerOfx(gerarOfx("077", [{ data: dia("2026-12-01"), valor: 250, memo: "PAGTO TESTE", id: "X1" }]));
    expect(r.movimentos).toHaveLength(1);
    expect(r.movimentos[0].valor).toBe(250);
    expect(iso(r.movimentos[0].data)).toBe("2026-12-01");
  });
});

describe("permissões por perfil e filial", () => {
  const analistaGru = [{ perfil: "ANALISTA" as const, filialId: "gru" }];
  it("consulta e auditor não aprovam nem pagam", () => {
    for (const p of ["CONSULTA", "AUDITOR"] as const) {
      expect(pode([{ perfil: p, filialId: null }], "conta.aprovar")).toBe(false);
      expect(pode([{ perfil: p, filialId: null }], "pagamento.confirmar")).toBe(false);
    }
  });
  it("diretoria aprova mas não lança nem programa pagamento", () => {
    const d = [{ perfil: "DIRETORIA" as const, filialId: null }];
    expect(pode(d, "conta.aprovar")).toBe(true);
    expect(pode(d, "conta.criar")).toBe(false);
    expect(pode(d, "pagamento.programar")).toBe(false);
  });
  it("perfil de uma filial não age em outra", () => {
    expect(pode(analistaGru, "conta.ver", "gru")).toBe(true);
    expect(pode(analistaGru, "conta.ver", "lon")).toBe(false);
    expect(filiaisPermitidas(analistaGru)).toEqual(["gru"]);
  });
  it("só administrador gerencia usuários", () => {
    expect(pode([{ perfil: "GESTOR", filialId: null }], "usuario.gerenciar")).toBe(false);
    expect(pode([{ perfil: "ADMIN", filialId: null }], "usuario.gerenciar")).toBe(true);
  });
});

describe("planilha do SSW", () => {
  it("reconhece nomes de coluna alternativos", () => {
    const { faltando } = mapearCabecalho(["Lançamento", "Favorecido", "CNPJ", "Vlr", "Vcto", "Unidade"]);
    expect(faltando).toEqual([]);
  });
  it("lê valores e datas no formato brasileiro", () => {
    expect(lerValor("R$ 1.234,56")).toBe(1234.56);
    expect(lerValor(99.9)).toBe(99.9);
    expect(iso(lerData("25/12/2026")!)).toBe("2026-12-25");
  });
  it("rejeita linhas inválidas sem derrubar as boas", () => {
    const r = interpretarLinhas([
      ["ID Lançamento", "Fornecedor", "CNPJ/CPF", "Valor", "Vencimento", "Filial", "Parcela"],
      ["A1", "Fornecedor Bom", "11.222.333/0001-81", "1.000,00", "10/01/2027", "Maringá", "2/6"],
      ["A2", "Fornecedor Ruim", "123", "abc", "", "Maringá", ""],
    ]);
    expect(r.validas).toHaveLength(1);
    expect(r.validas[0]).toMatchObject({ idSsw: "A1", valor: 1000, parcela: 2, totalParcelas: 6, documentoFornecedor: "11222333000181" });
    expect(r.rejeitadas[0].motivo).toMatch(/valor inválido/);
  });
  it("planilha sem colunas obrigatórias não importa nada", () => {
    const r = interpretarLinhas([["Coluna X", "Coluna Y"], ["1", "2"]]);
    expect(r.validas).toHaveLength(0);
    expect(r.faltando.length).toBeGreaterThan(0);
  });
});

describe("documentos e auditoria", () => {
  it("valida CNPJ e CPF pelos dígitos", () => {
    expect(cnpjValido("11.222.333/0001-81")).toBe(true);
    expect(cnpjValido("11.222.333/0001-80")).toBe(false);
    expect(cpfValido("529.982.247-25")).toBe(true);
    expect(cpfValido("111.111.111-11")).toBe(false);
  });
  it("JSON canônico não depende da ordem das chaves (o jsonb do PostgreSQL reordena)", () => {
    expect(canonico({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe(canonico({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }));
  });
});

describe("relatório 677 do SSW (produtos do contas a pagar)", () => {
  const buf = arquivo677([
    item({ sigla: "GRU", numero: "1001", doc: "11.222.333/0001-81", nome: "AÇOUGUE SÃO JOSÉ (FICTÍCIO)", evento: "5203 - LANCHE E REFEICOES", inclusao: "10/12/26", nf: "00000000123", valor: "1.200,50", produto: "CARNE" }),
    item({ sigla: "GRU", numero: "1001", doc: "11.222.333/0001-81", nome: "AÇOUGUE SÃO JOSÉ (FICTÍCIO)", evento: "5203 - LANCHE E REFEICOES", inclusao: "10/12/26", nf: "00000000123", valor: "99,50", produto: "CARVÃO" }),
    item({ sigla: "LDA", numero: "1002", doc: "111.111.111-11", nome: "DIVERSOS", evento: "1000 - CHAPA OPERACAO", inclusao: "11/12/26", nf: "00000000456", valor: "120,00" }),
    item({ sigla: "XYZ", numero: "1003", doc: "", nome: "", evento: "5317 - TARIFAS BANCARIAS", inclusao: "data ruim", nf: "1", valor: "5,00" }),
  ]);
  it("lê ISO-8859-1, junta os produtos do mesmo lançamento e entende datas dd/mm/aa", () => {
    const texto = decodificar(buf);
    expect(ehRelatorio677(texto)).toBe(true);
    const r = lerRelatorio677(texto);
    expect(r.linhasLidas).toBe(4);
    expect(r.lancamentos).toHaveLength(2);
    const [a, b] = r.lancamentos;
    expect(a).toMatchObject({ sigla: "GRU", numero: "1001", valor: 1300, itens: 2, nomeFornecedor: "AÇOUGUE SÃO JOSÉ (FICTÍCIO)", documentoFornecedor: "11222333000181",
      documentoValido: true, eventoCodigo: "5203", eventoNome: "LANCHE E REFEICOES", notaFiscal: "123" });
    expect(iso(a.inclusao)).toBe("2026-12-10");
    expect(b.documentoValido).toBe(false); // 111.111.111-11 "DIVERSOS" é genérico
    expect(r.rejeitadas).toEqual([{ linha: 6, motivo: "data de inclusão inválida" }]);
  });
  it("não confunde a planilha comum com o 677", () => {
    expect(ehRelatorio677("ID Lançamento;Fornecedor;Valor\n1;X;10")).toBe(false);
  });
});

describe("Unidade do SSW → filial", () => {
  const filiais = [
    { id: "a", nome: "Transvalen Londrina", cnpj: "11111111000101", siglasSsw: ["MTZ", "LDA", "FRT"] },
    { id: "b", nome: "Transdelta Londrina", cnpj: null, siglasSsw: ["MTB", "LDB"] },
  ];
  it("CNPJ do estabelecimento primeiro, sigla depois", () => {
    expect(resolverFilialSsw(filiais, "QQQ", "11.111.111/0001-01")).toEqual({ filialId: "a", por: "CNPJ" });
    expect(resolverFilialSsw(filiais, "ldb", "22222222000101")).toEqual({ filialId: "b", por: "SIGLA" });
    expect(resolverFilialSsw(filiais, "FRT", "")).toEqual({ filialId: "a", por: "SIGLA" });
    expect(resolverFilialSsw(filiais, "XYZ", null)).toEqual({ filialId: null });
  });
  it("sigla de filial que tem outro CNPJ fica sem filial (conflito)", () => {
    expect(resolverFilialSsw(filiais, "MTZ", "33333333000101")).toEqual({ filialId: null, conflito: { filial: "Transvalen Londrina", cnpjCadastrado: "11111111000101" } });
  });
  it("nome da escolha do filtro", () => {
    const g = [{ id: "g1", nome: "Transvalen", filiais: [{ id: "a", nome: "Transvalen Londrina" }] }];
    expect(nomeUnidade(g, `${PREFIXO_EMPRESA}g1`)).toBe("Transvalen (todas as filiais)");
    expect(nomeUnidade(g, "a")).toBe("Transvalen Londrina");
    expect(nomeUnidade(g, "zzz")).toBeNull();
  });
});

describe("Relatório de despesas do SSW (ssw0099)", () => {
  const base = { evento: "5103 FRETE COLETA/ENTREGA", historico: "COLETA FICTICIA", nf: "4410", uni: "GRU" };
  const parcelas: ParcelaFicticia[] = [
    { ...base, num: "90001", parcela: 1, doc: "11444777000161", nome: "OFICINA DIESEL FICTICIA", valor: 1234.56, venc: "10/01/27", sit: "PEND" },
    { ...base, num: "90002", parcela: 1, doc: "52998224725", nome: "JOSE FICTICIO", valor: 300, venc: "05/12/26", sit: "LIQU",
      pag: { banco: "756", agencia: "4321", conta: "98765", forma: "DINHEIRO", bomPara: "06/12/26", extrato: "06/12/26" } },
    { ...base, num: "90003", parcela: 2, doc: "11111111111", nome: "DIVERSOS", valor: 50, venc: "20/12/26", sit: "CANC" },
    { ...base, num: "90004", parcela: 1, doc: "11222333000181", nome: "FORNECEDOR TESTE", valor: 2000, venc: "01/12/26", sit: "LIQU",
      pag: { banco: "77", agencia: "1", conta: "******", forma: "TRANSF", fav: "11222333000181 FORNECEDOR", bomPara: "02/12/26", extrato: "01/12/26" } },
  ];
  const texto = () => relatorioDespesas(parcelas, { porPagina: 1 }).toString("latin1");

  it("lê parcela, vencimento, situação e a linha de pagamento, mesmo depois da quebra de página", () => {
    expect(ehRelatorioDespesas(texto())).toBe(true);
    const r = lerRelatorioDespesas(texto());
    expect(r.parcelas).toHaveLength(4);
    expect(r.parcelas[0]).toMatchObject({ sigla: "GRU", numero: "90001", parcela: 1, documento: "11444777000161", documentoValido: true, valorFinal: 1234.56, situacao: "PEND", eventoCodigo: "5103", pagamento: null });
    expect(r.parcelas[0].vencimento.toISOString().slice(0, 10)).toBe("2027-01-10");
    expect(r.parcelas[1]).toMatchObject({ documento: "52998224725", documentoValido: true }); // CPF completado com zeros pelo SSW
    expect(r.parcelas[1].pagamento).toMatchObject({ banco: "756", agencia: "4321", conta: "98765", forma: "DINHEIRO", valor: 300, conciliado: true });
    expect(r.parcelas[3].pagamento).toMatchObject({ banco: "77", agencia: "1", forma: "TRANSF", favorecido: "11222333000181 FORNECEDOR" });
    expect(r.parcelas[3].pagamento!.dataExtrato!.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(r.parcelas[2]).toMatchObject({ parcela: 2, situacao: "CANC", documentoValido: false });
    expect(r.totais).toMatchObject({ pendente: 1234.56, liquidado: 2300, despesas: 3584.56 });
  });

  it("recusa o arquivo se a soma não bater com o resumo do SSW ou se faltar o resumo", () => {
    expect(() => lerRelatorioDespesas(relatorioDespesas(parcelas, { ajustarTotal: 0.5 }).toString("latin1"))).toThrow(/não confere/);
    const cortado = texto().split("R E S U M O")[0];
    expect(() => lerRelatorioDespesas(cortado)).toThrow(/resumo final/);
    expect(() => lerRelatorioDespesas(relatorioDespesas(parcelas, { semTotalDespesas: true }).toString("latin1"))).toThrow(/TOTAL DESPESAS/);
  });

  it("documento do SSW: CNPJ, CPF com zeros à esquerda e genérico", () => {
    expect(documentoDoSsw("00052998224725")).toEqual({ documento: "52998224725", valido: true });
    expect(documentoDoSsw("11444777000161")).toEqual({ documento: "11444777000161", valido: true });
    expect(documentoDoSsw("00011111111111").valido).toBe(false);
  });
});
