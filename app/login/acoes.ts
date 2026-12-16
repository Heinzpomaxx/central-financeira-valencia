"use server";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { db } from "@/lib/db";
import { auditar } from "@/lib/auditoria";
import { abrirAlerta } from "@/lib/dominio/alertas";
import { conferirSenha, conferirTotp, novoSegredoTotp, uriTotp } from "@/lib/auth/senha";
import { criarSessao, encerrarSessao, infoRequisicao, lerSessao } from "@/lib/auth/sessao";
import { decifrar } from "@/lib/cripto";

const MAX_FALHAS = 5;
const BLOQUEIO_MIN = 15;

export async function entrar(_: unknown, fd: FormData): Promise<{ erro?: string }> {
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  const senha = String(fd.get("senha") ?? "");
  const { ip } = await infoRequisicao();
  const u = await db.usuario.findUnique({ where: { email }, include: { papeis: true, empresa: { include: { config: true } } } });
  const generico = "E-mail ou senha inválidos.";
  if (!u || !u.ativo) {
    await auditar(db, { nome: email, ip }, "LOGIN_FALHOU", "Seguranca", null, null, { email, motivo: "usuário inexistente ou inativo" });
    return { erro: generico };
  }
  if (u.bloqueadoAte && u.bloqueadoAte > new Date()) {
    return { erro: `Acesso bloqueado temporariamente por excesso de tentativas. Tente após ${u.bloqueadoAte.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}.` };
  }
  if (!(await conferirSenha(u.senhaHash, senha))) {
    const falhas = u.tentativasFalhas + 1;
    const bloquear = falhas >= MAX_FALHAS;
    await db.usuario.update({ where: { id: u.id }, data: { tentativasFalhas: bloquear ? 0 : falhas, bloqueadoAte: bloquear ? new Date(Date.now() + BLOQUEIO_MIN * 60_000) : null } });
    await auditar(db, { id: u.id, nome: u.nome, empresaId: u.empresaId, ip }, "LOGIN_FALHOU", "Seguranca", u.id, null, { tentativas: falhas });
    if (bloquear) {
      await abrirAlerta(db, { empresaId: u.empresaId, tipo: "ACESSO_NEGADO", gravidade: "CRITICA", chave: `bloqueio:${u.id}:${Date.now()}`,
        titulo: `Conta de ${u.nome} bloqueada por ${MAX_FALHAS} senhas erradas`, detalhe: `Último IP: ${ip ?? "desconhecido"}. Bloqueio de ${BLOQUEIO_MIN} minutos.` });
      return { erro: `Muitas tentativas. Acesso bloqueado por ${BLOQUEIO_MIN} minutos.` };
    }
    return { erro: generico };
  }
  await db.usuario.update({ where: { id: u.id }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
  const exige2fa = u.papeis.some((p) => u.empresa.config?.exigir2faPerfis.includes(p.perfil));
  await criarSessao(u.id, false);
  await auditar(db, { id: u.id, nome: u.nome, empresaId: u.empresaId, ip }, "LOGIN_SENHA_OK", "Seguranca", u.id);
  if (exige2fa) redirect(u.totpAtivo ? "/login/2fa" : "/login/configurar-2fa");
  if (u.totpAtivo) redirect("/login/2fa");
  redirect("/");
}

export async function validar2fa(_: unknown, fd: FormData): Promise<{ erro?: string }> {
  const s = await lerSessao();
  if (!s) redirect("/login");
  const codigo = String(fd.get("codigo") ?? "");
  if (!s.usuario.totpSecret || !(await conferirTotp(s.usuario.totpSecret, codigo))) {
    await auditar(db, { id: s.usuario.id, nome: s.usuario.nome, empresaId: s.usuario.empresaId }, "2FA_FALHOU", "Seguranca", s.usuario.id);
    return { erro: "Código inválido. Confira o horário do celular e tente de novo." };
  }
  await db.sessao.update({ where: { id: s.sessao.id }, data: { segundoFator: true } });
  await auditar(db, { id: s.usuario.id, nome: s.usuario.nome, empresaId: s.usuario.empresaId }, "LOGIN_COMPLETO", "Seguranca", s.usuario.id);
  redirect("/");
}

export async function prepararTotp() {
  const s = await lerSessao();
  if (!s) redirect("/login");
  let segredo = s.usuario.totpSecret && !s.usuario.totpAtivo ? decifrar(s.usuario.totpSecret) : null;
  if (!segredo) {
    const n = novoSegredoTotp();
    await db.usuario.update({ where: { id: s.usuario.id }, data: { totpSecret: n.cifrado, totpAtivo: false } });
    segredo = n.secret;
  }
  const uri = uriTotp(segredo, s.usuario.email);
  return { qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }), segredo };
}

export async function ativarTotp(_: unknown, fd: FormData): Promise<{ erro?: string }> {
  const s = await lerSessao();
  if (!s) redirect("/login");
  const u = await db.usuario.findUniqueOrThrow({ where: { id: s.usuario.id } });
  if (!u.totpSecret || !(await conferirTotp(u.totpSecret, String(fd.get("codigo") ?? "")))) return { erro: "Código inválido. Tente o código atual do aplicativo." };
  await db.usuario.update({ where: { id: u.id }, data: { totpAtivo: true } });
  await db.sessao.update({ where: { id: s.sessao.id }, data: { segundoFator: true } });
  await auditar(db, { id: u.id, nome: u.nome, empresaId: u.empresaId }, "2FA_ATIVADO", "Seguranca", u.id);
  redirect("/");
}

export async function sair() {
  const s = await lerSessao();
  if (s) await auditar(db, { id: s.usuario.id, nome: s.usuario.nome, empresaId: s.usuario.empresaId }, "LOGOUT", "Seguranca", s.usuario.id);
  await encerrarSessao();
  redirect("/login");
}
