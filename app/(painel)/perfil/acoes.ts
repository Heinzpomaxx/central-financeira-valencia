"use server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { exigirUsuario } from "@/lib/auth/sessao";
import { auditar } from "@/lib/auditoria";
import { conferirSenha, hashSenha, senhaForte } from "@/lib/auth/senha";

const volta = (t: "ok" | "erro", m: string): never => redirect(`/perfil?${t}=${encodeURIComponent(m)}`);

export async function trocarSenha(fd: FormData) {
  const u = await exigirUsuario();
  const atual = String(fd.get("atual") ?? ""), nova = String(fd.get("nova") ?? ""), conf = String(fd.get("confirmacao") ?? "");
  if (!(await conferirSenha(u.usuario.senhaHash, atual))) volta("erro", "Senha atual incorreta.");
  if (nova !== conf) volta("erro", "A confirmação não confere.");
  if (nova === atual) volta("erro", "A nova senha precisa ser diferente da atual.");
  const fraca = senhaForte(nova); if (fraca) volta("erro", fraca);
  await db.usuario.update({ where: { id: u.usuario.id }, data: { senhaHash: await hashSenha(nova) } });
  await db.sessao.updateMany({ where: { usuarioId: u.usuario.id, revogadaEm: null, id: { not: u.sessao.id } }, data: { revogadaEm: new Date() } });
  await auditar(db, u.ator, "SENHA_ALTERADA", "Usuario", u.usuario.id, null, { outrasSessoesEncerradas: true });
  volta("ok", "Senha alterada. As outras sessões abertas foram encerradas.");
}

export async function encerrarSessaoRemota(fd: FormData) {
  const u = await exigirUsuario();
  const id = String(fd.get("id"));
  await db.sessao.updateMany({ where: { id, usuarioId: u.usuario.id, revogadaEm: null }, data: { revogadaEm: new Date() } });
  await auditar(db, u.ator, "SESSAO_ENCERRADA", "Usuario", u.usuario.id, null, { sessao: id.slice(0, 8) });
  volta("ok", "Sessão encerrada.");
}
