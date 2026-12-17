import { exigirUsuario } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { pode } from "@/lib/permissoes";
import { estadoRotinas, ROTINAS } from "@/lib/rotinas";
import { Cabecalho, Card, Botao, Flash, Selo, Vazio, Simulado, Aviso, Indicador } from "@/components/ui";
import { fmtDataHoraSP } from "@/lib/datas";
import { rodarAgora } from "./acoes";

export const metadata = { title: "Saúde do sistema" };

export default async function Saude({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const u = await exigirUsuario();
  const tecnico = pode(u.papeis, "config.editar") || pode(u.papeis, "auditoria.ver");
  const desde = new Date(Date.now() - 24 * 3600_000);
  const [rotinas, execucoes, falhasEnvio, pendentes, emails, ultimaImp] = await Promise.all([
    estadoRotinas(),
    tecnico ? db.execucaoRotina.findMany({ orderBy: { inicio: "desc" }, take: 25 }) : [],
    db.notificacao.count({ where: { empresaId: u.empresaId, situacao: "FALHOU", criadoEm: { gte: desde } } }),
    db.notificacao.count({ where: { empresaId: u.empresaId, situacao: "PENDENTE", canal: "EMAIL" } }),
    tecnico && !process.env.SMTP_HOST ? db.emailSimulado.findMany({ orderBy: { criadoEm: "desc" }, take: 15 }) : [],
    db.importacao.findFirst({ where: { empresaId: u.empresaId, sucesso: true }, orderBy: { finalizadaEm: "desc" } }),
  ]);
  const problemas = rotinas.filter((r) => r.atrasada && r.rotina !== "resumo").length;
  return (
    <>
      <Cabecalho titulo="Saúde do sistema" subtitulo="As rotinas automáticas rodam num processo separado (worker), mesmo sem ninguém com a central aberta." />
      <Flash sp={sp} />
      {problemas > 0 && <Aviso tom="vermelho" titulo="Rotinas atrasadas">Lembretes e verificações podem não estar acontecendo. Verifique se o serviço <code>worker</code> está no ar (veja o manual, seção Manutenção). Um alerta crítico foi aberto para os gestores.</Aviso>}
      <div className="my-5 grid gap-4 sm:grid-cols-4">
        <Indicador rotulo="Rotinas em dia" valor={`${rotinas.length - problemas}/${rotinas.length}`} tom={problemas ? "vermelho" : "verde"} />
        <Indicador rotulo="Avisos que falharam (24h)" valor={falhasEnvio} tom={falhasEnvio ? "ambar" : "verde"} detalhe="Reenviados até 3 vezes; depois vão aos gestores" />
        <Indicador rotulo="E-mails na fila" valor={pendentes} />
        <Indicador rotulo="Última importação SSW" valor={ultimaImp ? fmtDataHoraSP(ultimaImp.finalizadaEm) : "Nunca"} />
      </div>
      <Card titulo="Rotinas automáticas" sem_padding acao={pode(u.papeis, "config.editar") ? <form action={rodarAgora}><Botao variante="secundario" className="!py-1.5">Rodar agora</Botao></form> : undefined}>
        <table className="tabela"><thead><tr><th>Rotina</th><th>Frequência</th><th>Última execução ok</th><th>Situação</th></tr></thead>
          <tbody>{rotinas.map((r) => (
            <tr key={r.rotina}><td className="font-semibold">{r.nome}{r.rotina === "ssw" && <> <Simulado /></>}</td>
              <td>{ROTINAS[r.rotina].intervaloMin >= 1440 ? "Diária" : ROTINAS[r.rotina].intervaloMin >= 60 ? "De hora em hora" : `A cada ${ROTINAS[r.rotina].intervaloMin} min`}</td>
              <td>{r.ultimaOk ? fmtDataHoraSP(r.ultimaOk) : "Nunca"}</td>
              <td>{r.erro ? <Selo tom="vermelho">Erro na última execução</Selo> : r.atrasada ? <Selo tom={r.rotina === "resumo" ? "ambar" : "vermelho"}>Atrasada</Selo> : <Selo tom="verde">Em dia</Selo>}
                {r.erro && tecnico && <p className="mt-1 max-w-md truncate font-mono text-xs text-red-700 dark:text-red-300" title={r.erro}>{r.erro.split("\n")[0]}</p>}</td></tr>))}</tbody></table>
      </Card>
      {tecnico && (
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <Card titulo="Últimas execuções" sem_padding>
            {execucoes.length ? <ul className="divide-y divide-slate-100 text-sm dark:divide-marinho-800">{execucoes.map((e) => (
              <li key={e.id} className="flex items-center gap-2 px-4 py-2"><Selo tom={e.sucesso ? "verde" : e.sucesso === false ? "vermelho" : "ambar"}>{e.sucesso ? "ok" : e.sucesso === false ? "falhou" : "rodando"}</Selo>
                <span className="font-semibold">{ROTINAS[e.rotina as keyof typeof ROTINAS]?.nome ?? e.rotina}</span><span className="ml-auto text-xs text-slate-500">{fmtDataHoraSP(e.inicio)}{e.fim ? ` · ${((e.fim.getTime() - e.inicio.getTime()) / 1000).toFixed(1)}s` : ""}</span></li>))}</ul> : <Vazio>Nenhuma execução registrada. O worker está rodando?</Vazio>}
          </Card>
          {!process.env.SMTP_HOST && (
            <Card titulo={<span className="flex items-center gap-2">Caixa de saída de e-mail <Simulado /></span>} sem_padding>
              <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500 dark:border-marinho-800">Sem servidor SMTP configurado, os e-mails ficam registrados aqui em vez de serem enviados. Configure SMTP_HOST para envio real.</p>
              {emails.length ? <ul className="divide-y divide-slate-100 text-sm dark:divide-marinho-800">{emails.map((m) => (
                <li key={m.id} className="px-4 py-2"><details><summary className="cursor-pointer"><span className="font-semibold">{m.assunto}</span> <span className="text-xs text-slate-500">para {m.para} · {fmtDataHoraSP(m.criadoEm)}</span></summary>
                  <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-50 p-2 font-sans text-xs dark:bg-marinho-900">{m.corpo}</pre></details></li>))}</ul> : <Vazio>Nenhum e-mail ainda.</Vazio>}
            </Card>)}
        </div>
      )}
    </>
  );
}
