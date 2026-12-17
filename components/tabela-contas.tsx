import Link from "next/link";
import { Paperclip, AlertTriangle } from "lucide-react";
import { SeloPrazo, SeloSituacao, Selo, Vazio } from "./ui";
import { brl, fmtDia, diferencaDias, hojeSP, iso } from "@/lib/datas";
import { condicaoPrazo } from "@/lib/dominio/contas";
import type { SituacaoConta } from "@/generated/prisma/enums";

export type LinhaConta = {
  id: string; descricao: string; valor: { toString(): string }; vencimento: Date; vencimentoEfetivo: Date; situacao: SituacaoConta;
  parcela: number | null; totalParcelas: number | null; origem: string; criticidade: string; prioridade: string;
  fornecedor: { nome: string }; filial: { nome: string }; categoria: { nome: string }; responsavel: { nome: string } | null;
  anexos?: { tipo: string }[];
};

export function TabelaContas({ contas, vazio = "Nenhuma conta encontrada.", compacta = false }: { contas: LinhaConta[]; vazio?: string; compacta?: boolean }) {
  const hoje = hojeSP();
  if (!contas.length) return <Vazio>{vazio}</Vazio>;
  return (
    <div className="overflow-x-auto">
      <table className="tabela">
        <thead>
          <tr>
            <th>Vencimento</th><th>Conta</th>{!compacta && <th>Filial</th>}<th className="text-right">Valor</th><th>Situação</th>{!compacta && <th>Responsável</th>}
          </tr>
        </thead>
        <tbody>
          {contas.map((c) => {
            const p = condicaoPrazo(c, hoje);
            const d = diferencaDias(c.vencimentoEfetivo, hoje);
            const ajustado = iso(c.vencimento) !== iso(c.vencimentoEfetivo);
            return (
              <tr key={c.id} className={p === "VENCIDA" ? "bg-red-50/50 dark:bg-red-950/20" : ""}>
                <td className="whitespace-nowrap">
                  <div className="num text-base font-semibold">{fmtDia(c.vencimentoEfetivo)}</div>
                  {ajustado && <div className="text-[11px] text-slate-500" title="Vencimento original caiu em dia não útil">orig. {fmtDia(c.vencimento)}</div>}
                </td>
                <td className="min-w-[240px]">
                  <Link href={`/contas/${c.id}`} className="font-semibold text-marinho-700 hover:underline dark:text-marinho-200">{c.descricao}</Link>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                    <span>{c.fornecedor.nome}</span>
                    <span>· {c.categoria.nome}</span>
                    {c.parcela && <span>· parc. {c.parcela}/{c.totalParcelas ?? "?"}</span>}
                    {c.origem === "SSW" && <Selo tom="azul" className="!py-0 text-[10px]">SSW</Selo>}
                    {c.criticidade === "CRITICA" && <AlertTriangle className="h-3.5 w-3.5 text-red-500" />}
                    {c.anexos?.some((a) => a.tipo === "BOLETO" || a.tipo === "NOTA_FISCAL") && <Paperclip className="h-3.5 w-3.5" />}
                  </div>
                </td>
                {!compacta && <td className="whitespace-nowrap">{c.filial.nome}</td>}
                <td className="num whitespace-nowrap text-right text-base font-semibold">{brl(c.valor)}</td>
                <td><div className="flex flex-col items-start gap-1"><SeloSituacao s={c.situacao} /><SeloPrazo p={p} dias={d} /></div></td>
                {!compacta && <td className="whitespace-nowrap text-sm">{c.responsavel?.nome ?? <Selo tom="vermelho">Sem responsável</Selo>}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
