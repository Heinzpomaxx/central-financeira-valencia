import type { DbLike } from "../db";
import { diferencaDias, hojeSP, iso, fmtDia, brl } from "../datas";
import { destinatariosEfetivos, usuariosComPerfil } from "../dominio/responsaveis";
import { SITUACOES_ABERTAS, NOME_SITUACAO } from "../dominio/contas";
import { abrirAlerta } from "../dominio/alertas";
import type { Transporte } from "./email";
import type { CanalNotificacao } from "@/generated/prisma/enums";

const MAX_TENTATIVAS = 3;
const URL_APP = () => process.env.APP_URL ?? "http://localhost:3000";

type Aviso = { usuarioId: string; nivel: number; marco: string; titulo: string; mensagem: string; contaId?: string; alertaId?: string };

/** Cria as notificações (sistema + e-mail) de forma idempotente: a mesma chave nunca gera duas. */
export async function emitir(db: DbLike, empresaId: string, avisos: Aviso[], canais: CanalNotificacao[] = ["SISTEMA", "EMAIL"]) {
  if (!avisos.length) return 0;
  const linhas = avisos.flatMap((a) => canais.map((canal) => ({
    empresaId, usuarioId: a.usuarioId, contaId: a.contaId ?? null, alertaId: a.alertaId ?? null,
    chave: `${a.contaId ?? a.alertaId ?? "geral"}:${a.marco}:${a.nivel}:${canal}:${a.usuarioId}`,
    canal, nivel: a.nivel, titulo: a.titulo, mensagem: a.mensagem,
    situacao: canal === "SISTEMA" ? ("ENVIADA" as const) : ("PENDENTE" as const),
    enviadaEm: canal === "SISTEMA" ? new Date() : null,
  })));
  const r = await db.notificacao.createMany({ data: linhas, skipDuplicates: true });
  return r.count;
}

function textoPrazo(d: number) {
  if (d > 1) return `vence em ${d} dias`;
  if (d === 1) return "vence amanhã";
  if (d === 0) return "vence HOJE";
  return `está VENCIDA há ${-d} dia(s)`;
}

/**
 * Motor de lembretes. Roda a cada poucos minutos e é seguro rodar várias vezes:
 * - Antes do vencimento: envia o marco mais recente ainda não enviado (30/15/7/3/1/0). Se o servidor
 *   ficou fora do ar e pulou um marco, envia o mais recente (sem disparar uma rajada de avisos velhos).
 * - Depois do vencimento: aviso diário ao responsável até a conta ser resolvida.
 * - Escalonamento: supervisor (gestor da filial) e diretoria conforme dias de atraso configurados.
 * - Ciência ou leitura NÃO encerra nada: só pagamento confirmado, cancelamento ou exceção autorizada.
 */
export async function gerarLembretes(db: DbLike, empresaId: string, agora: Date) {
  const hoje = hojeSP(agora);
  const cfg = await db.configuracao.findUniqueOrThrow({ where: { empresaId } });
  const marcos = [...cfg.diasLembrete].sort((a, b) => a - b);
  const contas = await db.conta.findMany({
    where: { empresaId, situacao: { in: SITUACOES_ABERTAS }, excecoes: { none: { ativa: true } } },
    include: { fornecedor: true, filial: true },
  });
  const avisos: Aviso[] = [];
  let semResponsavel = 0;

  for (const c of contas) {
    const d = diferencaDias(c.vencimentoEfetivo, hoje);
    const base = `${c.descricao} — ${c.fornecedor.nome} — ${brl(c.valor)} — ${c.filial.nome}`;
    const msg = (extra: string) =>
      `${base}\nVencimento: ${fmtDia(c.vencimentoEfetivo)}${iso(c.vencimento) !== iso(c.vencimentoEfetivo) ? ` (original ${fmtDia(c.vencimento)}, ajustado por dia não útil)` : ""}\nSituação: ${NOME_SITUACAO[c.situacao]}\n${extra}\nAbrir: ${URL_APP()}/contas/${c.id}`;

    let marco: string | null = null;
    if (d >= 0) {
      const m = marcos.find((x) => x >= d);
      if (m !== undefined && d <= m) marco = `D-${m}`;
    } else {
      marco = `ATRASO-${iso(hoje)}`;
    }

    const dest = await destinatariosEfetivos(db, c, hoje);
    const supervisores = await usuariosComPerfil(db, empresaId, ["GESTOR"], c.filialId);
    const diretoria = await usuariosComPerfil(db, empresaId, ["DIRETORIA"], c.filialId);

    if (!dest.ids.length) {
      semResponsavel++;
      await abrirAlerta(db, {
        empresaId, tipo: "SEM_RESPONSAVEL", gravidade: d <= 3 ? "CRITICA" : "ATENCAO", chave: `semresp:${c.id}`, contaId: c.id, filialId: c.filialId,
        titulo: `Conta sem responsável disponível: ${c.descricao}`,
        detalhe: `${base}. Nenhum responsável ou substituto disponível (${dest.motivo}). Avisos redirecionados ao gestor.`,
      });
    }

    if (marco) {
      const alvo = dest.ids.length ? dest.ids : supervisores.map((s) => s.id);
      for (const u of alvo) {
        avisos.push({
          usuarioId: u, nivel: dest.ids.length ? 1 : 2, marco, contaId: c.id,
          titulo: `${d < 0 ? "VENCIDA" : d === 0 ? "Vence hoje" : "Lembrete"}: ${c.descricao} ${textoPrazo(d)}`,
          mensagem: msg(dest.ids.length && dest.motivo !== "responsável" ? `Você recebe este aviso como ${dest.motivo}.` : ""),
        });
      }
    }

    // Vence hoje e ainda nem foi programada: avisa o supervisor no mesmo dia.
    if (d === 0 && ["AGUARDANDO_APROVACAO", "APROVADA", "EM_CONTESTACAO"].includes(c.situacao)) {
      for (const s of supervisores) avisos.push({ usuarioId: s.id, nivel: 2, marco: "HOJE-SEM-PROGRAMACAO", contaId: c.id,
        titulo: `Atenção: ${c.descricao} vence hoje e não está programada`, mensagem: msg("Escalonado ao supervisor financeiro.") });
    }
    if (d < 0 && -d >= cfg.escalarSupervisorDiasAtraso) {
      for (const s of supervisores) avisos.push({ usuarioId: s.id, nivel: 2, marco: "ESCALONAMENTO-SUPERVISOR", contaId: c.id,
        titulo: `Escalonamento: ${c.descricao} vencida há ${-d} dia(s)`, mensagem: msg("Escalonado ao supervisor financeiro.") });
    }
    if (d < 0 && -d >= cfg.escalarDiretoriaDiasAtraso) {
      for (const s of diretoria) avisos.push({ usuarioId: s.id, nivel: 3, marco: "ESCALONAMENTO-DIRETORIA", contaId: c.id,
        titulo: `Escalonamento à diretoria: ${c.descricao} vencida há ${-d} dia(s)`, mensagem: msg("Escalonado à diretoria.") });
    }
  }
  const criadas = await emitir(db, empresaId, avisos);
  return { contas: contas.length, notificacoesCriadas: criadas, semResponsavel };
}

/** Entrega e-mails pendentes; após 3 falhas abre alerta e aciona o supervisor. */
export async function entregarPendentes(db: DbLike, empresaId: string, agora: Date, transporte: Transporte) {
  const pend = await db.notificacao.findMany({
    where: { empresaId, canal: "EMAIL", situacao: "PENDENTE", OR: [{ proximaTentativa: null }, { proximaTentativa: { lte: agora } }] },
    include: { usuario: true, conta: true },
    take: 500,
  });
  let ok = 0, falhas = 0;
  for (const n of pend) {
    try {
      await transporte.enviar({ para: n.usuario.email, assunto: `[Central Financeira] ${n.titulo}`, texto: n.mensagem });
      await db.notificacao.update({ where: { id: n.id }, data: { situacao: "ENVIADA", enviadaEm: agora, tentativas: { increment: 1 } } });
      ok++;
    } catch (e) {
      falhas++;
      const tentativas = n.tentativas + 1;
      const erro = e instanceof Error ? e.message : String(e);
      const final = tentativas >= MAX_TENTATIVAS;
      await db.notificacao.update({
        where: { id: n.id },
        data: { tentativas, ultimoErro: erro, situacao: final ? "FALHOU" : "PENDENTE", proximaTentativa: new Date(agora.getTime() + tentativas * 5 * 60_000) },
      });
      if (final) {
        const { alerta } = await abrirAlerta(db, {
          empresaId, tipo: "NOTIFICACAO_FALHOU", gravidade: "CRITICA", chave: `notif:${n.id}`, contaId: n.contaId,
          titulo: `E-mail não entregue para ${n.usuario.nome}`,
          detalhe: `"${n.titulo}" falhou ${tentativas} vezes (${erro}). O aviso continua visível no sistema e foi encaminhado ao gestor.`,
        });
        const gestores = await usuariosComPerfil(db, empresaId, ["GESTOR", "ADMIN"], n.conta?.filialId);
        await emitir(db, empresaId, gestores.filter((g) => g.id !== n.usuarioId).map((g) => ({
          usuarioId: g.id, nivel: 2, marco: `FALHA-ENTREGA-${n.id}`, alertaId: alerta.id, contaId: n.contaId ?? undefined,
          titulo: `Aviso não entregue a ${n.usuario.nome}: ${n.titulo}`, mensagem: `${n.mensagem}\n\nO e-mail para ${n.usuario.email} falhou: ${erro}`,
        })));
      }
    }
  }
  return { enviados: ok, falhas };
}

/** Resumo diário por e-mail. A ausência deste e-mail é, por si só, um sinal de que algo parou. */
export async function resumoDiario(db: DbLike, empresaId: string, agora: Date) {
  const hoje = hojeSP(agora);
  const usuarios = await db.usuario.findMany({ where: { empresaId, ativo: true }, include: { papeis: true } });
  const contas = await db.conta.findMany({ where: { empresaId, situacao: { in: SITUACOES_ABERTAS } }, include: { fornecedor: true } });
  const alertasAbertos = await db.alerta.count({ where: { empresaId, resolvidoEm: null } });
  const avisos: Aviso[] = [];
  const linha = (c: (typeof contas)[number]) => `• ${fmtDia(c.vencimentoEfetivo)} ${c.descricao} (${c.fornecedor.nome}) ${brl(c.valor)} — ${NOME_SITUACAO[c.situacao]}`;
  for (const u of usuarios) {
    const papeis = u.papeis.map((p) => p.perfil);
    const visao = papeis.some((p) => ["DIRETORIA", "GESTOR", "ADMIN"].includes(p));
    const minhas = contas.filter((c) => visao || c.responsavelId === u.id || c.substitutoId === u.id);
    const vencidas = minhas.filter((c) => diferencaDias(c.vencimentoEfetivo, hoje) < 0);
    const hojeL = minhas.filter((c) => diferencaDias(c.vencimentoEfetivo, hoje) === 0);
    const prox7 = minhas.filter((c) => { const d = diferencaDias(c.vencimentoEfetivo, hoje); return d > 0 && d <= 7; });
    if (!vencidas.length && !hojeL.length && !prox7.length && !visao) continue;
    const total = (l: typeof contas) => brl(l.reduce((s, c) => s + Number(c.valor), 0));
    avisos.push({
      usuarioId: u.id, nivel: 1, marco: `RESUMO-${iso(hoje)}`,
      titulo: `Resumo de ${fmtDia(hoje)}: ${vencidas.length} vencida(s), ${hojeL.length} hoje, ${prox7.length} em 7 dias`,
      mensagem: [
        `VENCIDAS (${vencidas.length}, ${total(vencidas)})`, ...vencidas.slice(0, 30).map(linha), "",
        `VENCEM HOJE (${hojeL.length}, ${total(hojeL)})`, ...hojeL.map(linha), "",
        `PRÓXIMOS 7 DIAS (${prox7.length}, ${total(prox7)})`, ...prox7.slice(0, 30).map(linha), "",
        visao ? `Alertas abertos no sistema: ${alertasAbertos}` : "",
        `Abrir: ${URL_APP()}`,
        "Se você não receber este resumo em algum dia útil, avise o gestor: pode indicar que as rotinas automáticas pararam.",
      ].join("\n"),
    });
  }
  return emitir(db, empresaId, avisos);
}
