import Link from "next/link";
import { exigirUsuario, filtroFilial } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, Indicador, BotaoLink, Selo, Vazio } from "@/components/ui";
import { TabelaContas } from "@/components/tabela-contas";
import { brl, hojeSP, somarDias, fmtDia, fmtDataHoraSP } from "@/lib/datas";
import { INCLUDE_LISTA, aprovacoesParaMim, idsResponsabilidade, SITUACOES_ABERTAS } from "@/lib/consultas";
import { pode } from "@/lib/permissoes";
import { NOME_ALERTA } from "@/lib/dominio/alertas";

export const metadata = { title: "Minhas pendências" };

export default async function Inicio() {
  const u = await exigirUsuario();
  const hoje = hojeSP();
  const visaoGeral = u.papeis.some((p) => ["ADMIN", "GESTOR", "DIRETORIA"].includes(p.perfil));
  const meus = await idsResponsabilidade(u.usuario.id);
  const escopo = visaoGeral
    ? { empresaId: u.empresaId, ...filtroFilial(u.filiais) }
    : { empresaId: u.empresaId, ...filtroFilial(u.filiais), OR: [{ responsavelId: { in: meus } }, { substitutoId: u.usuario.id }] };
  const abertas = { ...escopo, situacao: { in: SITUACOES_ABERTAS } };

  const [acao, aprov, conferir, alertas, ausenciaCobrindo] = await Promise.all([
    db.conta.findMany({ where: { ...abertas, vencimentoEfetivo: { lte: somarDias(hoje, 7) } }, include: INCLUDE_LISTA, orderBy: [{ vencimentoEfetivo: "asc" }, { valor: "desc" }], take: 60 }),
    pode(u.papeis, "conta.aprovar") ? aprovacoesParaMim(u.empresaId, u.usuario.id, u.papeis, u.filiais) : Promise.resolve([]),
    pode(u.papeis, "pagamento.conferir")
      ? db.pagamento.findMany({ where: { situacao: "ENVIADO_BANCO", confirmadoPorId: { not: null, notIn: [u.usuario.id] }, conta: { empresaId: u.empresaId, ...filtroFilial(u.filiais) } }, include: { conta: true } })
      : Promise.resolve([]),
    db.alerta.findMany({ where: { empresaId: u.empresaId, resolvidoEm: null, gravidade: "CRITICA", ...(u.filiais ? { OR: [{ filialId: null }, { filialId: { in: u.filiais } }] } : {}) }, orderBy: { criadoEm: "desc" }, take: 6 }),
    db.ausencia.findMany({ where: { substitutoId: u.usuario.id, inicio: { lte: hoje }, fim: { gte: hoje } }, include: { usuario: true } }),
  ]);
  const vencidas = acao.filter((c) => c.vencimentoEfetivo < hoje);
  const hojeL = acao.filter((c) => c.vencimentoEfetivo.getTime() === hoje.getTime());
  const semana = acao.filter((c) => c.vencimentoEfetivo > hoje);
  const soma = (l: typeof acao) => brl(l.reduce((s, c) => s + Number(c.valor), 0));

  return (
    <>
      <Cabecalho
        titulo={`Olá, ${u.usuario.nome.split(" ")[0]}`}
        subtitulo={`${new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", dateStyle: "full" }).format(hoje)} · ${visaoGeral ? "visão de todas as contas das suas filiais" : "contas sob sua responsabilidade"}`}
        acoes={pode(u.papeis, "conta.criar") && <BotaoLink href="/contas/nova">+ Nova conta</BotaoLink>}
      />
      {ausenciaCobrindo.map((a) => (
        <div key={a.id} className="mb-4 rounded-lg border border-marinho-200 bg-marinho-50 px-4 py-2.5 text-sm text-marinho-800 dark:border-marinho-700 dark:bg-marinho-900 dark:text-marinho-100">
          Você está cobrindo <b>{a.usuario.nome}</b> ({a.motivo.toLowerCase()}) até {fmtDia(a.fim)}. As contas dessa pessoa aparecem aqui e os avisos chegam para você.
        </div>
      ))}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Indicador rotulo="Vencidas" valor={vencidas.length} detalhe={soma(vencidas)} tom="vermelho" href="/contas?prazo=VENCIDA" />
        <Indicador rotulo="Vencem hoje" valor={hojeL.length} detalhe={soma(hojeL)} tom="ambar" href="/contas?prazo=HOJE" />
        <Indicador rotulo="Próximos 7 dias" valor={semana.length} detalhe={soma(semana)} tom="azul" href="/contas?prazo=7" />
        <Indicador rotulo="Para eu aprovar" valor={aprov.length} detalhe={brl(aprov.reduce((s, c) => s + Number(c.valor), 0))} tom="roxo" href="/aprovacoes" />
        <Indicador rotulo="Para eu conferir" valor={conferir.length} detalhe="pagamentos acima do limite" tom="roxo" href="/aprovacoes#conferencias" />
        <Indicador rotulo="Alertas críticos" valor={alertas.length} detalhe="abertos" tom={alertas.length ? "vermelho" : "verde"} href="/alertas" />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card titulo="O que precisa de ação até os próximos 7 dias" acao={<Link href="/contas" className="text-sm font-semibold text-marinho-600 hover:underline dark:text-marinho-200">Ver todas</Link>} sem_padding>
          <TabelaContas contas={acao} vazio="Nada vencido nem vencendo nos próximos 7 dias. 👏" />
        </Card>
        <div className="space-y-5">
          <Card titulo="Alertas críticos" sem_padding>
            {alertas.length ? (
              <ul className="divide-y divide-slate-100 dark:divide-marinho-800">
                {alertas.map((a) => (
                  <li key={a.id} className="px-4 py-3">
                    <Link href={a.contaId ? `/contas/${a.contaId}` : "/alertas"} className="block">
                      <Selo tom="vermelho">{NOME_ALERTA[a.tipo]}</Selo>
                      <p className="mt-1 text-sm font-semibold">{a.titulo}</p>
                      <p className="text-xs text-slate-500">{fmtDataHoraSP(a.criadoEm)}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <Vazio>Nenhum alerta crítico aberto.</Vazio>}
          </Card>
          {aprov.length > 0 && (
            <Card titulo="Aguardando sua aprovação" acao={<Link className="text-sm font-semibold text-marinho-600 hover:underline dark:text-marinho-200" href="/aprovacoes">Abrir fila</Link>} sem_padding>
              <ul className="divide-y divide-slate-100 dark:divide-marinho-800">
                {aprov.slice(0, 6).map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                    <Link href={`/contas/${c.id}`} className="min-w-0 truncate font-semibold hover:underline">{c.descricao}</Link>
                    <span className="num font-semibold">{brl(c.valor)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
