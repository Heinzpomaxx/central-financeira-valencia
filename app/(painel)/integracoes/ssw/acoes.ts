"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { exigirPermissao } from "@/lib/auth/sessao";
import { auditar } from "@/lib/auditoria";
import { lerPlanilha, interpretarLinhas, importarLinhas, sincronizarSimulador } from "@/lib/integracoes/ssw";

const volta = (t: "ok" | "erro", m: string): never => redirect(`/integracoes/ssw?${t}=${encodeURIComponent(m)}`);

export async function importarPlanilha(fd: FormData) {
  const u = await exigirPermissao("importar.ssw");
  const f = fd.get("arquivo");
  if (!(f instanceof File) || f.size === 0) volta("erro", "Escolha a planilha exportada do SSW (.xlsx ou .csv).");
  const arq = f as File;
  if (arq.size > 15 * 1024 * 1024) volta("erro", "Planilha maior que 15 MB.");
  let linhas: string[][];
  try {
    linhas = await lerPlanilha(arq.name, Buffer.from(await arq.arrayBuffer()));
  } catch (e) {
    volta("erro", `Não consegui ler a planilha: ${e instanceof Error ? e.message : e}`);
  }
  const r = await importarLinhas(u.empresaId, u.ator, "SSW_PLANILHA", arq.name, interpretarLinhas(linhas!));
  revalidatePath("/", "layout");
  if (!r.sucesso) volta("erro", "erro" in r ? String(r.erro) : "Falha na importação.");
  const ok = r as { novas: number; alteradas: number; inalteradas: number; rejeitadas: number };
  volta("ok", `${arq.name}: ${ok.novas} novas, ${ok.alteradas} alteradas, ${ok.inalteradas} sem mudança, ${ok.rejeitadas} linhas rejeitadas. Veja as divergências abaixo.`);
}

export async function sincronizarAgora() {
  const u = await exigirPermissao("importar.ssw");
  const r = await sincronizarSimulador(u.empresaId, new Date());
  revalidatePath("/", "layout");
  if (!r.executado) volta("erro", "O simulador está desligado.");
  if (!("sucesso" in r) || !r.sucesso) volta("erro", "A sincronização falhou. Um alerta crítico foi aberto.");
  volta("ok", "Sincronização simulada concluída.");
}

export async function configurarSimulador(fd: FormData) {
  const u = await exigirPermissao("config.editar");
  const antes = await db.simuladorSsw.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } });
  const depois = { ativo: fd.get("ativo") === "on", forcarFalha: fd.get("forcarFalha") === "on" };
  await db.simuladorSsw.update({ where: { id: "singleton" }, data: depois });
  await auditar(db, u.ator, "SIMULADOR_SSW_CONFIGURADO", "SimuladorSsw", "singleton", { ativo: antes.ativo, forcarFalha: antes.forcarFalha }, depois);
  volta("ok", "Simulador atualizado.");
}
