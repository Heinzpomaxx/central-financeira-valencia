/** Regras puras (sem banco): feriados, boleto, CNAB/OFX, permissões, planilha do SSW, documentos e auditoria. */
import { describe, it, expect } from "vitest";
import { pascoa, feriadosNacionais, vencimentoEfetivo, ehDiaUtil, type FeriadoInfo } from "@/lib/feriados";
import { lerLinhaDigitavel } from "@/lib/boleto";
import { lerCnab240, lerOfx, gerarRetornoCnab240, gerarOfx } from "@/lib/integracoes/bancos";
import { pode, filiaisPermitidas } from "@/lib/permissoes";
import { mapearCabecalho, interpretarLinhas, lerValor, lerData } from "@/lib/integracoes/ssw";
import { cnpjValido, cpfValido } from "@/lib/documentos";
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
