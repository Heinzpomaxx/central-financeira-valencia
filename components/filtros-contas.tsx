import type { FiltrosContas } from "@/lib/consultas";
import { NOME_SITUACAO } from "@/lib/dominio/contas";
import type { GrupoUnidades } from "@/lib/dominio/filiais";
import { OpcoesUnidade } from "./seletor-unidade";

type Op = { id: string; nome: string };
export function FiltrosContasForm({ f, filiais, categorias, fornecedores, usuarios, acao = "/contas" }: { f: FiltrosContas; filiais: GrupoUnidades[]; categorias: Op[]; fornecedores: Op[]; usuarios: Op[]; acao?: string }) {
  const sel = (nome: keyof FiltrosContas, ops: Op[], vazio: string) => (
    <select name={nome} defaultValue={f[nome] ?? ""} className="campo">
      <option value="">{vazio}</option>
      {ops.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
    </select>
  );
  return (
    <form action={acao} className="mb-4 grid gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 dark:border-marinho-800 dark:bg-marinho-900/50">
      <input name="q" defaultValue={f.q} placeholder="Buscar: fornecedor, documento, NF, CNPJ, valor…" className="campo sm:col-span-2" />
      <select name="filial" defaultValue={f.filial ?? ""} className="campo"><OpcoesUnidade grupos={filiais} /></select>
      {sel("categoria", categorias, "Todas as categorias")}
      {sel("fornecedor", fornecedores, "Todos os fornecedores")}
      {sel("responsavel", usuarios, "Qualquer responsável")}
      <select name="situacao" defaultValue={f.situacao ?? "ABERTAS"} className="campo">
        <option value="ABERTAS">Em aberto</option>
        <option value="TODAS">Todas</option>
        {Object.entries(NOME_SITUACAO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <select name="prazo" defaultValue={f.prazo ?? ""} className="campo">
        <option value="">Qualquer vencimento</option>
        <option value="VENCIDA">Vencidas</option>
        <option value="HOJE">Vencem hoje</option>
        <option value="7">Próximos 7 dias</option>
        <option value="30">Próximos 30 dias</option>
      </select>
      <input type="date" name="de" defaultValue={f.de} className="campo" title="Vencimento a partir de" />
      <input type="date" name="ate" defaultValue={f.ate} className="campo" title="Vencimento até" />
      <div className="flex gap-2 sm:col-span-2">
        <button className="flex-1 rounded-lg bg-marinho-700 px-3 py-2 text-sm font-semibold text-white hover:bg-marinho-800">Filtrar</button>
        <a href={acao} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold dark:border-marinho-700">Limpar</a>
      </div>
    </form>
  );
}
