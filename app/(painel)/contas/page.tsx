import { exigirPermissao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, BotaoLink, Flash } from "@/components/ui";
import { TabelaContas } from "@/components/tabela-contas";
import { FiltrosContasForm } from "@/components/filtros-contas";
import { whereContas, INCLUDE_LISTA, opcoesFiltro, type FiltrosContas } from "@/lib/consultas";
import { brl } from "@/lib/datas";
import { pode } from "@/lib/permissoes";

export const metadata = { title: "Contas a pagar" };
const POR_PAGINA = 50;

export default async function Contas({ searchParams }: { searchParams: Promise<FiltrosContas & { ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const u = await exigirPermissao("conta.ver");
  const where = whereContas(u.empresaId, u.filiais, sp);
  const pagina = Math.max(1, Number(sp.pagina ?? 1));
  const ordem = sp.ordem === "valor" ? [{ valor: "desc" as const }] : sp.ordem === "recentes" ? [{ criadoEm: "desc" as const }] : [{ vencimentoEfetivo: "asc" as const }, { valor: "desc" as const }];
  const [contas, total, soma, op] = await Promise.all([
    db.conta.findMany({ where, include: INCLUDE_LISTA, orderBy: ordem, skip: (pagina - 1) * POR_PAGINA, take: POR_PAGINA }),
    db.conta.count({ where }),
    db.conta.aggregate({ where, _sum: { valor: true } }),
    opcoesFiltro(u.empresaId, u.filiais),
  ]);
  const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && !["ok", "erro", "pagina"].includes(k)) as [string, string][]);
  const paginas = Math.ceil(total / POR_PAGINA);
  return (
    <>
      <Cabecalho titulo="Contas a pagar" subtitulo={`${total} conta(s) · ${brl(soma._sum.valor ?? 0)}`}
        acoes={<>
          <BotaoLink variante="secundario" href={`/api/relatorios/contas?formato=xlsx&${qs}`}>Excel</BotaoLink>
          <BotaoLink variante="secundario" href={`/api/relatorios/contas?formato=csv&${qs}`}>CSV</BotaoLink>
          <BotaoLink variante="secundario" href={`/api/relatorios/contas?formato=pdf&${qs}`}>PDF</BotaoLink>
          {pode(u.papeis, "conta.criar") && <BotaoLink href="/contas/nova">+ Nova conta</BotaoLink>}
        </>} />
      <Flash sp={sp} />
      <FiltrosContasForm f={sp} filiais={op.filiais} categorias={op.categorias} fornecedores={op.fornecedores} usuarios={op.usuarios} />
      <Card sem_padding>
        <div className="flex items-center justify-end gap-2 border-b border-slate-100 px-4 py-2 text-xs dark:border-marinho-800">
          Ordenar:
          {[["", "Vencimento"], ["valor", "Maior valor"], ["recentes", "Mais recentes"]].map(([k, r]) => {
            const q = new URLSearchParams(qs); if (k) q.set("ordem", k); else q.delete("ordem");
            return <a key={k} href={`/contas?${q}`} className={`rounded px-2 py-1 font-semibold ${(sp.ordem ?? "") === k ? "bg-marinho-700 text-white" : "hover:bg-slate-100 dark:hover:bg-marinho-800"}`}>{r}</a>;
          })}
        </div>
        <TabelaContas contas={contas} />
        {paginas > 1 && (
          <div className="flex items-center justify-between px-4 py-3 text-sm">
            <span>Página {pagina} de {paginas}</span>
            <div className="flex gap-2">
              {pagina > 1 && <a className="font-semibold text-marinho-600" href={`/contas?${qs}&pagina=${pagina - 1}`}>← Anterior</a>}
              {pagina < paginas && <a className="font-semibold text-marinho-600" href={`/contas?${qs}&pagina=${pagina + 1}`}>Próxima →</a>}
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
