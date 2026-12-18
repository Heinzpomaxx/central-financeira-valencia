import Link from "next/link";
import { exigirPagina } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, Botao, BotaoLink, Flash, Selo, Vazio, Simulado, Aviso, Indicador } from "@/components/ui";
import { brl, fmtDia, fmtDataHoraSP, hojeSP } from "@/lib/datas";
import { enviarArquivo, vincular } from "./acoes";

export const metadata = { title: "Bancos e conciliação" };

export default async function Bancos({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const u = await exigirPagina("bancos.conciliar");
  const emp = u.empresaId;
  const hoje = hojeSP();
  const contaFiltro = { empresaId: emp, ...(u.filiais ? { filialId: { in: u.filiais } } : {}) };
  const [pendentes, semVinculo, arquivos, abertosParaVinculo] = await Promise.all([
    db.pagamento.findMany({ where: { conta: contaFiltro, situacao: { in: ["PROGRAMADO", "ENVIADO_BANCO"] } }, include: { conta: { include: { fornecedor: true, filial: true } } }, orderBy: { dataProgramada: "asc" } }),
    db.movimentoBancario.findMany({ where: { empresaId: emp, conciliado: false, situacao: "EFETIVADO" }, orderBy: { data: "desc" }, take: 50, include: { arquivo: { select: { nome: true } } } }),
    db.arquivoBancario.findMany({ where: { empresaId: emp }, orderBy: { criadoEm: "desc" }, take: 15 }),
    db.pagamento.findMany({ where: { conta: contaFiltro, situacao: { in: ["PROGRAMADO", "ENVIADO_BANCO"] } }, include: { conta: { select: { descricao: true, fornecedor: { select: { nome: true } } } } }, orderBy: { dataProgramada: "asc" } }),
  ]);
  const atrasados = pendentes.filter((p) => p.dataProgramada < hoje);
  const demo = process.env.DEMO === "true";
  return (
    <>
      <Cabecalho titulo="Bancos e conciliação" subtitulo="Pagamento agendado não é pagamento feito. A conta só vira paga com retorno do banco, extrato ou comprovante conferido." />
      <Flash sp={sp} />
      <Aviso tom="ambar" titulo="Como funciona hoje (MVP)">
        A central <b>não envia pagamentos ao banco e não movimenta dinheiro</b>. Você gera a remessa no internet banking como hoje e importa aqui o
        <b> arquivo de retorno CNAB 240</b> do Bradesco (Multipag) ou o <b>extrato OFX</b> de qualquer banco (Bradesco, Inter, Sicoob, Sicredi). Para o Inter, que não publica
        retorno CNAB de pagamentos para conta PJ, use o extrato OFX ou o comprovante. A central reconhece cada pagamento pelo código
        &quot;seu número&quot; (exibido em cada pagamento programado) ou, na falta dele, por valor e data com um único candidato.
        A integração por API com o Bradesco e o Inter (somente leitura de extrato e comprovantes) fica para a fase 2, depois de contratada com cada banco.
      </Aviso>
      <div className="my-5 grid gap-4 sm:grid-cols-3">
        <Indicador rotulo="Aguardando confirmação do banco" valor={pendentes.length} detalhe={brl(pendentes.reduce((s, p) => s + Number(p.valorProgramado), 0))} />
        <Indicador rotulo="Data já passou e sem confirmação" valor={atrasados.length} tom={atrasados.length ? "vermelho" : "verde"} detalhe="Risco de pagamento que não saiu" />
        <Indicador rotulo="Movimentos sem vínculo" valor={semVinculo.length} tom={semVinculo.length ? "ambar" : "verde"} detalhe="Débitos no banco sem conta correspondente" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          <Card titulo="Pagamentos aguardando confirmação" sem_padding>
            {pendentes.length ? (
              <div className="overflow-x-auto"><table className="tabela">
                <thead><tr><th>Código (seu número)</th><th>Conta</th><th>Banco</th><th>Data programada</th><th className="text-right">Valor</th><th>Situação</th></tr></thead>
                <tbody>{pendentes.map((p) => (
                  <tr key={p.id}>
                    <td className="font-mono text-xs">{p.codigo}</td>
                    <td className="min-w-[240px]"><Link className="font-semibold hover:underline" href={`/contas/${p.contaId}`}>{p.conta.fornecedor.nome}</Link><div className="text-xs text-slate-500">{p.conta.descricao} · {p.conta.filial.nome}</div></td>
                    <td>{p.banco}</td>
                    <td className={p.dataProgramada < hoje ? "font-semibold text-red-700 dark:text-red-300" : ""}>{fmtDia(p.dataProgramada)}</td>
                    <td className="text-right tabular-nums">{brl(p.valorProgramado)}</td>
                    <td>{p.situacao === "ENVIADO_BANCO" ? <Selo tom="azul">Enviado ao banco</Selo> : <Selo>Programado</Selo>}</td>
                  </tr>))}
                </tbody></table></div>
            ) : <Vazio>Nenhum pagamento aguardando confirmação.</Vazio>}
          </Card>
          <Card titulo="Débitos no banco sem vínculo" sem_padding>
            {semVinculo.length ? (
              <ul className="divide-y divide-slate-100 dark:divide-marinho-800">{semVinculo.map((m) => (
                <li key={m.id} className="grid gap-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                  <div><p className="font-semibold">{brl(m.valor)} · {fmtDia(m.data)} · {m.banco}</p><p className="text-sm text-slate-500">{m.descricao}{m.codigoRef ? ` · ref. ${m.codigoRef}` : ""} · {m.arquivo.nome}</p></div>
                  <form action={vincular} className="flex items-center gap-2"><input type="hidden" name="movimentoId" value={m.id} />
                    <select name="pagamentoId" className="campo !py-1.5" defaultValue=""><option value="">Vincular a…</option>
                      {abertosParaVinculo.map((p) => <option key={p.id} value={p.id}>{p.conta.fornecedor.nome} · {brl(p.valorProgramado)} · {fmtDia(p.dataProgramada)}</option>)}
                    </select><Botao variante="secundario" className="!py-1.5">Vincular</Botao></form>
                </li>))}</ul>
            ) : <Vazio>Todos os débitos importados estão conciliados.</Vazio>}
          </Card>
        </div>
        <div className="space-y-5">
          <Card titulo="Importar retorno ou extrato">
            <form action={enviarArquivo} className="space-y-3">
              <input type="file" name="arquivo" required accept=".ret,.txt,.rem,.ofx,.RET,.TXT,.OFX" className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-marinho-700 file:px-3 file:py-2 file:font-semibold file:text-white" />
              <p className="text-xs text-slate-500">CNAB 240 (segmentos A, J e O) ou OFX. O mesmo arquivo não é processado duas vezes.</p>
              <Botao>Importar e conciliar</Botao>
            </form>
          </Card>
          {demo && (
            <Card titulo={<span className="flex items-center gap-2">Arquivos de teste <Simulado>FICTÍCIO</Simulado></span>}>
              <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">Gera um arquivo bancário falso com os pagamentos programados acima, para testar a conciliação. O retorno CNAB marca o último pagamento como rejeitado, para mostrar o alerta.</p>
              <div className="flex flex-wrap gap-2">
                <BotaoLink variante="secundario" href="/api/bancos/exemplo?tipo=cnab&banco=237" prefetch={false}>Retorno Bradesco</BotaoLink>
                <BotaoLink variante="secundario" href="/api/bancos/exemplo?tipo=ofx&banco=237" prefetch={false}>Extrato OFX Bradesco</BotaoLink>
                <BotaoLink variante="secundario" href="/api/bancos/exemplo?tipo=ofx&banco=077" prefetch={false}>Extrato OFX Inter</BotaoLink>
              </div>
            </Card>
          )}
          <Card titulo="Arquivos importados" sem_padding>
            {arquivos.length ? <ul className="divide-y divide-slate-100 text-sm dark:divide-marinho-800">{arquivos.map((a) => {
              const r = a.resumo as { total?: number; confirmados?: number; rejeitados?: number; semVinculo?: number };
              return <li key={a.id} className="px-4 py-2.5"><p className="font-semibold">{a.nome}</p><p className="text-xs text-slate-500">{a.tipo} · {a.banco} · {fmtDataHoraSP(a.criadoEm)} · {a.enviadoPor}</p>
                <p className="text-xs">{r.total ?? 0} movimentos, {r.confirmados ?? 0} confirmados, {r.rejeitados ?? 0} rejeitados, {r.semVinculo ?? 0} sem vínculo</p></li>;
            })}</ul> : <Vazio>Nenhum arquivo importado ainda.</Vazio>}
          </Card>
        </div>
      </div>
    </>
  );
}
