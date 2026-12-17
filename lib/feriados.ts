import { dia, iso, somarDias, diaDaSemana } from "./datas";
import type { DbLike } from "./db";

export type FeriadoInfo = {
  data: Date;
  nome: string;
  abrangencia: "NACIONAL" | "ESTADUAL" | "MUNICIPAL" | "BANCARIO";
  uf?: string | null;
  municipio?: string | null;
};

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function pascoa(ano: number): Date {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), diaMes = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, diaMes));
}

/**
 * Feriados nacionais (Leis 662/1949, 6.802/1980 e 14.759/2023) e dias sem expediente bancário
 * derivados da Páscoa (Carnaval, Sexta-feira Santa, Corpus Christi).
 */
export function feriadosNacionais(ano: number): FeriadoInfo[] {
  const fixo = (md: string, nome: string): FeriadoInfo => ({ data: dia(`${ano}-${md}`), nome, abrangencia: "NACIONAL" });
  const p = pascoa(ano);
  return [
    fixo("01-01", "Confraternização Universal"),
    fixo("04-21", "Tiradentes"),
    fixo("05-01", "Dia do Trabalho"),
    fixo("09-07", "Independência do Brasil"),
    fixo("10-12", "Nossa Senhora Aparecida"),
    fixo("11-02", "Finados"),
    fixo("11-15", "Proclamação da República"),
    fixo("11-20", "Dia Nacional de Zumbi e da Consciência Negra"),
    fixo("12-25", "Natal"),
    { data: somarDias(p, -48), nome: "Carnaval (segunda-feira)", abrangencia: "BANCARIO" },
    { data: somarDias(p, -47), nome: "Carnaval (terça-feira)", abrangencia: "BANCARIO" },
    { data: somarDias(p, -2), nome: "Sexta-feira Santa", abrangencia: "NACIONAL" },
    { data: somarDias(p, 60), nome: "Corpus Christi", abrangencia: "BANCARIO" },
  ];
}

/**
 * Feriados estaduais e municipais conferidos para as cidades das filiais (pesquisa de 17/12/2026).
 * Fontes: TJPR Decreto Judiciário 621/2025 (feriados municipais das comarcas do PR em 2026),
 * TJSP/CSM relação de feriados municipais 2026 e Lei estadual SP 9.497/1997.
 * - Paraná: 19/12 (Emancipação) NÃO é feriado para empresas privadas nem bancos; só ponto facultativo estadual.
 * - Maringá: a Lei municipal 12.155/2026, que passava o feriado de 10/05 para segunda-feira, está suspensa pelo TJPR.
 * - Londrina: o padroeiro (Sagrado Coração de Jesus) é data móvel: 68 dias após a Páscoa (sexta-feira).
 * Cidade nova: cadastre os feriados dela em Cadastros › Feriados (ficam "a conferir" até alguém confirmar).
 */
export function feriadosLocais(ano: number): FeriadoInfo[] {
  const p = pascoa(ano);
  const est = (md: string, nome: string, uf: string): FeriadoInfo => ({ data: dia(`${ano}-${md}`), nome, abrangencia: "ESTADUAL", uf, municipio: null });
  const mun = (md: string, nome: string, uf: string, municipio: string): FeriadoInfo => ({ data: dia(`${ano}-${md}`), nome, abrangencia: "MUNICIPAL", uf, municipio });
  return [
    est("07-09", "Revolução Constitucionalista de 1932", "SP"),
    mun("12-08", "Aniversário de Guarulhos e Imaculada Conceição", "SP", "Guarulhos"),
    { data: somarDias(p, 68), nome: "Sagrado Coração de Jesus (padroeiro de Londrina)", abrangencia: "MUNICIPAL", uf: "PR", municipio: "Londrina" },
    mun("12-10", "Aniversário de Londrina", "PR", "Londrina"),
    mun("05-10", "Aniversário de Maringá", "PR", "Maringá"),
    mun("08-15", "Nossa Senhora da Glória (padroeira de Maringá)", "PR", "Maringá"),
  ];
}

export type Local = { uf: string; municipio: string };

export function ehDiaUtil(d: Date, local: Local, feriados: FeriadoInfo[]): boolean {
  const ds = diaDaSemana(d);
  if (ds === 0 || ds === 6) return false;
  const chave = iso(d);
  return !feriados.some((f) => {
    if (iso(f.data) !== chave) return false;
    if (f.abrangencia === "NACIONAL" || f.abrangencia === "BANCARIO") return true;
    if (f.abrangencia === "ESTADUAL") return f.uf === local.uf;
    return f.uf === local.uf && normalizar(f.municipio) === normalizar(local.municipio);
  });
}

export function feriadoDoDia(d: Date, local: Local, feriados: FeriadoInfo[]): FeriadoInfo | undefined {
  const chave = iso(d);
  return feriados.find((f) => iso(f.data) === chave && (
    f.abrangencia === "NACIONAL" || f.abrangencia === "BANCARIO" ||
    (f.abrangencia === "ESTADUAL" && f.uf === local.uf) ||
    (f.abrangencia === "MUNICIPAL" && f.uf === local.uf && normalizar(f.municipio) === normalizar(local.municipio))
  ));
}

export function normalizar(s?: string | null) {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

export function proximoDiaUtil(d: Date, local: Local, feriados: FeriadoInfo[], sentido: 1 | -1): Date {
  let x = d;
  for (let i = 0; i < 15 && !ehDiaUtil(x, local, feriados); i++) x = somarDias(x, sentido);
  return x;
}

export function vencimentoEfetivo(
  venc: Date, regra: "ANTECIPAR" | "POSTERGAR" | "MANTER", local: Local, feriados: FeriadoInfo[],
): Date {
  if (regra === "MANTER" || ehDiaUtil(venc, local, feriados)) return venc;
  return proximoDiaUtil(venc, local, feriados, regra === "ANTECIPAR" ? -1 : 1);
}

export async function carregarFeriados(db: DbLike, de: Date, ate: Date): Promise<FeriadoInfo[]> {
  const lista = await db.feriado.findMany({ where: { data: { gte: somarDias(de, -20), lte: somarDias(ate, 20) } } });
  return lista.map((f) => ({ data: f.data, nome: f.nome, abrangencia: f.abrangencia, uf: f.uf, municipio: f.municipio }));
}
