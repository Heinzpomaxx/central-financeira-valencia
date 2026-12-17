import { comTrava, type DbLike } from "./db";
import { verificarLancamentosPendentes } from "./integracoes/ssw677";
import { diferencaDias, hojeSP, iso, competencia, somarDias, brl, fmtDia, dia } from "./datas";
import { abrirAlerta, resolverAusentes } from "./dominio/alertas";
import { criarConta, SITUACOES_ABERTAS, proximaParcela, recalcularVencimentos } from "./dominio/contas";
import { feriadosNacionais, feriadosLocais, normalizar as normalizarCidade, ehDiaUtil, carregarFeriados } from "./feriados";
import { SISTEMA } from "./auditoria";

/** Recorrências cadastradas: gera as de valor fixo e vigia as variáveis (ex.: energia). */
export async function verificarRecorrencias(db: DbLike, empresaId: string, agora: Date) {
  const hoje = hojeSP(agora);
  const recs = await db.recorrencia.findMany({ where: { empresaId, ativa: true }, include: { fornecedor: true } });
  const ativos = new Set<string>();
  let geradas = 0;
  for (const r of recs) {
    for (const deslocamento of [0, 1]) {
      const ref = proximaParcela(dia(`${iso(hoje).slice(0, 7)}-01`), deslocamento);
      const comp = competencia(ref);
      const ultimoDia = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() + 1, 0)).getUTCDate();
      const venc = dia(`${comp}-${String(Math.min(r.diaVencimento, ultimoDia)).padStart(2, "0")}`);
      // Trava por recorrência e competência: duas execuções ao mesmo tempo não geram a mesma conta duas vezes.
      const situacao = await comTrava(db, `rec:${r.id}:${comp}`, async (tx) => {
        const existe = await tx.conta.findFirst({
          where: {
            empresaId, situacao: { not: "CANCELADA" },
            OR: [
              { recorrenciaId: r.id, competencia: comp },
              { fornecedorId: r.fornecedorId, categoriaId: r.categoriaId, filialId: r.filialId, vencimento: { gte: somarDias(venc, -10), lte: somarDias(venc, 10) } },
            ],
          },
        });
        if (existe) {
          if (!existe.recorrenciaId) await tx.conta.update({ where: { id: existe.id }, data: { recorrenciaId: r.id } });
          return "existe" as const;
        }
        if (!r.gerarAutomatico) return "faltando" as const;
        await criarConta(tx, SISTEMA, {
          empresaId, filialId: r.filialId, fornecedorId: r.fornecedorId, categoriaId: r.categoriaId,
          descricao: `${r.descricao} ${comp}`, valor: Number(r.valorEsperado), vencimento: venc,
          origem: "RECORRENCIA", recorrenciaId: r.id, competencia: comp,
        }, { ignorarDuplicidade: true });
        return "gerada" as const;
      });
      if (situacao === "existe") continue;
      if (situacao === "gerada") {
        geradas++;
      } else if (deslocamento === 0 && hoje.getUTCDate() > r.diaLimiteLancamento) {
        const chave = `rec:${r.id}:${comp}`;
        ativos.add(chave);
        await abrirAlerta(db, {
          empresaId, tipo: "RECORRENTE_FALTANTE", gravidade: diferencaDias(venc, hoje) <= 5 ? "CRITICA" : "ATENCAO", chave, filialId: r.filialId,
          titulo: `Conta esperada não lançada: ${r.descricao} (${comp})`,
          detalhe: `${r.fornecedor.nome} costuma vencer dia ${r.diaVencimento} (≈ ${brl(r.valorEsperado)}). Deveria estar lançada até o dia ${r.diaLimiteLancamento}. Verifique se a fatura chegou e se está no SSW.`,
        });
      }
    }
  }
  await resolverAusentes(db, empresaId, "RECORRENTE_FALTANTE", ativos, "rec:");
  return { geradas, faltantes: ativos.size };
}

/**
 * Padrão inferido do histórico: fornecedor com conta em cada um dos 3 meses anteriores
 * e nenhuma neste mês, já passado o dia habitual + 5. Pega contas que nem estão no SSW.
 */
export async function inferirRecorrentesFaltantes(db: DbLike, empresaId: string, agora: Date) {
  const hoje = hojeSP(agora);
  const comp = competencia(hoje);
  const meses = [1, 2, 3].map((n) => competencia(proximaParcela(dia(`${comp}-01`), -n)));
  const inicio = dia(`${meses[2]}-01`);
  const contas = await db.conta.findMany({
    where: { empresaId, situacao: { not: "CANCELADA" }, vencimento: { gte: inicio } },
    include: { fornecedor: true },
  });
  const cobertos = new Set((await db.recorrencia.findMany({ where: { empresaId, ativa: true } })).map((r) => r.fornecedorId));
  const porForn = new Map<string, typeof contas>();
  for (const c of contas) porForn.set(c.fornecedorId, [...(porForn.get(c.fornecedorId) ?? []), c]);
  const ativos = new Set<string>();
  for (const [fid, lista] of porForn) {
    if (cobertos.has(fid)) continue;
    const comps = new Set(lista.map((c) => competencia(c.vencimento)));
    if (!meses.every((m) => comps.has(m)) || comps.has(comp)) continue;
    const diaHabitual = Math.max(...lista.map((c) => c.vencimento.getUTCDate()));
    if (hoje.getUTCDate() <= Math.min(diaHabitual + 5, 28)) continue;
    const media = lista.reduce((s, c) => s + Number(c.valor), 0) / lista.length;
    const chave = `inf:${fid}:${comp}`;
    ativos.add(chave);
    await abrirAlerta(db, {
      empresaId, tipo: "RECORRENTE_FALTANTE", gravidade: "ATENCAO", chave, filialId: lista[0].filialId,
      titulo: `Possível conta mensal não lançada: ${lista[0].fornecedor.nome}`,
      detalhe: `Houve contas deste fornecedor em ${[...meses].reverse().join(", ")} (média ${brl(media)}, até o dia ${diaHabitual}), mas nenhuma em ${comp}. Confira se a cobrança chegou.`,
    });
  }
  await resolverAusentes(db, empresaId, "RECORRENTE_FALTANTE", ativos, "inf:");
  return ativos.size;
}

/** Valor muito acima da média histórica do fornecedor na mesma categoria. */
export async function verificarValoresForaPadrao(db: DbLike, empresaId: string) {
  const cfg = await db.configuracao.findUniqueOrThrow({ where: { empresaId } });
  const fator = Number(cfg.fatorValorForaPadrao);
  const abertas = await db.conta.findMany({ where: { empresaId, situacao: { in: SITUACOES_ABERTAS } }, include: { fornecedor: true } });
  let n = 0;
  for (const c of abertas) {
    const hist = await db.conta.findMany({
      where: { empresaId, fornecedorId: c.fornecedorId, categoriaId: c.categoriaId, id: { not: c.id }, situacao: { not: "CANCELADA" }, vencimento: { lt: c.vencimento } },
      orderBy: { vencimento: "desc" }, take: 6, select: { valor: true },
    });
    if (hist.length < 3) continue;
    const media = hist.reduce((s, h) => s + Number(h.valor), 0) / hist.length;
    if (Number(c.valor) > media * fator) {
      n++;
      await abrirAlerta(db, {
        empresaId, tipo: "VALOR_FORA_PADRAO", gravidade: "ATENCAO", chave: `valor:${c.id}:${c.valor}`, contaId: c.id, filialId: c.filialId,
        titulo: `Valor fora do padrão: ${c.descricao}`,
        detalhe: `${brl(c.valor)} contra média de ${brl(media)} nas últimas ${hist.length} contas de ${c.fornecedor.nome} (${Math.round((Number(c.valor) / media - 1) * 100)}% acima).`,
      });
    }
  }
  return n;
}

export async function verificarPendenciasDeCadastro(db: DbLike, empresaId: string, agora: Date) {
  const hoje = hojeSP(agora);
  const cfg = await db.configuracao.findUniqueOrThrow({ where: { empresaId } });
  const abertas = await db.conta.findMany({ where: { empresaId, situacao: { in: SITUACOES_ABERTAS } }, include: { anexos: true } });
  const semResp = new Set<string>(), semDoc = new Set<string>();
  for (const c of abertas) {
    if (!c.responsavelId) {
      const chave = `semresp:${c.id}`; semResp.add(chave);
      await abrirAlerta(db, { empresaId, tipo: "SEM_RESPONSAVEL", gravidade: diferencaDias(c.vencimentoEfetivo, hoje) <= 3 ? "CRITICA" : "ATENCAO", chave, contaId: c.id, filialId: c.filialId,
        titulo: `Conta sem responsável: ${c.descricao}`, detalhe: `Vence em ${fmtDia(c.vencimentoEfetivo)}. Defina responsável e substituto.` });
    }
    const d = diferencaDias(c.vencimentoEfetivo, hoje);
    if (d <= cfg.diasSemDocumentoAlerta && !c.anexos.some((a) => a.tipo === "BOLETO" || a.tipo === "NOTA_FISCAL")) {
      const chave = `semdoc:${c.id}`; semDoc.add(chave);
      await abrirAlerta(db, { empresaId, tipo: "SEM_DOCUMENTO", gravidade: d <= 0 ? "CRITICA" : "ATENCAO", chave, contaId: c.id, filialId: c.filialId,
        titulo: `Conta sem boleto ou nota anexada: ${c.descricao}`, detalhe: `Vence em ${fmtDia(c.vencimentoEfetivo)} e não tem documento anexado.` });
    }
  }
  // responsáveis presentes podem ter sido redefinidos: o motor de lembretes reabre se ninguém estiver disponível
  await resolverAusentes(db, empresaId, "SEM_RESPONSAVEL", new Set([...semResp, ...(await db.alerta.findMany({ where: { empresaId, tipo: "SEM_RESPONSAVEL", resolvidoEm: null, conta: { responsavelId: { not: null }, situacao: { in: SITUACOES_ABERTAS } } }, select: { chave: true } })).map((a) => a.chave)]));
  await resolverAusentes(db, empresaId, "SEM_DOCUMENTO", semDoc);
  return { semResponsavel: semResp.size, semDocumento: semDoc.size };
}

/** Pagamento programado/enviado cuja data já passou N dias úteis sem retorno do banco. */
export async function verificarPagamentosSemConfirmacao(db: DbLike, empresaId: string, agora: Date) {
  const hoje = hojeSP(agora);
  const cfg = await db.configuracao.findUniqueOrThrow({ where: { empresaId } });
  const pgs = await db.pagamento.findMany({
    where: { conta: { empresaId }, situacao: { in: ["PROGRAMADO", "ENVIADO_BANCO"] }, dataProgramada: { lt: hoje } },
    include: { conta: { include: { filial: true } } },
  });
  const feriados = await carregarFeriados(db, somarDias(hoje, -40), hoje);
  const ativos = new Set<string>();
  for (const p of pgs) {
    let uteis = 0;
    for (let d = somarDias(p.dataProgramada, 1); d <= hoje; d = somarDias(d, 1)) {
      if (ehDiaUtil(d, { uf: p.conta.filial.uf, municipio: p.conta.filial.municipio }, feriados)) uteis++;
    }
    if (uteis < cfg.diasSemConfirmacaoBanco) continue;
    const chave = `semconf:${p.id}`; ativos.add(chave);
    await abrirAlerta(db, {
      empresaId, tipo: "PAGAMENTO_SEM_CONFIRMACAO", gravidade: "CRITICA", chave, contaId: p.contaId, filialId: p.conta.filialId,
      titulo: `Pagamento sem confirmação do banco: ${p.conta.descricao}`,
      detalhe: `Programado para ${fmtDia(p.dataProgramada)} no ${p.banco} (${p.codigo}), ${brl(p.valorProgramado)}. ${uteis} dia(s) útil(eis) sem retorno CNAB, extrato ou comprovante. Verifique se foi efetivado.`,
    });
  }
  await resolverAusentes(db, empresaId, "PAGAMENTO_SEM_CONFIRMACAO", ativos);
  return ativos.size;
}

/** Totais diários dos próximos 30 dias acima do limite configurado. */
export async function verificarConcentracao(db: DbLike, empresaId: string, agora: Date) {
  const hoje = hojeSP(agora);
  const cfg = await db.configuracao.findUniqueOrThrow({ where: { empresaId } });
  const limite = Number(cfg.limiteConcentracaoDia);
  const contas = await db.conta.findMany({
    where: { empresaId, situacao: { in: SITUACOES_ABERTAS }, vencimentoEfetivo: { gte: hoje, lte: somarDias(hoje, 30) } },
    select: { vencimentoEfetivo: true, valor: true },
  });
  const porDia = new Map<string, { total: number; n: number }>();
  for (const c of contas) {
    const k = iso(c.vencimentoEfetivo);
    const x = porDia.get(k) ?? { total: 0, n: 0 };
    porDia.set(k, { total: x.total + Number(c.valor), n: x.n + 1 });
  }
  const ativos = new Set<string>();
  for (const [d, x] of porDia) {
    if (x.total <= limite) continue;
    const chave = `conc:${empresaId}:${d}`; ativos.add(chave);
    await abrirAlerta(db, {
      empresaId, tipo: "CONCENTRACAO_PAGAMENTOS", gravidade: "ATENCAO", chave,
      titulo: `Concentração de pagamentos em ${fmtDia(dia(d))}`,
      detalhe: `${x.n} contas somando ${brl(x.total)} (limite configurado ${brl(limite)}). Planeje o caixa.`,
    });
  }
  await resolverAusentes(db, empresaId, "CONCENTRACAO_PAGAMENTOS", ativos);
  return ativos.size;
}

/** Garante feriados nacionais do ano corrente e do próximo; avisa sobre feriados locais não conferidos. */
export async function garantirFeriados(db: DbLike, empresaId: string, agora: Date) {
  const ano = hojeSP(agora).getUTCFullYear();
  let criados = 0;
  for (const a of [ano, ano + 1]) {
    for (const f of feriadosNacionais(a)) {
      const existe = await db.feriado.findFirst({ where: { data: f.data, abrangencia: f.abrangencia, uf: null, municipio: null } });
      if (!existe) { await db.feriado.create({ data: { data: f.data, nome: f.nome, abrangencia: f.abrangencia } }); criados++; }
    }
    // Feriados locais já conferidos, só para os estados e cidades onde a empresa tem filial ativa.
    const filiais = await db.filial.findMany({ where: { empresaId, ativa: true }, select: { uf: true, municipio: true } });
    const ufs = new Set(filiais.map((f) => f.uf));
    const cidades = new Set(filiais.map((f) => `${f.uf}|${normalizarCidade(f.municipio)}`));
    for (const f of feriadosLocais(a)) {
      const vale = f.abrangencia === "ESTADUAL" ? ufs.has(f.uf!) : cidades.has(`${f.uf}|${normalizarCidade(f.municipio!)}`);
      if (!vale) continue;
      const existe = await db.feriado.findFirst({ where: { data: f.data, abrangencia: f.abrangencia, uf: f.uf, municipio: f.municipio ?? null } });
      if (!existe) { await db.feriado.create({ data: { data: f.data, nome: f.nome, abrangencia: f.abrangencia, uf: f.uf, municipio: f.municipio ?? null, conferido: true } }); criados++; }
      else if (!existe.conferido) await db.feriado.update({ where: { id: existe.id }, data: { conferido: true, nome: f.nome } });
    }
  }
  const ativos = new Set<string>();
  const naoConferidos = await db.feriado.count({ where: { conferido: false, data: { gte: dia(`${ano}-01-01`) } } });
  const chave = `fer:${empresaId}:${ano}:nao-conferidos`;
  if (naoConferidos) {
    ativos.add(chave);
    await abrirAlerta(db, { empresaId, tipo: "FERIADOS_NAO_CARREGADOS", gravidade: "INFO", chave,
      titulo: `${naoConferidos} feriado(s) estadual/municipal aguardando conferência`,
      detalhe: "Confira em Cadastros > Feriados as datas locais das filiais. Feriado local errado muda o vencimento efetivo." });
  }
  // Cidade de filial sem nenhum feriado municipal no ano: provavelmente filial nova cujos feriados ninguém cadastrou.
  const filiais = await db.filial.findMany({ where: { empresaId, ativa: true }, select: { nome: true, uf: true, municipio: true } });
  const municipais = await db.feriado.findMany({ where: { abrangencia: "MUNICIPAL", data: { gte: dia(`${ano}-01-01`), lte: dia(`${ano}-12-31`) } }, select: { uf: true, municipio: true } });
  const comFeriado = new Set(municipais.map((m) => `${m.uf}|${normalizarCidade(m.municipio)}`));
  for (const f of filiais) {
    const cidade = `${f.uf}|${normalizarCidade(f.municipio)}`;
    if (comFeriado.has(cidade)) continue;
    const c = `fer:${empresaId}:${ano}:cidade:${cidade}`;
    ativos.add(c);
    await abrirAlerta(db, { empresaId, tipo: "FERIADOS_NAO_CARREGADOS", gravidade: "ATENCAO", chave: c,
      titulo: `Sem feriados municipais de ${f.municipio}/${f.uf} (filial ${f.nome})`,
      detalhe: `Cadastre em Cadastros > Feriados os feriados municipais de ${f.municipio} para ${ano}. Sem eles, um vencimento em feriado local não é ajustado.` });
  }
  await resolverAusentes(db, empresaId, "FERIADOS_NAO_CARREGADOS", ativos);
  // Feriado novo pode cair no vencimento de conta já lançada: recalcula o "pagar até" (feriados valem para todas as empresas).
  if (criados) for (const e of await db.empresa.findMany({ select: { id: true } })) await recalcularVencimentos(db, e.id);
  return criados;
}

export async function rodarDeteccoes(db: DbLike, empresaId: string, agora: Date) {
  return {
    feriados: await garantirFeriados(db, empresaId, agora),
    recorrencias: await verificarRecorrencias(db, empresaId, agora),
    inferidas: await inferirRecorrentesFaltantes(db, empresaId, agora),
    foraPadrao: await verificarValoresForaPadrao(db, empresaId),
    cadastro: await verificarPendenciasDeCadastro(db, empresaId, agora),
    semConfirmacao: await verificarPagamentosSemConfirmacao(db, empresaId, agora),
    concentracao: await verificarConcentracao(db, empresaId, agora),
    lancamentosSsw: await verificarLancamentosPendentes(db, empresaId, agora),
  };
}
