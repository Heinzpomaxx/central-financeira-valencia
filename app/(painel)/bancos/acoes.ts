"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { exigirPermissao } from "@/lib/auth/sessao";
import { processarArquivoBancario, vincularManual } from "@/lib/integracoes/bancos";

const LIMITE = 10 * 1024 * 1024;

export async function enviarArquivo(fd: FormData) {
  const u = await exigirPermissao("bancos.conciliar");
  const f = fd.get("arquivo");
  if (!(f instanceof File) || f.size === 0) redirect(`/bancos?erro=${encodeURIComponent("Escolha um arquivo de retorno (.ret/.txt) ou extrato (.ofx).")}`);
  if (f.size > LIMITE) redirect(`/bancos?erro=${encodeURIComponent("Arquivo maior que 10 MB.")}`);
  let msg: string;
  try {
    const r = await processarArquivoBancario(u.empresaId, u.ator, f.name, Buffer.from(await f.arrayBuffer()));
    msg = `ok=${encodeURIComponent(`${f.name}: ${r.total} movimentos. ${r.confirmados} pagamentos confirmados, ${r.agendados} agendados, ${r.rejeitados} rejeitados, ${r.divergentes} com valor divergente, ${r.semVinculo} sem vínculo.${r.avisos.length ? " Avisos: " + r.avisos.join("; ") : ""}`)}`;
  } catch (e) {
    msg = `erro=${encodeURIComponent(e instanceof Error ? e.message : "Falha ao ler o arquivo.")}`;
  }
  revalidatePath("/", "layout");
  redirect(`/bancos?${msg}`);
}

export async function vincular(fd: FormData) {
  const u = await exigirPermissao("bancos.conciliar");
  const movimentoId = String(fd.get("movimentoId"));
  const pagamentoId = String(fd.get("pagamentoId") ?? "");
  if (!pagamentoId) redirect(`/bancos?erro=${encodeURIComponent("Escolha o pagamento correspondente.")}`);
  const mov = await db.movimentoBancario.findUniqueOrThrow({ where: { id: movimentoId } });
  if (mov.empresaId !== u.empresaId) redirect("/bancos");
  let msg: string;
  try {
    const r = await vincularManual(u.ator, movimentoId, pagamentoId);
    msg = r === "CONFIRMADO" ? "ok=" + encodeURIComponent("Movimento vinculado e pagamento confirmado.") : "erro=" + encodeURIComponent("Valor do movimento menor que o programado: a conta continua em aberto e um alerta crítico foi aberto.");
  } catch (e) {
    msg = "erro=" + encodeURIComponent(e instanceof Error ? e.message : "Falha ao vincular.");
  }
  revalidatePath("/", "layout");
  redirect(`/bancos?${msg}`);
}
