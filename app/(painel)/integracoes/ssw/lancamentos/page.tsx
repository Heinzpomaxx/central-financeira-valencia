import Link from "next/link";
import { exigirPagina } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { filiaisPermitidas, pode } from "@/lib/permissoes";
import { documentoValido, formatarDocumento } from "@/lib/documentos";
import { Cabecalho, Card, Botao, Flash, Selo, Vazio, Aviso, cx } from "@/components/ui";
import { brl, fmtDia, iso, hojeSP, diferencaDias } from "@/lib/datas";
import { filtroLancamentos } from "@/lib/integracoes/ssw677";
import { criarConta, ignorar, reabrir, ignorarFiltrados } from "./acoes";

export const metadata = { title: "Lançamentos do SSW" };
const POR_PAGINA = 30;
const ABAS = [
  { id: "PENDENTE", rotulo: "Aguardando vencimento" },
  { id: "VINCULADO", rotulo: "Viraram conta" },
  { id: "IGNORADO", rotulo: "Não precisam de conta" },
  { id: "HISTORICO", rotulo: "Histórico" },
] as const;
type Aba = (typeof ABAS)[number]["id"];

export default async function LancamentosSsw({ searchParams }: { searchParams: Promise<{ aba?: string; sigla?: string; q?: string; pagina?: string; ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const u = await exigirPagina("importar.ssw");
  const aba: Aba = (ABAS.find((a) => a.id === sp.aba)?.id ?? "PENDENTE");
  const pagina = Math.max(1, Number(sp.pagina) || 1);
  const permitidas = filiaisPermitidas(u.papeis);
  const termo = sp.q?.trim();
  const where = filtroLancamentos({ empresaId: u.empresaId, situacao: aba, filiais: permitidas, sigla: sp.sigla, termo });
  const [itens, total, porAba, siglas, filiais, categorias, semFilial] = await Promise.all([
    db.lancamentoSsw.findMany({ where, orderBy: aba === "PENDENTE" ? [{ inclusao: "asc" }, { numero: "asc" }] : [{ inclusao: "desc" }], take: POR_PAGINA, skip: (pagina - 1) * POR_PAGINA }),
    db.lancamentoSsw.count({ where }),
    db.lancamentoSsw.groupBy({ by: ["situacao"], where: { empresaId: u.empresaId }, _count: true }),
    db.lancamentoSsw.groupBy({ by: ["sigla"], where: { empresaId: u.empresaId }, _count: true, orderBy: { sigla: "asc" } }),
    db.filial.findMany({ where: { empresaId: u.empresaId, ativa: true }, orderBy: { nome: "asc" }, include: { empresaGrupo: { select: { nome: true } } } }),
    db.categoria.findMany({ where: { empresaId: u.empresaId }, orderBy: { nome: "asc" } }),
    db.lancamentoSsw.groupBy({ by: ["sigla", "cnpjFilial"], where: { empresaId: u.empresaId, filialId: null, situacao: { not: "VINCULADO" } }, _count: true, orderBy: { sigla: "asc" } }),
  ]);
  const contaIds = itens.map((i) => i.contaId).filter((x): x is string => !!x);
  const contas = new Map((await db.conta.findMany({ where: { id: { in: contaIds } }, select: { id: true, vencimento: true, situacao: true } })).map((c) => [c.id, c]));
  const nomeFilial = new Map(filiais.map((f) => [f.id, f.nome]));
  const gruposFilial = [...new Set(filiais.map((f) => f.empresaGrupo.nome))].map((g) => ({ nome: g, filiais: filiais.filter((f) => f.empresaGrupo.nome === g) }));
  const contagem = (s: string) => porAba.find((p) => p.situacao === s)?._count ?? 0;
  const hoje = hojeSP(new Date());
  const qs = (mud: Record<string, string | undefined>) => {
    const base: Record<string, string> = Object.fromEntries(Object.entries({ aba, sigla: sp.sigla, q: sp.q, pagina: String(pagina), ...mud }).filter(([, v]) => v)) as Record<string, string>;
    return `/integracoes/ssw/lancamentos?${new URLSearchParams(base).toString()}`;
  };
  const voltar = qs({});
  const podeCriar = pode(u.papeis, "conta.criar");
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));

  return (
    <>
      <Cabecalho titulo="Lançamentos do SSW" subtitulo="Vindos do relatório 677 (produtos do contas a pagar). O SSW não manda o vencimento nesse relatório: informe aqui para a conta entrar nos avisos." />
      <Flash sp={sp} />
      {semFilial.length > 0 && (
        <Aviso tom="ambar" titulo="Unidades do SSW sem filial">
          {semFilial.map((s) => `${s.sigla}${s.cnpjFilial ? ` (CNPJ ${formatarDocumento(s.cnpjFilial)})` : ""}: ${s._count}`).join(" · ")}. Diga em <Link href="/cadastros?aba=filiais" className="font-semibold underline">Cadastros › Filiais</Link> a
          qual filial cada sigla pertence, ou cadastre o CNPJ do estabelecimento na filial. Os lançamentos que ainda não viraram conta são religados na hora. Até lá, ao criar a conta você escolhe a filial.
        </Aviso>
      )}
      <nav className="my-4 flex flex-wrap gap-1 border-b border-slate-200 dark:border-marinho-800">
        {ABAS.map((a) => (
          <Link key={a.id} href={`/integracoes/ssw/lancamentos?aba=${a.id}`} className={cx("-mb-px border-b-2 px-3 py-2 text-sm font-semibold",
            a.id === aba ? "border-verde-500 text-marinho-800 dark:text-white" : "border-transparent text-slate-500 hover:text-marinho-700")}>
            {a.rotulo} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs tabular-nums dark:bg-marinho-800">{contagem(a.id)}</span>
          </Link>
        ))}
      </nav>
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="aba" value={aba} />
        <label><span className="rotulo">Unidade no SSW</span>
          <select name="sigla" defaultValue={sp.sigla ?? ""} className="campo"><option value="">Todas</option>{siglas.map((s) => <option key={s.sigla} value={s.sigla}>{s.sigla}</option>)}</select></label>
        <label className="min-w-[240px] flex-1"><span className="rotulo">Buscar</span>
          <input name="q" defaultValue={sp.q} placeholder="Fornecedor, CNPJ, evento, nota ou nº do lançamento" className="campo" /></label>
        <Botao variante="secundario">Filtrar</Botao>
      </form>

      {podeCriar && aba === "PENDENTE" && (sp.sigla || termo) && total > 0 && (
        <details className="mb-4 rounded-xl border border-slate-200 bg-white p-3 text-sm dark:border-marinho-800 dark:bg-marinho-900">
          <summary className="cursor-pointer font-semibold text-marinho-700 dark:text-marinho-200">Registrar os {total} lançamentos deste filtro como &quot;não precisam de conta&quot;</summary>
          <form action={ignorarFiltrados} className="mt-2 flex flex-wrap items-end gap-2">
            <input type="hidden" name="sigla" value={sp.sigla ?? ""} /><input type="hidden" name="q" value={termo ?? ""} /><input type="hidden" name="voltar" value={voltar} />
            <input type="hidden" name="esperado" value={total} />
            <label className="min-w-[280px] flex-1"><span className="rotulo">Motivo (vale para todos e fica na auditoria)</span>
              <input name="motivo" required minLength={5} placeholder="Ex.: tarifas debitadas automaticamente pelo banco" className="campo" /></label>
            <Botao variante="secundario">Registrar todos</Botao>
          </form>
        </details>
      )}
      <Card sem_padding>
        {itens.length ? <ul className="divide-y divide-slate-100 dark:divide-marinho-800">{itens.map((l) => {
          const generico = !documentoValido(l.documentoFornecedor);
          const sugerida = categorias.find((c) => c.eventosSsw.includes(l.eventoCodigo));
          const idade = diferencaDias(hoje, l.inclusao);
          const conta = l.contaId ? contas.get(l.contaId) : undefined;
          return (
            <li key={l.id} className="px-4 py-3">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{l.nomeFornecedor} {generico && <Selo tom="ambar">CPF/CNPJ genérico</Selo>}</p>
                  <p className="text-xs text-slate-500">{formatarDocumento(l.documentoFornecedor)} · {l.eventoCodigo} - {l.eventoNome}{l.notaFiscal ? ` · NF ${l.notaFiscal}` : ""}{l.itens > 1 ? ` · ${l.itens} itens` : ""}</p>
                </div>
                <div className="text-right">
                  <p className="font-semibold tabular-nums">{brl(l.valor)}</p>
                  <p className="text-xs text-slate-500">{l.sigla} {l.numero} · {l.filialId ? nomeFilial.get(l.filialId) : <span className="text-amber-700">sem filial</span>} · lançado {fmtDia(l.inclusao)}
                    {aba === "PENDENTE" && l.vencimento && <> · <span className="font-semibold text-marinho-700 dark:text-marinho-200">vence {fmtDia(l.vencimento)} (relatório de despesas)</span></>}
                    {aba === "PENDENTE" && !l.vencimento && idade > 3 && <> · <span className={idade > 10 ? "font-semibold text-red-700" : "text-amber-700"}>há {idade} dias sem vencimento</span></>}</p>
                </div>
              </div>
              {aba === "VINCULADO" && conta && <p className="mt-1 text-sm"><Link href={`/contas/${conta.id}`} className="font-semibold text-marinho-700 underline dark:text-marinho-200">Abrir a conta</Link> · vence {fmtDia(conta.vencimento)}</p>}
              {aba === "IGNORADO" && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Motivo: {l.motivo}</p>}
              {podeCriar && aba === "PENDENTE" && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm font-semibold text-marinho-700 dark:text-marinho-200">Informar vencimento e criar a conta</summary>
                  <form action={criarConta} className="mt-2 grid gap-2 rounded-lg bg-slate-50 p-3 md:grid-cols-4 dark:bg-marinho-900/50">
                    <input type="hidden" name="id" value={l.id} /><input type="hidden" name="voltar" value={voltar} />
                    <label><span className="rotulo">Vencimento</span><input type="date" name="vencimento" required min={iso(l.inclusao)} defaultValue={l.vencimento ? iso(l.vencimento) : undefined} className="campo" /></label>
                    <label><span className="rotulo">Categoria</span>
                      <select name="categoriaId" required defaultValue={sugerida?.id ?? ""} className="campo"><option value="" disabled>Escolha…</option>{categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
                    <label><span className="rotulo">Valor</span><input name="valor" defaultValue={Number(l.valor).toFixed(2).replace(".", ",")} className="campo tabular-nums" /></label>
                    {!l.filialId
                      ? <label><span className="rotulo">Filial</span><select name="filialId" required defaultValue="" className="campo"><option value="" disabled>Escolha…</option>{gruposFilial.map((g) => <optgroup key={g.nome} label={g.nome}>{g.filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}</optgroup>)}</select></label>
                      : <label><span className="rotulo">Descrição (opcional)</span><input name="descricao" placeholder={`${l.eventoNome} — ${l.nomeFornecedor}`} className="campo" /></label>}
                    {generico && <>
                      <label><span className="rotulo">CNPJ/CPF do fornecedor</span><input name="documento" required className="campo" /></label>
                      <label className="md:col-span-2"><span className="rotulo">Nome do fornecedor</span><input name="nomeFornecedor" required className="campo" /></label>
                    </>}
                    <label className="md:col-span-3"><span className="rotulo">Justificativa (só se a central apontar possível duplicidade)</span><input name="justificativa" className="campo" /></label>
                    <div className="flex items-end"><Botao>Criar conta</Botao></div>
                  </form>
                  <form action={ignorar} className="mt-2 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="id" value={l.id} /><input type="hidden" name="voltar" value={voltar} />
                    <label className="min-w-[260px] flex-1"><span className="rotulo">Não precisa de conta? Diga por quê</span><input name="motivo" required minLength={5} placeholder="Ex.: tarifa debitada automaticamente" className="campo" /></label>
                    <Botao variante="secundario">Registrar</Botao>
                  </form>
                </details>
              )}
              {podeCriar && (aba === "IGNORADO" || aba === "HISTORICO") && (
                <form action={reabrir} className="mt-2"><input type="hidden" name="id" value={l.id} /><input type="hidden" name="voltar" value={voltar} />
                  <Botao variante="secundario" className="!py-1 text-xs">Ainda está em aberto: voltar para a fila</Botao></form>
              )}
            </li>
          );
        })}</ul> : <Vazio>{aba === "PENDENTE" ? "Nenhum lançamento aguardando vencimento." : "Nada por aqui."}</Vazio>}
      </Card>
      {paginas > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span>Página {pagina} de {paginas} · {total} lançamentos</span>
          <div className="flex gap-2">
            {pagina > 1 && <Link href={qs({ pagina: String(pagina - 1) })} className="font-semibold underline">Anterior</Link>}
            {pagina < paginas && <Link href={qs({ pagina: String(pagina + 1) })} className="font-semibold underline">Próxima</Link>}
          </div>
        </div>
      )}
    </>
  );
}
