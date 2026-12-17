import { exigirPagina } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { pode } from "@/lib/permissoes";
import { Cabecalho, Card, Botao, BotaoLink, Flash, Selo, Vazio, Simulado, Aviso, Indicador } from "@/components/ui";
import { fmtDataHoraSP, iso, somarDias, hojeSP } from "@/lib/datas";
import { importarPlanilha, sincronizarAgora, configurarSimulador } from "./acoes";

export const metadata = { title: "Integração SSW" };

const NOME_DIV: Record<string, { rotulo: string; tom: "vermelho" | "ambar" | "azul" | "cinza" }> = {
  REJEITADA: { rotulo: "Linha rejeitada", tom: "vermelho" },
  CNPJ_FILIAL_DIVERGENTE: { rotulo: "CNPJ da unidade diferente do cadastro", tom: "vermelho" },
  SUSPEITA_DUPLICIDADE: { rotulo: "Suspeita de duplicidade", tom: "vermelho" },
  CONFLITO_ENCERRADA: { rotulo: "Conflito com conta encerrada", tom: "vermelho" },
  PAGA_NO_SSW: { rotulo: "Paga no SSW, sem confirmação", tom: "ambar" },
  CANCELADA_NO_SSW: { rotulo: "Cancelada no SSW", tom: "ambar" },
  ALTERADA: { rotulo: "Alterada no SSW", tom: "azul" },
  CONFLITO_PAGAMENTO: { rotulo: "Pagamento em andamento", tom: "vermelho" },
  UNIDADE_SEM_FILIAL: { rotulo: "Unidade do SSW sem filial", tom: "ambar" },
  FORNECEDOR_GENERICO: { rotulo: "Fornecedor genérico no SSW", tom: "ambar" },
};

export default async function IntegracaoSsw({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const u = await exigirPagina("importar.ssw");
  const [ultimaOk, historico, sim, alertas] = await Promise.all([
    db.importacao.findFirst({ where: { empresaId: u.empresaId, sucesso: true }, orderBy: { finalizadaEm: "desc" } }),
    db.importacao.findMany({ where: { empresaId: u.empresaId }, orderBy: { iniciadaEm: "desc" }, take: 20, include: { divergencias: true } }),
    db.simuladorSsw.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } }),
    db.alerta.count({ where: { empresaId: u.empresaId, resolvidoEm: null, tipo: { in: ["SSW_FALHA", "SSW_SEM_IMPORTACAO"] } } }),
  ]);
  const pendentes = await db.lancamentoSsw.count({ where: { empresaId: u.empresaId, situacao: "PENDENTE" } });
  const podeConfig = pode(u.papeis, "config.editar");
  return (
    <>
      <Cabecalho titulo="Integração com o SSW" subtitulo="As contas lançadas no SSW entram na central por aqui. A central nunca altera nada no SSW." />
      <Flash sp={sp} />
      <Aviso titulo="O que é real e o que é simulado">
        Até onde foi possível verificar, o SSW não oferece uma API pública de contas a pagar. Por isso o caminho real no MVP é a
        <b> importação de arquivos exportados do SSW</b>: a planilha de contas a pagar (Excel ou CSV) ou o CSV da <b>opção 677</b>
        (produtos do contas a pagar), cujo formato foi conferido com um arquivo real da Valência. As WebAPIs do SSW da Valência foram
        conferidas e nenhuma cobre contas a pagar. A <b>sincronização automática</b> mostrada abaixo é um
        <b> simulador</b> <Simulado />, que existe só para demonstrar o comportamento esperado: execução a cada 30 minutos, detecção de alterações e
        alerta em caso de falha. Quando o SSW confirmar um meio automático (API, relatório agendado por e-mail ou SFTP), ele substitui o simulador sem mudar o resto.
      </Aviso>
      <div className="my-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Indicador rotulo="Última sincronização bem-sucedida" valor={ultimaOk ? fmtDataHoraSP(ultimaOk.finalizadaEm) : "Nunca"} detalhe={ultimaOk ? (ultimaOk.origem === "SSW_SIMULADOR" ? "Pelo simulador" : `${ultimaOk.origem === "SSW_677" ? "Relatório 677" : "Planilha"} ${ultimaOk.arquivo ?? ""}`) : undefined} />
        <Indicador rotulo="Alertas de integração abertos" valor={alertas} tom={alertas ? "vermelho" : "verde"} href="/alertas?tipo=SSW_FALHA" />
        <Indicador rotulo="Lançamentos do SSW sem vencimento" valor={pendentes} tom={pendentes ? "ambar" : "verde"} href="/integracoes/ssw/lancamentos" detalhe="Relatório 677" />
        <Indicador rotulo="Simulador" valor={sim.ativo ? (sim.forcarFalha ? "Forçando falha" : "Ligado") : "Desligado"} tom={sim.forcarFalha ? "ambar" : "azul"} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card titulo="Histórico de importações" sem_padding>
          {historico.length ? <ul className="divide-y divide-slate-100 dark:divide-marinho-800">{historico.map((i) => (
            <li key={i.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                {i.sucesso ? <Selo tom="verde">Concluída</Selo> : i.finalizadaEm ? <Selo tom="vermelho">Falhou</Selo> : <Selo tom="ambar">Em andamento</Selo>}
                <span className="font-semibold">{i.origem === "SSW_PLANILHA" ? `Planilha ${i.arquivo ?? ""}` : i.origem === "SSW_677" ? `Relatório 677 ${i.arquivo ?? ""}` : "Sincronização automática"}</span>
                {i.origem === "SSW_SIMULADOR" && <Simulado />}
                <span className="text-xs text-slate-500">{fmtDataHoraSP(i.iniciadaEm)}</span>
              </div>
              {i.sucesso && i.origem === "SSW_677" ? <p className="mt-1 text-sm">{i.novas} lançamentos novos · {i.alteradas} atualizados · {i.inalteradas} sem mudança · {i.rejeitadas} linhas rejeitadas</p>
                : i.sucesso ? <p className="mt-1 text-sm">{i.novas} novas · {i.alteradas} alteradas · {i.inalteradas} sem mudança · {i.rejeitadas} rejeitadas</p>
                : <p className="mt-1 text-sm text-red-700 dark:text-red-300">{i.erro}</p>}
              {i.divergencias.length > 0 && (
                <details className="mt-2"><summary className="cursor-pointer text-sm font-semibold text-marinho-700 dark:text-marinho-200">{i.divergencias.length} divergência(s) para revisar</summary>
                  <ul className="mt-2 space-y-1.5 text-sm">{i.divergencias.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-start gap-2"><Selo tom={NOME_DIV[d.tipo]?.tom ?? "cinza"}>{NOME_DIV[d.tipo]?.rotulo ?? d.tipo}</Selo>
                      <span className="min-w-0 flex-1">{d.linha ? `Linha ${d.linha} · ` : ""}{d.idSsw ? `${d.idSsw}: ` : ""}{d.detalhe}</span></li>))}</ul>
                </details>)}
            </li>))}</ul> : <Vazio>Nenhuma importação ainda.</Vazio>}
        </Card>
        <div className="space-y-5">
          <Card titulo="Importar planilha do SSW">
            <form action={importarPlanilha} className="space-y-3">
              <input type="file" name="arquivo" required accept=".xlsx,.csv,.sswweb" className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-marinho-700 file:px-3 file:py-2 file:font-semibold file:text-white" />
              <label className="block text-sm"><span className="rotulo">Relatório 677: pôr na fila os lançamentos incluídos desde</span>
                <input type="date" name="desde" defaultValue={iso(somarDias(hojeSP(new Date()), -7))} className="campo" /></label>
              <p className="text-xs text-slate-500">Aceita a planilha de contas a pagar e o CSV da <b>opção 677</b> (arquivo .sswweb). O 677 não traz vencimento:
                os lançamentos entram numa fila para alguém informar o vencimento. Os anteriores à data acima ficam no histórico.</p>
              <p className="text-xs text-slate-500">Tudo ou nada: se houver erro ao gravar, nenhuma linha é importada e um alerta é aberto. Reimportar a mesma planilha não duplica contas.</p>
              <div className="flex flex-wrap gap-2"><Botao>Importar</Botao><BotaoLink variante="secundario" href="/api/ssw/modelo" prefetch={false}>Baixar planilha-modelo</BotaoLink></div>
            </form>
          </Card>
          <Card titulo={<span className="flex items-center gap-2">Sincronização automática <Simulado /></span>}>
            <form action={sincronizarAgora} className="mb-4"><Botao variante="secundario" disabled={!sim.ativo}>Sincronizar agora</Botao></form>
            {podeConfig ? (
              <form action={configurarSimulador} className="space-y-2 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" name="ativo" defaultChecked={sim.ativo} /> Simulador ligado (roda a cada 30 min, das 6h às 20h)</label>
                <label className="flex items-center gap-2"><input type="checkbox" name="forcarFalha" defaultChecked={sim.forcarFalha} /> Forçar falha (para testar o alerta)</label>
                <Botao variante="secundario" className="!py-1.5">Salvar</Botao>
              </form>
            ) : <p className="text-xs text-slate-500">Só gestores e administradores mudam o simulador.</p>}
          </Card>
        </div>
      </div>
    </>
  );
}
