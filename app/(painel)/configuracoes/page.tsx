import Link from "next/link";
import { exigirUsuario, registrarAcessoNegado } from "@/lib/auth/sessao";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { pode, NOME_PERFIL } from "@/lib/permissoes";
import { Cabecalho, Card, Botao, Flash, Selo, Vazio, Aviso, Campo, cx } from "@/components/ui";
import { brl, fmtDia, fmtDataHoraSP, hojeSP } from "@/lib/datas";
import type { Perfil } from "@/generated/prisma/enums";
import * as A from "./acoes";

export const metadata = { title: "Configurações" };
const PERFIS: Perfil[] = ["ADMIN", "DIRETORIA", "GESTOR", "ANALISTA", "ASSISTENTE", "CONSULTA", "AUDITOR"];

export default async function Configuracoes({ searchParams }: { searchParams: Promise<{ aba?: string; ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const u = await exigirUsuario();
  const podeUsuarios = pode(u.papeis, "usuario.gerenciar"), podeConfig = pode(u.papeis, "config.editar");
  if (!podeUsuarios && !podeConfig) { await registrarAcessoNegado(u.ator, "config.editar", null); redirect("/?erro=" + encodeURIComponent("Seu perfil não tem acesso a essa tela.")); }
  const abas = [...(podeUsuarios ? [["usuarios", "Usuários e perfis"]] : []), ...(podeConfig ? [["ausencias", "Férias e ausências"], ["alcadas", "Alçadas de aprovação"], ["parametros", "Lembretes e limites"]] : [])] as [string, string][];
  const aba = abas.some(([k]) => k === sp.aba) ? sp.aba! : abas[0][0];
  return (
    <>
      <Cabecalho titulo="Configurações" subtitulo="Toda alteração fica registrada na auditoria com o valor anterior." />
      <Flash sp={sp} />
      <div className="mb-5 flex flex-wrap gap-1 border-b border-slate-200 dark:border-marinho-800">
        {abas.map(([k, v]) => <Link key={k} href={`/configuracoes?aba=${k}`} className={cx("-mb-px border-b-2 px-3 py-2 text-sm font-semibold", k === aba ? "border-verde-500 text-marinho-800 dark:text-white" : "border-transparent text-slate-500 hover:text-marinho-700")}>{v}</Link>)}
      </div>
      {aba === "usuarios" && <Usuarios emp={u.empresaId} eu={u.usuario.id} />}
      {aba === "ausencias" && <Ausencias emp={u.empresaId} />}
      {aba === "alcadas" && <Alcadas emp={u.empresaId} />}
      {aba === "parametros" && <Parametros emp={u.empresaId} />}
    </>
  );
}

async function Usuarios({ emp, eu }: { emp: string; eu: string }) {
  const [usuarios, filiais] = await Promise.all([
    db.usuario.findMany({ where: { empresaId: emp }, orderBy: [{ ativo: "desc" }, { nome: "asc" }], include: { papeis: { include: { filial: true } }, sessoes: { orderBy: { ultimoUso: "desc" }, take: 1 }, _count: { select: { contasResp: true } } } }),
    db.filial.findMany({ where: { empresaId: emp }, orderBy: { nome: "asc" } }),
  ]);
  const ativos = usuarios.filter((x) => x.ativo);
  const optFiliais = <><option value="">Todas as filiais</option>{filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}</>;
  const optPerfis = PERFIS.map((p) => <option key={p} value={p}>{NOME_PERFIL[p]}</option>);
  return (
    <div className="space-y-4">
      <Card sem_padding>
        <ul className="divide-y divide-slate-100 dark:divide-marinho-800">{usuarios.map((x) => {
          const bloqueado = x.bloqueadoAte && x.bloqueadoAte > new Date();
          return (
            <li key={x.id} className={cx("px-4 py-3", !x.ativo && "opacity-60")}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{x.nome}</span><span className="text-sm text-slate-500">{x.email}</span>
                {!x.ativo && <Selo>Desativado</Selo>}{bloqueado && <Selo tom="vermelho">Bloqueado por tentativas</Selo>}
                {x.totpAtivo ? <Selo tom="verde">2FA ativo</Selo> : <Selo tom="ambar">Sem 2FA</Selo>}
                <span className="ml-auto text-xs text-slate-500">Último acesso: {x.sessoes[0] ? fmtDataHoraSP(x.sessoes[0].ultimoUso) : "nunca"}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">{x.papeis.map((p) => (
                <form key={p.id} action={A.removerPapel} className="inline-flex items-center gap-1 rounded-full bg-marinho-50 py-0.5 pl-2.5 pr-1 text-xs font-semibold text-marinho-800 dark:bg-marinho-800 dark:text-marinho-100">
                  <input type="hidden" name="papelId" value={p.id} />{NOME_PERFIL[p.perfil]} · {p.filial?.nome ?? "todas as filiais"}
                  {x.papeis.length > 1 && <button className="rounded-full px-1.5 hover:bg-marinho-200 dark:hover:bg-marinho-700" aria-label="Remover perfil" title="Remover perfil">×</button>}
                </form>))}</div>
              {x.ativo && (
                <details className="mt-2"><summary className="cursor-pointer text-sm font-semibold text-marinho-700 dark:text-marinho-200">Gerenciar</summary>
                  <div className="mt-3 grid gap-4 lg:grid-cols-3">
                    <form action={A.adicionarPapel} className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-marinho-900/60"><p className="text-sm font-semibold">Adicionar perfil</p><input type="hidden" name="usuarioId" value={x.id} />
                      <select name="perfil" className="campo !py-1.5">{optPerfis}</select><select name="filialId" className="campo !py-1.5">{optFiliais}</select><Botao variante="secundario" className="!py-1.5">Adicionar</Botao></form>
                    <form action={A.redefinirAcesso} className="space-y-2 rounded-lg bg-slate-50 p-3 dark:bg-marinho-900/60"><p className="text-sm font-semibold">Redefinir acesso</p><input type="hidden" name="usuarioId" value={x.id} />
                      <input name="senha" type="password" autoComplete="new-password" placeholder="Nova senha (opcional)" className="campo !py-1.5" />
                      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="zerar2fa" /> Zerar 2FA (celular perdido)</label>
                      <Botao variante="secundario" className="!py-1.5">Redefinir e desbloquear</Botao></form>
                    {x.id !== eu && <form action={A.desativarUsuario} className="space-y-2 rounded-lg bg-red-50 p-3 dark:bg-red-950/40"><p className="text-sm font-semibold">Desativar</p><input type="hidden" name="usuarioId" value={x.id} />
                      <p className="text-xs text-slate-600 dark:text-slate-300">{x._count.contasResp} conta(s) sob responsabilidade. Quem assume as abertas e as filiais?</p>
                      <select name="herdeiroId" className="campo !py-1.5"><option value="">Escolha…</option>{ativos.filter((y) => y.id !== x.id).map((y) => <option key={y.id} value={y.id}>{y.nome}</option>)}</select>
                      <Botao variante="perigo" className="!py-1.5">Desativar e transferir</Botao></form>}
                  </div>
                </details>)}
              {!x.ativo && <form action={A.reativarUsuario} className="mt-2"><input type="hidden" name="usuarioId" value={x.id} /><Botao variante="secundario" className="!py-1">Reativar</Botao></form>}
            </li>);
        })}</ul>
      </Card>
      <Card titulo="Novo usuário">
        <form action={A.novoUsuario} className="grid gap-3 md:grid-cols-3">
          <Campo rotulo="Nome"><input name="nome" required className="campo" /></Campo>
          <Campo rotulo="E-mail"><input name="email" type="email" required className="campo" /></Campo>
          <Campo rotulo="Telefone (WhatsApp, fase 2)"><input name="telefone" className="campo" /></Campo>
          <Campo rotulo="Perfil"><select name="perfil" className="campo" defaultValue="ASSISTENTE">{optPerfis}</select></Campo>
          <Campo rotulo="Filial"><select name="filialId" className="campo">{optFiliais}</select></Campo>
          <Campo rotulo="Senha inicial" ajuda="Mínimo 10 caracteres, com maiúsculas, minúsculas e números."><input name="senha" type="password" autoComplete="new-password" required className="campo" /></Campo>
          <div className="md:col-span-3"><Botao>Criar usuário</Botao></div>
        </form>
      </Card>
    </div>
  );
}

async function Ausencias({ emp }: { emp: string }) {
  const hoje = hojeSP();
  const [ausencias, usuarios] = await Promise.all([
    db.ausencia.findMany({ where: { usuario: { empresaId: emp } }, orderBy: { inicio: "desc" }, take: 50, include: { usuario: true, substituto: true } }),
    db.usuario.findMany({ where: { empresaId: emp, ativo: true }, orderBy: { nome: "asc" } }),
  ]);
  const opts = usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Card sem_padding>{ausencias.length ? <table className="tabela"><thead><tr><th>Pessoa</th><th>Período</th><th>Substituto</th><th>Motivo</th><th /></tr></thead>
        <tbody>{ausencias.map((a) => {
          const agora = a.inicio <= hoje && a.fim >= hoje;
          return <tr key={a.id}><td className="font-semibold">{a.usuario.nome}</td><td className="whitespace-nowrap">{fmtDia(a.inicio)} a {fmtDia(a.fim)} {agora && <Selo tom="azul">agora</Selo>}</td><td>{a.substituto.nome}</td><td>{a.motivo}</td>
            <td className="text-right">{a.fim >= hoje && <form action={A.removerAusencia}><input type="hidden" name="id" value={a.id} /><Botao variante="fantasma" className="!px-2 !py-1 text-xs">Remover</Botao></form>}</td></tr>;
        })}</tbody></table> : <Vazio>Nenhuma ausência registrada.</Vazio>}</Card>
      <Card titulo="Registrar férias ou ausência">
        <form action={A.novaAusencia} className="space-y-3">
          <Campo rotulo="Quem vai se ausentar"><select name="usuarioId" className="campo">{opts}</select></Campo>
          <Campo rotulo="Quem substitui"><select name="substitutoId" className="campo">{opts}</select></Campo>
          <div className="grid grid-cols-2 gap-2"><Campo rotulo="De"><input type="date" name="inicio" required className="campo" /></Campo><Campo rotulo="Até"><input type="date" name="fim" required className="campo" /></Campo></div>
          <Campo rotulo="Motivo"><input name="motivo" defaultValue="Férias" className="campo" /></Campo>
          <Botao>Registrar</Botao>
        </form>
      </Card>
    </div>
  );
}

async function Alcadas({ emp }: { emp: string }) {
  const [regras, categorias, filiais] = await Promise.all([
    db.regraAprovacao.findMany({ where: { empresaId: emp }, orderBy: [{ ativa: "desc" }, { valorMinimo: "asc" }, { nivel: "asc" }], include: { categoria: true } }),
    db.categoria.findMany({ where: { empresaId: emp }, orderBy: { nome: "asc" } }),
    db.filial.findMany({ where: { empresaId: emp }, orderBy: { nome: "asc" } }),
  ]);
  const nomeFilial = new Map(filiais.map((f) => [f.id, f.nome]));
  return (
    <div className="space-y-4">
      <Aviso>Cada conta exige todas as alçadas ativas que se aplicam ao seu valor, categoria e filial, em ordem de nível. Quem lançou a conta não pode aprová-la, e a mesma pessoa não aprova dois níveis da mesma conta. Mudanças valem para contas lançadas depois.</Aviso>
      <Card sem_padding><table className="tabela"><thead><tr><th>Alçada</th><th className="text-right">A partir de</th><th>Nível</th><th>Quem aprova (mínimo)</th><th>Vale para</th><th>Situação</th><th /></tr></thead>
        <tbody>{regras.map((r) => <tr key={r.id} className={r.ativa ? "" : "opacity-60"}><td className="font-semibold">{r.nome}</td><td className="text-right tabular-nums">{brl(r.valorMinimo)}</td><td>{r.nivel}</td><td>{NOME_PERFIL[r.perfilMinimo]}</td>
          <td>{[r.categoria?.nome, r.filialId ? nomeFilial.get(r.filialId) : null].filter(Boolean).join(" · ") || "Todas as contas"}</td><td>{r.ativa ? <Selo tom="verde">Ativa</Selo> : <Selo>Inativa</Selo>}</td>
          <td><form action={A.alternarAlcada}><input type="hidden" name="id" value={r.id} /><Botao variante="fantasma" className="!px-2 !py-1 text-xs">{r.ativa ? "Desativar" : "Ativar"}</Botao></form></td></tr>)}</tbody></table></Card>
      <Card titulo="Nova alçada">
        <form action={A.novaAlcada} className="grid gap-3 md:grid-cols-3">
          <Campo rotulo="Nome"><input name="nome" required className="campo" placeholder="Ex.: Combustível acima de R$ 10 mil" /></Campo>
          <Campo rotulo="Valor a partir de (R$)"><input name="valorMinimo" required className="campo" inputMode="decimal" /></Campo>
          <Campo rotulo="Nível"><input name="nivel" type="number" min={1} max={5} defaultValue={1} className="campo" /></Campo>
          <Campo rotulo="Perfil mínimo"><select name="perfilMinimo" className="campo" defaultValue="GESTOR">{(["ANALISTA", "GESTOR", "DIRETORIA", "ADMIN"] as Perfil[]).map((p) => <option key={p} value={p}>{NOME_PERFIL[p]}</option>)}</select></Campo>
          <Campo rotulo="Só para a categoria"><select name="categoriaId" className="campo"><option value="">Todas</option>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Campo>
          <Campo rotulo="Só para a filial"><select name="filialId" className="campo"><option value="">Todas</option>{filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}</select></Campo>
          <div className="md:col-span-3"><Botao>Criar alçada</Botao></div>
        </form>
      </Card>
    </div>
  );
}

async function Parametros({ emp }: { emp: string }) {
  const c = await db.configuracao.findUniqueOrThrow({ where: { empresaId: emp } });
  const n = (v: unknown) => Number(v).toString().replace(".", ",");
  return (
    <Card>
      <form action={A.salvarParametros} className="grid gap-4 md:grid-cols-2">
        <Campo rotulo="Lembretes (dias antes do vencimento)" ajuda="Separados por vírgula. O 0 (dia do vencimento) é obrigatório. Depois do vencimento os avisos são diários."><input name="diasLembrete" defaultValue={c.diasLembrete.join(", ")} className="campo" /></Campo>
        <Campo rotulo="Hora limite para a importação diária do SSW" ajuda="Se até essa hora não houver importação no dia útil, abre alerta crítico."><input name="horaLimiteImportacaoSsw" type="number" min={6} max={20} defaultValue={c.horaLimiteImportacaoSsw} className="campo" /></Campo>
        <Campo rotulo="Avisar o gestor após quantos dias de atraso"><input name="escalarSupervisorDiasAtraso" type="number" min={0} defaultValue={c.escalarSupervisorDiasAtraso} className="campo" /></Campo>
        <Campo rotulo="Avisar a diretoria após quantos dias de atraso"><input name="escalarDiretoriaDiasAtraso" type="number" min={0} defaultValue={c.escalarDiretoriaDiasAtraso} className="campo" /></Campo>
        <Campo rotulo="Conferência dupla a partir de (R$)" ajuda="Pagamentos a partir desse valor precisam ser conferidos por uma segunda pessoa."><input name="limiteConferenciaDupla" defaultValue={n(c.limiteConferenciaDupla)} className="campo" /></Campo>
        <Campo rotulo="Alerta de concentração de pagamentos no dia (R$)"><input name="limiteConcentracaoDia" defaultValue={n(c.limiteConcentracaoDia)} className="campo" /></Campo>
        <Campo rotulo="Alerta de conta sem documento após (dias)"><input name="diasSemDocumentoAlerta" type="number" min={0} defaultValue={c.diasSemDocumentoAlerta} className="campo" /></Campo>
        <Campo rotulo="Alerta de pagamento sem confirmação do banco após (dias)"><input name="diasSemConfirmacaoBanco" type="number" min={0} defaultValue={c.diasSemConfirmacaoBanco} className="campo" /></Campo>
        <Campo rotulo="Valor fora do padrão quando passar de (× a média)" ajuda="Ex.: 1,5 = 50% acima da média das últimas 6 contas do fornecedor."><input name="fatorValorForaPadrao" defaultValue={n(c.fatorValorForaPadrao)} className="campo" /></Campo>
        <label className="flex items-start gap-2 text-sm md:col-span-2"><input type="checkbox" name="baixaPorConciliacaoSsw" defaultChecked={c.baixaPorConciliacaoSsw} className="mt-1" />
          <span><b>Baixar a conta quando o SSW mostrar a parcela liquidada e conciliada com o extrato</b> (relatório de despesas). A evidência é o banco e a data do extrato informados pelo SSW, e cada baixa fica na auditoria. Desligado, a central só avisa e alguém confirma com o comprovante.</span></label>
        <fieldset className="md:col-span-2"><legend className="rotulo">Perfis que precisam de verificação em duas etapas (2FA)</legend>
          <div className="flex flex-wrap gap-4">{PERFIS.map((p) => <label key={p} className="flex items-center gap-2 text-sm"><input type="checkbox" name={`2fa_${p}`} defaultChecked={c.exigir2faPerfis.includes(p)} disabled={p === "ADMIN"} />{NOME_PERFIL[p]}</label>)}
            <input type="hidden" name="2fa_ADMIN" value="on" /></div></fieldset>
        <div className="md:col-span-2"><Botao>Salvar parâmetros</Botao></div>
      </form>
    </Card>
  );
}
