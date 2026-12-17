import Link from "next/link";
import { exigirPagina } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { verificarCadeia } from "@/lib/auditoria";
import { Cabecalho, Card, Botao, Aviso, Vazio, Selo } from "@/components/ui";
import { fmtDataHoraSP, dia, somarDias } from "@/lib/datas";

export const metadata = { title: "Auditoria" };
const POR_PAGINA = 50;

export default async function Auditoria({ searchParams }: { searchParams: Promise<{ usuario?: string; acao?: string; entidade?: string; de?: string; ate?: string; pagina?: string; verificar?: string }> }) {
  const sp = await searchParams;
  const u = await exigirPagina("auditoria.ver");
  const pagina = Math.max(1, Number(sp.pagina) || 1);
  const where = {
    OR: [{ empresaId: u.empresaId }, { empresaId: null }],
    ...(sp.usuario ? { usuarioNome: { contains: sp.usuario, mode: "insensitive" as const } } : {}),
    ...(sp.acao ? { acao: sp.acao } : {}),
    ...(sp.entidade ? { entidade: sp.entidade } : {}),
    ...(sp.de || sp.ate ? { criadoEm: { ...(sp.de ? { gte: new Date(`${sp.de}T03:00:00Z`) } : {}), ...(sp.ate ? { lt: new Date(`${somarDias(dia(sp.ate), 1).toISOString().slice(0, 10)}T03:00:00Z`) } : {}) } } : {}),
  };
  const [regs, total, acoes, entidades, cadeia] = await Promise.all([
    db.auditoria.findMany({ where, orderBy: { id: "desc" }, take: POR_PAGINA, skip: (pagina - 1) * POR_PAGINA }),
    db.auditoria.count({ where }),
    db.auditoria.findMany({ distinct: ["acao"], select: { acao: true }, orderBy: { acao: "asc" } }),
    db.auditoria.findMany({ distinct: ["entidade"], select: { entidade: true }, orderBy: { entidade: "asc" } }),
    sp.verificar ? verificarCadeia(db) : null,
  ]);
  const qs = (p: number) => new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([k, v]) => v && k !== "pagina" && k !== "verificar")), pagina: String(p) }).toString();
  return (
    <>
      <Cabecalho titulo="Trilha de auditoria" subtitulo="Somente inclusão: o banco de dados recusa alterar ou apagar registros, e cada registro carrega o resumo criptográfico do anterior." />
      {cadeia ? (cadeia.ok
        ? <Aviso tom="verde" titulo="Cadeia íntegra">{cadeia.total.toLocaleString("pt-BR")} registros conferidos. Nenhum foi alterado ou removido.</Aviso>
        : <Aviso tom="vermelho" titulo="Cadeia QUEBRADA">O registro #{cadeia.quebraEm} não confere com o anterior. Isso indica adulteração direta no banco de dados. Acione a TI e preserve o backup.</Aviso>)
        : <div className="mb-4"><Link href={`/auditoria?${qs(pagina)}&verificar=1`} className="text-sm font-semibold text-marinho-700 underline dark:text-marinho-200">Verificar a integridade de toda a trilha</Link></div>}
      <Card className="my-4">
        <form className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_150px_150px_auto] md:items-end">
          <label><span className="rotulo">Usuário</span><input name="usuario" defaultValue={sp.usuario} className="campo" /></label>
          <label><span className="rotulo">Ação</span><select name="acao" defaultValue={sp.acao ?? ""} className="campo"><option value="">Todas</option>{acoes.map((a) => <option key={a.acao}>{a.acao}</option>)}</select></label>
          <label><span className="rotulo">Entidade</span><select name="entidade" defaultValue={sp.entidade ?? ""} className="campo"><option value="">Todas</option>{entidades.map((a) => <option key={a.entidade}>{a.entidade}</option>)}</select></label>
          <label><span className="rotulo">De</span><input type="date" name="de" defaultValue={sp.de} className="campo" /></label>
          <label><span className="rotulo">Até</span><input type="date" name="ate" defaultValue={sp.ate} className="campo" /></label>
          <Botao variante="secundario">Filtrar</Botao>
        </form>
      </Card>
      <Card sem_padding titulo={`${total.toLocaleString("pt-BR")} registros`}>
        {regs.length ? <div className="overflow-x-auto"><table className="tabela">
          <thead><tr><th>#</th><th>Quando</th><th>Quem</th><th>Ação</th><th>Alvo</th><th>Antes → depois</th><th>IP</th></tr></thead>
          <tbody>{regs.map((r) => (
            <tr key={r.id.toString()} className="align-top">
              <td className="font-mono text-xs text-slate-500">{r.id.toString()}</td>
              <td className="whitespace-nowrap text-xs">{fmtDataHoraSP(r.criadoEm)}</td>
              <td className="whitespace-nowrap">{r.usuarioNome ?? "—"}</td>
              <td><Selo tom={r.acao.includes("NEGADO") || r.acao.includes("FALHA") ? "vermelho" : r.acao.includes("BANCARIO") ? "ambar" : "cinza"}>{r.acao}</Selo></td>
              <td className="text-xs">{r.entidade}{r.entidadeId ? <>{" "}{r.entidade === "Conta" ? <Link className="font-mono underline" href={`/contas/${r.entidadeId}`}>{r.entidadeId.slice(-8)}</Link> : <span className="font-mono">{r.entidadeId.slice(-12)}</span>}</> : null}</td>
              <td className="max-w-md">
                {(r.antes || r.depois) ? <details><summary className="cursor-pointer text-xs text-marinho-700 dark:text-marinho-200">ver dados</summary>
                  <div className="mt-1 grid gap-1 text-[11px]">{r.antes != null && <pre className="overflow-x-auto rounded bg-red-50 p-2 dark:bg-red-950/40">{JSON.stringify(r.antes, null, 1)}</pre>}{r.depois != null && <pre className="overflow-x-auto rounded bg-green-50 p-2 dark:bg-green-950/40">{JSON.stringify(r.depois, null, 1)}</pre>}</div>
                </details> : <span className="text-xs text-slate-400">—</span>}
              </td>
              <td className="font-mono text-xs text-slate-500">{r.ip ?? ""}</td>
            </tr>))}</tbody></table></div> : <Vazio>Nenhum registro para esses filtros.</Vazio>}
        <div className="flex items-center justify-between px-4 py-3 text-sm">
          <span className="text-slate-500">Página {pagina} de {Math.max(1, Math.ceil(total / POR_PAGINA))}</span>
          <div className="flex gap-2">{pagina > 1 && <Link className="font-semibold underline" href={`/auditoria?${qs(pagina - 1)}`}>Anterior</Link>}{pagina * POR_PAGINA < total && <Link className="font-semibold underline" href={`/auditoria?${qs(pagina + 1)}`}>Próxima</Link>}</div>
        </div>
      </Card>
    </>
  );
}
