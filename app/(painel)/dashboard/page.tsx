import Link from "next/link";
import { exigirUsuario, filtroFilial } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, Indicador, Selo } from "@/components/ui";
import { Grafico } from "@/components/grafico";
import { brl, hojeSP, somarDias, iso, fmtDia, fmtDataHoraSP, competencia, diferencaDias } from "@/lib/datas";
import { SITUACOES_ABERTAS, proximaParcela } from "@/lib/dominio/contas";

export const metadata = { title: "Painel" };

function TabelaDados({ linhas, rotulo }: { linhas: [string, number][]; rotulo: string }) {
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer text-slate-500 hover:text-marinho-600">Ver tabela</summary>
      <table className="tabela mt-2"><thead><tr><th>{rotulo}</th><th className="text-right">Valor</th></tr></thead>
        <tbody>{linhas.map(([k, v]) => <tr key={k}><td>{k}</td><td className="num text-right">{brl(v)}</td></tr>)}</tbody></table>
    </details>
  );
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ filial?: string }> }) {
  const sp = await searchParams;
  const u = await exigirUsuario();
  const hoje = hojeSP();
  const base = { empresaId: u.empresaId, ...filtroFilial(u.filiais), ...(sp.filial ? { filialId: sp.filial } : {}) };
  const abertas = { ...base, situacao: { in: SITUACOES_ABERTAS } };
  const inicio6m = proximaParcela(new Date(`${iso(hoje).slice(0, 7)}-01T00:00:00Z`), -5);
  const inicioMes = new Date(`${iso(hoje).slice(0, 7)}-01T00:00:00Z`);

  const [proximas, vencidas, aguardAprov, programadas, aguardConf, pagosMes, pagos6m, cfg, filiais, ultImp, alertasAbertos, semResp, pagos90] = await Promise.all([
    db.conta.findMany({ where: { ...abertas, vencimentoEfetivo: { gte: hoje, lte: somarDias(hoje, 30) } }, select: { vencimentoEfetivo: true, valor: true } }),
    db.conta.aggregate({ where: { ...abertas, vencimentoEfetivo: { lt: hoje } }, _sum: { valor: true }, _count: true }),
    db.conta.aggregate({ where: { ...base, situacao: "AGUARDANDO_APROVACAO" }, _sum: { valor: true }, _count: true }),
    db.conta.aggregate({ where: { ...base, situacao: "PROGRAMADA" }, _sum: { valor: true }, _count: true }),
    db.conta.aggregate({ where: { ...base, situacao: "AGUARDANDO_CONFIRMACAO" }, _sum: { valor: true }, _count: true }),
    db.pagamento.aggregate({ where: { situacao: "CONFIRMADO", dataEfetiva: { gte: inicioMes }, conta: base }, _sum: { valorPago: true, juros: true, multa: true }, _count: true }),
    db.pagamento.findMany({ where: { situacao: "CONFIRMADO", dataEfetiva: { gte: inicio6m }, conta: base }, select: { dataEfetiva: true, valorPago: true, juros: true, multa: true, conta: { select: { categoria: { select: { grupo: true } }, filial: { select: { nome: true } } } } } }),
    db.configuracao.findUnique({ where: { empresaId: u.empresaId } }),
    db.filial.findMany({ where: { empresaId: u.empresaId, ...(u.filiais ? { id: { in: u.filiais } } : {}) }, orderBy: { nome: "asc" } }),
    db.importacao.findFirst({ where: { empresaId: u.empresaId }, orderBy: { iniciadaEm: "desc" } }),
    db.alerta.count({ where: { empresaId: u.empresaId, resolvidoEm: null, gravidade: { in: ["CRITICA", "ATENCAO"] } } }),
    db.conta.count({ where: { ...abertas, responsavelId: null } }),
    db.pagamento.findMany({ where: { situacao: "CONFIRMADO", dataEfetiva: { gte: somarDias(hoje, -90) }, conta: base }, select: { dataEfetiva: true, conta: { select: { vencimentoEfetivo: true } } } }),
  ]);
  const ultOk = await db.importacao.findFirst({ where: { empresaId: u.empresaId, sucesso: true }, orderBy: { finalizadaEm: "desc" } });

  const somaAte = (n: number) => proximas.filter((c) => diferencaDias(c.vencimentoEfetivo, hoje) <= n);
  const tot = (l: { valor: unknown }[]) => l.reduce((s, c) => s + Number(c.valor), 0);
  const hojeL = proximas.filter((c) => diferencaDias(c.vencimentoEfetivo, hoje) === 0);
  const amanha = proximas.filter((c) => diferencaDias(c.vencimentoEfetivo, hoje) === 1);

  // Projeção diária 30 dias
  const limite = Number(cfg?.limiteConcentracaoDia ?? 50000);
  const dias = Array.from({ length: 31 }, (_, i) => somarDias(hoje, i));
  const porDia = dias.map((d) => tot(proximas.filter((c) => iso(c.vencimentoEfetivo) === iso(d))));

  // Histórico mensal
  const meses = Array.from({ length: 6 }, (_, i) => competencia(proximaParcela(inicio6m, i)));
  const nomeMes = (m: string) => new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${m}-15T00:00:00Z`)).replace(". de", "/");
  const pagoMes = meses.map((m) => pagos6m.filter((p) => competencia(p.dataEfetiva!) === m).reduce((s, p) => s + Number(p.valorPago), 0));
  const encargosMes = meses.map((m) => pagos6m.filter((p) => competencia(p.dataEfetiva!) === m).reduce((s, p) => s + Number(p.juros ?? 0) + Number(p.multa ?? 0), 0));

  const agrupa = (chave: (p: (typeof pagos6m)[number]) => string) => {
    const m = new Map<string, number>();
    for (const p of pagos6m) m.set(chave(p), (m.get(chave(p)) ?? 0) + Number(p.valorPago));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const porGrupo = agrupa((p) => p.conta.categoria.grupo);
  const porFilial = agrupa((p) => p.conta.filial.nome);
  const emDia = pagos90.filter((p) => p.dataEfetiva! <= p.conta.vencimentoEfetivo).length;
  const pontualidade = pagos90.length ? Math.round((emDia / pagos90.length) * 1000) / 10 : 100;
  const atrasados = pagos90.filter((p) => p.dataEfetiva! > p.conta.vencimentoEfetivo);
  const atrasoMedio = atrasados.length ? atrasados.reduce((s, p) => s + diferencaDias(p.dataEfetiva!, p.conta.vencimentoEfetivo), 0) / atrasados.length : 0;
  const sswOk = ultImp?.sucesso;

  return (
    <>
      <Cabecalho titulo="Painel financeiro" subtitulo={`Situação em ${fmtDia(hoje)}${sp.filial ? ` · ${filiais.find((f) => f.id === sp.filial)?.nome}` : " · todas as filiais"}`}
        acoes={
          <form className="flex gap-2">
            <select name="filial" defaultValue={sp.filial ?? ""} className="campo">
              <option value="">Consolidado (todas)</option>{filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
            <button className="rounded-lg bg-marinho-700 px-3 text-sm font-semibold text-white">Aplicar</button>
          </form>
        } />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Indicador rotulo="A pagar hoje" valor={brl(tot(hojeL))} detalhe={`${hojeL.length} conta(s)`} tom="ambar" href="/contas?prazo=HOJE" />
        <Indicador rotulo="Amanhã" valor={brl(tot(amanha))} detalhe={`${amanha.length} conta(s)`} />
        <Indicador rotulo="Próximos 7 dias" valor={brl(tot(somaAte(7)))} detalhe={`${somaAte(7).length} conta(s)`} href="/contas?prazo=7" />
        <Indicador rotulo="Próximos 15 dias" valor={brl(tot(somaAte(15)))} detalhe={`${somaAte(15).length} conta(s)`} />
        <Indicador rotulo="Próximos 30 dias" valor={brl(tot(somaAte(30)))} detalhe={`${somaAte(30).length} conta(s)`} href="/contas?prazo=30" />
        <Indicador rotulo="Vencidas" valor={brl(vencidas._sum.valor ?? 0)} detalhe={`${vencidas._count} conta(s)`} tom="vermelho" href="/contas?prazo=VENCIDA" />
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Indicador rotulo="Aguardando aprovação" valor={aguardAprov._count} detalhe={brl(aguardAprov._sum.valor ?? 0)} tom="roxo" href="/aprovacoes" />
        <Indicador rotulo="Programadas" valor={programadas._count} detalhe={brl(programadas._sum.valor ?? 0)} href="/contas?situacao=PROGRAMADA" />
        <Indicador rotulo="Aguardando banco" valor={aguardConf._count} detalhe={brl(aguardConf._sum.valor ?? 0)} tom="ambar" href="/contas?situacao=AGUARDANDO_CONFIRMACAO" />
        <Indicador rotulo="Pago no mês" valor={brl(pagosMes._sum.valorPago ?? 0)} detalhe={`${pagosMes._count} pagamento(s)`} tom="verde" />
        <Indicador rotulo="Juros e multas no mês" valor={brl(Number(pagosMes._sum.juros ?? 0) + Number(pagosMes._sum.multa ?? 0))} detalhe="por atraso" tom={Number(pagosMes._sum.juros ?? 0) > 0 ? "vermelho" : "verde"} />
        <Indicador rotulo="Pontualidade (90 dias)" valor={`${pontualidade.toLocaleString("pt-BR")}%`} detalhe={atrasados.length ? `${atrasados.length} com atraso · média ${atrasoMedio.toFixed(1).replace(".", ",")} dia(s)` : "nenhum atraso"} tom={pontualidade >= 98 ? "verde" : pontualidade >= 90 ? "ambar" : "vermelho"} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card titulo="Projeção de desembolsos: próximos 30 dias" className="xl:col-span-2">
          <p className="mb-1 text-xs text-slate-500">Contas em aberto por vencimento efetivo. Dias acima do limite diário configurado ({brl(limite)}) aparecem em âmbar.</p>
          <Grafico tipo="colunas" rotulos={dias.map((d) => fmtDia(d).slice(0, 5))} valores={porDia} limite={limite} destaque={porDia.map((v) => v > limite)} />
          <TabelaDados rotulo="Dia" linhas={dias.map((d, i) => [fmtDia(d), porDia[i]] as [string, number]).filter(([, v]) => v > 0)} />
        </Card>
        <Card titulo="Saúde operacional">
          <ul className="space-y-3 text-sm">
            <li className="flex items-center justify-between"><span>Integração SSW</span>{sswOk ? <Selo tom="verde">OK</Selo> : <Selo tom="vermelho">Falhou</Selo>}</li>
            <li className="text-xs text-slate-500">Última tentativa {fmtDataHoraSP(ultImp?.iniciadaEm)} · última com sucesso {fmtDataHoraSP(ultOk?.finalizadaEm)}</li>
            <li className="flex items-center justify-between"><span>Alertas abertos</span><Link href="/alertas" className="num text-lg font-bold">{alertasAbertos}</Link></li>
            <li className="flex items-center justify-between"><span>Contas sem responsável</span><span className={`num text-lg font-bold ${semResp ? "text-red-600" : ""}`}>{semResp}</span></li>
            <li className="flex items-center justify-between"><span>Contas vencidas em aberto</span><span className={`num text-lg font-bold ${vencidas._count ? "text-red-600" : ""}`}>{vencidas._count}</span></li>
          </ul>
        </Card>

        <Card titulo="Pagamentos por mês">
          <Grafico tipo="colunas" rotulos={meses.map(nomeMes)} valores={pagoMes} altura={220} />
          <TabelaDados rotulo="Mês" linhas={meses.map((m, i) => [nomeMes(m), pagoMes[i]] as [string, number])} />
        </Card>
        <Card titulo="Juros e multas por atraso">
          <Grafico tipo="colunas" rotulos={meses.map(nomeMes)} valores={encargosMes} altura={220} />
          <TabelaDados rotulo="Mês" linhas={meses.map((m, i) => [nomeMes(m), encargosMes[i]] as [string, number])} />
        </Card>
        <Card titulo="Despesas por filial (6 meses)">
          <Grafico tipo="barras" rotulos={porFilial.map((x) => x[0])} valores={porFilial.map((x) => x[1])} altura={220} />
          <TabelaDados rotulo="Filial" linhas={porFilial} />
        </Card>
        <Card titulo="Despesas por grupo de categoria (6 meses)" className="xl:col-span-3">
          <Grafico tipo="barras" rotulos={porGrupo.map((x) => x[0])} valores={porGrupo.map((x) => x[1])} altura={Math.max(200, porGrupo.length * 34)} />
          <TabelaDados rotulo="Grupo" linhas={porGrupo} />
        </Card>
      </div>
    </>
  );
}
