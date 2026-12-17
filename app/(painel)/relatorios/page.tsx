import Link from "next/link";
import { exigirPagina } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { pode } from "@/lib/permissoes";
import { Cabecalho, Card, Botao, BotaoLink, Vazio, cx } from "@/components/ui";
import { montarRelatorio, RELATORIOS, type TipoRelatorio } from "@/lib/relatorios";
import { textoCelula } from "@/lib/exportar";
import { hojeSP, iso, somarDias } from "@/lib/datas";

export const metadata = { title: "Relatórios" };
const SEM_PERIODO = ["vencidas", "evolucao", "previsao"];

export default async function Relatorios({ searchParams }: { searchParams: Promise<{ tipo?: string; de?: string; ate?: string; filial?: string }> }) {
  const sp = await searchParams;
  const u = await exigirPagina("relatorio.ver");
  const podeAuditoria = pode(u.papeis, "auditoria.ver");
  const tipos = (Object.keys(RELATORIOS) as (keyof typeof RELATORIOS)[]).filter((t) => t !== "alteracoes" || podeAuditoria);
  const tipo = (tipos.includes(sp.tipo as never) ? sp.tipo : "pagas") as TipoRelatorio;
  const hoje = hojeSP();
  const filtros = { de: sp.de || iso(somarDias(hoje, -90)), ate: sp.ate || iso(hoje), filial: sp.filial || "" };
  const [r, filiais] = await Promise.all([
    montarRelatorio(tipo, { empresaId: u.empresaId, filiais: u.filiais }, filtros),
    db.filial.findMany({ where: { empresaId: u.empresaId, ...(u.filiais ? { id: { in: u.filiais } } : {}) }, orderBy: { nome: "asc" } }),
  ]);
  const qs = new URLSearchParams({ ...filtros }).toString();
  const alinhaDir = (t?: string) => t === "moeda" || t === "numero" || t === "pct";
  return (
    <>
      <Cabecalho titulo="Relatórios" subtitulo="Todos exportam para Excel, CSV e PDF. Cada exportação fica registrada na auditoria." />
      <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        <nav className="space-y-1" aria-label="Relatórios">
          {tipos.map((t) => (
            <Link key={t} href={`/relatorios?tipo=${t}&${qs}`} className={cx("block rounded-lg px-3 py-2 text-sm", t === tipo ? "bg-marinho-700 text-white" : "hover:bg-white dark:hover:bg-marinho-900")}>
              <span className="font-semibold">{RELATORIOS[t].nome}</span>
              <span className={cx("block text-xs", t === tipo ? "text-marinho-100" : "text-slate-500")}>{RELATORIOS[t].descricao}</span>
            </Link>
          ))}
        </nav>
        <div className="min-w-0 space-y-4">
          <Card>
            <form className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="tipo" value={tipo} />
              {!SEM_PERIODO.includes(tipo) && <>
                <label className="text-sm"><span className="rotulo">De</span><input type="date" name="de" defaultValue={filtros.de} className="campo" /></label>
                <label className="text-sm"><span className="rotulo">Até</span><input type="date" name="ate" defaultValue={filtros.ate} className="campo" /></label>
              </>}
              <label className="text-sm"><span className="rotulo">Filial</span>
                <select name="filial" defaultValue={filtros.filial} className="campo"><option value="">Todas</option>{filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}</select></label>
              <Botao variante="secundario">Aplicar</Botao>
              <div className="ml-auto flex gap-2">
                {(["xlsx", "csv", "pdf"] as const).map((f) => <BotaoLink key={f} variante="secundario" prefetch={false} href={`/api/relatorios/${tipo}?formato=${f}&${qs}`}>{f === "xlsx" ? "Excel" : f.toUpperCase()}</BotaoLink>)}
              </div>
            </form>
          </Card>
          <Card titulo={r.titulo} acao={<span className="text-xs text-slate-500">{r.subtitulo}</span>} sem_padding>
            {r.linhas.length ? (
              <div className="max-h-[65vh] overflow-auto">
                <table className="tabela">
                  <thead className="sticky top-0"><tr>{r.colunas.map((c) => <th key={c.chave} className={alinhaDir(c.tipo) ? "text-right" : ""}>{c.rotulo}</th>)}</tr></thead>
                  <tbody>
                    {r.linhas.slice(0, 300).map((l, i) => <tr key={i}>{r.colunas.map((c) => <td key={c.chave} className={cx(alinhaDir(c.tipo) && "text-right tabular-nums", (c.chave === "antes" || c.chave === "depois") && "max-w-xs truncate font-mono text-xs")}>{textoCelula(c, l[c.chave] ?? null)}</td>)}</tr>)}
                    {r.totais && <tr className="font-bold">{r.colunas.map((c) => <td key={c.chave} className={alinhaDir(c.tipo) ? "text-right tabular-nums" : ""}>{textoCelula(c, r.totais![c.chave] ?? null)}</td>)}</tr>}
                  </tbody>
                </table>
                {r.linhas.length > 300 && <p className="px-4 py-2 text-xs text-slate-500">Mostrando 300 de {r.linhas.length} linhas. A exportação traz todas.</p>}
              </div>
            ) : <Vazio>Nenhum registro para esses filtros.</Vazio>}
          </Card>
        </div>
      </div>
    </>
  );
}
