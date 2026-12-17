import Link from "next/link";
import { exigirPermissao, filtroFilial } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, Botao, Flash, Vazio, SeloPrazo } from "@/components/ui";
import { aprovacoesParaMim } from "@/lib/consultas";
import { brl, fmtDia, hojeSP, diferencaDias } from "@/lib/datas";
import { condicaoPrazo } from "@/lib/dominio/contas";
import { NOME_PERFIL } from "@/lib/permissoes";
import { aprovar, recusar, conferir } from "../contas/acoes";

export const metadata = { title: "Aprovações" };

export default async function Aprovacoes({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const u = await exigirPermissao("conta.aprovar");
  const hoje = hojeSP();
  const [minhas, todas, conferencias] = await Promise.all([
    aprovacoesParaMim(u.empresaId, u.usuario.id, u.papeis, u.filiais),
    db.conta.findMany({ where: { empresaId: u.empresaId, situacao: "AGUARDANDO_APROVACAO", ...filtroFilial(u.filiais) }, include: { fornecedor: true, filial: true, aprovacoes: { orderBy: { nivel: "asc" } } }, orderBy: { vencimentoEfetivo: "asc" } }),
    db.pagamento.findMany({ where: { situacao: "ENVIADO_BANCO", confirmadoPorId: { not: null }, conta: { empresaId: u.empresaId, ...filtroFilial(u.filiais) } }, include: { conta: { include: { fornecedor: true } } } }),
  ]);
  const idsMinhas = new Set(minhas.map((c) => c.id));
  const outras = todas.filter((c) => !idsMinhas.has(c.id));
  return (
    <>
      <Cabecalho titulo="Aprovações" subtitulo="Quem lança uma conta não pode aprová-la, e a mesma pessoa não aprova dois níveis da mesma conta." />
      <Flash sp={sp} />
      <Card titulo={`Aguardando sua decisão (${minhas.length})`} sem_padding className="mb-5">
        {minhas.length ? (
          <table className="tabela"><thead><tr><th>Vencimento</th><th>Conta</th><th className="text-right">Valor</th><th>Etapa</th><th className="w-[380px]">Decisão</th></tr></thead>
            <tbody>{minhas.map((c) => {
              const pend = c.aprovacoes.find((a) => !a.decisao)!;
              return (
                <tr key={c.id}>
                  <td className="whitespace-nowrap"><div className="num font-semibold">{fmtDia(c.vencimentoEfetivo)}</div><SeloPrazo p={condicaoPrazo(c, hoje)} dias={diferencaDias(c.vencimentoEfetivo, hoje)} /></td>
                  <td><Link href={`/contas/${c.id}`} className="font-semibold text-marinho-700 hover:underline dark:text-marinho-200">{c.descricao}</Link><div className="text-xs text-slate-500">{c.fornecedor.nome} · {c.filial.nome} · {c.anexos.length ? `${c.anexos.length} anexo(s)` : "sem anexos"}</div></td>
                  <td className="num text-right text-base font-semibold">{brl(c.valor)}</td>
                  <td className="text-xs">Nível {pend.nivel} de {c.aprovacoes.length}<div className="text-slate-500">{pend.regraNome}</div></td>
                  <td>
                    <form className="flex gap-1.5"><input type="hidden" name="contaId" value={c.id} /><input type="hidden" name="voltar" value="/aprovacoes" />
                      <input name="comentario" placeholder="Comentário" className="campo !py-1.5" />
                      <Botao formAction={aprovar} variante="sucesso" className="!py-1.5">Aprovar</Botao>
                      <Botao formAction={recusar} variante="secundario" className="!py-1.5">Recusar</Botao>
                    </form>
                  </td>
                </tr>
              );
            })}</tbody></table>
        ) : <Vazio>Nenhuma aprovação aguardando você.</Vazio>}
      </Card>
      <Card titulo={`Conferência de pagamentos acima do limite (${conferencias.length})`} sem_padding className="mb-5">
        <div id="conferencias" />
        {conferencias.length ? (
          <table className="tabela"><thead><tr><th>Conta</th><th className="text-right">Valor pago</th><th>Data</th><th /></tr></thead>
            <tbody>{conferencias.map((p) => (
              <tr key={p.id}><td><Link href={`/contas/${p.contaId}`} className="font-semibold hover:underline">{p.conta.descricao}</Link><div className="text-xs text-slate-500">{p.conta.fornecedor.nome}</div></td>
                <td className="num text-right">{brl(p.valorPago)}</td><td>{fmtDia(p.dataEfetiva)}</td>
                <td>{p.confirmadoPorId === u.usuario.id ? <span className="text-xs text-slate-500">Você confirmou; outra pessoa precisa conferir</span> :
                  <form action={conferir}><input type="hidden" name="contaId" value={p.contaId} /><input type="hidden" name="pagamentoId" value={p.id} /><input type="hidden" name="voltar" value="/aprovacoes" /><Botao variante="sucesso" className="!py-1.5">Conferido</Botao></form>}</td></tr>
            ))}</tbody></table>
        ) : <Vazio>Nenhum pagamento aguardando conferência.</Vazio>}
      </Card>
      <Card titulo={`Outras contas aguardando aprovação (${outras.length})`} sem_padding>
        {outras.length ? (
          <table className="tabela"><thead><tr><th>Vencimento</th><th>Conta</th><th className="text-right">Valor</th><th>Aguardando</th></tr></thead>
            <tbody>{outras.map((c) => { const pend = c.aprovacoes.find((a) => !a.decisao); return (
              <tr key={c.id}><td className="num">{fmtDia(c.vencimentoEfetivo)}</td><td><Link href={`/contas/${c.id}`} className="font-semibold hover:underline">{c.descricao}</Link><div className="text-xs text-slate-500">{c.fornecedor.nome} · {c.filial.nome}</div></td>
                <td className="num text-right">{brl(c.valor)}</td><td className="text-xs">{pend ? `${NOME_PERFIL[pend.perfilMinimo]} (nível ${pend.nivel})` : "—"}{c.criadoPorId === u.usuario.id && <div className="text-slate-500">lançada por você</div>}</td></tr>); })}</tbody></table>
        ) : <Vazio>Nada mais na fila.</Vazio>}
      </Card>
    </>
  );
}
