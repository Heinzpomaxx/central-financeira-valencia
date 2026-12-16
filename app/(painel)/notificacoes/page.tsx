import Link from "next/link";
import { exigirUsuario } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, Botao, Selo, Vazio, Aviso } from "@/components/ui";
import { fmtDataHoraSP } from "@/lib/datas";
import { darCiencia } from "./acoes";

export const metadata = { title: "Notificações" };

export default async function Notificacoes() {
  const u = await exigirUsuario();
  const lista = await db.notificacao.findMany({ where: { usuarioId: u.usuario.id, canal: "SISTEMA" }, orderBy: { criadoEm: "desc" }, take: 150, include: { conta: { select: { situacao: true } } } });
  const naoLidas = lista.filter((n) => !n.lidaEm).length;
  return (
    <>
      <Cabecalho titulo="Minhas notificações" subtitulo={`${naoLidas} não lida(s)`} acoes={naoLidas > 0 && <form action={darCiencia}><Botao variante="secundario">Dar ciência em todas</Botao></form>} />
      <Aviso tom="ambar">Dar ciência só registra que você viu o aviso. Os lembretes continuam até a conta ser paga e confirmada, cancelada, ou ter uma exceção autorizada.</Aviso>
      <Card sem_padding>
        {lista.length ? (
          <ul className="divide-y divide-slate-100 dark:divide-marinho-800">{lista.map((n) => (
            <li key={n.id} className={`flex items-start gap-3 px-4 py-3 ${n.lidaEm ? "opacity-60" : ""}`}>
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.lidaEm ? "bg-transparent" : "bg-marinho-600"}`} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><Selo tom={n.nivel === 3 ? "vermelho" : n.nivel === 2 ? "ambar" : "azul"}>{n.nivel === 3 ? "Diretoria" : n.nivel === 2 ? "Supervisão" : "Responsável"}</Selo><span className="text-xs text-slate-500">{fmtDataHoraSP(n.criadoEm)}</span>
                  {n.conta?.situacao === "PAGA" && <Selo tom="verde">conta já paga</Selo>}</div>
                <p className="mt-1 font-semibold">{n.contaId ? <Link href={`/contas/${n.contaId}`} className="hover:underline">{n.titulo}</Link> : n.titulo}</p>
                <p className="whitespace-pre-line text-sm text-slate-600 dark:text-slate-300">{n.mensagem.split("\nAbrir:")[0]}</p>
              </div>
              {!n.lidaEm && <form action={darCiencia}><input type="hidden" name="id" value={n.id} /><Botao variante="fantasma" className="!py-1">Ciente</Botao></form>}
            </li>))}</ul>
        ) : <Vazio>Sem notificações.</Vazio>}
      </Card>
    </>
  );
}
