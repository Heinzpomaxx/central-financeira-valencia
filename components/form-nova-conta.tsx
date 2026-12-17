"use client";
import { useActionState, useState } from "react";
import { salvarNovaConta, type EstadoNovaConta } from "@/app/(painel)/contas/acoes";
import { lerLinhaDigitavel } from "@/lib/boleto";

type Op = { id: string; nome: string };
type Filial = Op & { responsavelPadraoId: string | null; substitutoPadraoId: string | null };

export function FormNovaConta({ filiais, fornecedores, categorias, centros, usuarios }: { filiais: Filial[]; fornecedores: (Op & { documento: string })[]; categorias: (Op & { grupo: string })[]; centros: Op[]; usuarios: Op[] }) {
  const [estado, enviar, pendente] = useActionState<EstadoNovaConta, FormData>(salvarNovaConta, undefined);
  const [valor, setValor] = useState("");
  const [venc, setVenc] = useState("");
  const [leitura, setLeitura] = useState<string | null>(null);
  const [filial, setFilial] = useState(filiais.length === 1 ? filiais[0].id : "");
  const f = filiais.find((x) => x.id === filial);
  const grupos = [...new Set(categorias.map((c) => c.grupo))];

  return (
    <form action={enviar} className="space-y-5">
      <div className="grid gap-4 md:grid-cols-3">
        <label className="block md:col-span-2"><span className="rotulo">Linha digitável do boleto (opcional)</span>
          <input name="linhaDigitavel" className="campo font-mono" placeholder="Cole aqui para preencher valor e vencimento"
            onChange={(e) => {
              const l = lerLinhaDigitavel(e.target.value);
              if (!l) { setLeitura(null); return; }
              if (l.valor) setValor(l.valor.toFixed(2).replace(".", ","));
              if (l.vencimento) setVenc(l.vencimento);
              setLeitura(`Lido do boleto: valor ${l.valor?.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) ?? "—"}${l.vencimento ? `, vencimento ${l.vencimento.split("-").reverse().join("/")}` : ""}. Confira com o documento.`);
            }} />
          {leitura && <span className="mt-1 block text-xs text-verde-700 dark:text-verde-300">{leitura}</span>}
        </label>
        <label className="block"><span className="rotulo">Filial *</span>
          <select name="filialId" required className="campo" value={filial} onChange={(e) => setFilial(e.target.value)}>
            <option value="">Selecione</option>{filiais.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select></label>
        <label className="block md:col-span-2"><span className="rotulo">Fornecedor *</span>
          <select name="fornecedorId" required className="campo"><option value="">Selecione</option>
            {fornecedores.map((x) => <option key={x.id} value={x.id}>{x.nome} · {x.documento}</option>)}</select></label>
        <label className="block"><span className="rotulo">Categoria *</span>
          <select name="categoriaId" required className="campo"><option value="">Selecione</option>
            {grupos.map((g) => <optgroup key={g} label={g}>{categorias.filter((c) => c.grupo === g).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</optgroup>)}</select></label>
        <label className="block md:col-span-2"><span className="rotulo">Descrição *</span><input name="descricao" required className="campo" placeholder="Ex.: Manutenção preventiva caminhão ABC-1D23" /></label>
        <label className="block"><span className="rotulo">Centro de custo</span>
          <select name="centroCustoId" className="campo"><option value="">—</option>{centros.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <label className="block"><span className="rotulo">Valor total (R$) *</span><input name="valor" required inputMode="decimal" className="campo num text-lg" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></label>
        <label className="block"><span className="rotulo">Vencimento (1ª parcela) *</span><input name="vencimento" type="date" required className="campo" value={venc} onChange={(e) => setVenc(e.target.value)} /></label>
        <label className="block"><span className="rotulo">Emissão</span><input name="emissao" type="date" className="campo" /></label>
        <label className="block"><span className="rotulo">Nº do documento</span><input name="numeroDocumento" className="campo" /></label>
        <label className="block"><span className="rotulo">Nº da nota fiscal</span><input name="numeroNotaFiscal" className="campo" /></label>
        <label className="block"><span className="rotulo">Parcelas</span><input name="parcelas" type="number" min={1} max={120} defaultValue={1} className="campo" /></label>
        <label className="block"><span className="rotulo">Responsável</span>
          <select name="responsavelId" className="campo" key={`r-${filial}`} defaultValue={f?.responsavelPadraoId ?? ""}><option value="">Padrão da filial</option>{usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <label className="block"><span className="rotulo">Substituto</span>
          <select name="substitutoId" className="campo" key={`s-${filial}`} defaultValue={f?.substitutoPadraoId ?? ""}><option value="">Padrão da filial</option>{usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <label className="block"><span className="rotulo">Prioridade</span>
          <select name="prioridade" className="campo" defaultValue="MEDIA"><option value="BAIXA">Baixa</option><option value="MEDIA">Média</option><option value="ALTA">Alta</option></select></label>
        <label className="block"><span className="rotulo">Criticidade</span>
          <select name="criticidade" className="campo" defaultValue="NORMAL"><option value="NORMAL">Normal</option><option value="ALTA">Alta</option><option value="CRITICA">Crítica (multa alta, corte de serviço)</option></select></label>
      </div>
      <div className="flex flex-wrap gap-6 rounded-lg bg-slate-50 p-3 text-sm dark:bg-marinho-900">
        <label className="flex items-center gap-2"><input type="checkbox" name="recorrente" /> Conta mensal recorrente (o sistema vai cobrar se não for lançada no próximo mês)</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="valorFixo" /> Valor fixo: gerar automaticamente todo mês</label>
      </div>

      {estado?.suspeitas && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100">
          <p className="font-bold">Possível lançamento duplicado</p>
          <ul className="my-2 list-disc pl-5">{estado.suspeitas.map((s) => <li key={s.contaId}><a className="underline" target="_blank" href={`/contas/${s.contaId}`}>{s.descricao}</a></li>)}</ul>
          <label className="block"><span className="rotulo">Se não for duplicidade, justifique para continuar</span>
            <textarea name="justificativa" required minLength={10} className="campo" rows={2} placeholder="Ex.: são duas notas diferentes do mesmo pedido" /></label>
        </div>
      )}
      {estado?.erro && !estado.suspeitas && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200">{estado.erro}</p>}
      <div className="flex justify-end gap-2">
        <a href="/contas" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold dark:border-marinho-700">Cancelar</a>
        <button disabled={pendente} className="rounded-lg bg-marinho-700 px-5 py-2 text-sm font-semibold text-white hover:bg-marinho-800 disabled:opacity-60">{pendente ? "Salvando…" : estado?.suspeitas ? "Confirmar mesmo assim" : "Lançar conta"}</button>
      </div>
    </form>
  );
}
