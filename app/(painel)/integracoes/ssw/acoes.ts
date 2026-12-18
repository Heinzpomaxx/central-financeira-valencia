"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { exigirPermissao } from "@/lib/auth/sessao";
import { auditar } from "@/lib/auditoria";
import { lerPlanilha, interpretarLinhas, importarLinhas, sincronizarSimulador, lerData } from "@/lib/integracoes/ssw";
import { decodificar, ehRelatorio677, importarRelatorio677 } from "@/lib/integracoes/ssw677";
import { ehRelatorioDespesas, importarRelatorioDespesas } from "@/lib/integracoes/ssw-despesas";
import { hojeSP, somarDias } from "@/lib/datas";

const volta = (t: "ok" | "erro", m: string): never => redirect(`/integracoes/ssw?${t}=${encodeURIComponent(m)}`);

export async function importarPlanilha(fd: FormData) {
  const u = await exigirPermissao("importar.ssw");
  const f = fd.get("arquivo");
  if (!(f instanceof File) || f.size === 0) volta("erro", "Escolha a planilha exportada do SSW (.xlsx, .csv ou .sswweb).");
  const arq = f as File;
  if (arq.size > 15 * 1024 * 1024) volta("erro", "Planilha maior que 15 MB.");
  const conteudo = Buffer.from(await arq.arrayBuffer());
  const texto = /\.(csv|txt|sswweb)$/i.test(arq.name) ? decodificar(conteudo) : "";
  if (texto && ehRelatorioDespesas(texto)) {
    const vencidasDesde = lerData(String(fd.get("vencidasDesde") ?? "")) ?? somarDias(hojeSP(new Date()), -30);
    let r: Awaited<ReturnType<typeof importarRelatorioDespesas>>;
    try { r = await importarRelatorioDespesas(u.empresaId, u.ator, arq.name, texto, { vencidasDesde }); }
    catch (e) { volta("erro", `Não consegui importar o relatório de despesas: ${e instanceof Error ? e.message : e}`); }
    revalidatePath("/", "layout");
    const partes = [
      `Relatório de despesas: ${r!.parcelas} parcelas lidas e conferidas com os totais do SSW.`,
      `${r!.contasNovas} contas novas, ${r!.contasAlteradas} alteradas, ${r!.baixadas} baixadas pela conciliação do SSW.`,
      r!.pendentesAntigas ? `${r!.pendentesAntigas} pendentes vencidas há tempo no SSW ficaram numa lista para conferir.` : "",
      r!.genericos ? `${r!.genericos} pendentes com fornecedor genérico aguardam o fornecedor na fila do 677.` : "",
      r!.filaVinculada + r!.filaEncerrada + r!.filaReaberta ? `Fila do 677: ${r!.filaVinculada} ligados a contas, ${r!.filaEncerrada} encerrados (pagos ou cancelados no SSW)${r!.filaReaberta ? `, ${r!.filaReaberta} voltaram para a fila com o vencimento` : ""}.` : "",
      r!.siglasSemFilial.length ? `Unidades sem filial: ${r!.siglasSemFilial.join(", ")}.` : "",
    ].filter(Boolean);
    volta("ok", partes.join(" "));
  }
  if (texto && ehRelatorio677(texto)) {
    const desde = lerData(String(fd.get("desde") ?? "")) ?? somarDias(hojeSP(new Date()), -7);
    let r: Awaited<ReturnType<typeof importarRelatorio677>>;
    try { r = await importarRelatorio677(u.empresaId, u.ator, arq.name, texto, desde); }
    catch (e) { volta("erro", `Não consegui importar o relatório 677: ${e instanceof Error ? e.message : e}`); }
    revalidatePath("/", "layout");
    const semFilial = r!.siglasSemFilial.length ? ` Unidades do SSW sem filial: ${r!.siglasSemFilial.join(", ")}.` : "";
    redirect(`/integracoes/ssw/lancamentos?ok=${encodeURIComponent(`Relatório 677: ${r!.lancamentos} lançamentos (${r!.novos} novos, ${r!.atualizados} atualizados). ${r!.pendentes} aguardando vencimento, ${r!.vinculados} ligados a contas que já existiam, ${r!.fornecedoresNovos} fornecedores cadastrados.${semFilial}`)}`);
  }
  let linhas: string[][];
  try {
    linhas = await lerPlanilha(arq.name, conteudo);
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
