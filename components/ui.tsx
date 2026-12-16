import Link from "next/link";
import type { ReactNode, ComponentProps } from "react";
import type { SituacaoConta } from "@/generated/prisma/enums";
import type { CondicaoPrazo } from "@/lib/dominio/contas";
import { NOME_SITUACAO, NOME_PRAZO } from "@/lib/dominio/contas";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Card({ children, className, titulo, acao, sem_padding }: { children: ReactNode; className?: string; titulo?: ReactNode; acao?: ReactNode; sem_padding?: boolean }) {
  return (
    <section className={cx("rounded-xl border border-slate-200 bg-white shadow-sm dark:border-marinho-800 dark:bg-marinho-900/50", className)}>
      {titulo && (
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-marinho-800">
          <h2 className="text-lg font-semibold text-marinho-700 dark:text-slate-100">{titulo}</h2>
          {acao}
        </header>
      )}
      <div className={sem_padding ? "" : "p-4"}>{children}</div>
    </section>
  );
}

type Variante = "primario" | "secundario" | "perigo" | "sucesso" | "fantasma";
const VAR: Record<Variante, string> = {
  primario: "bg-marinho-700 text-white hover:bg-marinho-800 dark:bg-marinho-500 dark:hover:bg-marinho-400",
  secundario: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-marinho-700 dark:bg-marinho-900 dark:text-slate-200 dark:hover:bg-marinho-800",
  perigo: "bg-red-600 text-white hover:bg-red-700",
  sucesso: "bg-verde-500 text-white hover:bg-verde-600",
  fantasma: "text-marinho-700 hover:bg-marinho-50 dark:text-slate-200 dark:hover:bg-marinho-800",
};
const BASE_BTN = "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap";

export function Botao({ variante = "primario", className, ...p }: ComponentProps<"button"> & { variante?: Variante }) {
  return <button {...p} className={cx(BASE_BTN, VAR[variante], className)} />;
}
export function BotaoLink({ variante = "primario", className, ...p }: ComponentProps<typeof Link> & { variante?: Variante }) {
  return <Link {...p} className={cx(BASE_BTN, VAR[variante], className)} />;
}

type Tom = "cinza" | "azul" | "verde" | "ambar" | "vermelho" | "roxo";
const TOM: Record<Tom, string> = {
  cinza: "bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
  azul: "bg-marinho-50 text-marinho-700 ring-marinho-200 dark:bg-marinho-800 dark:text-marinho-100 dark:ring-marinho-700",
  verde: "bg-verde-50 text-verde-800 ring-verde-200 dark:bg-verde-900/40 dark:text-verde-200 dark:ring-verde-800",
  ambar: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-900/30 dark:text-amber-200 dark:ring-amber-800",
  vermelho: "bg-red-50 text-red-700 ring-red-200 dark:bg-red-900/30 dark:text-red-200 dark:ring-red-800",
  roxo: "bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-900/30 dark:text-violet-200 dark:ring-violet-800",
};
export function Selo({ tom = "cinza", children, className }: { tom?: Tom; children: ReactNode; className?: string }) {
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset whitespace-nowrap", TOM[tom], className)}>{children}</span>;
}

const TOM_SITUACAO: Record<SituacaoConta, Tom> = {
  AGUARDANDO_APROVACAO: "roxo", APROVADA: "azul", PROGRAMADA: "azul", AGUARDANDO_CONFIRMACAO: "ambar",
  PAGA: "verde", EM_CONTESTACAO: "vermelho", CANCELADA: "cinza",
};
export function SeloSituacao({ s }: { s: SituacaoConta }) {
  return <Selo tom={TOM_SITUACAO[s]}>{NOME_SITUACAO[s]}</Selo>;
}
const TOM_PRAZO: Record<CondicaoPrazo, Tom> = { A_VENCER: "cinza", VENCE_HOJE: "ambar", VENCIDA: "vermelho", ENCERRADA: "cinza" };
export function SeloPrazo({ p, dias }: { p: CondicaoPrazo; dias?: number }) {
  if (p === "ENCERRADA") return null;
  const txt = p === "A_VENCER" && dias !== undefined ? (dias === 1 ? "Vence amanhã" : `Em ${dias} dias`) : p === "VENCIDA" && dias !== undefined ? `Vencida há ${-dias} d` : NOME_PRAZO[p];
  return <Selo tom={p === "A_VENCER" && dias !== undefined && dias <= 3 ? "ambar" : TOM_PRAZO[p]}>{txt}</Selo>;
}

export function Simulado({ children = "SIMULADO" }: { children?: ReactNode }) {
  return <span className="inline-flex items-center rounded border border-dashed border-amber-500 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">{children}</span>;
}

export function Cabecalho({ titulo, subtitulo, acoes }: { titulo: ReactNode; subtitulo?: ReactNode; acoes?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-3xl font-bold text-marinho-700 dark:text-white">{titulo}</h1>
        {subtitulo && <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{subtitulo}</p>}
      </div>
      {acoes && <div className="flex flex-wrap items-center gap-2">{acoes}</div>}
    </div>
  );
}

export function Aviso({ tom = "azul", children, titulo }: { tom?: "azul" | "verde" | "ambar" | "vermelho"; children: ReactNode; titulo?: ReactNode }) {
  const c = {
    azul: "border-marinho-200 bg-marinho-50 text-marinho-800 dark:border-marinho-700 dark:bg-marinho-900 dark:text-marinho-100",
    verde: "border-verde-200 bg-verde-50 text-verde-800 dark:border-verde-800 dark:bg-verde-900/30 dark:text-verde-100",
    ambar: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-100",
    vermelho: "border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-900/30 dark:text-red-100",
  }[tom];
  return <div className={cx("mb-4 rounded-lg border px-4 py-3 text-sm", c)}>{titulo && <p className="font-semibold">{titulo}</p>}{children}</div>;
}

export function Flash({ sp }: { sp: { ok?: string; erro?: string } }) {
  return (
    <>
      {sp.ok && <Aviso tom="verde">{sp.ok}</Aviso>}
      {sp.erro && <Aviso tom="vermelho">{sp.erro}</Aviso>}
    </>
  );
}

export function Indicador({ rotulo, valor, detalhe, tom = "azul", href }: { rotulo: string; valor: ReactNode; detalhe?: ReactNode; tom?: "azul" | "verde" | "ambar" | "vermelho" | "roxo"; href?: string }) {
  const barra = { azul: "bg-marinho-600", verde: "bg-verde-500", ambar: "bg-amber-500", vermelho: "bg-red-600", roxo: "bg-violet-600" }[tom];
  const corpo = (
    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:shadow-md dark:border-marinho-800 dark:bg-marinho-900/50">
      <span className={cx("absolute inset-y-0 left-0 w-1", barra)} />
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{rotulo}</p>
      <p className="num mt-1 text-2xl font-bold text-marinho-800 dark:text-white">{valor}</p>
      {detalhe && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{detalhe}</p>}
    </div>
  );
  return href ? <Link href={href}>{corpo}</Link> : corpo;
}

export function Vazio({ children }: { children: ReactNode }) {
  return <p className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">{children}</p>;
}

export function Campo({ rotulo, children, ajuda, className }: { rotulo: string; children: ReactNode; ajuda?: ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="rotulo">{rotulo}</span>
      {children}
      {ajuda && <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{ajuda}</span>}
    </label>
  );
}
