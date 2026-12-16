"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { exigirPermissao } from "@/lib/auth/sessao";
import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { rotinaLembretes, rotinaDeteccoes, rotinaSsw, vigiarRotinas } from "@/lib/rotinas";

/** Executa as rotinas na hora (útil após manutenção do worker). Erros viram mensagem, nunca silêncio. */
export async function rodarAgora() {
  const u = await exigirPermissao("config.editar");
  const erros: string[] = [];
  for (const [nome, fn] of [["detecções", rotinaDeteccoes], ["SSW", rotinaSsw], ["lembretes", rotinaLembretes]] as const) {
    try { await fn(); } catch (e) { erros.push(`${nome}: ${e instanceof Error ? e.message : e}`); }
  }
  await vigiarRotinas();
  await auditar(db, u.ator, "ROTINAS_EXECUTADAS_MANUALMENTE", "Sistema", null, null, { erros });
  revalidatePath("/", "layout");
  redirect(`/saude?${erros.length ? "erro=" + encodeURIComponent("Falhas: " + erros.join(" | ")) : "ok=" + encodeURIComponent("Rotinas executadas agora.")}`);
}
