import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "../db";
import { sha256 } from "../cripto";
import { auditar, type Ator } from "../auditoria";
import { abrirAlerta } from "../dominio/alertas";
import { pode, type Acao, AcessoNegado, filiaisPermitidas, type PapelSimples } from "../permissoes";
import { hojeSP, iso } from "../datas";

export const COOKIE = "cfv_sessao";
const OCIOSIDADE_MS = 60 * 60_000; // 1 h sem uso encerra a sessão
const DURACAO_MAX_MS = 12 * 60 * 60_000; // 12 h no máximo

export async function infoRequisicao() {
  const h = await headers();
  return { ip: h.get("x-forwarded-for")?.split(",")[0].trim() ?? h.get("x-real-ip") ?? null, userAgent: h.get("user-agent") };
}

export async function criarSessao(usuarioId: string, segundoFator: boolean) {
  const token = randomBytes(32).toString("base64url");
  const { ip, userAgent } = await infoRequisicao();
  await db.sessao.create({ data: { id: sha256(token), usuarioId, expiraEm: new Date(Date.now() + DURACAO_MAX_MS), ip, userAgent, segundoFator } });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && !process.env.APP_URL?.startsWith("http://"), path: "/", maxAge: DURACAO_MAX_MS / 1000,
  });
}

export async function encerrarSessao() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.sessao.updateMany({ where: { id: sha256(token) }, data: { revogadaEm: new Date() } });
  jar.delete(COOKIE);
}

export type UsuarioLogado = Awaited<ReturnType<typeof lerSessao>> & {};

/** Lê a sessão do cookie, valida expiração e ociosidade. Não redireciona. */
export const lerSessao = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const s = await db.sessao.findUnique({
    where: { id: sha256(token) },
    include: { usuario: { include: { papeis: true, empresa: { include: { config: true } } } } },
  });
  const agora = Date.now();
  if (!s || s.revogadaEm || s.expiraEm.getTime() < agora || agora - s.ultimoUso.getTime() > OCIOSIDADE_MS || !s.usuario.ativo) return null;
  if (agora - s.ultimoUso.getTime() > 60_000) await db.sessao.update({ where: { id: s.id }, data: { ultimoUso: new Date() } });
  const papeis: PapelSimples[] = s.usuario.papeis.map((p) => ({ perfil: p.perfil, filialId: p.filialId }));
  const exige2fa = s.usuario.papeis.some((p) => s.usuario.empresa.config?.exigir2faPerfis.includes(p.perfil));
  return { sessao: s, usuario: s.usuario, papeis, exige2fa, filiais: filiaisPermitidas(papeis) };
});

/** Para páginas e ações: exige login completo (com 2FA quando o perfil exige). */
export async function exigirUsuario() {
  const s = await lerSessao();
  if (!s) redirect("/login");
  if (s.exige2fa && !s.usuario.totpAtivo) redirect("/login/configurar-2fa");
  if (s.exige2fa && !s.sessao.segundoFator) redirect("/login/2fa");
  const { ip } = await infoRequisicao();
  const ator: Ator & { id: string } = { id: s.usuario.id, nome: s.usuario.nome, empresaId: s.usuario.empresaId, ip };
  return { ...s, ator, empresaId: s.usuario.empresaId };
}

/** Exige permissão; tentativa negada é auditada e vira alerta. */
export async function exigirPermissao(acao: Acao, filialId?: string | null) {
  const u = await exigirUsuario();
  if (!pode(u.papeis, acao, filialId)) {
    await registrarAcessoNegado(u.ator, acao, filialId ?? null);
    throw new AcessoNegado();
  }
  return u;
}

export async function registrarAcessoNegado(ator: Ator, acao: string, alvo: string | null) {
  await auditar(db, ator, "ACESSO_NEGADO", "Seguranca", alvo, null, { acao });
  if (ator.empresaId) {
    await abrirAlerta(db, {
      empresaId: ator.empresaId, tipo: "ACESSO_NEGADO", gravidade: "ATENCAO", chave: `negado:${ator.id}:${acao}:${iso(hojeSP())}`,
      titulo: `Tentativa de acesso não autorizado por ${ator.nome}`,
      detalhe: `Ação "${acao}"${alvo ? ` em ${alvo}` : ""} negada. IP ${ator.ip ?? "desconhecido"}.`,
    });
  }
}

/** Filtro Prisma de filiais visíveis para o usuário. */
export function filtroFilial(filiais: string[] | null) {
  return filiais === null ? {} : { filialId: { in: filiais } };
}

/** Para páginas: sem permissão, registra a tentativa e volta para o início com aviso (em vez de erro 500). */
export async function exigirPagina(acao: Acao) {
  const u = await exigirUsuario();
  if (!pode(u.papeis, acao)) {
    await registrarAcessoNegado(u.ator, acao, null);
    redirect(`/?erro=${encodeURIComponent("Seu perfil não tem acesso a essa tela. A tentativa foi registrada.")}`);
  }
  return u;
}
