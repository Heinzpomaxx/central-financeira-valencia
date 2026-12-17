import { PREFIXO_EMPRESA, type GrupoUnidades } from "@/lib/dominio/filiais";

/** Opções do filtro de filial, agrupadas por empresa do grupo, com "toda a empresa" no topo de cada grupo. */
export function OpcoesUnidade({ grupos, vazio = "Todas as filiais" }: { grupos: GrupoUnidades[]; vazio?: string }) {
  return (
    <>
      <option value="">{vazio}</option>
      {grupos.map((g) => (
        <optgroup key={g.id} label={g.nome}>
          {g.filiais.length > 1 && <option value={`${PREFIXO_EMPRESA}${g.id}`}>{g.nome}: todas as filiais</option>}
          {g.filiais.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
        </optgroup>
      ))}
    </>
  );
}
