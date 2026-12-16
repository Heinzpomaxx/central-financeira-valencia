import { Shell, type GrupoMenu } from "@/components/shell-cliente";
import { exigirUsuario, filtroFilial } from "@/lib/auth/sessao";
import { pode } from "@/lib/permissoes";
import { NOME_PERFIL } from "@/lib/permissoes";
import { db } from "@/lib/db";
import { estadoRotinas } from "@/lib/rotinas";
import { sair } from "../login/acoes";
import { hojeSP } from "@/lib/datas";
import { SITUACOES_ABERTAS } from "@/lib/dominio/contas";


export default async function LayoutPainel({ children }: { children: React.ReactNode }) {
  const u = await exigirUsuario();
  const hoje = hojeSP();
  const ff = filtroFilial(u.filiais);
  const [naoLidas, aprovacoes, alertas, vencidas, rotinas] = await Promise.all([
    db.notificacao.count({ where: { usuarioId: u.usuario.id, canal: "SISTEMA", lidaEm: null } }),
    db.conta.count({ where: { empresaId: u.empresaId, situacao: "AGUARDANDO_APROVACAO", ...ff } }),
    db.alerta.count({ where: { empresaId: u.empresaId, resolvidoEm: null, gravidade: { in: ["CRITICA", "ATENCAO"] }, ...(u.filiais ? { OR: [{ filialId: null }, { filialId: { in: u.filiais } }] } : {}) } }),
    db.conta.count({ where: { empresaId: u.empresaId, situacao: { in: SITUACOES_ABERTAS }, vencimentoEfetivo: { lt: hoje }, ...ff } }),
    estadoRotinas(),
  ]);
  const p = (a: Parameters<typeof pode>[1]) => pode(u.papeis, a);
  const grupos: GrupoMenu[] = [
    { itens: [
      { href: "/", rotulo: "Minhas pendências", icone: "Home" },
      { href: "/dashboard", rotulo: "Painel", icone: "LayoutDashboard" },
    ] },
    { titulo: "Operação", itens: [
      { href: "/contas", rotulo: "Contas a pagar", icone: "FileText", contador: vencidas, tomContador: "vermelho" },
      { href: "/calendario", rotulo: "Calendário", icone: "CalendarDays" },
      ...(p("conta.aprovar") ? [{ href: "/aprovacoes", rotulo: "Aprovações", icone: "CheckSquare" as const, contador: aprovacoes }] : []),
      ...(p("bancos.conciliar") ? [{ href: "/bancos", rotulo: "Bancos e conciliação", icone: "Landmark" as const }] : []),
      ...(p("importar.ssw") ? [{ href: "/integracoes/ssw", rotulo: "Integração SSW", icone: "RefreshCw" as const }] : []),
      { href: "/alertas", rotulo: "Alertas", icone: "Bell", contador: alertas, tomContador: "vermelho" },
    ] },
    { titulo: "Gestão", itens: [
      ...(p("relatorio.ver") ? [{ href: "/relatorios", rotulo: "Relatórios", icone: "BarChart3" as const }] : []),
      ...(p("cadastro.editar") || p("conta.ver") ? [{ href: "/cadastros", rotulo: "Cadastros", icone: "Database" as const }] : []),
      ...(p("config.editar") || p("usuario.gerenciar") ? [{ href: "/configuracoes", rotulo: "Configurações", icone: "Settings" as const }] : []),
      ...(p("auditoria.ver") ? [{ href: "/auditoria", rotulo: "Auditoria", icone: "ShieldCheck" as const }] : []),
      { href: "/saude", rotulo: "Saúde do sistema", icone: "Activity" },
    ] },
  ];
  const atrasadas = rotinas.filter((r) => r.atrasada && r.rotina !== "resumo");
  const aviso = atrasadas.length ? (
    <div className="no-print bg-red-600 px-4 py-2 text-center text-sm font-semibold text-white">
      Atenção: {atrasadas.map((r) => r.nome).join(", ")} sem execução recente. Avisos, verificações ou backups podem não estar acontecendo. <a className="underline" href="/saude">Ver saúde do sistema</a>
    </div>
  ) : null;
  return (
    <Shell grupos={grupos} usuario={u.usuario.nome} perfil={[...new Set(u.papeis.map((x) => NOME_PERFIL[x.perfil]))].join(", ")} naoLidas={naoLidas} avisoTopo={aviso} acaoSair={sair}>
      {children}
    </Shell>
  );
}
