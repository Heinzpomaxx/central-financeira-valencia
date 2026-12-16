import Link from "next/link";
import { exigirUsuario } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, Botao, Flash, Selo, Vazio, Simulado } from "@/components/ui";
import { NOME_ALERTA } from "@/lib/dominio/alertas";
import { fmtDataHoraSP } from "@/lib/datas";
import { pode } from "@/lib/permissoes";
import { resolver } from "./acoes";
import type { TipoAlerta } from "@/generated/prisma/enums";

export const metadata = { title: "Alertas" };

export default async function Alertas({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string; tipo?: string; ver?: string }> }) {
  const sp = await searchParams;
  const u = await exigirUsuario();
  const where = {
    empresaId: u.empresaId, ...(sp.ver === "resolvidos" ? { resolvidoEm: { not: null } } : { resolvidoEm: null }),
    ...(sp.tipo ? { tipo: sp.tipo as TipoAlerta } : {}),
    ...(u.filiais ? { OR: [{ filialId: null }, { filialId: { in: u.filiais } }] } : {}),
  };
  const [alertas, porTipo] = await Promise.all([
    db.alerta.findMany({ where, orderBy: [{ gravidade: "desc" }, { criadoEm: "desc" }], take: 200, include: { conta: { select: { descricao: true } } } }),
    db.alerta.groupBy({ by: ["tipo"], where: { empresaId: u.empresaId, resolvidoEm: null }, _count: true }),
  ]);
  const ordem = { CRITICA: 0, ATENCAO: 1, INFO: 2 } as const;
  alertas.sort((a, b) => ordem[a.gravidade] - ordem[b.gravidade] || b.criadoEm.getTime() - a.criadoEm.getTime());
  const podeResolver = pode(u.papeis, "alerta.resolver");
  return (
    <>
      <Cabecalho titulo="Central de alertas" subtitulo="Alertas fecham sozinhos quando a causa some (conta paga, documento anexado…). Fechar manualmente exige registrar o que foi feito." />
      <Flash sp={sp} />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        <Link href="/alertas" className={`rounded-full px-3 py-1 font-semibold ${!sp.tipo && sp.ver !== "resolvidos" ? "bg-marinho-700 text-white" : "bg-white ring-1 ring-slate-200 dark:bg-marinho-900 dark:ring-marinho-700"}`}>Abertos</Link>
        {porTipo.map((t) => <Link key={t.tipo} href={`/alertas?tipo=${t.tipo}`} className={`rounded-full px-3 py-1 font-semibold ${sp.tipo === t.tipo ? "bg-marinho-700 text-white" : "bg-white ring-1 ring-slate-200 dark:bg-marinho-900 dark:ring-marinho-700"}`}>{NOME_ALERTA[t.tipo]} · {t._count}</Link>)}
        <Link href="/alertas?ver=resolvidos" className={`rounded-full px-3 py-1 font-semibold ${sp.ver === "resolvidos" ? "bg-marinho-700 text-white" : "bg-white ring-1 ring-slate-200 dark:bg-marinho-900 dark:ring-marinho-700"}`}>Resolvidos</Link>
      </div>
      <Card sem_padding>
        {alertas.length ? (
          <ul className="divide-y divide-slate-100 dark:divide-marinho-800">
            {alertas.map((a) => (
              <li key={a.id} className="grid gap-3 px-4 py-3 md:grid-cols-[minmax(0,1fr)_340px]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Selo tom={a.gravidade === "CRITICA" ? "vermelho" : a.gravidade === "ATENCAO" ? "ambar" : "azul"}>{a.gravidade === "CRITICA" ? "Crítico" : a.gravidade === "ATENCAO" ? "Atenção" : "Info"}</Selo>
                    <Selo>{NOME_ALERTA[a.tipo]}</Selo>
                    {(a.tipo === "SSW_FALHA" && a.detalhe.includes("SIMULADA")) && <Simulado />}
                    <span className="text-xs text-slate-500">{fmtDataHoraSP(a.criadoEm)}</span>
                  </div>
                  <p className="mt-1 font-semibold">{a.contaId ? <Link href={`/contas/${a.contaId}`} className="hover:underline">{a.titulo}</Link> : a.titulo}</p>
                  <p className="text-sm text-slate-600 dark:text-slate-300">{a.detalhe}</p>
                  {a.resolvidoEm && <p className="mt-1 text-xs text-verde-700 dark:text-verde-300">Resolvido por {a.resolvidoPor} em {fmtDataHoraSP(a.resolvidoEm)}: {a.resolucao}</p>}
                </div>
                {!a.resolvidoEm && podeResolver && (
                  <form action={resolver} className="flex items-start gap-2"><input type="hidden" name="id" value={a.id} />
                    <input name="resolucao" required minLength={5} placeholder="O que foi feito?" className="campo !py-1.5" />
                    <Botao variante="secundario" className="!py-1.5">Tratado</Botao></form>
                )}
              </li>
            ))}
          </ul>
        ) : <Vazio>Nenhum alerta aqui.</Vazio>}
      </Card>
    </>
  );
}
