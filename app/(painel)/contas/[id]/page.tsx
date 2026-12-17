import { notFound } from "next/navigation";
import Link from "next/link";
import { exigirPermissao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card, Botao, Flash, Selo, SeloPrazo, SeloSituacao, Vazio, Aviso } from "@/components/ui";
import { brl, fmtDia, fmtDataHoraSP, hojeSP, diferencaDias, iso } from "@/lib/datas";
import { condicaoPrazo } from "@/lib/dominio/contas";
import { NOME_ALERTA } from "@/lib/dominio/alertas";
import { pode, NOME_PERFIL } from "@/lib/permissoes";
import { feriadoDoDia, carregarFeriados } from "@/lib/feriados";
import { lerLinhaDigitavel } from "@/lib/boleto";
import * as A from "../acoes";

export default async function DetalheConta({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const c = await db.conta.findUnique({
    where: { id },
    include: {
      fornecedor: { include: { dadosBancarios: { orderBy: { vigenteDesde: "desc" } } } }, filial: true, categoria: true, centroCusto: true,
      responsavel: true, substituto: true, anexos: { orderBy: { criadoEm: "desc" } }, aprovacoes: { orderBy: { nivel: "asc" } },
      pagamentos: { orderBy: { criadoEm: "desc" } }, excecoes: { where: { ativa: true } },
      alertas: { orderBy: { criadoEm: "desc" } }, recorrencia: true,
    },
  });
  if (!c) notFound();
  const u = await exigirPermissao("conta.ver", c.filialId);
  if (u.filiais && !u.filiais.includes(c.filialId)) notFound();
  const hoje = hojeSP();
  const prazo = condicaoPrazo(c, hoje);
  const dias = diferencaDias(c.vencimentoEfetivo, hoje);
  const [historico, notifs, usuarios, categorias, centros, feriados] = await Promise.all([
    db.auditoria.findMany({ where: { entidade: "Conta", entidadeId: id }, orderBy: { id: "desc" }, take: 50 }),
    db.notificacao.findMany({ where: { contaId: id }, include: { usuario: true }, orderBy: { criadoEm: "desc" }, take: 40 }),
    db.usuario.findMany({ where: { empresaId: u.empresaId, ativo: true }, orderBy: { nome: "asc" } }),
    db.categoria.findMany({ where: { empresaId: u.empresaId }, orderBy: { nome: "asc" } }),
    db.centroCusto.findMany({ where: { empresaId: u.empresaId }, orderBy: { nome: "asc" } }),
    carregarFeriados(db, c.vencimento, c.vencimento),
  ]);
  const nomes = new Map(usuarios.map((x) => [x.id, x.nome]));
  const p = (a: Parameters<typeof pode>[1]) => pode(u.papeis, a, c.filialId);
  const pendenteAprov = c.aprovacoes.find((a) => !a.decisao);
  const pgAtivo = c.pagamentos.find((x) => ["PROGRAMADO", "ENVIADO_BANCO"].includes(x.situacao));
  const aguardandoConferencia = pgAtivo?.confirmadoPorId && pgAtivo.situacao === "ENVIADO_BANCO";
  const feriado = iso(c.vencimento) !== iso(c.vencimentoEfetivo) ? feriadoDoDia(c.vencimento, { uf: c.filial.uf, municipio: c.filial.municipio }, feriados) : undefined;
  const boleto = c.linhaDigitavel ? lerLinhaDigitavel(c.linhaDigitavel) : null;
  const divergeBoleto = boleto && ((boleto.valor && Math.abs(boleto.valor - Number(c.valor)) > 0.01) || (boleto.vencimento && boleto.vencimento !== iso(c.vencimento)));
  const encerrada = c.situacao === "PAGA" || c.situacao === "CANCELADA";
  const ocultos = <><input type="hidden" name="contaId" value={c.id} /></>;

  return (
    <>
      <div className="mb-2 text-sm"><Link href="/contas" className="text-marinho-600 hover:underline dark:text-marinho-200">← Contas a pagar</Link></div>
      <Cabecalho
        titulo={c.descricao}
        subtitulo={<span className="flex flex-wrap items-center gap-2">{c.fornecedor.nome} · {c.filial.nome} · {c.categoria.nome}{c.origem === "SSW" && <Selo tom="azul">SSW {c.idSsw}</Selo>}{c.origem === "RECORRENCIA" && <Selo tom="azul">Recorrência</Selo>}</span>}
        acoes={<div className="flex items-center gap-2"><SeloSituacao s={c.situacao} /><SeloPrazo p={prazo} dias={dias} /></div>}
      />
      <Flash sp={sp} />
      {c.excecoes.length > 0 && <Aviso tom="ambar" titulo="Exceção autorizada: alertas suspensos">{c.excecoes.map((e) => `${e.motivo} — autorizada por ${e.autorizadaPor} em ${fmtDataHoraSP(e.criadoEm)}`).join(" | ")}</Aviso>}
      {divergeBoleto && <Aviso tom="vermelho" titulo="A linha digitável não confere com o lançamento">Boleto indica {boleto?.valor ? brl(boleto.valor) : "—"}{boleto?.vencimento ? ` com vencimento ${fmtDia(new Date(boleto.vencimento))}` : ""}. Confira antes de pagar.</Aviso>}
      {c.duplicidadeJustificativa && <Aviso tom="ambar" titulo="Lançada apesar de suspeita de duplicidade">{c.duplicidadeJustificativa}</Aviso>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          <Card>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm md:grid-cols-4">
              <div><dt className="rotulo">Valor</dt><dd className="num text-3xl font-bold text-marinho-800 dark:text-white">{brl(c.valor)}</dd></div>
              <div><dt className="rotulo">Vencimento efetivo</dt><dd className="num text-2xl font-bold">{fmtDia(c.vencimentoEfetivo)}</dd>
                {feriado || iso(c.vencimento) !== iso(c.vencimentoEfetivo) ? <dd className="text-xs text-amber-700 dark:text-amber-300">Original {fmtDia(c.vencimento)} ({feriado ? feriado.nome : "fim de semana"}). Regra da categoria: {c.categoria.regraDiaNaoUtil === "ANTECIPAR" ? "antecipar" : c.categoria.regraDiaNaoUtil === "POSTERGAR" ? "pagar no próximo dia útil" : "manter"}.</dd> : null}
              </div>
              <div><dt className="rotulo">Responsável</dt><dd>{c.responsavel?.nome ?? <Selo tom="vermelho">Sem responsável</Selo>}</dd><dd className="text-xs text-slate-500">Substituto: {c.substituto?.nome ?? "—"}</dd></div>
              <div><dt className="rotulo">Prioridade / criticidade</dt><dd>{c.prioridade.toLowerCase()} · {c.criticidade.toLowerCase()}</dd></div>
              <div><dt className="rotulo">CNPJ/CPF</dt><dd className="font-mono">{c.fornecedor.documento}</dd></div>
              <div><dt className="rotulo">Documento / NF</dt><dd>{c.numeroDocumento ?? "—"} / {c.numeroNotaFiscal ?? "—"}</dd></div>
              <div><dt className="rotulo">Parcela</dt><dd>{c.parcela ? `${c.parcela} de ${c.totalParcelas ?? "?"}` : "Única"}</dd></div>
              <div><dt className="rotulo">Centro de custo</dt><dd>{c.centroCusto?.nome ?? "—"}</dd></div>
              <div><dt className="rotulo">Emissão</dt><dd>{fmtDia(c.emissao)}</dd></div>
              <div><dt className="rotulo">Situação no SSW</dt><dd>{c.situacaoSsw ?? "—"}</dd></div>
              <div className="col-span-2"><dt className="rotulo">Linha digitável</dt><dd className="break-all font-mono text-xs">{c.linhaDigitavel ?? "—"}</dd></div>
            </dl>
          </Card>

          <Card titulo="Pagamentos" sem_padding>
            {c.pagamentos.length ? (
              <table className="tabela"><thead><tr><th>Código</th><th>Banco</th><th>Data</th><th className="text-right">Valor</th><th>Situação</th><th>Evidência</th></tr></thead>
                <tbody>{c.pagamentos.map((x) => (
                  <tr key={x.id}>
                    <td className="font-mono text-xs">{x.codigo}</td><td>{x.banco}</td>
                    <td>{fmtDia(x.dataEfetiva ?? x.dataProgramada)}{!x.dataEfetiva && <span className="text-xs text-slate-500"> (programada)</span>}</td>
                    <td className="num text-right">{brl(x.valorPago ?? x.valorProgramado)}{Number(x.juros ?? 0) > 0 && <div className="text-xs text-red-600">juros {brl(x.juros)}</div>}</td>
                    <td><Selo tom={x.situacao === "CONFIRMADO" ? "verde" : x.situacao === "REJEITADO" ? "vermelho" : "ambar"}>{{ PROGRAMADO: "Programado (não pago)", ENVIADO_BANCO: x.confirmadoPorId ? "Aguardando conferência" : "Agendado no banco (não confirmado)", CONFIRMADO: "Pago e confirmado", REJEITADO: "Rejeitado", CANCELADO: "Cancelado" }[x.situacao]}</Selo>
                      {x.motivoRejeicao && <div className="text-xs text-red-600">{x.motivoRejeicao}</div>}</td>
                    <td className="text-xs">{x.evidencia ?? "—"}{x.conferidoPorId && <div>Conferido por {nomes.get(x.conferidoPorId)}</div>}</td>
                  </tr>))}</tbody></table>
            ) : <Vazio>Nenhum pagamento programado.</Vazio>}
          </Card>

          <Card titulo="Documentos anexados" sem_padding>
            {c.anexos.length ? (
              <ul className="divide-y divide-slate-100 dark:divide-marinho-800">{c.anexos.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                  <span><Selo tom={a.tipo === "COMPROVANTE" ? "verde" : "azul"}>{a.tipo.replace("_", " ").toLowerCase()}</Selo> {a.caminho ? <a className="font-semibold hover:underline" href={`/api/anexos/${a.id}`}>{a.nomeArquivo}</a> : <span>{a.nomeArquivo} <span className="text-xs text-slate-500">(fictício)</span></span>}</span>
                  <span className="text-xs text-slate-500">{a.enviadoPor} · {fmtDataHoraSP(a.criadoEm)}</span>
                </li>))}</ul>
            ) : <Vazio>Nenhum documento. Contas sem boleto ou nota geram alerta perto do vencimento.</Vazio>}
            {!encerrada && (p("conta.editar") || p("pagamento.confirmar")) && (
              <form action={A.anexar} className="flex flex-wrap items-end gap-2 border-t border-slate-100 p-4 dark:border-marinho-800">
                {ocultos}
                <label><span className="rotulo">Tipo</span><select name="tipo" className="campo"><option value="BOLETO">Boleto</option><option value="NOTA_FISCAL">Nota fiscal</option><option value="COMPROVANTE">Comprovante de pagamento</option><option value="OUTRO">Outro</option></select></label>
                <label className="flex-1"><span className="rotulo">Arquivo (PDF, imagem ou XML, até 10 MB)</span><input type="file" name="arquivo" required className="campo" accept=".pdf,.png,.jpg,.jpeg,.webp,.xml" /></label>
                <Botao variante="secundario">Anexar</Botao>
              </form>
            )}
          </Card>

          <Card titulo="Linha do tempo" sem_padding>
            <ol className="relative space-y-0 px-4 py-2">
              {historico.map((h) => (
                <li key={h.id.toString()} className="border-l-2 border-marinho-100 py-2 pl-4 dark:border-marinho-800">
                  <p className="text-sm"><b>{h.acao.replaceAll("_", " ").toLowerCase()}</b> · {h.usuarioNome ?? "Sistema"}</p>
                  <p className="text-xs text-slate-500">{fmtDataHoraSP(h.criadoEm)}{h.depois && typeof h.depois === "object" && "motivo" in (h.depois as object) ? ` · ${(h.depois as { motivo: string }).motivo}` : ""}{h.depois && typeof h.depois === "object" && "comentario" in (h.depois as object) && (h.depois as { comentario?: string }).comentario ? ` · "${(h.depois as { comentario: string }).comentario}"` : ""}</p>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-5">
          {!encerrada && (
            <Card titulo="Próximo passo">
              <div className="space-y-4 text-sm">
                {c.situacao === "AGUARDANDO_APROVACAO" && pendenteAprov && (
                  p("conta.aprovar") ? (
                    <form className="space-y-2">
                      {ocultos}
                      <p>Etapa {pendenteAprov.nivel}: <b>{pendenteAprov.regraNome}</b> (mínimo {NOME_PERFIL[pendenteAprov.perfilMinimo].toLowerCase()}).</p>
                      <textarea name="comentario" className="campo" rows={2} placeholder="Comentário (obrigatório para recusar)" />
                      <div className="flex gap-2"><Botao formAction={A.aprovar} variante="sucesso" className="flex-1">Aprovar</Botao><Botao formAction={A.recusar} variante="perigo">Recusar</Botao></div>
                    </form>
                  ) : <p>Aguardando aprovação: {pendenteAprov.regraNome}.</p>
                )}
                {c.situacao === "APROVADA" && p("pagamento.programar") && (
                  <form action={A.programar} className="space-y-2">
                    {ocultos}
                    <p className="font-semibold">Programar pagamento</p>
                    <div className="grid grid-cols-2 gap-2">
                      <input type="date" name="data" required defaultValue={iso(c.vencimentoEfetivo < hoje ? hoje : c.vencimentoEfetivo)} className="campo" />
                      <select name="banco" className="campo"><option>Bradesco</option><option>Banco Inter</option></select>
                    </div>
                    <Botao className="w-full">Programar</Botao>
                    <p className="text-xs text-slate-500">Isto só registra a intenção. O pagamento é feito por pessoas no banco; a central confirma depois pelo retorno bancário.</p>
                  </form>
                )}
                {pgAtivo?.situacao === "PROGRAMADO" && p("pagamento.programar") && (
                  <form action={A.enviadoAoBanco}>{ocultos}<input type="hidden" name="pagamentoId" value={pgAtivo.id} />
                    <p className="mb-2">Programado para {fmtDia(pgAtivo.dataProgramada)} no {pgAtivo.banco}. Código para o campo &quot;seu número&quot;: <code className="font-bold">{pgAtivo.codigo}</code></p>
                    <Botao variante="secundario" className="w-full">Já agendei no banco</Botao></form>
                )}
                {pgAtivo && !aguardandoConferencia && p("pagamento.confirmar") && (
                  <form action={A.confirmarManual} className="space-y-2 border-t border-slate-100 pt-3 dark:border-marinho-800">{ocultos}<input type="hidden" name="pagamentoId" value={pgAtivo.id} />
                    <p className="font-semibold">Confirmar com comprovante</p>
                    <p className="text-xs text-slate-500">Prefira importar o retorno do banco em Bancos e conciliação. Para confirmar manualmente, anexe antes o comprovante.</p>
                    <div className="grid grid-cols-2 gap-2"><input name="valorPago" defaultValue={Number(c.valor).toFixed(2).replace(".", ",")} className="campo num" /><input type="date" name="dataEfetiva" defaultValue={iso(hoje)} className="campo" /></div>
                    <Botao variante="sucesso" className="w-full">Confirmar pagamento</Botao></form>
                )}
                {aguardandoConferencia && (
                  p("pagamento.conferir") && pgAtivo!.confirmadoPorId !== u.usuario.id ? (
                    <form action={A.conferir}>{ocultos}<input type="hidden" name="pagamentoId" value={pgAtivo!.id} />
                      <p className="mb-2">{nomes.get(pgAtivo!.confirmadoPorId!)} informou pagamento de {brl(pgAtivo!.valorPago)} em {fmtDia(pgAtivo!.dataEfetiva)}. Confira o comprovante anexado.</p>
                      <Botao variante="sucesso" className="w-full">Conferi: está pago</Botao></form>
                  ) : <p>Aguardando conferência de outra pessoa (valor acima do limite).</p>
                )}
                {c.situacao === "EM_CONTESTACAO" && p("conta.contestar") && (
                  <form action={A.retomar}>{ocultos}<Botao variante="secundario" className="w-full">Encerrar contestação e retomar</Botao></form>
                )}
              </div>
            </Card>
          )}

          {!encerrada && (
            <Card titulo="Outras ações">
              <div className="space-y-3 text-sm">
                {c.situacao !== "EM_CONTESTACAO" && p("conta.contestar") && (
                  <form action={A.contestar} className="flex gap-2">{ocultos}<input name="motivo" required placeholder="Motivo da contestação" className="campo" /><Botao variante="secundario">Contestar</Botao></form>
                )}
                {p("excecao.autorizar") && (
                  <form action={A.excecao} className="flex gap-2">{ocultos}<input name="motivo" required minLength={10} placeholder="Exceção: por que não cobrar?" className="campo" /><Botao variante="secundario">Autorizar exceção</Botao></form>
                )}
                {p("conta.cancelar") && (
                  <form action={A.cancelar} className="flex gap-2">{ocultos}<input name="motivo" required placeholder="Motivo do cancelamento" className="campo" /><Botao variante="perigo">Cancelar</Botao></form>
                )}
              </div>
            </Card>
          )}

          <Card titulo="Aprovações">
            {c.aprovacoes.length ? <ul className="space-y-2 text-sm">{c.aprovacoes.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-2"><span>Nível {a.nivel}: {a.regraNome}</span>
                {a.decisao ? <Selo tom={a.decisao === "APROVADA" ? "verde" : "vermelho"}>{a.decisao === "APROVADA" ? "Aprovada" : "Recusada"} · {nomes.get(a.usuarioId!)}</Selo> : <Selo tom="roxo">Pendente</Selo>}</li>))}</ul>
              : <p className="text-sm text-slate-500">Valor abaixo das alçadas: não exigiu aprovação.</p>}
          </Card>

          <Card titulo="Alertas desta conta" sem_padding>
            {c.alertas.length ? <ul className="divide-y divide-slate-100 dark:divide-marinho-800">{c.alertas.map((a) => (
              <li key={a.id} className={`px-4 py-2.5 text-sm ${a.resolvidoEm ? "opacity-60" : ""}`}>
                <Selo tom={a.resolvidoEm ? "cinza" : a.gravidade === "CRITICA" ? "vermelho" : "ambar"}>{NOME_ALERTA[a.tipo]}{a.resolvidoEm ? " · resolvido" : ""}</Selo>
                <p className="mt-1">{a.detalhe}</p></li>))}</ul> : <Vazio>Nenhum alerta.</Vazio>}
          </Card>

          <Card titulo="Avisos enviados" sem_padding>
            {notifs.length ? <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto text-xs dark:divide-marinho-800">{notifs.map((n) => (
              <li key={n.id} className="px-4 py-2"><b>{n.usuario.nome}</b> · {n.canal === "EMAIL" ? "e-mail" : "sistema"} · nível {n.nivel}
                <span className={n.situacao === "FALHOU" ? " text-red-600" : n.situacao === "PENDENTE" ? " text-amber-600" : " text-verde-700"}> · {n.situacao.toLowerCase()}</span>{n.cienciaEm && " · ciente"}
                <div className="text-slate-500">{n.titulo} · {fmtDataHoraSP(n.criadoEm)}</div></li>))}</ul> : <Vazio>Nenhum aviso enviado ainda.</Vazio>}
          </Card>

          {c.fornecedor.dadosBancarios.length > 0 && (
            <Card titulo="Dados bancários do fornecedor">
              <ul className="space-y-1 text-xs">{c.fornecedor.dadosBancarios.map((d) => (
                <li key={d.id} className={d.ativo ? "font-semibold" : "text-slate-400 line-through"}>Banco {d.banco} · ag. {d.agencia} · cc {d.conta} <span className="font-normal">({d.origem}, {fmtDia(d.vigenteDesde)})</span></li>))}</ul>
              {c.fornecedor.dadosBancarios.length > 1 && <p className="mt-2 text-xs text-red-600">Os dados bancários mudaram. Confirme com o fornecedor por telefone antes de pagar.</p>}
            </Card>
          )}
        </div>
      </div>

      {!encerrada && p("conta.editar") && (
        <details className="mt-5 rounded-xl border border-slate-200 bg-white p-4 dark:border-marinho-800 dark:bg-marinho-900/50">
          <summary className="cursor-pointer font-semibold text-marinho-700 dark:text-slate-100">Editar dados da conta</summary>
          <form action={A.salvarEdicao} className="mt-4 grid gap-3 md:grid-cols-4">
            <input type="hidden" name="id" value={c.id} />
            <label className="md:col-span-2"><span className="rotulo">Descrição</span><input name="descricao" defaultValue={c.descricao} className="campo" /></label>
            <label><span className="rotulo">Valor</span><input name="valor" defaultValue={Number(c.valor).toFixed(2).replace(".", ",")} className="campo num" /></label>
            <label><span className="rotulo">Vencimento</span><input type="date" name="vencimento" defaultValue={iso(c.vencimento)} className="campo" /></label>
            <label><span className="rotulo">Documento</span><input name="numeroDocumento" defaultValue={c.numeroDocumento ?? ""} className="campo" /></label>
            <label><span className="rotulo">NF</span><input name="numeroNotaFiscal" defaultValue={c.numeroNotaFiscal ?? ""} className="campo" /></label>
            <label><span className="rotulo">Categoria</span><select name="categoriaId" defaultValue={c.categoriaId} className="campo">{categorias.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
            <label><span className="rotulo">Centro de custo</span><select name="centroCustoId" defaultValue={c.centroCustoId ?? ""} className="campo"><option value="">—</option>{centros.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
            <label><span className="rotulo">Responsável</span><select name="responsavelId" defaultValue={c.responsavelId ?? ""} className="campo"><option value="">—</option>{usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
            <label><span className="rotulo">Substituto</span><select name="substitutoId" defaultValue={c.substitutoId ?? ""} className="campo"><option value="">—</option>{usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
            <label><span className="rotulo">Prioridade</span><select name="prioridade" defaultValue={c.prioridade} className="campo"><option value="BAIXA">Baixa</option><option value="MEDIA">Média</option><option value="ALTA">Alta</option></select></label>
            <label><span className="rotulo">Criticidade</span><select name="criticidade" defaultValue={c.criticidade} className="campo"><option value="NORMAL">Normal</option><option value="ALTA">Alta</option><option value="CRITICA">Crítica</option></select></label>
            <label className="md:col-span-3"><span className="rotulo">Linha digitável</span><input name="linhaDigitavel" defaultValue={c.linhaDigitavel ?? ""} className="campo font-mono" /></label>
            <div className="flex items-end"><Botao className="w-full">Salvar alterações</Botao></div>
            <p className="text-xs text-slate-500 md:col-span-4">Alterar o valor de uma conta já aprovada exige nova aprovação. Toda alteração fica registrada na auditoria.</p>
          </form>
        </details>
      )}
    </>
  );
}
