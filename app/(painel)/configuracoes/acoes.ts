"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { exigirPermissao } from "@/lib/auth/sessao";
import { auditar } from "@/lib/auditoria";
import { hashSenha, senhaForte } from "@/lib/auth/senha";
import { dia, hojeSP } from "@/lib/datas";
import { SITUACOES_ABERTAS } from "@/lib/dominio/contas";
import type { Perfil } from "@/generated/prisma/enums";

const t = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const volta = (aba: string, tipo: "ok" | "erro", m: string): never => redirect(`/configuracoes?aba=${aba}&${tipo}=${encodeURIComponent(m)}`);
const PERFIS: Perfil[] = ["ADMIN", "DIRETORIA", "GESTOR", "ANALISTA", "ASSISTENTE", "CONSULTA", "AUDITOR"];
const valor = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

// ── Usuários ──
export async function novoUsuario(fd: FormData) {
  const u = await exigirPermissao("usuario.gerenciar");
  const nome = t(fd, "nome"), email = t(fd, "email").toLowerCase(), senha = String(fd.get("senha") ?? "");
  const perfil = t(fd, "perfil") as Perfil, filialId = t(fd, "filialId") || null;
  if (!nome || !/^\S+@\S+\.\S+$/.test(email)) volta("usuarios", "erro", "Informe nome e e-mail válidos.");
  if (!PERFIS.includes(perfil)) volta("usuarios", "erro", "Perfil inválido.");
  const fraca = senhaForte(senha); if (fraca) volta("usuarios", "erro", fraca);
  if (await db.usuario.findUnique({ where: { email } })) volta("usuarios", "erro", "Já existe usuário com esse e-mail.");
  const novo = await db.usuario.create({ data: { empresaId: u.empresaId, nome, email, telefone: t(fd, "telefone") || null, senhaHash: await hashSenha(senha), papeis: { create: [{ perfil, filialId }] } } });
  await auditar(db, u.ator, "USUARIO_CRIADO", "Usuario", novo.id, null, { nome, email, perfil, filialId });
  volta("usuarios", "ok", `Usuário ${nome} criado. Passe a senha inicial por um canal seguro e peça para trocá-la no primeiro acesso.`);
}

export async function adicionarPapel(fd: FormData) {
  const u = await exigirPermissao("usuario.gerenciar");
  const usuarioId = t(fd, "usuarioId"), perfil = t(fd, "perfil") as Perfil, filialId = t(fd, "filialId") || null;
  await db.usuario.findFirstOrThrow({ where: { id: usuarioId, empresaId: u.empresaId } });
  if (!PERFIS.includes(perfil)) volta("usuarios", "erro", "Perfil inválido.");
  const p = await db.papelUsuario.create({ data: { usuarioId, perfil, filialId } });
  await auditar(db, u.ator, "PAPEL_ADICIONADO", "Usuario", usuarioId, null, { perfil, filialId, papelId: p.id });
  volta("usuarios", "ok", "Perfil adicionado. Vale a partir da próxima página aberta pela pessoa.");
}

export async function removerPapel(fd: FormData) {
  const u = await exigirPermissao("usuario.gerenciar");
  const p = await db.papelUsuario.findUniqueOrThrow({ where: { id: t(fd, "papelId") }, include: { usuario: { include: { papeis: true } } } });
  if (p.usuario.empresaId !== u.empresaId) volta("usuarios", "erro", "Não encontrado.");
  if (p.usuario.papeis.length <= 1) volta("usuarios", "erro", "A pessoa precisa ter pelo menos um perfil. Para tirar o acesso, desative o usuário.");
  if (p.usuarioId === u.usuario.id && p.perfil === "ADMIN") volta("usuarios", "erro", "Você não pode remover o seu próprio perfil de administrador.");
  await db.papelUsuario.delete({ where: { id: p.id } });
  await auditar(db, u.ator, "PAPEL_REMOVIDO", "Usuario", p.usuarioId, { perfil: p.perfil, filialId: p.filialId }, null);
  volta("usuarios", "ok", "Perfil removido.");
}

/** Desativar exige indicar quem herda as contas abertas e as filiais da pessoa: nada fica sem dono. */
export async function desativarUsuario(fd: FormData) {
  const u = await exigirPermissao("usuario.gerenciar");
  const id = t(fd, "usuarioId"), herdeiro = t(fd, "herdeiroId");
  if (id === u.usuario.id) volta("usuarios", "erro", "Você não pode desativar a si mesmo.");
  const alvo = await db.usuario.findFirstOrThrow({ where: { id, empresaId: u.empresaId } });
  const abertas = await db.conta.count({ where: { empresaId: u.empresaId, situacao: { in: SITUACOES_ABERTAS }, OR: [{ responsavelId: id }, { substitutoId: id }] } });
  const filiais = await db.filial.count({ where: { OR: [{ responsavelPadraoId: id }, { substitutoPadraoId: id }] } });
  if ((abertas || filiais) && (!herdeiro || herdeiro === id)) volta("usuarios", "erro", `${alvo.nome} é responsável por ${abertas} conta(s) em aberto e ${filiais} filial(is). Escolha quem assume.`);
  const r = await db.$transaction(async (tx) => {
    const a = await tx.conta.updateMany({ where: { empresaId: u.empresaId, situacao: { in: SITUACOES_ABERTAS }, responsavelId: id }, data: { responsavelId: herdeiro || null } });
    const b = await tx.conta.updateMany({ where: { empresaId: u.empresaId, situacao: { in: SITUACOES_ABERTAS }, substitutoId: id }, data: { substitutoId: herdeiro || null } });
    await tx.filial.updateMany({ where: { responsavelPadraoId: id }, data: { responsavelPadraoId: herdeiro || null } });
    await tx.filial.updateMany({ where: { substitutoPadraoId: id }, data: { substitutoPadraoId: herdeiro || null } });
    await tx.usuario.update({ where: { id }, data: { ativo: false } });
    await tx.sessao.updateMany({ where: { usuarioId: id, revogadaEm: null }, data: { revogadaEm: new Date() } });
    return a.count + b.count;
  });
  await auditar(db, u.ator, "USUARIO_DESATIVADO", "Usuario", id, { ativo: true }, { ativo: false, contasRedistribuidas: r, herdeiroId: herdeiro || null });
  revalidatePath("/", "layout");
  volta("usuarios", "ok", `${alvo.nome} desativado. ${r} vínculo(s) de conta passaram para o novo responsável e as sessões foram encerradas.`);
}

export async function reativarUsuario(fd: FormData) {
  const u = await exigirPermissao("usuario.gerenciar");
  const id = t(fd, "usuarioId");
  await db.usuario.update({ where: { id, empresaId: u.empresaId }, data: { ativo: true, tentativasFalhas: 0, bloqueadoAte: null } });
  await auditar(db, u.ator, "USUARIO_REATIVADO", "Usuario", id, { ativo: false }, { ativo: true });
  volta("usuarios", "ok", "Usuário reativado.");
}

export async function redefinirAcesso(fd: FormData) {
  const u = await exigirPermissao("usuario.gerenciar");
  const id = t(fd, "usuarioId"), senha = String(fd.get("senha") ?? "");
  const alvo = await db.usuario.findFirstOrThrow({ where: { id, empresaId: u.empresaId } });
  const data: Record<string, unknown> = { tentativasFalhas: 0, bloqueadoAte: null };
  if (fd.get("zerar2fa") === "on") Object.assign(data, { totpAtivo: false, totpSecret: null });
  if (senha) { const fraca = senhaForte(senha); if (fraca) volta("usuarios", "erro", fraca); data.senhaHash = await hashSenha(senha); }
  await db.usuario.update({ where: { id }, data });
  await db.sessao.updateMany({ where: { usuarioId: id, revogadaEm: null }, data: { revogadaEm: new Date() } });
  await auditar(db, u.ator, "ACESSO_REDEFINIDO", "Usuario", id, null, { novaSenha: Boolean(senha), zerou2fa: fd.get("zerar2fa") === "on", desbloqueado: true });
  volta("usuarios", "ok", `Acesso de ${alvo.nome} redefinido. As sessões abertas foram encerradas.`);
}

// ── Ausências ──
export async function novaAusencia(fd: FormData) {
  const u = await exigirPermissao("config.editar");
  const dados = { usuarioId: t(fd, "usuarioId"), substitutoId: t(fd, "substitutoId"), inicio: dia(t(fd, "inicio")), fim: dia(t(fd, "fim")), motivo: t(fd, "motivo") || "Férias" };
  if (!t(fd, "inicio") || !t(fd, "fim") || dados.fim < dados.inicio) volta("ausencias", "erro", "Período inválido.");
  if (dados.usuarioId === dados.substitutoId) volta("ausencias", "erro", "O substituto precisa ser outra pessoa.");
  const conflito = await db.ausencia.findFirst({ where: { usuarioId: dados.substitutoId, inicio: { lte: dados.fim }, fim: { gte: dados.inicio } } });
  if (conflito) volta("ausencias", "erro", "O substituto escolhido também estará ausente nesse período.");
  const a = await db.ausencia.create({ data: dados });
  await auditar(db, u.ator, "AUSENCIA_REGISTRADA", "Ausencia", a.id, null, dados);
  volta("ausencias", "ok", "Ausência registrada. Os avisos das contas dessa pessoa vão para o substituto no período.");
}

export async function removerAusencia(fd: FormData) {
  const u = await exigirPermissao("config.editar");
  const a = await db.ausencia.findUniqueOrThrow({ where: { id: t(fd, "id") } });
  if (a.fim < hojeSP()) volta("ausencias", "erro", "Ausências passadas ficam no histórico.");
  await db.ausencia.delete({ where: { id: a.id } });
  await auditar(db, u.ator, "AUSENCIA_REMOVIDA", "Ausencia", a.id, a, null);
  volta("ausencias", "ok", "Ausência removida.");
}

// ── Alçadas ──
export async function novaAlcada(fd: FormData) {
  const u = await exigirPermissao("config.editar");
  const dados = { empresaId: u.empresaId, nome: t(fd, "nome"), valorMinimo: valor(t(fd, "valorMinimo")), nivel: Number(t(fd, "nivel")), perfilMinimo: t(fd, "perfilMinimo") as Perfil, categoriaId: t(fd, "categoriaId") || null, filialId: t(fd, "filialId") || null };
  if (!dados.nome || !(dados.valorMinimo >= 0) || !(dados.nivel >= 1 && dados.nivel <= 5)) volta("alcadas", "erro", "Preencha nome, valor mínimo e nível (1 a 5).");
  const r = await db.regraAprovacao.create({ data: dados });
  await auditar(db, u.ator, "ALCADA_CRIADA", "RegraAprovacao", r.id, null, dados);
  volta("alcadas", "ok", "Alçada criada. Vale para contas lançadas a partir de agora.");
}

export async function alternarAlcada(fd: FormData) {
  const u = await exigirPermissao("config.editar");
  const r = await db.regraAprovacao.findFirstOrThrow({ where: { id: t(fd, "id"), empresaId: u.empresaId } });
  await db.regraAprovacao.update({ where: { id: r.id }, data: { ativa: !r.ativa } });
  await auditar(db, u.ator, r.ativa ? "ALCADA_DESATIVADA" : "ALCADA_ATIVADA", "RegraAprovacao", r.id, { ativa: r.ativa }, { ativa: !r.ativa });
  volta("alcadas", "ok", r.ativa ? "Alçada desativada." : "Alçada reativada.");
}

// ── Parâmetros ──
export async function salvarParametros(fd: FormData) {
  const u = await exigirPermissao("config.editar");
  const antes = await db.configuracao.findUniqueOrThrow({ where: { empresaId: u.empresaId } });
  const dias = t(fd, "diasLembrete").split(/[,;\s]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 120);
  const exigir = PERFIS.filter((p) => fd.get(`2fa_${p}`) === "on");
  if (!exigir.includes("ADMIN")) volta("parametros", "erro", "O 2FA não pode ser desligado para administradores.");
  const dados = {
    diasLembrete: [...new Set(dias)].sort((a, b) => b - a),
    escalarSupervisorDiasAtraso: Number(t(fd, "escalarSupervisorDiasAtraso")), escalarDiretoriaDiasAtraso: Number(t(fd, "escalarDiretoriaDiasAtraso")),
    limiteConferenciaDupla: valor(t(fd, "limiteConferenciaDupla")), limiteConcentracaoDia: valor(t(fd, "limiteConcentracaoDia")),
    horaLimiteImportacaoSsw: Number(t(fd, "horaLimiteImportacaoSsw")), diasSemDocumentoAlerta: Number(t(fd, "diasSemDocumentoAlerta")),
    diasSemConfirmacaoBanco: Number(t(fd, "diasSemConfirmacaoBanco")), fatorValorForaPadrao: valor(t(fd, "fatorValorForaPadrao")),
    exigir2faPerfis: exigir, baixaPorConciliacaoSsw: fd.get("baixaPorConciliacaoSsw") === "on",
  };
  if (!dados.diasLembrete.includes(0)) volta("parametros", "erro", "Os lembretes precisam incluir o dia do vencimento (0).");
  if (Object.values(dados).some((v) => typeof v === "number" && !(v >= 0))) volta("parametros", "erro", "Algum número ficou inválido.");
  if (dados.escalarDiretoriaDiasAtraso < dados.escalarSupervisorDiasAtraso) volta("parametros", "erro", "A diretoria deve ser avisada depois (ou junto) do supervisor.");
  await db.configuracao.update({ where: { empresaId: u.empresaId }, data: dados });
  await auditar(db, u.ator, "PARAMETROS_ALTERADOS", "Configuracao", antes.id, antes, dados);
  volta("parametros", "ok", "Parâmetros salvos.");
}
