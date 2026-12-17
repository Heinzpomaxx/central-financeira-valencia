import Link from "next/link";
import { exigirUsuario, filtroFilial } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, Selo } from "@/components/ui";
import { TabelaContas } from "@/components/tabela-contas";
import { brl, dia, iso, hojeSP, somarDias, fmtDia } from "@/lib/datas";
import { INCLUDE_LISTA } from "@/lib/consultas";
import { condicaoPrazo } from "@/lib/dominio/contas";
import { cx } from "@/components/ui";

export const metadata = { title: "Calendário financeiro" };
type Vista = "dia" | "semana" | "mes" | "ano";
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const compacto = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace(".", ",")} mi` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : `${Math.round(v)}`);

export default async function Calendario({ searchParams }: { searchParams: Promise<{ vista?: Vista; data?: string; filial?: string; situacao?: string }> }) {
  const sp = await searchParams;
  const u = await exigirUsuario();
  const hoje = hojeSP();
  const vista: Vista = sp.vista ?? "mes";
  const ref = sp.data ? dia(sp.data) : hoje;
  const a = ref.getUTCFullYear(), m = ref.getUTCMonth();

  let ini: Date, fim: Date;
  if (vista === "dia") { ini = ref; fim = ref; }
  else if (vista === "semana") { ini = somarDias(ref, -ref.getUTCDay()); fim = somarDias(ini, 6); }
  else if (vista === "mes") { const p = new Date(Date.UTC(a, m, 1)); ini = somarDias(p, -p.getUTCDay()); fim = somarDias(ini, 41); }
  else { ini = new Date(Date.UTC(a, 0, 1)); fim = new Date(Date.UTC(a, 11, 31)); }

  const where = {
    empresaId: u.empresaId, ...filtroFilial(u.filiais), ...(sp.filial ? { filialId: sp.filial } : {}),
    situacao: sp.situacao === "todas" ? { not: "CANCELADA" as const } : { notIn: ["CANCELADA" as const, "PAGA" as const] },
    vencimentoEfetivo: { gte: ini, lte: fim },
  };
  const [contas, cfg, feriados, filiais] = await Promise.all([
    db.conta.findMany({ where, include: INCLUDE_LISTA, orderBy: [{ vencimentoEfetivo: "asc" }, { valor: "desc" }] }),
    db.configuracao.findUnique({ where: { empresaId: u.empresaId } }),
    db.feriado.findMany({ where: { data: { gte: ini, lte: fim }, abrangencia: { in: ["NACIONAL", "BANCARIO"] } } }),
    db.filial.findMany({ where: { empresaId: u.empresaId, ...(u.filiais ? { id: { in: u.filiais } } : {}) }, orderBy: { nome: "asc" } }),
  ]);
  const limite = Number(cfg?.limiteConcentracaoDia ?? 50000);
  const porDia = new Map<string, typeof contas>();
  for (const c of contas) porDia.set(iso(c.vencimentoEfetivo), [...(porDia.get(iso(c.vencimentoEfetivo)) ?? []), c]);
  const total = (k: string) => (porDia.get(k) ?? []).reduce((s, c) => s + Number(c.valor), 0);
  const maxDia = Math.max(1, ...[...porDia.keys()].map(total));
  const ferMap = new Map(feriados.map((f) => [iso(f.data), f.nome]));

  const desloca = (n: number) => {
    if (vista === "dia") return iso(somarDias(ref, n));
    if (vista === "semana") return iso(somarDias(ref, 7 * n));
    if (vista === "mes") return iso(new Date(Date.UTC(a, m + n, 1)));
    return iso(new Date(Date.UTC(a + n, 0, 1)));
  };
  const link = (o: Partial<{ vista: Vista; data: string }>) => {
    const q = new URLSearchParams({ vista: o.vista ?? vista, data: o.data ?? iso(ref), ...(sp.filial ? { filial: sp.filial } : {}), ...(sp.situacao ? { situacao: sp.situacao } : {}) });
    return `/calendario?${q}`;
  };
  const titulo = vista === "dia" ? fmtDia(ref) : vista === "semana" ? `${fmtDia(ini)} a ${fmtDia(fim)}` : vista === "mes" ? `${MESES[m]} de ${a}` : String(a);

  const intensidade = (v: number) => (v <= 0 ? 0 : 0.08 + 0.42 * Math.min(1, v / maxDia));
  const Celula = ({ d, mini = false }: { d: Date; mini?: boolean }) => {
    const k = iso(d);
    const l = porDia.get(k) ?? [];
    const t = total(k);
    const fora = vista === "mes" && d.getUTCMonth() !== m;
    const fds = d.getUTCDay() === 0 || d.getUTCDay() === 6;
    const vencida = l.some((c) => condicaoPrazo(c, hoje) === "VENCIDA");
    const excesso = t > limite;
    if (mini) {
      return (
        <Link href={link({ vista: "dia", data: k })} title={`${fmtDia(d)}: ${l.length} conta(s), ${brl(t)}${ferMap.get(k) ? ` · ${ferMap.get(k)}` : ""}`}
          className={cx("block aspect-square rounded-[3px] text-[9px] leading-none", excesso && "ring-2 ring-amber-500", k === iso(hoje) && "outline outline-2 outline-verde-500")}
          style={{ backgroundColor: t ? `rgba(26,50,114,${intensidade(t) + 0.1})` : fds || ferMap.get(k) ? "rgba(148,163,184,0.18)" : "rgba(148,163,184,0.07)" }} />
      );
    }
    return (
      <Link href={link({ vista: "dia", data: k })}
        className={cx("relative flex min-h-[112px] flex-col gap-1 border-b border-r border-slate-200 p-1.5 text-xs transition hover:bg-marinho-50 dark:border-marinho-800 dark:hover:bg-marinho-900",
          fora && "opacity-40", (fds || ferMap.get(k)) && "bg-slate-50 dark:bg-marinho-950")}
        style={t ? { boxShadow: `inset 0 -4px 0 rgba(26,50,114,${intensidade(t) + 0.15})` } : undefined}>
        <div className="flex items-center justify-between">
          <span className={cx("num text-sm font-bold", k === iso(hoje) && "rounded bg-verde-500 px-1.5 text-white")}>{d.getUTCDate()}</span>
          {t > 0 && <span className={cx("num font-bold", excesso ? "text-amber-600" : "text-marinho-700 dark:text-marinho-200")}>{compacto(t)}</span>}
        </div>
        {ferMap.get(k) && <span className="truncate text-[10px] font-semibold text-slate-500">{ferMap.get(k)}</span>}
        {l.slice(0, 3).map((c) => {
          const p = condicaoPrazo(c, hoje);
          return <span key={c.id} className={cx("truncate rounded px-1 py-0.5", p === "VENCIDA" ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200" : c.situacao === "PAGA" ? "bg-verde-100 text-verde-800 dark:bg-verde-900/30 dark:text-verde-200 line-through" : c.situacao === "AGUARDANDO_APROVACAO" ? "bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-200" : "bg-marinho-50 text-marinho-800 dark:bg-marinho-800 dark:text-marinho-100")}>{c.descricao}</span>;
        })}
        {l.length > 3 && <span className="text-[10px] text-slate-500">+{l.length - 3} conta(s)</span>}
        {(excesso || vencida) && <span className="absolute bottom-1.5 right-1.5 flex gap-1">{excesso && <span title="Concentração acima do limite" className="h-2 w-2 rounded-full bg-amber-500" />}{vencida && <span title="Há conta vencida" className="h-2 w-2 rounded-full bg-red-500" />}</span>}
      </Link>
    );
  };

  const diasDoIntervalo = Array.from({ length: Math.round((fim.getTime() - ini.getTime()) / 864e5) + 1 }, (_, i) => somarDias(ini, i));
  const totalPeriodo = contas.reduce((s, c) => s + Number(c.valor), 0);
  const diasExcesso = [...porDia.keys()].filter((k) => total(k) > limite);

  return (
    <>
      <Cabecalho titulo="Calendário financeiro" subtitulo={`${contas.length} conta(s) · ${brl(totalPeriodo)} no período${diasExcesso.length ? ` · ${diasExcesso.length} dia(s) acima do limite de ${brl(limite)}` : ""}`} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-lg border border-slate-300 dark:border-marinho-700">
          {(["dia", "semana", "mes", "ano"] as Vista[]).map((v) => (
            <Link key={v} href={link({ vista: v })} className={cx("px-3 py-1.5 text-sm font-semibold", v === vista ? "bg-marinho-700 text-white" : "bg-white hover:bg-slate-50 dark:bg-marinho-900")}>{{ dia: "Dia", semana: "Semana", mes: "Mês", ano: "Ano" }[v]}</Link>
          ))}
        </div>
        <Link href={link({ data: desloca(-1) })} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-marinho-700">←</Link>
        <Link href={link({ data: iso(hoje) })} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold dark:border-marinho-700">Hoje</Link>
        <Link href={link({ data: desloca(1) })} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-marinho-700">→</Link>
        <h2 className="ml-2 text-2xl font-bold capitalize text-marinho-700 dark:text-white">{titulo}</h2>
        <form className="ml-auto flex gap-2">
          <input type="hidden" name="vista" value={vista} /><input type="hidden" name="data" value={iso(ref)} />
          <select name="filial" defaultValue={sp.filial ?? ""} className="campo !w-auto"><option value="">Todas as filiais</option>{filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}</select>
          <select name="situacao" defaultValue={sp.situacao ?? ""} className="campo !w-auto"><option value="">Somente em aberto</option><option value="todas">Incluir pagas</option></select>
          <button className="rounded-lg bg-marinho-700 px-3 text-sm font-semibold text-white">Filtrar</button>
        </form>
      </div>

      {vista === "mes" && (
        <Card sem_padding>
          <div className="grid grid-cols-7 border-l border-t border-slate-200 dark:border-marinho-800">
            {SEMANA.map((s) => <div key={s} className="border-b border-r border-slate-200 bg-slate-50 px-2 py-1.5 text-center text-xs font-bold uppercase text-slate-500 dark:border-marinho-800 dark:bg-marinho-900">{s}</div>)}
            {diasDoIntervalo.map((d) => <Celula key={iso(d)} d={d} />)}
          </div>
          <p className="flex flex-wrap gap-4 px-4 py-2 text-xs text-slate-500"><span>Faixa inferior mais escura = mais dinheiro saindo no dia</span><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" /> acima do limite diário</span><span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-500" /> há conta vencida</span><span>Fins de semana e feriados com fundo cinza</span></p>
        </Card>
      )}

      {vista === "semana" && (
        <div className="grid gap-3 md:grid-cols-7">
          {diasDoIntervalo.map((d) => {
            const k = iso(d); const l = porDia.get(k) ?? [];
            return (
              <Card key={k} className={cx(k === iso(hoje) && "ring-2 ring-verde-500")} sem_padding>
                <Link href={link({ vista: "dia", data: k })} className="block border-b border-slate-100 px-3 py-2 dark:border-marinho-800">
                  <p className="text-xs font-bold uppercase text-slate-500">{SEMANA[d.getUTCDay()]} {d.getUTCDate()}</p>
                  <p className={cx("num text-lg font-bold", total(k) > limite && "text-amber-600")}>{brl(total(k))}</p>
                  {ferMap.get(k) && <Selo>{ferMap.get(k)}</Selo>}
                </Link>
                <ul className="space-y-1 p-2">{l.map((c) => (
                  <li key={c.id}><Link href={`/contas/${c.id}`} className="block rounded bg-slate-50 px-2 py-1 text-xs hover:bg-marinho-50 dark:bg-marinho-900"><span className="block truncate font-semibold">{c.descricao}</span><span className="num">{brl(c.valor)}</span></Link></li>
                ))}</ul>
              </Card>
            );
          })}
        </div>
      )}

      {vista === "dia" && (
        <Card titulo={`${contas.length} conta(s) · ${brl(totalPeriodo)}${ferMap.get(iso(ref)) ? ` · ${ferMap.get(iso(ref))}` : ""}`} sem_padding>
          <TabelaContas contas={contas} vazio="Nenhuma conta neste dia." />
        </Card>
      )}

      {vista === "ano" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {MESES.map((nome, mi) => {
            const p = new Date(Date.UTC(a, mi, 1));
            const ultimo = new Date(Date.UTC(a, mi + 1, 0)).getUTCDate();
            const dd = Array.from({ length: ultimo }, (_, i) => new Date(Date.UTC(a, mi, i + 1)));
            const tm = dd.reduce((s, d) => s + total(iso(d)), 0);
            return (
              <Card key={nome}>
                <Link href={link({ vista: "mes", data: iso(p) })} className="mb-2 flex items-baseline justify-between"><span className="titulo text-lg font-bold capitalize">{nome}</span><span className="num text-sm font-semibold">{brl(tm)}</span></Link>
                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: p.getUTCDay() }, (_, i) => <span key={`v${i}`} />)}
                  {dd.map((d) => <Celula key={iso(d)} d={d} mini />)}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
