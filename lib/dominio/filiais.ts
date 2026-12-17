/**
 * Empresas do grupo e filiais.
 *
 * `Empresa` é o ambiente da central. Dentro dele há várias empresas do grupo (pessoas jurídicas, ex.: Transvalen,
 * Transdelta, CNL Transportes) e cada filial é um estabelecimento de uma delas, com CNPJ próprio. No SSW cada
 * estabelecimento pode ter mais de uma sigla de unidade (ex.: matriz, filial e frota no mesmo CNPJ).
 */
import type { Prisma } from "@/generated/prisma/client";
import type { DbLike } from "../db";
import { db as dbPadrao } from "../db";

/**
 * Estrutura do grupo Valência conforme o cadastro de unidades do SSW (dez/2026). Os CNPJs NÃO ficam no código:
 * cadastre em Cadastros › Filiais (a tela sugere o CNPJ que o relatório 677 informa para as siglas da filial).
 * - Transvalen: MTZ (matriz), LDA (filial) e FRT (frota) são o mesmo estabelecimento em Londrina; MGA Maringá; GRU Guarulhos.
 * - Transdelta: MTB (matriz), LDB e FRB (frota) em Londrina; MGB Maringá; SAO Guarulhos.
 * - CNL Transportes: CNL Guarulhos; CLO Londrina.
 * Ficam de fora de propósito: FEC (unidade fechada) e as unidades de terceiros/parceiros (VIP, JOR, CPX, CWB, NPI, RAF, RJO, EPN).
 */
export const GRUPO_PADRAO: { nome: string; filiais: { nome: string; uf: string; municipio: string; siglasSsw: string[] }[] }[] = [
  { nome: "Transvalen", filiais: [
    { nome: "Transvalen Londrina", uf: "PR", municipio: "Londrina", siglasSsw: ["MTZ", "LDA", "FRT"] },
    { nome: "Transvalen Maringá", uf: "PR", municipio: "Maringá", siglasSsw: ["MGA"] },
    { nome: "Transvalen Guarulhos", uf: "SP", municipio: "Guarulhos", siglasSsw: ["GRU"] },
  ] },
  { nome: "Transdelta", filiais: [
    { nome: "Transdelta Londrina", uf: "PR", municipio: "Londrina", siglasSsw: ["MTB", "LDB", "FRB"] },
    { nome: "Transdelta Maringá", uf: "PR", municipio: "Maringá", siglasSsw: ["MGB"] },
    { nome: "Transdelta Guarulhos", uf: "SP", municipio: "Guarulhos", siglasSsw: ["SAO"] },
  ] },
  { nome: "CNL Transportes", filiais: [
    { nome: "CNL Guarulhos", uf: "SP", municipio: "Guarulhos", siglasSsw: ["CNL"] },
    { nome: "CNL Londrina", uf: "PR", municipio: "Londrina", siglasSsw: ["CLO"] },
  ] },
];

/** Valor dos filtros de filial que significa "todas as filiais desta empresa do grupo". */
export const PREFIXO_EMPRESA = "emp:";

/**
 * Filtro de contas pela escolha do seletor de unidade: uma filial (id) ou uma empresa do grupo ("emp:<id>").
 * Sempre combinado com as filiais que a pessoa pode ver (AND), para que a URL não amplie o acesso.
 */
export function whereUnidade(filiais: string[] | null, escolha?: string | null): Prisma.ContaWhereInput {
  const and: Prisma.ContaWhereInput[] = [filiais === null ? {} : { filialId: { in: filiais } }];
  if (escolha?.startsWith(PREFIXO_EMPRESA)) and.push({ filial: { empresaGrupoId: escolha.slice(PREFIXO_EMPRESA.length) } });
  else if (escolha) and.push({ filialId: escolha });
  return { AND: and };
}

export type GrupoUnidades = { id: string; nome: string; filiais: { id: string; nome: string }[] };

/** Empresas do grupo com as filiais que a pessoa pode ver, para os seletores (agrupados por empresa). */
export async function opcoesUnidades(empresaId: string, filiais: string[] | null, db: DbLike = dbPadrao): Promise<GrupoUnidades[]> {
  const grupos = await db.empresaGrupo.findMany({
    where: { empresaId },
    orderBy: { criadoEm: "asc" },
    include: { filiais: { where: filiais ? { id: { in: filiais } } : {}, orderBy: { nome: "asc" }, select: { id: true, nome: true } } },
  });
  return grupos.filter((g) => g.filiais.length).map((g) => ({ id: g.id, nome: g.nome, filiais: g.filiais }));
}

/** Nome legível da escolha do seletor ("Transvalen (todas as filiais)" ou o nome da filial). */
export function nomeUnidade(grupos: GrupoUnidades[], escolha?: string | null): string | null {
  if (!escolha) return null;
  if (escolha.startsWith(PREFIXO_EMPRESA)) {
    const g = grupos.find((x) => x.id === escolha.slice(PREFIXO_EMPRESA.length));
    return g ? `${g.nome} (todas as filiais)` : null;
  }
  for (const g of grupos) { const f = g.filiais.find((x) => x.id === escolha); if (f) return f.nome; }
  return null;
}

// ───────────────────────── Unidade do SSW → filial ─────────────────────────

export type FilialParaSsw = { id: string; nome: string; cnpj: string | null; siglasSsw: string[] };
export type FilialResolvida =
  | { filialId: string; por: "CNPJ" | "SIGLA"; conflito?: undefined }
  | { filialId: null; conflito: { filial: string; cnpjCadastrado: string } }
  | { filialId: null; conflito?: undefined };

/**
 * Descobre a filial de um lançamento do SSW.
 * 1. O CNPJ do estabelecimento (CNPJ_FILIAL) manda: se alguma filial tem esse CNPJ, é ela.
 * 2. Senão, a sigla da unidade (cadastrada em Cadastros › Filiais).
 *    Se a filial da sigla tem outro CNPJ cadastrado, não liga (conflito para alguém conferir).
 */
export function resolverFilialSsw(filiais: FilialParaSsw[], sigla: string, cnpjFilial?: string | null): FilialResolvida {
  const cnpj = (cnpjFilial ?? "").replace(/\D/g, "");
  if (cnpj) {
    const porCnpj = filiais.find((f) => f.cnpj === cnpj);
    if (porCnpj) return { filialId: porCnpj.id, por: "CNPJ" };
  }
  const s = sigla.trim().toUpperCase();
  const porSigla = filiais.find((f) => f.siglasSsw.some((x) => x.toUpperCase() === s));
  if (!porSigla) return { filialId: null };
  if (cnpj && porSigla.cnpj && porSigla.cnpj !== cnpj) return { filialId: null, conflito: { filial: porSigla.nome, cnpjCadastrado: porSigla.cnpj } };
  return { filialId: porSigla.id, por: "SIGLA" };
}

/**
 * Depois de mudar siglas ou CNPJ de filiais: liga de novo os lançamentos do SSW que ainda não viraram conta.
 * Lançamento já VINCULADO fica como está (a conta já tem filial).
 */
export async function reatribuirLancamentosSsw(db: DbLike, empresaId: string): Promise<number> {
  const filiais = await db.filial.findMany({ where: { empresaId }, select: { id: true, nome: true, cnpj: true, siglasSsw: true } });
  const combinacoes = await db.lancamentoSsw.groupBy({
    by: ["sigla", "cnpjFilial", "filialId"], where: { empresaId, situacao: { not: "VINCULADO" } },
  });
  let alterados = 0;
  for (const c of combinacoes) {
    const { filialId } = resolverFilialSsw(filiais, c.sigla, c.cnpjFilial);
    if (filialId === c.filialId) continue;
    const r = await db.lancamentoSsw.updateMany({
      where: { empresaId, situacao: { not: "VINCULADO" }, sigla: c.sigla, cnpjFilial: c.cnpjFilial, filialId: c.filialId },
      data: { filialId },
    });
    alterados += r.count;
  }
  return alterados;
}

/** CNPJ que o SSW informa para as siglas de uma filial que ainda não tem CNPJ cadastrado (sugestão; nunca grava sozinho). */
export async function cnpjSugeridoPeloSsw(db: DbLike, empresaId: string, siglas: string[]): Promise<string | null> {
  if (!siglas.length) return null;
  const achados = await db.lancamentoSsw.groupBy({ by: ["cnpjFilial"], where: { empresaId, sigla: { in: siglas.map((s) => s.toUpperCase()) }, cnpjFilial: { not: null } } });
  return achados.length === 1 ? achados[0].cnpjFilial : null;
}
