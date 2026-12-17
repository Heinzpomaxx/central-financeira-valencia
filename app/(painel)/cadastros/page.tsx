import Link from "next/link";
import { exigirUsuario } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { pode } from "@/lib/permissoes";
import { Cabecalho, Card, Botao, Flash, Selo, Vazio, Aviso, cx } from "@/components/ui";
import { brl, fmtDia, hojeSP, iso, dia } from "@/lib/datas";
import { formatarDocumento } from "@/lib/documentos";
import { cnpjSugeridoPeloSsw } from "@/lib/dominio/filiais";
import * as A from "./acoes";

export const metadata = { title: "Cadastros" };

const ABAS = { filiais: "Filiais", fornecedores: "Fornecedores", categorias: "Categorias", centros: "Centros de custo", feriados: "Feriados", recorrencias: "Contas recorrentes" } as const;
type Aba = keyof typeof ABAS;
const REGRA = { ANTECIPAR: "Antecipar para o dia útil anterior", POSTERGAR: "Adiar para o próximo dia útil", MANTER: "Manter a data" };
const ABRANG = { NACIONAL: "Nacional", ESTADUAL: "Estadual", MUNICIPAL: "Municipal", BANCARIO: "Bancário" };

export default async function Cadastros({ searchParams }: { searchParams: Promise<{ aba?: string; ok?: string; erro?: string; q?: string; ano?: string }> }) {
  const sp = await searchParams;
  const u = await exigirUsuario();
  const aba: Aba = (sp.aba && sp.aba in ABAS ? sp.aba : "filiais") as Aba;
  const edita = pode(u.papeis, "cadastro.editar");
  const emp = u.empresaId;
  return (
    <>
      <Cabecalho titulo="Cadastros" subtitulo={edita ? "Toda alteração fica registrada na auditoria." : "Somente leitura para o seu perfil."} />
      <Flash sp={sp} />
      <div className="mb-5 flex flex-wrap gap-1 border-b border-slate-200 dark:border-marinho-800">
        {(Object.keys(ABAS) as Aba[]).map((a) => (
          <Link key={a} href={`/cadastros?aba=${a}`} className={cx("-mb-px border-b-2 px-3 py-2 text-sm font-semibold", a === aba ? "border-verde-500 text-marinho-800 dark:text-white" : "border-transparent text-slate-500 hover:text-marinho-700")}>{ABAS[a]}</Link>
        ))}
      </div>
      {aba === "filiais" && <Filiais emp={emp} edita={edita} />}
      {aba === "fornecedores" && <Fornecedores emp={emp} edita={edita} q={sp.q} />}
      {aba === "categorias" && <Categorias emp={emp} edita={edita} />}
      {aba === "centros" && <Centros emp={emp} edita={edita} />}
      {aba === "feriados" && <Feriados edita={edita} ano={Number(sp.ano) || hojeSP().getUTCFullYear()} emp={emp} />}
      {aba === "recorrencias" && <Recorrencias emp={emp} edita={edita} />}
    </>
  );
}

async function usuariosAtivos(emp: string) {
  return db.usuario.findMany({ where: { empresaId: emp, ativo: true, papeis: { some: { perfil: { in: ["ADMIN", "GESTOR", "ANALISTA", "ASSISTENTE"] } } } }, orderBy: { nome: "asc" }, select: { id: true, nome: true } });
}

async function Filiais({ emp, edita }: { emp: string; edita: boolean }) {
  const [grupos, usuarios] = await Promise.all([
    db.empresaGrupo.findMany({ where: { empresaId: emp }, orderBy: { criadoEm: "asc" }, include: {
      filiais: { orderBy: { nome: "asc" }, include: { responsavelPadrao: true, substitutoPadrao: true, _count: { select: { contas: true } } } },
    } }),
    usuariosAtivos(emp),
  ]);
  // CNPJ que o relatório 677 informa para as siglas de cada filial ainda sem CNPJ (sugestão; só grava se alguém clicar)
  const sugestoes = new Map<string, string>();
  if (edita) for (const g of grupos) for (const f of g.filiais) {
    if (f.cnpj || !f.siglasSsw.length) continue;
    const c = await cnpjSugeridoPeloSsw(db, emp, f.siglasSsw);
    if (c) sugestoes.set(f.id, c);
  }
  const opts = <><option value="">— ninguém —</option>{usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</>;
  const optsGrupo = grupos.map((g) => <option key={g.id} value={g.id}>{g.nome}</option>);
  const ROT = "mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-slate-500";
  return (
    <div className="space-y-4">
      <Aviso>Cada filial é um estabelecimento (um CNPJ) de uma empresa do grupo. No SSW o mesmo CNPJ pode ter várias siglas (matriz, filial, frota): coloque todas na mesma filial. A importação do relatório 677 liga o lançamento à filial pelo CNPJ do estabelecimento e, se a filial não tiver CNPJ, pela sigla. O responsável padrão recebe as contas novas da filial que chegam sem responsável.</Aviso>

      <Card titulo="Empresas do grupo" sem_padding>
        {edita ? (<>
          <div className="grid gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-marinho-800 dark:bg-marinho-900/60 max-md:hidden md:grid-cols-[1fr_1.6fr_0.8fr_56px_64px_84px]"><span>Empresa</span><span>Razão social</span><span>Raiz do CNPJ</span><span>Ativa</span><span className="text-right">Filiais</span><span /></div>
          {grupos.map((g) => (
            <form key={g.id} action={A.salvarEmpresaGrupo} className="grid items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-marinho-800 md:grid-cols-[1fr_1.6fr_0.8fr_56px_64px_84px]">
              <input type="hidden" name="id" value={g.id} />
              <input name="nome" defaultValue={g.nome} className="campo !py-1.5 font-semibold" aria-label="Empresa" />
              <input name="razaoSocial" defaultValue={g.razaoSocial ?? ""} className="campo !py-1.5" aria-label="Razão social" placeholder="opcional" />
              <input name="cnpjRaiz" defaultValue={g.cnpjRaiz ?? ""} className="campo !py-1.5 tabular-nums" aria-label="Raiz do CNPJ" placeholder="8 dígitos" />
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="ativa" defaultChecked={g.ativa} /> ativa</label>
              <span className="text-right text-sm tabular-nums">{g.filiais.length}</span>
              <Botao variante="secundario" className="!py-1.5">Salvar</Botao>
            </form>
          ))}
          <form action={A.salvarEmpresaGrupo} className="grid items-end gap-2 px-3 py-3 md:grid-cols-[1fr_1.6fr_0.8fr_auto]">
            <label><span className="rotulo">Nova empresa</span><input name="nome" required className="campo" placeholder="ex.: Transvalen" /></label>
            <label><span className="rotulo">Razão social</span><input name="razaoSocial" className="campo" /></label>
            <label><span className="rotulo">Raiz do CNPJ</span><input name="cnpjRaiz" className="campo" placeholder="8 dígitos" /></label>
            <Botao>Incluir</Botao>
          </form>
        </>) : (
          <div className="overflow-x-auto"><table className="tabela">
            <thead><tr><th>Empresa</th><th>Razão social</th><th>Raiz do CNPJ</th><th>Ativa</th><th className="text-right">Filiais</th></tr></thead>
            <tbody>{grupos.map((g) => <tr key={g.id}><td className="font-semibold">{g.nome}</td><td>{g.razaoSocial ?? "—"}</td><td className="tabular-nums">{g.cnpjRaiz ?? "—"}</td><td>{g.ativa ? "Sim" : "Não"}</td><td className="text-right">{g.filiais.length}</td></tr>)}</tbody>
          </table></div>
        )}
      </Card>

      {grupos.map((g) => (
        <Card key={g.id} titulo={`Filiais · ${g.nome}`} sem_padding>
          {!g.filiais.length ? <div className="px-3 py-4 text-sm text-slate-500">Nenhuma filial.</div> : edita ? (<>
            {g.filiais.map((f) => (
              <div key={f.id} className="border-b border-slate-100 dark:border-marinho-800">
                <form action={A.salvarFilial} className="space-y-2 px-3 py-3">
                  <input type="hidden" name="id" value={f.id} />
                  <div className="grid items-end gap-2 md:grid-cols-[1.5fr_1.3fr_64px_1fr_1.2fr_80px]">
                    <label><span className={ROT}>Filial</span><input name="nome" defaultValue={f.nome} className="campo !py-1.5 font-semibold" /></label>
                    <label><span className={ROT}>CNPJ do estabelecimento</span><input name="cnpj" defaultValue={f.cnpj ? formatarDocumento(f.cnpj) : ""} className={cx("campo !py-1.5 tabular-nums", !f.cnpj && "!border-amber-400")} placeholder="00.000.000/0000-00" /></label>
                    <label><span className={ROT}>UF</span><input name="uf" defaultValue={f.uf} className="campo !py-1.5" maxLength={2} /></label>
                    <label><span className={ROT}>Município</span><input name="municipio" defaultValue={f.municipio} className="campo !py-1.5" /></label>
                    <label><span className={ROT}>Siglas no SSW</span><input name="siglasSsw" defaultValue={f.siglasSsw.join(", ")} className="campo !py-1.5 uppercase" placeholder="ex.: GRU" /></label>
                    <div className="pb-2 text-right text-sm"><span className={ROT}>Contas</span><span className="tabular-nums">{f._count.contas}</span></div>
                  </div>
                  <div className="grid items-end gap-2 md:grid-cols-[1fr_1.2fr_1.2fr_auto_auto]">
                    <label><span className={ROT}>Empresa do grupo</span><select name="empresaGrupoId" defaultValue={f.empresaGrupoId} className="campo !py-1.5">{optsGrupo}</select></label>
                    <label><span className={ROT}>Responsável padrão</span><select name="responsavelPadraoId" defaultValue={f.responsavelPadraoId ?? ""} className={cx("campo !py-1.5", !f.responsavelPadraoId && "!border-amber-400")}>{opts}</select></label>
                    <label><span className={ROT}>Substituto padrão</span><select name="substitutoPadraoId" defaultValue={f.substitutoPadraoId ?? ""} className="campo !py-1.5">{opts}</select></label>
                    <label className="flex items-center gap-1 pb-2 text-xs"><input type="checkbox" name="ativa" defaultChecked={f.ativa} /> ativa</label>
                    <Botao variante="secundario" className="!py-1.5">Salvar</Botao>
                  </div>
                </form>
                {sugestoes.has(f.id) && (
                  <form action={A.usarCnpjDoSsw} className="flex flex-wrap items-center gap-2 px-3 pb-2 text-xs text-slate-600 dark:text-slate-300">
                    <input type="hidden" name="id" value={f.id} />
                    <span>O relatório 677 do SSW informa o CNPJ <b className="tabular-nums">{formatarDocumento(sugestoes.get(f.id)!)}</b> para {f.siglasSsw.join(", ")}.</span>
                    <Botao variante="secundario" className="!px-2 !py-1 !text-xs">Usar este CNPJ</Botao>
                  </form>
                )}
              </div>
            ))}
          </>) : (
            <div className="overflow-x-auto"><table className="tabela">
              <thead><tr><th>Filial</th><th>CNPJ</th><th>Local</th><th>Siglas no SSW</th><th>Responsável padrão</th><th>Substituto padrão</th><th>Ativa</th><th className="text-right">Contas</th></tr></thead>
              <tbody>{g.filiais.map((f) => (
                <tr key={f.id}><td className="font-semibold">{f.nome}</td><td className="tabular-nums">{f.cnpj ? formatarDocumento(f.cnpj) : "—"}</td><td>{f.municipio}/{f.uf}</td><td>{f.siglasSsw.join(", ") || "—"}</td><td>{f.responsavelPadrao?.nome ?? <Selo tom="ambar">Sem responsável</Selo>}</td><td>{f.substitutoPadrao?.nome ?? "—"}</td><td>{f.ativa ? "Sim" : "Não"}</td><td className="text-right">{f._count.contas}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
      ))}

      {edita && grupos.length > 0 && (
        <Card titulo="Nova filial">
          <form action={A.salvarFilial} className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_70px_1fr_110px_1fr_1fr_auto] md:items-end">
            <label><span className="rotulo">Nome</span><input name="nome" required className="campo" placeholder="ex.: Transvalen Curitiba" /></label>
            <label><span className="rotulo">Empresa</span><select name="empresaGrupoId" required className="campo">{optsGrupo}</select></label>
            <label><span className="rotulo">CNPJ</span><input name="cnpj" className="campo" /></label>
            <label><span className="rotulo">UF</span><input name="uf" required maxLength={2} className="campo" /></label>
            <label><span className="rotulo">Município</span><input name="municipio" required className="campo" /></label>
            <label><span className="rotulo">Siglas no SSW</span><input name="siglasSsw" className="campo uppercase" placeholder="ex.: CWB" /></label>
            <label><span className="rotulo">Responsável</span><select name="responsavelPadraoId" className="campo">{opts}</select></label>
            <label><span className="rotulo">Substituto</span><select name="substitutoPadraoId" className="campo">{opts}</select></label>
            <Botao>Incluir</Botao>
          </form>
        </Card>
      )}
    </div>
  );
}

async function Fornecedores({ emp, edita, q }: { emp: string; edita: boolean; q?: string }) {
  const termo = q?.trim();
  const digitos = termo?.replace(/\D/g, "");
  const fornecedores = await db.fornecedor.findMany({
    where: { empresaId: emp, ...(termo ? { OR: [{ nome: { contains: termo, mode: "insensitive" } }, ...(digitos && digitos.length >= 3 ? [{ documento: { contains: digitos } }] : [])] } : {}) },
    orderBy: { nome: "asc" }, take: 100,
    include: { dadosBancarios: { orderBy: { vigenteDesde: "desc" } }, _count: { select: { contas: true } } },
  });
  return (
    <div className="space-y-4">
      <Aviso tom="ambar" titulo="Dados bancários">Troca de conta bancária de fornecedor é o golpe mais comum em contas a pagar. Toda mudança abre um <b>alerta crítico</b> e fica no histórico. Confirme sempre por telefone, com um número que você já tinha, antes de salvar.</Aviso>
      <form className="flex gap-2"><input type="hidden" name="aba" value="fornecedores" /><input name="q" defaultValue={q} placeholder="Buscar por nome ou CNPJ" className="campo max-w-sm" /><Botao variante="secundario">Buscar</Botao></form>
      <Card sem_padding>
        {fornecedores.length ? <ul className="divide-y divide-slate-100 dark:divide-marinho-800">{fornecedores.map((f) => {
          const atual = f.dadosBancarios.find((d) => d.ativo);
          return (
            <li key={f.id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{f.nome}</span><span className="font-mono text-xs text-slate-500">{formatarDocumento(f.documento)}</span><Selo>{f._count.contas} contas</Selo>
                {f.dadosBancarios.length > 1 && <Selo tom="ambar">{f.dadosBancarios.length - 1} alteração(ões) de conta</Selo>}</div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{atual ? <>Banco {atual.banco} · Ag. {atual.agencia} · Conta {atual.conta}{atual.chavePix ? ` · Pix ${atual.chavePix}` : ""} <span className="text-xs text-slate-500">(origem {atual.origem}, desde {fmtDia(atual.vigenteDesde)})</span></> : "Sem dados bancários"}</p>
              {edita && (
                <details className="mt-2"><summary className="cursor-pointer text-sm font-semibold text-marinho-700 dark:text-marinho-200">Alterar dados bancários</summary>
                  <form action={A.alterarDadosBancarios} className="mt-2 grid gap-2 md:grid-cols-[80px_100px_140px_1fr_auto] md:items-end">
                    <input type="hidden" name="id" value={f.id} />
                    <label><span className="rotulo">Banco</span><input name="banco" required className="campo !py-1.5" /></label>
                    <label><span className="rotulo">Agência</span><input name="agencia" required className="campo !py-1.5" /></label>
                    <label><span className="rotulo">Conta</span><input name="conta" required className="campo !py-1.5" /></label>
                    <label><span className="rotulo">Chave Pix</span><input name="chavePix" className="campo !py-1.5" /></label>
                    <Botao variante="secundario" className="!py-1.5">Salvar</Botao>
                    <label className="flex items-center gap-2 text-sm md:col-span-5"><input type="checkbox" name="confirmacao" required /> Confirmei a mudança por telefone com o fornecedor, usando um contato que já tínhamos.</label>
                  </form>
                </details>
              )}
            </li>
          );
        })}</ul> : <Vazio>Nenhum fornecedor encontrado.</Vazio>}
      </Card>
      {edita && (
        <Card titulo="Novo fornecedor">
          <form action={A.novoFornecedor} className="grid gap-3 md:grid-cols-[1fr_220px_auto] md:items-end">
            <label><span className="rotulo">Razão social</span><input name="nome" required className="campo" /></label>
            <label><span className="rotulo">CNPJ ou CPF</span><input name="documento" required className="campo" inputMode="numeric" /></label>
            <Botao>Cadastrar</Botao>
          </form>
        </Card>
      )}
    </div>
  );
}

async function Categorias({ emp, edita }: { emp: string; edita: boolean }) {
  const cats = await db.categoria.findMany({ where: { empresaId: emp }, orderBy: [{ grupo: "asc" }, { nome: "asc" }], include: { _count: { select: { contas: true } } } });
  const campos = (c?: (typeof cats)[number]) => (<>
    <input name="nome" defaultValue={c?.nome} required className="campo !py-1.5" aria-label="Nome" placeholder="Nome" />
    <input name="grupo" defaultValue={c?.grupo} className="campo !py-1.5" aria-label="Grupo" placeholder="Grupo" />
    <select name="tipo" defaultValue={c?.tipo ?? "VARIAVEL"} className="campo !py-1.5" aria-label="Tipo"><option value="FIXA">Fixa</option><option value="VARIAVEL">Variável</option></select>
    <select name="regraDiaNaoUtil" defaultValue={c?.regraDiaNaoUtil ?? "ANTECIPAR"} className="campo !py-1.5" aria-label="Vencimento em dia não útil">{Object.entries(REGRA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
  </>);
  return (
    <div className="space-y-4">
      <Aviso>A regra de dia não útil define o &quot;pagar até&quot; quando o vencimento cai em fim de semana ou feriado. Tributos costumam <b>antecipar</b>; boletos bancários costumam poder ser pagos no <b>próximo dia útil</b>. Confira com a contabilidade cada caso.</Aviso>
      <Card sem_padding>
        <div className="grid grid-cols-[1.2fr_1fr_0.7fr_1.6fr_60px_auto] gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold uppercase text-slate-500 dark:border-marinho-800 dark:bg-marinho-900/60 max-md:hidden"><span>Categoria</span><span>Grupo</span><span>Tipo</span><span>Vencimento em dia não útil</span><span className="text-right">Contas</span><span /></div>
        {cats.map((c) => edita ? (
          <form key={c.id} action={A.salvarCategoria} className="grid items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-marinho-800 md:grid-cols-[1.2fr_1fr_0.7fr_1.6fr_60px_auto]">
            <input type="hidden" name="id" value={c.id} />{campos(c)}<span className="text-right text-sm tabular-nums">{c._count.contas}</span><Botao variante="secundario" className="!py-1.5">Salvar</Botao>
          </form>
        ) : (
          <div key={c.id} className="grid gap-2 border-b border-slate-100 px-3 py-2.5 text-sm dark:border-marinho-800 md:grid-cols-[1.2fr_1fr_0.7fr_1.6fr_60px_auto]"><span className="font-semibold">{c.nome}</span><span>{c.grupo}</span><span>{c.tipo === "FIXA" ? "Fixa" : "Variável"}</span><span>{REGRA[c.regraDiaNaoUtil]}</span><span className="text-right">{c._count.contas}</span><span /></div>
        ))}
      </Card>
      {edita && <Card titulo="Nova categoria"><form action={A.salvarCategoria} className="grid gap-2 md:grid-cols-[1.2fr_1fr_0.7fr_1.6fr_auto]">{campos()}<Botao>Incluir</Botao></form></Card>}
    </div>
  );
}

async function Centros({ emp, edita }: { emp: string; edita: boolean }) {
  const centros = await db.centroCusto.findMany({ where: { empresaId: emp }, orderBy: { codigo: "asc" }, include: { _count: { select: { contas: true } } } });
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Card sem_padding><table className="tabela"><thead><tr><th>Código</th><th>Nome</th><th className="text-right">Contas</th></tr></thead>
        <tbody>{centros.map((c) => <tr key={c.id}><td className="font-mono">{c.codigo}</td><td>{c.nome}</td><td className="text-right">{c._count.contas}</td></tr>)}</tbody></table></Card>
      {edita && <Card titulo="Novo centro de custo"><form action={A.novoCentro} className="space-y-3">
        <label className="block"><span className="rotulo">Código</span><input name="codigo" required className="campo" /></label>
        <label className="block"><span className="rotulo">Nome</span><input name="nome" required className="campo" /></label><Botao>Incluir</Botao></form></Card>}
    </div>
  );
}

async function Feriados({ edita, ano, emp }: { edita: boolean; ano: number; emp: string }) {
  const [feriados, filiais] = await Promise.all([
    db.feriado.findMany({ where: { data: { gte: dia(`${ano}-01-01`), lte: dia(`${ano}-12-31`) } }, orderBy: { data: "asc" } }),
    db.filial.findMany({ where: { empresaId: emp, ativa: true }, orderBy: { nome: "asc" } }),
  ]);
  const pendentes = feriados.filter((f) => !f.conferido).length;
  return (
    <div className="space-y-4">
      <Aviso tom={pendentes ? "ambar" : "azul"} titulo={pendentes ? `${pendentes} feriado(s) aguardando conferência` : undefined}>
        Feriados nacionais (inclusive Carnaval e Corpus Christi, que são pontos facultativos mas fecham bancos) são calculados automaticamente para este ano e o próximo.
        Os estaduais e municipais das filiais ({filiais.map((f) => `${f.municipio}/${f.uf}`).join(", ")}) vieram pré-cadastrados como <b>não conferidos</b>: confirme as datas no calendário oficial de cada prefeitura e estado.
      </Aviso>
      <div className="flex items-center gap-2 text-sm">{[ano - 1, ano, ano + 1].map((a) => <Link key={a} href={`/cadastros?aba=feriados&ano=${a}`} className={cx("rounded-full px-3 py-1 font-semibold", a === ano ? "bg-marinho-700 text-white" : "bg-white ring-1 ring-slate-200 dark:bg-marinho-900 dark:ring-marinho-700")}>{a}</Link>)}</div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card sem_padding>{feriados.length ? <div className="overflow-x-auto"><table className="tabela"><thead><tr><th>Data</th><th>Feriado</th><th>Abrangência</th><th>Local</th><th>Situação</th>{edita && <th />}</tr></thead>
          <tbody>{feriados.map((f) => (
            <tr key={f.id}><td className="whitespace-nowrap tabular-nums">{fmtDia(f.data)} <span className="text-xs text-slate-500">{["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][f.data.getUTCDay()]}</span></td><td>{f.nome}</td><td>{ABRANG[f.abrangencia]}</td><td>{f.municipio ? `${f.municipio}/${f.uf}` : f.uf ?? "Brasil"}</td>
              <td>{f.conferido ? <Selo tom="verde">Conferido</Selo> : <Selo tom="ambar">Conferir</Selo>}</td>
              {edita && <td className="whitespace-nowrap text-right">
                {!f.conferido && <form action={A.conferirFeriado} className="inline"><input type="hidden" name="id" value={f.id} /><Botao variante="secundario" className="!px-2 !py-1 text-xs">Conferido</Botao></form>}
                {(f.abrangencia !== "NACIONAL" || f.uf) && <form action={A.removerFeriado} className="ml-1 inline"><input type="hidden" name="id" value={f.id} /><Botao variante="fantasma" className="!px-2 !py-1 text-xs">Remover</Botao></form>}
              </td>}
            </tr>))}</tbody></table></div> : <Vazio>Nenhum feriado em {ano}. A rotina diária carrega os nacionais do ano corrente e do próximo.</Vazio>}</Card>
        {edita && <Card titulo="Incluir feriado"><form action={A.novoFeriado} className="space-y-3">
          <label className="block"><span className="rotulo">Data</span><input type="date" name="data" required className="campo" defaultValue={`${ano}-01-01`} /></label>
          <label className="block"><span className="rotulo">Nome</span><input name="nome" required className="campo" /></label>
          <label className="block"><span className="rotulo">Abrangência</span><select name="abrangencia" className="campo" defaultValue="MUNICIPAL">{Object.entries(ABRANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <div className="grid grid-cols-[80px_1fr] gap-2"><label><span className="rotulo">UF</span><input name="uf" maxLength={2} className="campo" /></label><label><span className="rotulo">Município</span><input name="municipio" className="campo" /></label></div>
          <Botao>Incluir e recalcular vencimentos</Botao></form></Card>}
      </div>
    </div>
  );
}

async function Recorrencias({ emp, edita }: { emp: string; edita: boolean }) {
  const [recs, fornecedores, categorias, filiais] = await Promise.all([
    db.recorrencia.findMany({ where: { empresaId: emp }, orderBy: { descricao: "asc" }, include: { fornecedor: true, categoria: true, contas: { orderBy: { vencimento: "desc" }, take: 1, select: { vencimento: true, competencia: true } } } }),
    db.fornecedor.findMany({ where: { empresaId: emp }, orderBy: { nome: "asc" }, select: { id: true, nome: true } }),
    db.categoria.findMany({ where: { empresaId: emp }, orderBy: { nome: "asc" }, select: { id: true, nome: true } }),
    db.filial.findMany({ where: { empresaId: emp, ativa: true }, orderBy: { nome: "asc" }, select: { id: true, nome: true } }),
  ]);
  const nomeFilial = new Map(filiais.map((f) => [f.id, f.nome]));
  const mesAtual = iso(hojeSP()).slice(0, 7);
  return (
    <div className="space-y-4">
      <Aviso>Contas recorrentes evitam o esquecimento. <b>Gerar automaticamente</b> serve para valor fixo (aluguel). Sem essa opção, a central só <b>vigia</b>: se a conta do mês não for lançada até o dia limite, abre um alerta (útil para energia, água, telefone).</Aviso>
      <Card sem_padding>{recs.length ? <div className="overflow-x-auto"><table className="tabela"><thead><tr><th>Descrição</th><th>Filial</th><th>Vence dia</th><th>Lançar até dia</th><th>Modo</th><th>Mês atual</th><th>Valor esperado</th>{edita && <th />}</tr></thead>
        <tbody>{recs.map((r) => {
          const lancadaMes = r.contas[0]?.competencia === mesAtual;
          return (
            <tr key={r.id}><td><span className="font-semibold">{r.descricao}</span><div className="text-xs text-slate-500">{r.fornecedor.nome} · {r.categoria.nome}</div></td><td>{nomeFilial.get(r.filialId) ?? "—"}</td><td>{r.diaVencimento}</td><td>{r.diaLimiteLancamento}</td>
              <td>{r.gerarAutomatico ? <Selo tom="azul">Gera sozinha</Selo> : <Selo>Só vigia</Selo>}</td>
              <td>{!r.ativa ? <Selo>Inativa</Selo> : lancadaMes ? <Selo tom="verde">Lançada</Selo> : <Selo tom="ambar">Ainda não lançada</Selo>}</td>
              <td colSpan={edita ? 2 : 1}>{edita ? <form action={A.salvarRecorrencia} className="flex items-center gap-2"><input type="hidden" name="id" value={r.id} />
                <input name="valorEsperado" defaultValue={Number(r.valorEsperado).toFixed(2).replace(".", ",")} className="campo !w-28 !py-1.5 text-right" aria-label="Valor esperado" />
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="ativa" defaultChecked={r.ativa} /> ativa</label><Botao variante="secundario" className="!py-1.5">Salvar</Botao></form> : brl(r.valorEsperado)}</td>
            </tr>);
        })}</tbody></table></div> : <Vazio>Nenhuma conta recorrente cadastrada.</Vazio>}</Card>
      {edita && <Card titulo="Nova conta recorrente"><form action={A.salvarRecorrencia} className="grid gap-3 md:grid-cols-3">
        <label className="md:col-span-3"><span className="rotulo">Descrição</span><input name="descricao" required className="campo" placeholder="Ex.: Energia elétrica Maringá" /></label>
        <label><span className="rotulo">Fornecedor</span><select name="fornecedorId" required className="campo">{fornecedores.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <label><span className="rotulo">Categoria</span><select name="categoriaId" required className="campo">{categorias.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <label><span className="rotulo">Filial</span><select name="filialId" required className="campo">{filiais.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <label><span className="rotulo">Vence no dia</span><input name="diaVencimento" type="number" min={1} max={31} required className="campo" /></label>
        <label><span className="rotulo">Precisa estar lançada até o dia</span><input name="diaLimiteLancamento" type="number" min={1} max={31} required className="campo" /></label>
        <label><span className="rotulo">Valor esperado (R$)</span><input name="valorEsperado" required className="campo" inputMode="decimal" /></label>
        <label className="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" name="gerarAutomatico" /> Gerar a conta automaticamente todo mês (valor fixo)</label>
        <div className="md:text-right"><Botao>Criar</Botao></div>
      </form></Card>}
    </div>
  );
}
