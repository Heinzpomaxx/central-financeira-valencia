"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { exigirPermissao } from "@/lib/auth/sessao";
import { resolverAlerta } from "@/lib/dominio/alertas";
import { auditar } from "@/lib/auditoria";

export async function resolver(fd: FormData) {
  const u = await exigirPermissao("alerta.resolver");
  const id = String(fd.get("id"));
  const just = String(fd.get("resolucao") ?? "").trim();
  if (just.length < 5) redirect(`/alertas?erro=${encodeURIComponent("Descreva como o alerta foi tratado.")}`);
  const a = await db.alerta.findUniqueOrThrow({ where: { id } });
  if (a.empresaId !== u.empresaId) redirect("/alertas");
  await resolverAlerta(db, id, u.usuario.nome, just);
  await auditar(db, u.ator, "ALERTA_RESOLVIDO", "Alerta", id, { titulo: a.titulo }, { resolucao: just });
  revalidatePath("/", "layout");
  redirect(`/alertas?ok=${encodeURIComponent("Alerta marcado como tratado.")}`);
}
