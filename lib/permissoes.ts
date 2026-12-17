import type { Perfil } from "@/generated/prisma/enums";

export type Acao =
  | "conta.ver" | "conta.criar" | "conta.editar" | "conta.cancelar" | "conta.contestar"
  | "conta.aprovar" | "pagamento.programar" | "pagamento.confirmar" | "pagamento.conferir"
  | "excecao.autorizar" | "importar.ssw" | "bancos.conciliar" | "relatorio.ver"
  | "cadastro.editar" | "config.editar" | "usuario.gerenciar" | "auditoria.ver" | "alerta.resolver";

const MATRIZ: Record<Perfil, Acao[]> = {
  ADMIN: ["conta.ver", "conta.criar", "conta.editar", "conta.cancelar", "conta.contestar", "conta.aprovar", "pagamento.programar", "pagamento.confirmar", "pagamento.conferir", "excecao.autorizar", "importar.ssw", "bancos.conciliar", "relatorio.ver", "cadastro.editar", "config.editar", "usuario.gerenciar", "auditoria.ver", "alerta.resolver"],
  DIRETORIA: ["conta.ver", "conta.aprovar", "conta.contestar", "pagamento.conferir", "excecao.autorizar", "relatorio.ver", "auditoria.ver", "alerta.resolver"],
  GESTOR: ["conta.ver", "conta.criar", "conta.editar", "conta.cancelar", "conta.contestar", "conta.aprovar", "pagamento.programar", "pagamento.confirmar", "pagamento.conferir", "excecao.autorizar", "importar.ssw", "bancos.conciliar", "relatorio.ver", "cadastro.editar", "config.editar", "alerta.resolver"],
  ANALISTA: ["conta.ver", "conta.criar", "conta.editar", "conta.contestar", "conta.aprovar", "pagamento.programar", "pagamento.confirmar", "pagamento.conferir", "importar.ssw", "bancos.conciliar", "relatorio.ver", "alerta.resolver"],
  ASSISTENTE: ["conta.ver", "conta.criar", "conta.editar", "pagamento.programar", "importar.ssw"],
  CONSULTA: ["conta.ver", "relatorio.ver"],
  AUDITOR: ["conta.ver", "relatorio.ver", "auditoria.ver"],
};

/** Hierarquia usada nas alçadas de aprovação. */
export const NIVEL_PERFIL: Record<Perfil, number> = {
  ADMIN: 5, DIRETORIA: 4, GESTOR: 3, ANALISTA: 2, ASSISTENTE: 1, CONSULTA: 0, AUDITOR: 0,
};

export const NOME_PERFIL: Record<Perfil, string> = {
  ADMIN: "Administrador", DIRETORIA: "Diretoria", GESTOR: "Gestor financeiro", ANALISTA: "Analista financeiro",
  ASSISTENTE: "Assistente financeiro", CONSULTA: "Usuário de consulta", AUDITOR: "Auditor",
};

export type PapelSimples = { perfil: Perfil; filialId: string | null };

export function pode(papeis: PapelSimples[], acao: Acao, filialId?: string | null): boolean {
  return papeis.some((p) => MATRIZ[p.perfil].includes(acao) && (p.filialId === null || !filialId || p.filialId === filialId));
}

/** Filiais visíveis: null = todas. */
export function filiaisPermitidas(papeis: PapelSimples[]): string[] | null {
  if (papeis.some((p) => p.filialId === null)) return null;
  return [...new Set(papeis.map((p) => p.filialId!))];
}

export function maiorNivel(papeis: PapelSimples[], filialId?: string | null): number {
  return Math.max(0, ...papeis.filter((p) => p.filialId === null || !filialId || p.filialId === filialId).map((p) => NIVEL_PERFIL[p.perfil]));
}

export class AcessoNegado extends Error {
  constructor(msg = "Você não tem permissão para esta ação.") { super(msg); this.name = "AcessoNegado"; }
}
export class RegraNegocio extends Error {
  constructor(msg: string) { super(msg); this.name = "RegraNegocio"; }
}
