/**
 * Os 11 cenários obrigatórios da especificação (seção 17), contra um banco real de teste
 * semeado com dados FICTÍCIOS. Cada cenário cria as próprias contas para não depender da ordem.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { semear } from "@/prisma/seed";
import { hojeSP, somarDias, diferencaDias, dia, iso, competencia } from "@/lib/datas";
import { criarConta, DuplicidadeSuspeita, programarPagamento, marcarEnviadoAoBanco, registrarExcecao, decidirAprovacao, confirmarPagamentoManual, editarConta, PagamentoEmAndamento } from "@/lib/dominio/contas";
import { gerarLembretes, entregarPendentes } from "@/lib/notificacoes/motor";
import { transporteSimulado } from "@/lib/notificacoes/email";
import { verificarRecorrencias, garantirFeriados } from "@/lib/deteccoes";
import { sincronizarSimulador, importarLinhas, interpretarLinhas } from "@/lib/integracoes/ssw";
import { processarArquivoBancario, gerarRetornoCnab240 } from "@/lib/integracoes/bancos";
import { executar, vigiarRotinas } from "@/lib/rotinas";
import { registrarAcessoNegado } from "@/lib/auth/sessao";
import { verificarCadeia, type Ator } from "@/lib/auditoria";
import { ehDiaUtil, carregarFeriados } from "@/lib/feriados";
import { decodificar, importarRelatorio677, criarContaDoLancamento, ignorarLancamento, reabrirLancamento, verificarLancamentosPendentes } from "@/lib/integracoes/ssw677";
import { arquivo677, item, cnpjFicticio } from "./fixtures/ssw677";
import { reatribuirLancamentosSsw, whereUnidade, cnpjSugeridoPeloSsw, PREFIXO_EMPRESA } from "@/lib/dominio/filiais";
import { whereContas } from "@/lib/consultas";
import { importarRelatorioDespesas } from "@/lib/integracoes/ssw-despesas";
import { relatorioDespesas, type ParcelaFicticia } from "./fixtures/ssw-despesas";

let E = "";
let U: Record<string, string> = {};
let F: Record<string, string> = {};
let FORN = "";
const CAT: Record<string, string> = {};
const agora = new Date();
const hoje = hojeSP(agora);
const DIA_MS = 86_400_000;
let seq = 0;

const ator = (nome: keyof typeof U | string): Ator & { id: string } => ({ id: U[nome], nome, empresaId: E });

async function novaConta(p: { vencimento: Date; valor?: number; filial?: string; categoria?: string; responsavel?: string | null; substituto?: string | null; doc?: string; criador?: string }) {
  seq++;
  return criarConta(db, ator(p.criador ?? "Marcos"), {
    empresaId: E, filialId: F[p.filial ?? "Guarulhos"], fornecedorId: FORN, categoriaId: CAT[p.categoria ?? "Pedágio"],
    descricao: `Conta de teste ${seq}`, numeroDocumento: p.doc ?? `TESTE-${seq}`, valor: p.valor ?? 500 + seq * 7.31, vencimento: p.vencimento,
    responsavelId: p.responsavel === null ? null : U[p.responsavel ?? "Juliana"], substitutoId: p.substituto === undefined ? null : p.substituto && U[p.substituto],
  });
}
const notifs = (contaId: string, canal: "SISTEMA" | "EMAIL" = "SISTEMA") => db.notificacao.findMany({ where: { contaId, canal } });
const marcoDe = (chave: string) => chave.split(":")[1];

beforeAll(async () => {
  const r = await semear(agora);
  E = r.empresaId; U = r.usuarios; F = r.filiais;
  for (const c of await db.categoria.findMany({ where: { empresaId: E } })) CAT[c.nome] = c.id;
  FORN = (await db.fornecedor.create({ data: { empresaId: E, nome: "Fornecedor de Teste (fictício)", documento: "11222333000181" } })).id;
});
afterAll(async () => { await db.$disconnect(); });

describe("1. Conta próxima do vencimento", () => {
  it("avisa o responsável no marco certo, sem duplicar, e ler o aviso não resolve a conta", async () => {
    const c = await novaConta({ vencimento: somarDias(hoje, 3) });
    const d = diferencaDias(c.vencimentoEfetivo, hoje);
    const esperado = [0, 1, 3, 7, 15, 30].find((m) => m >= d);
    await gerarLembretes(db, E, agora);
    await gerarLembretes(db, E, agora); // rodar de novo não duplica
    const n = await notifs(c.id);
    expect(n).toHaveLength(1);
    expect(n[0].usuarioId).toBe(U.Juliana);
    expect(marcoDe(n[0].chave)).toBe(`D-${esperado}`);
    expect(await db.notificacao.count({ where: { contaId: c.id, canal: "EMAIL" } })).toBe(1);

    // A pessoa lê e dá ciência: a conta continua aberta e os avisos continuam.
    await db.notificacao.update({ where: { id: n[0].id }, data: { lidaEm: new Date(), cienciaEm: new Date() } });
    const noVencimento = new Date(agora.getTime() + d * DIA_MS);
    await gerarLembretes(db, E, noVencimento);
    expect((await db.conta.findUniqueOrThrow({ where: { id: c.id } })).situacao).not.toBe("PAGA");
    expect((await notifs(c.id)).map((x) => marcoDe(x.chave))).toContain("D-0");
  });
});

describe("2. Conta vencida sem pagamento", () => {
  it("avisa todo dia, escala para gestor e diretoria; só exceção formal cala os alertas", async () => {
    const semExcecao = await novaConta({ vencimento: somarDias(hoje, -6) });
    const comExcecao = await novaConta({ vencimento: somarDias(hoje, -6) });
    expect(diferencaDias(semExcecao.vencimentoEfetivo, hoje)).toBeLessThanOrEqual(-3);
    await gerarLembretes(db, E, agora);
    const n = await notifs(semExcecao.id);
    const quem = (marco: string) => n.filter((x) => marcoDe(x.chave) === marco).map((x) => x.usuarioId);
    expect(quem(`ATRASO-${iso(hoje)}`)).toEqual([U.Juliana]);
    expect(quem("ESCALONAMENTO-SUPERVISOR")).toContain(U.Fernanda);
    expect(quem("ESCALONAMENTO-DIRETORIA")).toContain(U.Carlos);

    await expect(registrarExcecao(db, ator("Fernanda"), comExcecao.id, "curto")).rejects.toThrow(/motivo/);
    await registrarExcecao(db, ator("Fernanda"), comExcecao.id, "Cobrança em negociação judicial, autorizado pela diretoria");
    const amanha = new Date(agora.getTime() + DIA_MS);
    await gerarLembretes(db, E, amanha);
    const marcoAmanha = `ATRASO-${iso(hojeSP(amanha))}`;
    expect((await notifs(semExcecao.id)).some((x) => marcoDe(x.chave) === marcoAmanha)).toBe(true);
    expect((await notifs(comExcecao.id)).some((x) => marcoDe(x.chave) === marcoAmanha)).toBe(false);
  });
});

describe("3. Conta recorrente que não foi cadastrada", () => {
  it("alerta quando a conta do mês não aparece até o dia limite e fecha o alerta quando ela é lançada", async () => {
    const meio = new Date(`${iso(hoje).slice(0, 7)}-15T15:00:00Z`);
    const comp = competencia(hojeSP(meio));
    const rec = await db.recorrencia.create({ data: { empresaId: E, descricao: "Energia elétrica (teste)", fornecedorId: FORN, categoriaId: CAT["Energia elétrica"], filialId: F.Londrina, diaVencimento: 28, diaLimiteLancamento: 5, valorEsperado: 3100 } });
    await verificarRecorrencias(db, E, meio);
    const alerta = await db.alerta.findUnique({ where: { chave: `rec:${rec.id}:${comp}` } });
    expect(alerta?.tipo).toBe("RECORRENTE_FALTANTE");
    expect(alerta?.resolvidoEm).toBeNull();

    await novaConta({ vencimento: dia(`${comp}-28`), filial: "Londrina", categoria: "Energia elétrica", valor: 3090.12 });
    await verificarRecorrencias(db, E, meio);
    expect((await db.alerta.findUniqueOrThrow({ where: { chave: `rec:${rec.id}:${comp}` } })).resolvidoEm).not.toBeNull();
  });
  it("duas verificações ao mesmo tempo geram a conta recorrente fixa uma vez só", async () => {
    const rec = await db.recorrencia.create({ data: { empresaId: E, descricao: "Aluguel (teste concorrência)", fornecedorId: FORN, categoriaId: CAT["Aluguel"], filialId: F["Maringá"], diaVencimento: 12, diaLimiteLancamento: 1, valorEsperado: 4100, gerarAutomatico: true } });
    await Promise.all([verificarRecorrencias(db, E, agora), verificarRecorrencias(db, E, agora), verificarRecorrencias(db, E, agora)]);
    const geradas = await db.conta.groupBy({ by: ["competencia"], where: { recorrenciaId: rec.id }, _count: true });
    expect(geradas.length).toBe(2); // mês atual e o seguinte
    expect(geradas.every((g) => g._count === 1)).toBe(true);
    await db.recorrencia.update({ where: { id: rec.id }, data: { ativa: false } });
  });
});

describe("4. Falha de comunicação com o SSW", () => {
  it("abre alerta crítico com a última sincronização boa, não perde dados e a importação manual continua funcionando", async () => {
    const antes = await db.conta.count({ where: { empresaId: E } });
    await db.simuladorSsw.update({ where: { id: "singleton" }, data: { forcarFalha: true } });
    const r = await sincronizarSimulador(E, agora);
    expect(r).toMatchObject({ executado: true, sucesso: false });
    const alerta = await db.alerta.findFirstOrThrow({ where: { empresaId: E, tipo: "SSW_FALHA", resolvidoEm: null } });
    expect(alerta.gravidade).toBe("CRITICA");
    expect(alerta.detalhe).toMatch(/Última sincronização bem-sucedida/);
    expect(await db.conta.count({ where: { empresaId: E } })).toBe(antes);

    // Alternativa manual: planilha
    const manual = await importarLinhas(E, ator("Juliana"), "SSW_PLANILHA", "manual.xlsx", interpretarLinhas([
      ["ID Lançamento", "Fornecedor", "CNPJ/CPF", "Valor", "Vencimento", "Filial"],
      ["MANUAL-1", "Fornecedor Planilha (fictício)", "11444777000161", "2.345,67", iso(somarDias(hoje, 20)), "Transvalen Londrina"],
    ]));
    expect(manual).toMatchObject({ sucesso: true, novas: 1 });
    expect(await db.alerta.count({ where: { empresaId: E, tipo: "SSW_FALHA", resolvidoEm: null } })).toBe(0);
    await db.simuladorSsw.update({ where: { id: "singleton" }, data: { forcarFalha: false } });
  });
});

describe("5. Tentativa de lançamento duplicado", () => {
  it("bloqueia o mesmo documento do mesmo fornecedor, exige justificativa e registra alerta", async () => {
    const venc = somarDias(hoje, 25);
    await novaConta({ vencimento: venc, doc: "NF-DUP-777", valor: 1234.5 });
    await expect(novaConta({ vencimento: venc, doc: "NF-DUP-777", valor: 1234.5 })).rejects.toBeInstanceOf(DuplicidadeSuspeita);
    const c = await criarConta(db, ator("Marcos"), { empresaId: E, filialId: F.Guarulhos, fornecedorId: FORN, categoriaId: CAT.Pedágio, descricao: "Segunda via legítima", numeroDocumento: "NF-DUP-777", valor: 1234.5, vencimento: venc }, { justificativaDuplicidade: "Segunda parcela com o mesmo número de nota, conferido com o fornecedor" });
    expect(await db.alerta.count({ where: { contaId: c.id, tipo: "DUPLICIDADE" } })).toBe(1);
  });
  it("reimportar a mesma planilha do SSW não duplica contas", async () => {
    const planilha = [["ID Lançamento", "Fornecedor", "CNPJ/CPF", "Valor", "Vencimento", "Filial"], ["REIMP-1", "Fornecedor Reimport (fictício)", "11444777000161", "900,00", iso(somarDias(hoje, 40)), "MGA"]]; // sigla do SSW
    const a = await importarLinhas(E, ator("Juliana"), "SSW_PLANILHA", "a.xlsx", interpretarLinhas(planilha));
    const b = await importarLinhas(E, ator("Juliana"), "SSW_PLANILHA", "a.xlsx", interpretarLinhas(planilha));
    expect(a).toMatchObject({ novas: 1 });
    expect(b).toMatchObject({ novas: 0, inalteradas: 1 });
    expect(await db.conta.count({ where: { empresaId: E, idSsw: "REIMP-1" } })).toBe(1);
  });
});

describe("6. Pagamento agendado rejeitado pelo banco", () => {
  it("rejeitado volta para aprovada com alerta crítico; agendado não é pago; efetivado vira pago com evidência", async () => {
    const venc = somarDias(hoje, 4);
    const [rej, ok, agend] = [await novaConta({ vencimento: venc, valor: 811.11 }), await novaConta({ vencimento: venc, valor: 722.22 }), await novaConta({ vencimento: venc, valor: 633.33 })];
    const pgs = [];
    for (const c of [rej, ok, agend]) {
      expect(c.situacao).toBe("APROVADA"); // abaixo da alçada mínima
      const pg = await programarPagamento(db, ator("Juliana"), c.id, { data: venc, banco: "Bradesco" });
      await marcarEnviadoAoBanco(db, ator("Juliana"), pg.id);
      pgs.push(pg);
    }
    const arquivo = gerarRetornoCnab240("237", [
      { tipo: "A", codigo: pgs[0].codigo, favorecido: "TESTE", valor: 811.11, data: venc, ocorrencia: "AG" },
      { tipo: "A", codigo: pgs[1].codigo, favorecido: "TESTE", valor: 722.22, data: venc, ocorrencia: "00" },
      { tipo: "A", codigo: pgs[2].codigo, favorecido: "TESTE", valor: 633.33, data: venc, ocorrencia: "BD" },
    ]);
    const r = await processarArquivoBancario(E, ator("Juliana"), "retorno-teste.ret", Buffer.from(arquivo, "latin1"));
    expect(r).toMatchObject({ total: 3, rejeitados: 1, confirmados: 1, agendados: 1 });

    expect((await db.conta.findUniqueOrThrow({ where: { id: rej.id } })).situacao).toBe("APROVADA");
    expect((await db.pagamento.findUniqueOrThrow({ where: { id: pgs[0].id } })).situacao).toBe("REJEITADO");
    expect((await db.alerta.findFirstOrThrow({ where: { contaId: rej.id, tipo: "PAGAMENTO_REJEITADO" } })).gravidade).toBe("CRITICA");

    expect((await db.conta.findUniqueOrThrow({ where: { id: ok.id } })).situacao).toBe("PAGA");
    expect((await db.pagamento.findUniqueOrThrow({ where: { id: pgs[1].id } })).evidencia).toBe("CNAB240");

    expect((await db.conta.findUniqueOrThrow({ where: { id: agend.id } })).situacao).toBe("AGUARDANDO_CONFIRMACAO");

    await expect(processarArquivoBancario(E, ator("Juliana"), "de-novo.ret", Buffer.from(arquivo, "latin1"))).rejects.toThrow(/já foi importado/);
  });
  it("confirmação manual exige comprovante anexado", async () => {
    const c = await novaConta({ vencimento: somarDias(hoje, 6), valor: 455.55 });
    const pg = await programarPagamento(db, ator("Juliana"), c.id, { data: somarDias(hoje, 6), banco: "Banco Inter" });
    await expect(confirmarPagamentoManual(db, ator("Juliana"), pg.id, { valorPago: 455.55, dataEfetiva: hoje })).rejects.toThrow(/comprovante/);
  });
});

describe("7. Responsável de férias", () => {
  it("os avisos vão para quem cobre as férias, não para quem está fora", async () => {
    const c = await novaConta({ vencimento: somarDias(hoje, 2), filial: "Londrina", responsavel: "Rafael", substituto: "Marcos" });
    await gerarLembretes(db, E, agora);
    const n = await notifs(c.id);
    expect(n.length).toBeGreaterThan(0);
    expect(n.every((x) => x.usuarioId === U.Juliana)).toBe(true);
    expect(n[0].mensagem).toMatch(/férias/);
  });
});

describe("8. Notificação que não foi entregue", () => {
  it("tenta 3 vezes, abre alerta crítico e avisa os gestores; o aviso continua no sistema", async () => {
    const c = await novaConta({ vencimento: somarDias(hoje, 3), filial: "Maringá", responsavel: "Paula" });
    await gerarLembretes(db, E, agora);
    const email = (await notifs(c.id, "EMAIL"))[0];
    for (const min of [0, 6, 20]) await entregarPendentes(db, E, new Date(agora.getTime() + min * 60_000), transporteSimulado);
    const depois = await db.notificacao.findUniqueOrThrow({ where: { id: email.id } });
    expect(depois.situacao).toBe("FALHOU");
    expect(depois.tentativas).toBe(3);
    expect((await db.alerta.findUniqueOrThrow({ where: { chave: `notif:${email.id}` } })).gravidade).toBe("CRITICA");
    const aosGestores = await db.notificacao.findMany({ where: { chave: { contains: `FALHA-ENTREGA-${email.id}` } } });
    expect(aosGestores.map((x) => x.usuarioId)).toEqual(expect.arrayContaining([U.Fernanda, U.Ana]));
    expect((await notifs(c.id)).some((x) => x.usuarioId === U.Paula)).toBe(true);
  });
});

describe("9. Conta que vence em feriado", () => {
  it("ajusta o 'pagar até' conforme a regra da categoria e o feriado local da filial", async () => {
    const ano = hoje.getUTCFullYear() + 1;
    const natal = dia(`${ano}-12-25`);
    const tributo = await novaConta({ vencimento: natal, categoria: "Tributos federais", filial: "Maringá" });
    const pneu = await novaConta({ vencimento: natal, categoria: "Pneus", filial: "Maringá" });
    const fer = await carregarFeriados(db, somarDias(natal, -10), somarDias(natal, 10));
    expect(tributo.vencimentoEfetivo < natal).toBe(true);
    expect(pneu.vencimentoEfetivo > natal).toBe(true);
    for (const c of [tributo, pneu]) expect(ehDiaUtil(c.vencimentoEfetivo, { uf: "PR", municipio: "Maringá" }, fer)).toBe(true);

    // Aniversário de Londrina (municipal): muda o prazo em Londrina, não em Guarulhos
    const aniv = dia(`${ano}-12-10`);
    if (![0, 6].includes(aniv.getUTCDay())) {
      const lon = await novaConta({ vencimento: aniv, categoria: "Pneus", filial: "Londrina" });
      const gru = await novaConta({ vencimento: aniv, categoria: "Pneus", filial: "Guarulhos" });
      expect(iso(lon.vencimentoEfetivo)).not.toBe(iso(aniv));
      expect(iso(gru.vencimentoEfetivo)).toBe(iso(aniv));
    }
  });
});

describe("9b. Feriados das cidades das filiais", () => {
  it("carrega os feriados locais conferidos e avisa quando uma filial nova não tem feriado municipal", async () => {
    const ano = hojeSP(agora).getUTCFullYear();
    const londrina = await db.feriado.findMany({ where: { municipio: "Londrina", data: { gte: dia(`${ano}-01-01`), lte: dia(`${ano}-12-31`) } } });
    expect(londrina.length).toBe(2);
    expect(londrina.every((f) => f.conferido)).toBe(true);
    expect(await db.feriado.count({ where: { uf: "PR", abrangencia: "ESTADUAL" } })).toBe(0); // 19/12 não é feriado
    const nova = await db.filial.create({ data: { empresaId: E, empresaGrupoId: (await db.empresaGrupo.findFirstOrThrow({ where: { empresaId: E } })).id, nome: "Cascavel (teste)", uf: "PR", municipio: "Cascavel" } });
    await garantirFeriados(db, E, agora);
    const chave = `fer:${E}:${ano}:cidade:PR|cascavel`;
    expect((await db.alerta.findUniqueOrThrow({ where: { chave } })).resolvidoEm).toBeNull();
    await db.filial.update({ where: { id: nova.id }, data: { ativa: false } });
    await garantirFeriados(db, E, agora);
    expect((await db.alerta.findUniqueOrThrow({ where: { chave } })).resolvidoEm).not.toBeNull();
  });
  it("feriado local carregado depois recalcula o 'pagar até' das contas já lançadas", async () => {
    const aniv = dia(`${hojeSP(agora).getUTCFullYear() + 1}-12-10`); // aniversário de Londrina do ano que vem
    await db.feriado.deleteMany({ where: { data: aniv, municipio: "Londrina" } }); // como numa instalação antiga, sem ele
    const c = await novaConta({ vencimento: aniv, categoria: "Pneus", filial: "Londrina" });
    if ([0, 6].includes(aniv.getUTCDay())) return; // fim de semana: o feriado não muda nada
    expect(iso(c.vencimentoEfetivo)).toBe(iso(aniv));
    await garantirFeriados(db, E, agora);
    expect(iso((await db.conta.findUniqueOrThrow({ where: { id: c.id } })).vencimentoEfetivo)).not.toBe(iso(aniv));
  });
});

describe("10. Interrupção temporária do servidor", () => {
  it("ao voltar, envia só o aviso mais recente que ficou para trás, sem rajada nem duplicidade", async () => {
    const c = await novaConta({ vencimento: somarDias(hoje, 2) }); // os marcos de 30, 15, 7 e 3 dias "passaram" com o servidor fora
    await gerarLembretes(db, E, agora);
    await gerarLembretes(db, E, agora);
    const marcos = (await notifs(c.id)).map((x) => marcoDe(x.chave));
    expect(marcos).toHaveLength(1);
    // O marco depende do "pagar até" (vencimento em fim de semana/feriado anda para o dia útil).
    const d = diferencaDias(c.vencimentoEfetivo, hoje);
    expect(marcos[0]).toBe(`D-${[0, 1, 3, 7, 15, 30].find((m) => m >= d)}`);
    expect(d).toBeLessThan(7); // os marcos de 30 e 15 dias ficaram para trás e não foram enviados
  });
  it("rotina parada vira alerta crítico e o alerta fecha quando ela volta a rodar", async () => {
    await executar("lembretes", async () => "ok");
    const umaHoraDepois = new Date(Date.now() + 3600_000);
    await vigiarRotinas(umaHoraDepois);
    const chave = `rotina:lembretes:${iso(hojeSP(umaHoraDepois))}`;
    expect((await db.alerta.findUniqueOrThrow({ where: { chave } })).gravidade).toBe("CRITICA");
    await executar("lembretes", async () => "ok");
    await vigiarRotinas(new Date());
    if (iso(hojeSP(umaHoraDepois)) === iso(hojeSP())) expect((await db.alerta.findUniqueOrThrow({ where: { chave } })).resolvidoEm).not.toBeNull();
  });
  it("erro dentro de uma rotina é registrado, nunca engolido", async () => {
    await expect(executar("deteccoes", async () => { throw new Error("banco fora do ar (simulado)"); })).rejects.toThrow();
    const ult = await db.execucaoRotina.findFirstOrThrow({ where: { rotina: "deteccoes" }, orderBy: { inicio: "desc" } });
    expect(ult.sucesso).toBe(false);
    expect(ult.detalhe).toMatch(/banco fora do ar/);
  });
});

describe("11. Tentativa de acesso não autorizado", () => {
  it("é auditada e vira alerta", async () => {
    await registrarAcessoNegado({ ...ator("Roberto"), ip: "203.0.113.9" }, "conta.aprovar", null);
    expect(await db.auditoria.count({ where: { acao: "ACESSO_NEGADO", usuarioId: U.Roberto } })).toBe(1);
    expect(await db.alerta.count({ where: { empresaId: E, tipo: "ACESSO_NEGADO", titulo: { contains: "Roberto" } } })).toBe(1);
  });
  it("segregação: quem lança não aprova, consulta não aprova, ninguém aprova dois níveis", async () => {
    const c = await novaConta({ vencimento: somarDias(hoje, 30), valor: 25_000, criador: "Juliana" }); // exige analista + gestor
    expect(c.situacao).toBe("AGUARDANDO_APROVACAO");
    const papeis = async (n: string) => (await db.papelUsuario.findMany({ where: { usuarioId: U[n] } })).map((p) => ({ perfil: p.perfil, filialId: p.filialId }));
    await expect(decidirAprovacao(db, ator("Juliana"), await papeis("Juliana"), c.id, "APROVADA")).rejects.toThrow(/lançou/);
    await expect(decidirAprovacao(db, ator("Roberto"), await papeis("Roberto"), c.id, "APROVADA")).rejects.toThrow(/alçada/);
    await decidirAprovacao(db, ator("Fernanda"), await papeis("Fernanda"), c.id, "APROVADA");
    await expect(decidirAprovacao(db, ator("Fernanda"), await papeis("Fernanda"), c.id, "APROVADA")).rejects.toThrow(/dois níveis/);
  });
  it("a trilha de auditoria não pode ser alterada nem apagada, e a cadeia confere", async () => {
    await expect(db.$executeRawUnsafe(`UPDATE "Auditoria" SET acao = 'ADULTERADO' WHERE id = (SELECT min(id) FROM "Auditoria")`)).rejects.toThrow();
    await expect(db.$executeRawUnsafe(`DELETE FROM "Auditoria"`)).rejects.toThrow();
    expect((await verificarCadeia(db)).ok).toBe(true);
  });
});

describe("Relatórios", () => {
  it("conta paga depois do vencimento aparece como em atraso; vencidas mostram dias positivos", async () => {
    const { montarRelatorio } = await import("@/lib/relatorios");
    const c = await novaConta({ vencimento: somarDias(hoje, -10), valor: 377.77 });
    const pg = await programarPagamento(db, ator("Juliana"), c.id, { data: hoje, banco: "Bradesco" });
    const arq = gerarRetornoCnab240("237", [{ tipo: "A", codigo: pg.codigo, favorecido: "TESTE", valor: 377.77, data: hoje, ocorrencia: "00" }]);
    await processarArquivoBancario(E, ator("Juliana"), "atraso.ret", Buffer.from(arq, "latin1"));
    const r = await montarRelatorio("pagas", { empresaId: E, filiais: null }, { de: iso(hoje), ate: iso(hoje) });
    const linha = r.linhas.find((l) => l.valor === 377.77)!;
    expect(linha.prazo).toBe("Em atraso");
    expect(Number(linha.atraso)).toBeGreaterThanOrEqual(8);
    const v = await montarRelatorio("vencidas", { empresaId: E, filiais: null }, {});
    expect(v.linhas.length).toBeGreaterThan(0);
    expect(v.linhas.every((l) => Number(l.dias) > 0)).toBe(true);
  });
});

describe("Alterações depois da aprovação", () => {
  const papeis = async (n: string) => (await db.papelUsuario.findMany({ where: { usuarioId: U[n] } })).map((p) => ({ perfil: p.perfil, filialId: p.filialId }));

  it("mudar a categoria de uma conta aprovada e programada refaz a aprovação e cancela o pagamento programado", async () => {
    const regra = await db.regraAprovacao.create({ data: { empresaId: E, nome: "Tributos — gestor (teste)", valorMinimo: 0, categoriaId: CAT["Tributos federais"], nivel: 2, perfilMinimo: "GESTOR" } });
    try {
      const c = await novaConta({ vencimento: somarDias(hoje, 20), valor: 1500 }); // só o nível 1 (analista)
      await decidirAprovacao(db, ator("Juliana"), await papeis("Juliana"), c.id, "APROVADA");
      const pg = await programarPagamento(db, ator("Juliana"), c.id, { data: somarDias(hoje, 20), banco: "Bradesco" });
      await editarConta(db, ator("Marcos"), c.id, { categoriaId: CAT["Tributos federais"] });
      expect((await db.conta.findUniqueOrThrow({ where: { id: c.id } })).situacao).toBe("AGUARDANDO_APROVACAO");
      expect((await db.pagamento.findUniqueOrThrow({ where: { id: pg.id } })).situacao).toBe("CANCELADO");
      // Nova rodada: quem aprovou a versão anterior pode aprovar de novo, mas não dois níveis desta rodada.
      await decidirAprovacao(db, ator("Juliana"), await papeis("Juliana"), c.id, "APROVADA");
      await expect(decidirAprovacao(db, ator("Juliana"), await papeis("Juliana"), c.id, "APROVADA")).rejects.toThrow(/dois níveis/);
      await decidirAprovacao(db, ator("Fernanda"), await papeis("Fernanda"), c.id, "APROVADA");
      expect((await db.conta.findUniqueOrThrow({ where: { id: c.id } })).situacao).toBe("APROVADA");
    } finally {
      await db.regraAprovacao.update({ where: { id: regra.id }, data: { ativa: false } });
    }
  });

  it("mudar o valor cancela o pagamento programado e é bloqueado se o pagamento já foi enviado ao banco", async () => {
    const c = await novaConta({ vencimento: somarDias(hoje, 12), valor: 810.4 }); // abaixo das alçadas: já nasce aprovada
    expect(c.situacao).toBe("APROVADA");
    const pg1 = await programarPagamento(db, ator("Juliana"), c.id, { data: somarDias(hoje, 12), banco: "Banco Inter" });
    await editarConta(db, ator("Marcos"), c.id, { valor: 845.9 });
    expect((await db.pagamento.findUniqueOrThrow({ where: { id: pg1.id } })).situacao).toBe("CANCELADO");
    expect((await db.conta.findUniqueOrThrow({ where: { id: c.id } })).situacao).toBe("APROVADA");

    const pg2 = await programarPagamento(db, ator("Juliana"), c.id, { data: somarDias(hoje, 12), banco: "Banco Inter" });
    await marcarEnviadoAoBanco(db, ator("Juliana"), pg2.id);
    await expect(editarConta(db, ator("Marcos"), c.id, { valor: 900 })).rejects.toBeInstanceOf(PagamentoEmAndamento);
    expect(Number((await db.conta.findUniqueOrThrow({ where: { id: c.id } })).valor)).toBe(845.9);
    // Mudar só a descrição continua permitido.
    await editarConta(db, ator("Marcos"), c.id, { descricao: "Descrição corrigida" });
  });
});

describe("Relatório 677 do SSW", () => {
  const ddmmaa = (d: Date) => `${iso(d).slice(8, 10)}/${iso(d).slice(5, 7)}/${iso(d).slice(2, 4)}`;
  const arq = () => decodificar(arquivo677([
    item({ sigla: "GRU", numero: "677001", doc: "11.444.777/0001-61", nome: "OFICINA DIESEL (FICTÍCIO)", evento: "5409 - MANUTENCAO DE FROTA", inclusao: ddmmaa(somarDias(hoje, -5)), nf: "0000007001", valor: "2.450,00" }),
    item({ sigla: "LDA", numero: "677002", doc: "111.111.111-11", nome: "DIVERSOS", evento: "1000 - CHAPA OPERACAO", inclusao: ddmmaa(somarDias(hoje, -1)), nf: "0000007002", valor: "180,00" }),
    item({ sigla: "QQQ", numero: "677003", doc: "11.444.777/0001-61", nome: "OFICINA DIESEL (FICTÍCIO)", evento: "5317 - TARIFAS BANCARIAS", inclusao: ddmmaa(somarDias(hoje, -2)), nf: "0000007003", valor: "35,90" }),
    item({ sigla: "GRU", numero: "677004", doc: "11.222.333/0001-81", nome: "FORNECEDOR DE TESTE (FICTÍCIO)", evento: "5101 - FRETE TRANSFERENCIA", inclusao: ddmmaa(somarDias(hoje, -60)), nf: "0000007004", valor: "900,00" }),
    item({ sigla: "MGA", numero: "677005", doc: "11.222.333/0001-81", nome: "FORNECEDOR DE TESTE (FICTÍCIO)", evento: "5101 - FRETE TRANSFERENCIA", inclusao: ddmmaa(somarDias(hoje, -2)), nf: "0000007005", valor: "640,00" }),
  ]));
  let r: Awaited<ReturnType<typeof importarRelatorio677>>;

  beforeAll(async () => {
    // Siglas do seed (lib/dominio/filiais.ts › GRUPO_PADRAO): GRU, MTZ/LDA/FRT e MGA nas filiais da Transvalen.
    // Conta que já existe na central para o lançamento 677005 (mesmo fornecedor e nota): deve ser ligada, não duplicada.
    await criarConta(db, ator("Marcos"), { empresaId: E, filialId: F["Maringá"], fornecedorId: FORN, categoriaId: CAT["Pedágio"], descricao: "Frete já lançado",
      numeroNotaFiscal: "7005", valor: 640, vencimento: somarDias(hoje, 10) });
    r = await importarRelatorio677(E, ator("Juliana"), "677-ficticio.sswweb", arq(), somarDias(hoje, -30));
  });

  it("não cria conta sem vencimento: põe na fila, liga ao que já existe e guarda o antigo como histórico", async () => {
    expect(r).toMatchObject({ lancamentos: 5, novos: 5, vinculados: 1, siglasSemFilial: ["QQQ"] });
    expect(await db.fornecedor.count({ where: { empresaId: E, documento: "11444777000161" } })).toBe(1); // cadastrado sem dados bancários
    const sit = Object.fromEntries((await db.lancamentoSsw.findMany({ where: { numero: { startsWith: "6770" } } })).map((l) => [l.numero, l.situacao]));
    expect(sit).toEqual({ "677001": "PENDENTE", "677002": "PENDENTE", "677003": "PENDENTE", "677004": "HISTORICO", "677005": "VINCULADO" });
    expect(await db.conta.count({ where: { idSsw: { contains: "6770" } } })).toBe(0);
    const div = await db.divergenciaImportacao.findMany({ where: { importacaoId: r.importacaoId } });
    expect(div.map((d) => d.tipo).sort()).toEqual(["FORNECEDOR_GENERICO", "UNIDADE_SEM_FILIAL"]);
  });

  it("reimportar o mesmo arquivo não duplica nada", async () => {
    const r2 = await importarRelatorio677(E, ator("Juliana"), "677-ficticio.sswweb", arq(), somarDias(hoje, -30));
    expect(r2).toMatchObject({ novos: 0, atualizados: 0, fornecedoresNovos: 0 });
    expect(await db.lancamentoSsw.count({ where: { numero: { startsWith: "6770" } } })).toBe(5);
  });

  it("com o vencimento informado vira conta no fluxo normal, e a categoria do evento fica sugerida", async () => {
    const l = await db.lancamentoSsw.findFirstOrThrow({ where: { numero: "677001" } });
    const venc = somarDias(hoje, 12);
    const c = await criarContaDoLancamento(db, ator("Marcos"), l.id, { vencimento: venc, categoriaId: CAT["Manutenção de veículos"] });
    expect(c).toMatchObject({ idSsw: "GRU-677001", numeroNotaFiscal: "7001", origem: "SSW", filialId: F.Guarulhos });
    expect(Number(c.valor)).toBe(2450);
    expect(c.situacao).toBe("AGUARDANDO_APROVACAO"); // acima de R$ 1.000: segue as alçadas
    expect((await db.lancamentoSsw.findUniqueOrThrow({ where: { id: l.id } })).situacao).toBe("VINCULADO");
    expect((await db.categoria.findUniqueOrThrow({ where: { id: CAT["Manutenção de veículos"] } })).eventosSsw).toContain("5409");
    await expect(criarContaDoLancamento(db, ator("Marcos"), l.id, { vencimento: venc, categoriaId: CAT["Pedágio"] })).rejects.toThrow(/já virou conta/);
  });

  it("fornecedor genérico do SSW exige o fornecedor de verdade; unidade sem filial exige a filial", async () => {
    const generico = await db.lancamentoSsw.findFirstOrThrow({ where: { numero: "677002" } });
    await expect(criarContaDoLancamento(db, ator("Juliana"), generico.id, { vencimento: somarDias(hoje, 5), categoriaId: CAT["Pedágio"] })).rejects.toThrow(/fornecedor de verdade/);
    const c = await criarContaDoLancamento(db, ator("Juliana"), generico.id, { vencimento: somarDias(hoje, 5), categoriaId: CAT["Pedágio"], documento: "529.982.247-25", nomeFornecedor: "José Chapa (fictício)" });
    expect((await db.fornecedor.findUniqueOrThrow({ where: { id: c.fornecedorId } })).documento).toBe("52998224725");
    const semFilial = await db.lancamentoSsw.findFirstOrThrow({ where: { numero: "677003" } });
    await expect(criarContaDoLancamento(db, ator("Juliana"), semFilial.id, { vencimento: somarDias(hoje, 5), categoriaId: CAT["Pedágio"] })).rejects.toThrow(/Informe a filial/);
  });

  it("ignorar exige motivo e fica auditado; dá para devolver à fila", async () => {
    const l = await db.lancamentoSsw.findFirstOrThrow({ where: { numero: "677003" } });
    await expect(ignorarLancamento(db, ator("Juliana"), l.id, "")).rejects.toThrow(/por que/);
    await ignorarLancamento(db, ator("Juliana"), l.id, "Tarifa debitada automaticamente");
    expect(await db.auditoria.count({ where: { acao: "LANCAMENTO_SSW_IGNORADO", entidadeId: l.id } })).toBe(1);
    await reabrirLancamento(db, ator("Juliana"), l.id);
    expect((await db.lancamentoSsw.findUniqueOrThrow({ where: { id: l.id } })).situacao).toBe("PENDENTE");
  });

  it("lançamento parado na fila vira alerta, que fecha quando a fila esvazia e reabre se ela voltar a atrasar", async () => {
    const chave = `ssw677:pendentes:${E}`;
    expect(await verificarLancamentosPendentes(db, E, agora, 0)).toBeGreaterThan(0);
    expect((await db.alerta.findUniqueOrThrow({ where: { chave } })).resolvidoEm).toBeNull();
    const pendentes = await db.lancamentoSsw.findMany({ where: { empresaId: E, situacao: "PENDENTE" } });
    for (const l of pendentes) await ignorarLancamento(db, ator("Juliana"), l.id, "Teste: limpar a fila");
    expect(await verificarLancamentosPendentes(db, E, agora, 0)).toBe(0);
    expect((await db.alerta.findUniqueOrThrow({ where: { chave } })).resolvidoEm).not.toBeNull();
    await reabrirLancamento(db, ator("Juliana"), pendentes[0].id);
    expect(await verificarLancamentosPendentes(db, E, agora, 0)).toBe(1);
    expect((await db.alerta.findUniqueOrThrow({ where: { chave } })).resolvidoEm).toBeNull();
  });

  it("número do SSW sozinho só liga a conta da mesma filial da unidade", async () => {
    // Conta da planilha comum com o número 677100 em Londrina; o lançamento 677100 é da unidade GRU (Guarulhos).
    await criarConta(db, ator("Marcos"), { empresaId: E, filialId: F.Londrina, fornecedorId: FORN, categoriaId: CAT["Pedágio"], descricao: "Outra unidade",
      valor: 77, vencimento: somarDias(hoje, 9), idSsw: "677100", origem: "SSW" }, { ignorarDuplicidade: true });
    const texto = decodificar(arquivo677([item({ sigla: "GRU", numero: "677100", doc: "11.444.777/0001-61", nome: "OFICINA DIESEL (FICTÍCIO)", evento: "5409 - MANUTENCAO DE FROTA", inclusao: ddmmaa(somarDias(hoje, -1)), nf: "0000007100", valor: "77,00" })]));
    const r3 = await importarRelatorio677(E, ator("Juliana"), "677-outra.sswweb", texto, somarDias(hoje, -30));
    expect(r3.vinculados).toBe(0);
    expect((await db.lancamentoSsw.findFirstOrThrow({ where: { numero: "677100" } })).situacao).toBe("PENDENTE");
  });
});

describe("Empresas do grupo e CNPJ da unidade", () => {
  const ddmmaa = (d: Date) => `${iso(d).slice(8, 10)}/${iso(d).slice(5, 7)}/${iso(d).slice(2, 4)}`;
  const td = cnpjFicticio("987654320001"), tdMaringa = cnpjFicticio("987654320002"), outro = cnpjFicticio("987654320009"), cnl = cnpjFicticio("555444330001");
  const linha = (sigla: string, numero: string, cnpjFilial: string) => item({ sigla, numero, cnpjFilial, doc: "11.444.777/0001-61", nome: "OFICINA DIESEL (FICTÍCIO)",
    evento: "5409 - MANUTENCAO DE FROTA", inclusao: ddmmaa(somarDias(hoje, -1)), nf: `99${numero}`, valor: "100,00" });
  let r: Awaited<ReturnType<typeof importarRelatorio677>>;

  beforeAll(async () => {
    await db.filial.update({ where: { id: F["Transdelta Londrina"] }, data: { cnpj: td } });
    await db.filial.update({ where: { id: F["Transdelta Maringá"] }, data: { cnpj: tdMaringa } });
    r = await importarRelatorio677(E, ator("Juliana"), "677-grupo.sswweb", decodificar(arquivo677([
      linha("ZZZ", "880001", td),         // sigla desconhecida, mas o CNPJ é da Transdelta Londrina
      linha("MGB", "880002", outro),      // sigla da Transdelta Maringá com CNPJ de outro estabelecimento
      linha("CLO", "880003", cnl),        // sigla da CNL Londrina (filial sem CNPJ cadastrado)
      linha("WWW", "880004", cnl),        // sigla nova, ainda sem filial
    ])), somarDias(hoje, -30));
  });

  it("o CNPJ do estabelecimento manda; sigla de filial com outro CNPJ não liga e vira divergência", async () => {
    const filial = Object.fromEntries((await db.lancamentoSsw.findMany({ where: { numero: { startsWith: "88000" } } })).map((l) => [l.numero, l.filialId]));
    expect(filial).toEqual({ "880001": F["Transdelta Londrina"], "880002": null, "880003": F["CNL Londrina"], "880004": null });
    const div = await db.divergenciaImportacao.findMany({ where: { importacaoId: r.importacaoId } });
    expect(div.find((d) => d.tipo === "CNPJ_FILIAL_DIVERGENTE")?.idSsw).toBe("MGB");
    expect(div.find((d) => d.tipo === "UNIDADE_SEM_FILIAL")?.idSsw).toBe("WWW");
    expect(r.siglasSemFilial).toEqual(["MGB", "WWW"]);
  });

  it("sugere o CNPJ que o SSW informa e religa a fila quando o cadastro muda", async () => {
    expect(await cnpjSugeridoPeloSsw(db, E, ["CLO"])).toBe(cnl);
    await db.filial.update({ where: { id: F["CNL Guarulhos"] }, data: { siglasSsw: ["CNL", "WWW"] } });
    await db.filial.update({ where: { id: F["Transdelta Maringá"] }, data: { cnpj: outro } });
    expect(await reatribuirLancamentosSsw(db, E)).toBe(2);
    const filial = Object.fromEntries((await db.lancamentoSsw.findMany({ where: { numero: { in: ["880002", "880004"] } } })).map((l) => [l.numero, l.filialId]));
    expect(filial).toEqual({ "880002": F["Transdelta Maringá"], "880004": F["CNL Guarulhos"] });
  });

  it("filtro por empresa do grupo junta as filiais dela e nunca amplia o acesso de quem só vê uma filial", async () => {
    const tv = await db.empresaGrupo.findFirstOrThrow({ where: { empresaId: E, nome: "Transvalen" } });
    const tdG = await db.empresaGrupo.findFirstOrThrow({ where: { empresaId: E, nome: "Transdelta" } });
    await criarConta(db, ator("Marcos"), { empresaId: E, filialId: F["Transdelta Guarulhos"], fornecedorId: FORN, categoriaId: CAT["Pedágio"], descricao: "Conta da Transdelta",
      valor: 55, vencimento: somarDias(hoje, 8) }, { ignorarDuplicidade: true });
    const filiaisDe = async (w: object) => new Set((await db.conta.findMany({ where: { empresaId: E, ...w }, select: { filial: { select: { empresaGrupoId: true } } } })).map((c) => c.filial.empresaGrupoId));
    expect(await filiaisDe(whereUnidade(null, `${PREFIXO_EMPRESA}${tv.id}`))).toEqual(new Set([tv.id]));
    expect(await filiaisDe(whereUnidade(null, `${PREFIXO_EMPRESA}${tdG.id}`))).toEqual(new Set([tdG.id]));
    // Quem só vê Guarulhos (Transvalen) não enxerga a Transdelta mexendo na URL
    expect(await db.conta.count({ where: { empresaId: E, ...whereUnidade([F.Guarulhos], F["Transdelta Guarulhos"]) } })).toBe(0);
    expect(await db.conta.count({ where: { empresaId: E, ...whereUnidade([F.Guarulhos], `${PREFIXO_EMPRESA}${tdG.id}`) } })).toBe(0);
    expect(await db.conta.count({ where: whereContas(E, null, { filial: `${PREFIXO_EMPRESA}${tdG.id}`, situacao: "TODAS" }) })).toBe(1);
  });
});

describe("Relatório de despesas do SSW", () => {
  const ddmmaa = (d: Date) => `${iso(d).slice(8, 10)}/${iso(d).slice(5, 7)}/${iso(d).slice(2, 4)}`;
  const base = { evento: "5409 MANUTENCAO DE FROTA", historico: "SERVICO FICTICIO", doc: "11444777000161", nome: "OFICINA DIESEL FICTICIA" };
  const pag = (d: Date, conciliado = true) => ({ banco: "748", agencia: "999", conta: "11223", forma: "TRANSF", bomPara: ddmmaa(d), extrato: ddmmaa(d), conciliado });
  const desde = () => somarDias(hoje, -30);
  const importar = (ps: ParcelaFicticia[]) => importarRelatorioDespesas(E, ator("Juliana"), "despesas-ficticio.sswweb", relatorioDespesas(ps, { porPagina: 2 }).toString("latin1"), { vencidasDesde: desde() });
  const P = {
    a: { ...base, num: "880101", parcela: 1, nf: "9101", valor: 1500, venc: ddmmaa(somarDias(hoje, 10)), uni: "GRU", sit: "PEND" } as ParcelaFicticia,
    b1: { ...base, num: "880102", parcela: 1, nf: "9102", valor: 800, venc: ddmmaa(somarDias(hoje, 20)), uni: "MGA", sit: "PEND" } as ParcelaFicticia,
    b2: { ...base, num: "880102", parcela: 2, nf: "9102", valor: 800, venc: ddmmaa(somarDias(hoje, 50)), uni: "MGA", sit: "PEND" } as ParcelaFicticia,
    antiga: { ...base, num: "880103", parcela: 1, nf: "9103", valor: 444, venc: ddmmaa(somarDias(hoje, -60)), uni: "GRU", sit: "PEND" } as ParcelaFicticia,
    generica: { ...base, num: "880104", parcela: 1, nf: "9104", doc: "11111111111", nome: "DIVERSOS", valor: 90, venc: ddmmaa(somarDias(hoje, 5)), uni: "LDA", sit: "PEND" } as ParcelaFicticia,
    paga: { ...base, num: "880105", parcela: 1, nf: "9105", valor: 70, venc: ddmmaa(somarDias(hoje, -3)), uni: "GRU", sit: "LIQU", pag: pag(somarDias(hoje, -3)) } as ParcelaFicticia,
    cancelada: { ...base, num: "880106", parcela: 1, nf: "9106", valor: 60, venc: ddmmaa(somarDias(hoje, 3)), uni: "GRU", sit: "CANC" } as ParcelaFicticia,
    antigaConta: { ...base, num: "880107", parcela: 1, nf: "9107", valor: 333, venc: ddmmaa(somarDias(hoje, 15)), uni: "MGA", sit: "PEND" } as ParcelaFicticia,
  };
  let r: Awaited<ReturnType<typeof importarRelatorioDespesas>>;

  beforeAll(async () => {
    // Fila do 677: um lançamento pendente que o SSW mostra pago, e um genérico que ficou no histórico por ser "antigo"
    await importarRelatorio677(E, ator("Juliana"), "677-despesas.sswweb", decodificar(arquivo677([
      item({ sigla: "GRU", numero: "880105", doc: "11.444.777/0001-61", nome: "OFICINA DIESEL FICTICIA LTDA", evento: "5409 - MANUTENCAO DE FROTA", inclusao: ddmmaa(somarDias(hoje, -4)), nf: "9105", valor: "70,00" }),
      item({ sigla: "LDA", numero: "880104", doc: "111.111.111-11", nome: "DIVERSOS", evento: "1000 - CHAPA OPERACAO", inclusao: ddmmaa(somarDias(hoje, -90)), nf: "9104", valor: "90,00" }),
      item({ sigla: "GRU", numero: "880101", doc: "11.444.777/0001-61", nome: "OFICINA DIESEL FICTICIA LTDA", evento: "5409 - MANUTENCAO DE FROTA", inclusao: ddmmaa(somarDias(hoje, -2)), nf: "9101", valor: "1.500,00" }),
    ])), somarDias(hoje, -30));
    // Conta criada antes pela fila do 677, com o ID antigo (sem parcela)
    await criarConta(db, ator("Marcos"), { empresaId: E, filialId: F["Maringá"], fornecedorId: FORN, categoriaId: CAT["Pedágio"], descricao: "Criada pela fila do 677",
      valor: 333, vencimento: somarDias(hoje, 15), idSsw: "MGA-880107", origem: "SSW" }, { ignorarDuplicidade: true });
    r = await importar(Object.values(P));
  });

  it("parcela pendente vira conta com vencimento; antiga e genérica não; paga e cancelada ficam só no histórico", async () => {
    expect(r).toMatchObject({ contasNovas: 3, pendentesAntigas: 1, genericos: 1, historico: 2, inalteradas: 1 });
    const contas = await db.conta.findMany({ where: { empresaId: E, idSsw: { in: ["GRU-880101-01", "MGA-880102-01", "MGA-880102-02", "MGA-880107-01"] } }, orderBy: { idSsw: "asc" } });
    expect(contas.map((c) => [c.idSsw, iso(c.vencimento), c.parcela, c.totalParcelas])).toEqual([
      ["GRU-880101-01", iso(somarDias(hoje, 10)), 1, 1], ["MGA-880102-01", iso(somarDias(hoje, 20)), 1, 2],
      ["MGA-880102-02", iso(somarDias(hoje, 50)), 2, 2], ["MGA-880107-01", iso(somarDias(hoje, 15)), 1, 1],
    ]);
    expect(contas[0].filialId).toBe(F.Guarulhos);
    expect(await db.conta.count({ where: { idSsw: "MGA-880107" } })).toBe(0); // ID antigo adotado, sem duplicar
    expect(await db.conta.count({ where: { idSsw: { in: ["GRU-880103-01", "LDA-880104-01", "GRU-880105-01", "GRU-880106-01"] } } })).toBe(0);
    const div = await db.divergenciaImportacao.findMany({ where: { importacaoId: r.importacaoId } });
    expect(div.find((d) => d.tipo === "PENDENTE_ANTIGA_SSW")?.idSsw).toBe("GRU-880103-01");
    expect((await db.alerta.findUniqueOrThrow({ where: { chave: `ssw-despesas:antigas:${E}` } })).resolvidoEm).toBeNull();
  });

  it("acerta a fila do 677: liga à conta, encerra o que foi pago e devolve o genérico com o vencimento", async () => {
    const fila = Object.fromEntries((await db.lancamentoSsw.findMany({ where: { empresaId: E, numero: { in: ["880101", "880104", "880105"] } } })).map((l) => [l.numero, l]));
    expect(fila["880101"].situacao).toBe("VINCULADO");
    expect(fila["880105"]).toMatchObject({ situacao: "HISTORICO", motivo: "Liquidado no SSW (relatório de despesas)" });
    expect(fila["880104"].situacao).toBe("PENDENTE");
    expect(iso(fila["880104"].vencimento!)).toBe(iso(somarDias(hoje, 5)));
    expect(r).toMatchObject({ filaVinculada: 1, filaEncerrada: 1, filaReaberta: 1 });
  });

  it("reimportar o mesmo arquivo não muda nada", async () => {
    const r2 = await importar(Object.values(P));
    expect(r2).toMatchObject({ contasNovas: 0, contasAlteradas: 0, baixadas: 0, filaVinculada: 0, filaEncerrada: 0, filaReaberta: 0 });
  });

  it("quando o SSW liquida e concilia, baixa a conta com essa evidência; alteração e cancelamento viram aviso", async () => {
    const extrato = somarDias(hoje, -1);
    const r3 = await importar([
      { ...P.a, sit: "LIQU", pag: pag(extrato) },
      { ...P.b1, valor: 850 },
      { ...P.b2, sit: "CANC" },
      P.antigaConta,
    ]);
    expect(r3).toMatchObject({ baixadas: 1, contasAlteradas: 1, canceladasNoSsw: 1 });
    const a = await db.conta.findFirstOrThrow({ where: { idSsw: "GRU-880101-01" }, include: { pagamentos: true } });
    expect(a.situacao).toBe("PAGA");
    expect(a.pagamentos[0]).toMatchObject({ situacao: "CONFIRMADO", evidencia: "SSW_CONCILIADO", banco: "Sicredi" });
    expect(iso(a.pagamentos[0].dataEfetiva!)).toBe(iso(extrato));
    expect(await db.auditoria.count({ where: { acao: "BAIXA_POR_EVIDENCIA_EXTERNA", entidadeId: a.id } })).toBe(1);
    expect(Number((await db.conta.findFirstOrThrow({ where: { idSsw: "MGA-880102-01" } })).valor)).toBe(850);
    expect((await db.conta.findFirstOrThrow({ where: { idSsw: "MGA-880102-02" } })).situacao).not.toBe("CANCELADA"); // cancelar é decisão de alguém
    const tipos = (await db.divergenciaImportacao.findMany({ where: { importacaoId: r3.importacaoId } })).map((d) => d.tipo);
    expect(tipos).toEqual(expect.arrayContaining(["ALTERADA", "CANCELADA_NO_SSW", "PAGA_SEM_APROVACAO"]));
  });

  it("pago a menor no SSW não encerra a conta", async () => {
    const r5 = await importar([{ ...P.antigaConta, sit: "LIQU", pag: { ...pag(hoje), valor: 300 } }]);
    expect(r5).toMatchObject({ baixadas: 0, pagasNoSswSemBaixa: 1 });
    expect((await db.conta.findFirstOrThrow({ where: { idSsw: "MGA-880107-01" } })).situacao).not.toBe("PAGA");
    expect((await db.divergenciaImportacao.findMany({ where: { importacaoId: r5.importacaoId } })).map((d) => d.tipo)).toContain("PAGA_A_MENOR_NO_SSW");
  });

  it("com a baixa automática desligada, só avisa", async () => {
    await db.configuracao.update({ where: { empresaId: E }, data: { baixaPorConciliacaoSsw: false } });
    const r4 = await importar([{ ...P.antigaConta, sit: "LIQU", pag: pag(hoje) }]);
    expect(r4).toMatchObject({ baixadas: 0, pagasNoSswSemBaixa: 1 });
    expect((await db.conta.findFirstOrThrow({ where: { idSsw: "MGA-880107-01" } })).situacao).not.toBe("PAGA");
    await db.configuracao.update({ where: { empresaId: E }, data: { baixaPorConciliacaoSsw: true } });
  });

  it("arquivo que não confere com os totais é recusado inteiro e abre alerta", async () => {
    const texto = relatorioDespesas([P.a], { ajustarTotal: 1 }).toString("latin1");
    await expect(importarRelatorioDespesas(E, ator("Juliana"), "cortado.sswweb", texto, { vencidasDesde: desde() })).rejects.toThrow(/não confere/);
    const imp = await db.importacao.findFirstOrThrow({ where: { empresaId: E, arquivo: "cortado.sswweb" } });
    expect(imp.sucesso).toBe(false);
    expect(await db.alerta.count({ where: { empresaId: E, tipo: "SSW_FALHA", chave: `ssw-falha:${imp.id}`, resolvidoEm: null } })).toBe(1);
  });
});
