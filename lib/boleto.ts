/**
 * Leitura da linha digitável de boleto bancário (47 dígitos).
 * Fator de vencimento: dias desde 07/10/1997; ao chegar a 9999 o fator recomeçou em 1000 em 22/02/2025 (regra FEBRABAN).
 * Boletos de concessionárias/tributos (48 dígitos, começam com 8) não trazem vencimento padronizado: só o valor.
 */
export type LeituraBoleto = { tipo: "BANCARIO" | "ARRECADACAO"; valor: number | null; vencimento: string | null; banco?: string };

function somaDias(base: string, n: number) {
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function lerLinhaDigitavel(linha: string): LeituraBoleto | null {
  const d = linha.replace(/\D/g, "");
  if (d.length === 47) {
    const fator = Number(d.slice(33, 37));
    const valor = Number(d.slice(37, 47)) / 100;
    let venc: string | null = null;
    if (fator >= 1000) {
      const novo = somaDias("2025-02-22", fator - 1000);
      const antigo = somaDias("1997-10-07", fator);
      venc = antigo >= "2025-02-22" || antigo < "2000-01-01" ? novo : novo > "2030-01-01" ? antigo : novo;
    }
    return { tipo: "BANCARIO", valor: valor || null, vencimento: venc, banco: d.slice(0, 3) };
  }
  if (d.length === 48 && d[0] === "8") {
    // remove os dígitos verificadores de cada bloco de 12
    const semDv = [0, 12, 24, 36].map((i) => d.slice(i, i + 11)).join("");
    const efetivo = ["6", "7"].includes(semDv[2]);
    const valor = efetivo ? Number(semDv.slice(4, 15)) / 100 : null;
    return { tipo: "ARRECADACAO", valor, vencimento: null };
  }
  return null;
}
