/**
 * Dados FICTÍCIOS de demonstração. Nenhum fornecedor, CNPJ, pessoa ou valor é real.
 * Uso: npm run db:seed   (apaga e recria os dados de demonstração)
 */
import "dotenv/config";
import { db } from "../lib/db";
import { hashSenha } from "../lib/auth/senha";
import { dia, hojeSP, iso, somarDias, competencia } from "../lib/datas";
import { criarConta, proximaParcela, programarPagamento, marcarEnviadoAoBanco, decidirAprovacao, novoCodigoPagamento, recalcularVencimentos } from "../lib/dominio/contas";
import { garantirFeriados } from "../lib/deteccoes";
import { SISTEMA } from "../lib/auditoria";

export const SENHA_DEMO = "Demo@Valencia2026";

function cnpj(base: number): string {
  const n = String(base).padStart(8, "0") + "0001";
  const dv = (s: string, pesos: number[]) => { const r = s.split("").reduce((a, c, i) => a + Number(c) * pesos[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(n, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = dv(n + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return n + d1 + d2;
}

// gerador pseudoaleatório determinístico (mesmos dados a cada seed)
let semente = 20261216;
const rnd = () => ((semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648);

export async function limparTudo() {
  // Proteção: isto APAGA TODOS OS DADOS. Só roda em ambiente de demonstração ou de teste.
  const url = process.env.DATABASE_URL ?? "";
  if (process.env.DEMO !== "true" && !/test/i.test(url)) {
    throw new Error("Recusado: o seed de demonstração apaga todos os dados. Defina DEMO=true apenas em ambiente de demonstração.");
  }
  await db.$executeRawUnsafe(`ALTER TABLE "Auditoria" DISABLE TRIGGER USER`);
  const tabelas = ["Notificacao", "EmailSimulado", "Alerta", "Excecao", "Pagamento", "MovimentoBancario", "ArquivoBancario", "Aprovacao", "Anexo", "Conta", "Recorrencia", "RegraAprovacao", "DadoBancarioFornecedor", "Fornecedor", "Categoria", "CentroCusto", "DivergenciaImportacao", "Importacao", "Ausencia", "Sessao", "PapelUsuario", "Usuario", "Filial", "Configuracao", "Empresa", "Feriado", "Auditoria", "ExecucaoRotina", "SimuladorSsw"];
  await db.$executeRawUnsafe(`TRUNCATE ${tabelas.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  await db.$executeRawUnsafe(`ALTER TABLE "Auditoria" ENABLE TRIGGER USER`);
}

export async function semear(agora = new Date()) {
  const hoje = hojeSP(agora);
  await limparTudo();

  const empresa = await db.empresa.create({ data: { nome: "Transportadora Valência (DEMONSTRAÇÃO)", cnpj: cnpj(12345678) } });
  const E = empresa.id;
  await db.configuracao.create({ data: { empresaId: E } });
  await db.simuladorSsw.create({ data: { id: "singleton", ativo: true, forcarFalha: false } });

  const filiaisDef = [
    ["Guarulhos", "SP", "Guarulhos"], ["Londrina", "PR", "Londrina"], ["Maringá", "PR", "Maringá"],
    ["Curitiba", "PR", "Curitiba"], ["Ponta Grossa", "PR", "Ponta Grossa"],
  ] as const;
  const F: Record<string, string> = {};
  for (const [nome, uf, municipio] of filiaisDef) F[nome] = (await db.filial.create({ data: { empresaId: E, nome, uf, municipio } })).id;

  // Feriados: nacionais calculados; estaduais e municipais FICTÍCIOS-PARA-CONFERÊNCIA (marcados como não conferidos)
  await garantirFeriados(db, E, agora);
  const ano = hoje.getUTCFullYear();
  for (const a of [ano, ano + 1]) {
    const locais: [string, string, "ESTADUAL" | "MUNICIPAL", string, string | null, boolean][] = [
      [`${a}-07-09`, "Revolução Constitucionalista", "ESTADUAL", "SP", null, true],
      [`${a}-12-19`, "Emancipação Política do Paraná", "ESTADUAL", "PR", null, false],
      [`${a}-12-08`, "Aniversário de Guarulhos", "MUNICIPAL", "SP", "Guarulhos", false],
      [`${a}-09-08`, "Nossa Senhora da Luz dos Pinhais", "MUNICIPAL", "PR", "Curitiba", false],
      [`${a}-12-10`, "Aniversário de Londrina", "MUNICIPAL", "PR", "Londrina", false],
      [`${a}-05-10`, "Aniversário de Maringá", "MUNICIPAL", "PR", "Maringá", false],
      [`${a}-09-15`, "Aniversário de Ponta Grossa", "MUNICIPAL", "PR", "Ponta Grossa", false],
    ];
    for (const [d, nome, abr, uf, mun, conf] of locais) await db.feriado.create({ data: { data: dia(d), nome, abrangencia: abr, uf, municipio: mun, conferido: conf } });
  }

  // Usuários (todos fictícios). Senha de demonstração única: troque em produção.
  const senha = await hashSenha(SENHA_DEMO);
  const usuariosDef = [
    ["Ana Souza", "ana.admin@valencia.exemplo", "ADMIN", null],
    ["Carlos Menezes", "carlos.diretoria@valencia.exemplo", "DIRETORIA", null],
    ["Fernanda Lima", "fernanda.gestora@valencia.exemplo", "GESTOR", null],
    ["Rafael Costa", "rafael.analista@valencia.exemplo", "ANALISTA", null],
    ["Juliana Prado", "juliana.analista@valencia.exemplo", "ANALISTA", null],
    ["Marcos Oliveira", "marcos.assistente@valencia.exemplo", "ASSISTENTE", "Guarulhos"],
    ["Paula Ribeiro", "paula.assistente@valencia.invalid", "ASSISTENTE", "Ponta Grossa"],
    ["Roberto Alves", "roberto.consulta@valencia.exemplo", "CONSULTA", "Londrina"],
    ["Sílvia Martins", "silvia.auditoria@valencia.exemplo", "AUDITOR", null],
  ] as const;
  const U: Record<string, string> = {};
  for (const [nome, email, perfil, filial] of usuariosDef) {
    const u = await db.usuario.create({ data: { empresaId: E, nome, email, senhaHash: senha, papeis: { create: [{ perfil, filialId: filial ? F[filial] : null }] } } });
    U[nome.split(" ")[0]] = u.id;
  }
  // Rafael está de férias; Juliana o substitui.
  await db.ausencia.create({ data: { usuarioId: U.Rafael, substitutoId: U.Juliana, inicio: somarDias(hoje, -3), fim: somarDias(hoje, 12), motivo: "Férias" } });

  const catDef: [string, string, "FIXA" | "VARIAVEL", "ANTECIPAR" | "POSTERGAR" | "MANTER"][] = [
    ["Tributos federais", "Tributos e impostos", "VARIAVEL", "ANTECIPAR"],
    ["ICMS", "Tributos e impostos", "VARIAVEL", "ANTECIPAR"],
    ["Folha de pagamento", "Pessoal", "FIXA", "ANTECIPAR"],
    ["FGTS e INSS", "Pessoal", "VARIAVEL", "ANTECIPAR"],
    ["Combustível", "Frota", "VARIAVEL", "POSTERGAR"],
    ["Manutenção de veículos", "Frota", "VARIAVEL", "POSTERGAR"],
    ["Pneus", "Frota", "VARIAVEL", "POSTERGAR"],
    ["Seguros", "Seguros", "FIXA", "POSTERGAR"],
    ["Financiamento de veículos", "Financiamentos", "FIXA", "POSTERGAR"],
    ["Aluguel", "Ocupação", "FIXA", "POSTERGAR"],
    ["Energia elétrica", "Ocupação", "VARIAVEL", "POSTERGAR"],
    ["Água e esgoto", "Ocupação", "VARIAVEL", "POSTERGAR"],
    ["Telefonia e internet", "Serviços", "FIXA", "POSTERGAR"],
    ["Sistemas e software", "Serviços", "FIXA", "POSTERGAR"],
    ["Pedágio", "Frota", "VARIAVEL", "POSTERGAR"],
  ];
  const C: Record<string, string> = {};
  for (const [nome, grupo, tipo, regra] of catDef) C[nome] = (await db.categoria.create({ data: { empresaId: E, nome, grupo, tipo, regraDiaNaoUtil: regra } })).id;

  const ccDef = [["ADM", "Administrativo"], ["FROTA", "Frota"], ["OPER", "Operação de armazém"], ["COM", "Comercial"]];
  const CC: Record<string, string> = {};
  for (const [codigo, nome] of ccDef) CC[codigo] = (await db.centroCusto.create({ data: { empresaId: E, codigo, nome } })).id;

  const fornDef: [string, string, string, string][] = [
    // nome, categoria, centro, faixa de valor base
    ["Receita Federal — DARF (fictício)", "Tributos federais", "ADM", "18000"],
    ["Secretaria da Fazenda PR — ICMS (fictício)", "ICMS", "ADM", "26000"],
    ["Folha — Valência (fictício)", "Folha de pagamento", "ADM", "185000"],
    ["Caixa — FGTS (fictício)", "FGTS e INSS", "ADM", "21000"],
    ["Posto Rodoanel Combustíveis (fictício)", "Combustível", "FROTA", "42000"],
    ["Rede Diesel Sul (fictício)", "Combustível", "FROTA", "36000"],
    ["Oficina Mecânica Estrada Real (fictício)", "Manutenção de veículos", "FROTA", "6800"],
    ["Pneus Paraná Comércio (fictício)", "Pneus", "FROTA", "14500"],
    ["Seguradora Horizonte (fictício)", "Seguros", "FROTA", "9800"],
    ["Banco Financiador Frota (fictício)", "Financiamento de veículos", "FROTA", "23400"],
    ["Imobiliária Centro-Sul (fictício)", "Aluguel", "OPER", "15000"],
    ["Distribuidora de Energia Sul (fictício)", "Energia elétrica", "OPER", "4300"],
    ["Saneamento Municipal (fictício)", "Água e esgoto", "OPER", "780"],
    ["Telecom Conecta (fictício)", "Telefonia e internet", "ADM", "1900"],
    ["Software de Rastreamento (fictício)", "Sistemas e software", "FROTA", "3200"],
    ["Concessionária de Rodovias (fictício)", "Pedágio", "FROTA", "8800"],
  ];
  const FO: Record<string, string> = {};
  for (const [i, [nome]] of fornDef.entries()) {
    const f = await db.fornecedor.create({ data: { empresaId: E, nome, documento: cnpj(30000000 + i * 1371) } });
    FO[nome] = f.id;
    await db.dadoBancarioFornecedor.create({ data: { fornecedorId: f.id, banco: i % 2 ? "237" : "077", agencia: String(1000 + i), conta: `${20000 + i * 7}-${i % 9}`, origem: "Cadastro inicial (fictício)" } });
  }

  // Alçadas de aprovação
  await db.regraAprovacao.createMany({ data: [
    { empresaId: E, nome: "Acima de R$ 1.000 — analista", valorMinimo: 1000, nivel: 1, perfilMinimo: "ANALISTA" },
    { empresaId: E, nome: "Acima de R$ 20.000 — gestor financeiro", valorMinimo: 20000, nivel: 2, perfilMinimo: "GESTOR" },
    { empresaId: E, nome: "Acima de R$ 100.000 — diretoria", valorMinimo: 100000, nivel: 3, perfilMinimo: "DIRETORIA" },
  ] });

  const respPorFilial: Record<string, [string, string]> = {
    Guarulhos: [U.Marcos, U.Juliana], Londrina: [U.Rafael, U.Juliana], "Maringá": [U.Juliana, U.Rafael],
    Curitiba: [U.Juliana, U.Fernanda], "Ponta Grossa": [U.Paula, U.Rafael],
  };
  const filiaisNomes = Object.keys(F);
  // Responsáveis padrão por filial (Ponta Grossa fica sem padrão de propósito, para demonstrar o alerta)
  for (const [fn, [r, s]] of Object.entries(respPorFilial)) {
    if (fn !== "Ponta Grossa") await db.filial.update({ where: { id: F[fn] }, data: { responsavelPadraoId: r, substitutoPadraoId: s } });
  }

  // ── Histórico pago (6 meses) para gráficos, médias e detecção de recorrências ──
  for (let m = 6; m >= 1; m--) {
    const ref = proximaParcela(dia(`${iso(hoje).slice(0, 7)}-01`), -m);
    for (const [j, [nome, cat, cc, base]] of fornDef.entries()) {
      const filial = cat === "Energia elétrica" || cat === "Aluguel" || cat === "Combustível" || cat === "Água e esgoto" ? filiaisNomes : [filiaisNomes[j % 5]];
      for (const fn of filial) {
        const diaV = 5 + ((j * 3) % 22);
        const venc = dia(`${competencia(ref)}-${String(diaV).padStart(2, "0")}`);
        const valor = Math.round(Number(base) * (filial.length > 1 ? 0.3 : 1) * (0.85 + rnd() * 0.3) * 100) / 100;
        const atraso = rnd() < 0.08 ? Math.ceil(rnd() * 4) : 0;
        const juros = atraso ? Math.round(valor * (0.02 + 0.00033 * atraso * 30) * 100) / 100 : 0;
        const conta = await db.conta.create({ data: {
          empresaId: E, filialId: F[fn], fornecedorId: FO[nome], categoriaId: C[cat], centroCustoId: CC[cc],
          descricao: `${cat} ${competencia(ref)}`, numeroDocumento: `${j + 1}${m}${fn.slice(0, 2).toUpperCase()}${iso(venc).replace(/-/g, "")}`,
          valor, emissao: somarDias(venc, -15), vencimento: venc, vencimentoEfetivo: venc, situacao: "PAGA",
          responsavelId: respPorFilial[fn][0], substitutoId: respPorFilial[fn][1], origem: j % 3 ? "SSW" : "MANUAL",
          idSsw: j % 3 ? `SSW-${competencia(ref).replace("-", "")}-${j}-${fn.slice(0, 3)}` : null, situacaoSsw: j % 3 ? "Liquidado" : null, competencia: competencia(ref),
        } });
        await db.pagamento.create({ data: {
          contaId: conta.id, codigo: novoCodigoPagamento(), banco: j % 2 ? "Bradesco" : "Banco Inter", dataProgramada: venc, valorProgramado: valor,
          situacao: "CONFIRMADO", dataEfetiva: somarDias(venc, atraso), valorPago: valor + juros, juros: Math.round(juros * 0.6 * 100) / 100, multa: Math.round(juros * 0.4 * 100) / 100,
          evidencia: j % 2 ? "CNAB240" : "OFX", criadoPorId: U.Juliana, confirmadoPorId: U.Juliana,
        } });
      }
    }
  }

  // ── Recorrências cadastradas ──
  await db.recorrencia.create({ data: { empresaId: E, descricao: "Aluguel galpão Curitiba", fornecedorId: FO["Imobiliária Centro-Sul (fictício)"], categoriaId: C["Aluguel"], filialId: F["Curitiba"], diaVencimento: 10, diaLimiteLancamento: 1, valorEsperado: 4800, gerarAutomatico: true } });
  // Energia de Maringá: vigiada (variável). Não será lançada no mês atual → alerta de recorrente faltante.
  await db.recorrencia.create({ data: { empresaId: E, descricao: "Energia elétrica Maringá", fornecedorId: FO["Distribuidora de Energia Sul (fictício)"], categoriaId: C["Energia elétrica"], filialId: F["Maringá"], diaVencimento: 20, diaLimiteLancamento: Math.min(5, Math.max(1, hoje.getUTCDate() - 1)), valorEsperado: 1300, gerarAutomatico: false } });

  // ── Contas em aberto (mês atual e próximos) ──
  const abertos: { forn: string; cat: string; cc: string; filial: string; valor: number; d: number; desc: string; prioridade?: "ALTA"; crit?: "CRITICA"; semResp?: boolean; doc?: string }[] = [];
  for (const [j, [nome, cat, cc, base]] of fornDef.entries()) {
    if (cat === "Energia elétrica") continue; // energia será tratada à parte
    const fn = filiaisNomes[j % 5];
    abertos.push({ forn: nome, cat, cc, filial: fn, valor: Math.round(Number(base) * (0.9 + rnd() * 0.2) * 100) / 100, d: -2 + ((j * 5) % 33), desc: `${cat} ${competencia(hoje)}` });
  }
  // Energia das outras filiais (Maringá fica faltando de propósito)
  for (const fn of filiaisNomes.filter((x) => x !== "Maringá")) {
    abertos.push({ forn: "Distribuidora de Energia Sul (fictício)", cat: "Energia elétrica", cc: "OPER", filial: fn, valor: 1250 + rnd() * 300, d: 6, desc: `Energia elétrica ${fn} ${competencia(hoje)}` });
  }
  abertos.push({ forn: "Oficina Mecânica Estrada Real (fictício)", cat: "Manutenção de veículos", cc: "FROTA", filial: "Londrina", valor: 19870, d: 4, desc: "Retífica de motor — caminhão ABC-1D23 (valor fora do padrão)" });
  abertos.push({ forn: "Pneus Paraná Comércio (fictício)", cat: "Pneus", cc: "FROTA", filial: "Ponta Grossa", valor: 3120, d: 1, desc: "Pneus carreta — sem responsável definido", semResp: true });
  abertos.push({ forn: "Receita Federal — DARF (fictício)", cat: "Tributos federais", cc: "ADM", filial: "Curitiba", valor: 7340.55, d: -5, desc: "DARF IRRF — vencida sem pagamento", prioridade: "ALTA", crit: "CRITICA" });
  abertos.push({ forn: "Telecom Conecta (fictício)", cat: "Telefonia e internet", cc: "ADM", filial: "Guarulhos", valor: 1890, d: 0, desc: "Internet dedicada Guarulhos — vence hoje" });

  const criadas: { id: string; d: number; valor: number }[] = [];
  for (const [i, a] of abertos.entries()) {
    const [resp, subst] = respPorFilial[a.filial];
    const c = await criarConta(db, { id: U.Marcos, nome: "Marcos Oliveira (carga inicial)", empresaId: E }, {
      empresaId: E, filialId: F[a.filial], fornecedorId: FO[a.forn], categoriaId: C[a.cat], centroCustoId: CC[a.cc],
      descricao: a.desc, numeroDocumento: `AB${i + 1}-${iso(hoje).replace(/-/g, "")}`, numeroNotaFiscal: String(50000 + i),
      valor: Math.round(a.valor * 100) / 100, emissao: somarDias(hoje, -10), vencimento: somarDias(hoje, a.d),
      responsavelId: a.semResp ? null : resp, substitutoId: a.semResp ? null : subst, prioridade: a.prioridade ?? "MEDIA", criticidade: a.crit ?? "NORMAL",
      origem: i % 3 ? "SSW" : "MANUAL", idSsw: i % 3 ? `SSW-${iso(hoje).slice(0, 7).replace("-", "")}-A${i}` : null, situacaoSsw: i % 3 ? "Em aberto" : null,
    }, { ignorarDuplicidade: true });
    criadas.push({ id: c.id, d: a.d, valor: a.valor });
    if (i % 2 === 0) await db.anexo.create({ data: { contaId: c.id, tipo: "BOLETO", nomeArquivo: "boleto-ficticio.pdf", mime: "application/pdf", tamanho: 1024, sha256: `ficticio-${i}`, caminho: "", enviadoPor: "Carga inicial" } });
  }

  // Conta que vence num feriado nacional (próximo feriado em dia útil): mostra o ajuste de vencimento
  const proxFeriado = await db.feriado.findFirst({ where: { abrangencia: "NACIONAL", data: { gt: somarDias(hoje, 2) } }, orderBy: { data: "asc" } });
  if (proxFeriado) {
    await criarConta(db, { id: U.Marcos, nome: "Marcos Oliveira", empresaId: E }, {
      empresaId: E, filialId: F["Curitiba"], fornecedorId: FO["Caixa — FGTS (fictício)"], categoriaId: C["FGTS e INSS"], centroCustoId: CC["ADM"],
      descricao: `FGTS — vence em feriado (${proxFeriado.nome})`, numeroDocumento: `FGTS-${iso(proxFeriado.data)}`, valor: 20480.1,
      vencimento: proxFeriado.data, responsavelId: U.Juliana, substitutoId: U.Fernanda,
    }, { ignorarDuplicidade: true });
    await criarConta(db, { id: U.Marcos, nome: "Marcos Oliveira", empresaId: E }, {
      empresaId: E, filialId: F["Curitiba"], fornecedorId: FO["Seguradora Horizonte (fictício)"], categoriaId: C["Seguros"], centroCustoId: CC["FROTA"],
      descricao: `Seguro frota — boleto vence em feriado (${proxFeriado.nome})`, numeroDocumento: `SEG-${iso(proxFeriado.data)}`, valor: 9650,
      vencimento: proxFeriado.data, responsavelId: U.Juliana, substitutoId: U.Fernanda,
    }, { ignorarDuplicidade: true });
  }

  // Parcelamento: 6x de pneus
  for (let p = 1; p <= 6; p++) {
    await criarConta(db, { id: U.Marcos, nome: "Marcos Oliveira", empresaId: E }, {
      empresaId: E, filialId: F["Maringá"], fornecedorId: FO["Pneus Paraná Comércio (fictício)"], categoriaId: C["Pneus"], centroCustoId: CC["FROTA"],
      descricao: "Lote de 24 pneus — parcelado", numeroDocumento: "PED-7781", valor: 4250, vencimento: proximaParcela(somarDias(hoje, 9), p - 1),
      parcela: p, totalParcelas: 6, responsavelId: U.Juliana, substitutoId: U.Rafael,
    }, { ignorarDuplicidade: true });
  }

  // Avança o fluxo de algumas contas para popular as telas
  const aprovadores = [{ id: U.Juliana, nome: "Juliana Prado", empresaId: E }, { id: U.Fernanda, nome: "Fernanda Lima", empresaId: E }, { id: U.Carlos, nome: "Carlos Menezes", empresaId: E }];
  const papeis = { [U.Juliana]: [{ perfil: "ANALISTA" as const, filialId: null }], [U.Fernanda]: [{ perfil: "GESTOR" as const, filialId: null }], [U.Carlos]: [{ perfil: "DIRETORIA" as const, filialId: null }] };
  const pendentes = await db.conta.findMany({ where: { empresaId: E, situacao: "AGUARDANDO_APROVACAO" }, include: { aprovacoes: { orderBy: { nivel: "asc" } } }, orderBy: { vencimentoEfetivo: "asc" } });
  for (const [k, c] of pendentes.entries()) {
    if (k % 3 === 2) continue; // deixa algumas aguardando aprovação
    for (const a of c.aprovacoes) {
      const ap = aprovadores[a.nivel - 1];
      await decidirAprovacao(db, ap, papeis[ap.id], c.id, "APROVADA", "Conferido com o pedido (demonstração)");
    }
  }
  const aprovadas = await db.conta.findMany({ where: { empresaId: E, situacao: "APROVADA", vencimentoEfetivo: { gte: hoje, lte: somarDias(hoje, 5) } } });
  for (const [k, c] of aprovadas.entries()) {
    if (k % 2) continue;
    const pg = await programarPagamento(db, aprovadores[0], c.id, { data: c.vencimentoEfetivo, banco: k % 4 ? "Bradesco" : "Banco Inter" });
    if (k % 4 === 0) await marcarEnviadoAoBanco(db, aprovadores[0], pg.id);
  }
  // Um pagamento programado em data passada que nunca foi confirmado (alerta de pagamento sem confirmação)
  const venc = await db.conta.findFirst({ where: { empresaId: E, situacao: "APROVADA", vencimentoEfetivo: { lt: hoje } } });
  if (venc) {
    const pg = await programarPagamento(db, aprovadores[0], venc.id, { data: somarDias(hoje, -4), banco: "Bradesco" });
    await marcarEnviadoAoBanco(db, aprovadores[0], pg.id);
  }

  await recalcularVencimentos(db, E);
  await db.importacao.create({ data: { empresaId: E, origem: "SSW_PLANILHA", arquivo: "contas-a-pagar-ssw-exemplo.xlsx (fictício)", usuarioId: U.Juliana, sucesso: true, finalizadaEm: new Date(agora.getTime() - 3 * 3600_000), novas: 12, alteradas: 2, inalteradas: 40 } });
  await db.auditoria.count(); // mantém conexão
  return { empresaId: E, usuarios: U, filiais: F };
}

if (process.argv[1]?.includes("seed")) {
  semear().then(async (r) => {
    console.log("Dados de demonstração criados. Empresa:", r.empresaId);
    console.log(`Senha de todos os usuários de demonstração: ${SENHA_DEMO}`);
    console.log("Agora rode o worker (npm run worker) para gerar alertas e avisos.");
    await db.$disconnect();
  }).catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
}

export { SISTEMA };
