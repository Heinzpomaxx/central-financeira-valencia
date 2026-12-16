"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { exigirUsuario } from "@/lib/auth/sessao";

/** Ciência registra que a pessoa viu o aviso. NÃO resolve a conta nem para os lembretes de prazo. */
export async function darCiencia(fd: FormData) {
  const u = await exigirUsuario();
  const id = String(fd.get("id") ?? "");
  const agora = new Date();
  await db.notificacao.updateMany({ where: id ? { id, usuarioId: u.usuario.id } : { usuarioId: u.usuario.id, lidaEm: null, canal: "SISTEMA" }, data: { lidaEm: agora, cienciaEm: agora } });
  revalidatePath("/", "layout");
}
