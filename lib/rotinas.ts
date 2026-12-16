import { db } from "./db";
import { hojeSP, horaSP, iso } from "./datas";
import { gerarLembretes, entregarPendentes, resumoDiario } from "./notificacoes/motor";
import { transportePadrao, type Transporte } from "./notificacoes/email";
import { rodarDeteccoes } from "./deteccoes";
import { sincronizarSimulador, verificarImportacaoDoDia } from "./integracoes/ssw";
import { abrirAlerta, resolverAusentes } from "./dominio/alertas";

export const ROTINAS = {
  lembretes: { nome: "Lembretes e entrega de avisos", intervaloMin: 5 },
  deteccoes: { nome: "Detecções preventivas", intervaloMin: 60 },
  resumo: { nome: "Resumo diário (7h)", intervaloMin: 24 * 60 },
  ssw: { nome: "Sincronização SSW (simulada) e monitor de importação", intervaloMin: 30 },
  backup: { nome: "Backup diário do banco e dos anexos", intervaloMin: 24 * 60 },
} as const;
export type NomeRotina = keyof typeof ROTINAS;
/** O backup roda fora do Node (scripts/backup.sh); só é vigiado quando BACKUP_MONITORAR=true. */
const rotinasVigiadas = () => (Object.keys(ROTINAS) as NomeRotina[]).filter((r) => r !== "backup" || process.env.BACKUP_MONITORAR === "true");

/** Executa uma rotina registrando início, fim e resultado. Erros são gravados, nunca engolidos. */
const emCurso = new Map<NomeRotina, Promise<unknown>>();

/** Registra a execução. A mesma rotina não roda duas vezes ao mesmo tempo no mesmo processo: quem chega depois espera a que está em curso. */
export async function executar<T>(rotina: NomeRotina, fn: () => Promise<T>): Promise<T> {
  while (emCurso.has(rotina)) await emCurso.get(rotina)!.catch(() => undefined);
  const p = executarRegistrando(rotina, fn);
  emCurso.set(rotina, p);
  try { return await p; } finally { if (emCurso.get(rotina) === p) emCurso.delete(rotina); }
}

async function executarRegistrando<T>(rotina: NomeRotina, fn: () => Promise<T>): Promise<T> {
  const ex = await db.execucaoRotina.create({ data: { rotina } });
  try {
    const r = await fn();
    await db.execucaoRotina.update({ where: { id: ex.id }, data: { fim: new Date(), sucesso: true, detalhe: JSON.stringify(r)?.slice(0, 2000) } });
    return r;
  } catch (e) {
    const msg = e instanceof Error ? `${e.message}\n${e.stack}` : String(e);
    await db.execucaoRotina.update({ where: { id: ex.id }, data: { fim: new Date(), sucesso: false, detalhe: msg.slice(0, 2000) } });
    throw e;
  }
}

async function empresas() {
  return db.empresa.findMany({ select: { id: true } });
}

export async function rotinaLembretes(agora = new Date(), transporte: Transporte = transportePadrao()) {
  return executar("lembretes", async () => {
    const out = [];
    for (const e of await empresas()) {
      const g = await gerarLembretes(db, e.id, agora);
      const ent = await entregarPendentes(db, e.id, agora, transporte);
      out.push({ ...g, ...ent });
    }
    return out;
  });
}

export async function rotinaDeteccoes(agora = new Date()) {
  return executar("deteccoes", async () => {
    const out = [];
    for (const e of await empresas()) out.push(await rodarDeteccoes(db, e.id, agora));
    return out;
  });
}

export async function rotinaResumo(agora = new Date()) {
  return executar("resumo", async () => {
    let n = 0;
    for (const e of await empresas()) n += await resumoDiario(db, e.id, agora);
    return { notificacoes: n };
  });
}

export async function rotinaSsw(agora = new Date()) {
  return executar("ssw", async () => {
    const out = [];
    for (const e of await empresas()) {
      const hora = horaSP(agora);
      const sim = hora >= 6 && hora <= 20 ? await sincronizarSimulador(e.id, agora) : { executado: false };
      const semImp = await verificarImportacaoDoDia(db, e.id, agora, hojeSP(agora), hora);
      out.push({ simulador: sim, alertaSemImportacao: semImp });
    }
    return out;
  });
}

/** Saúde: rotinas sem execução bem-sucedida dentro de 3x o intervalo esperado. */
export async function estadoRotinas(agora = new Date()) {
  const r = [] as { rotina: NomeRotina; nome: string; ultimaOk: Date | null; ultimaFalha: Date | null; erro: string | null; atrasada: boolean }[];
  for (const k of rotinasVigiadas()) {
    const v = ROTINAS[k];
    const ok = await db.execucaoRotina.findFirst({ where: { rotina: k, sucesso: true }, orderBy: { inicio: "desc" } });
    const falha = await db.execucaoRotina.findFirst({ where: { rotina: k, sucesso: false }, orderBy: { inicio: "desc" } });
    const limite = v.intervaloMin * 3 * 60_000;
    r.push({ rotina: k, nome: v.nome, ultimaOk: ok?.inicio ?? null, ultimaFalha: falha?.inicio ?? null, erro: falha && (!ok || falha.inicio > ok.inicio) ? falha.detalhe : null, atrasada: !ok || agora.getTime() - ok.inicio.getTime() > limite });
  }
  return r;
}

/** Chamado pelo próprio worker e pelo app web: abre alerta se alguma rotina estiver atrasada. */
export async function vigiarRotinas(agora = new Date()) {
  const estado = await estadoRotinas(agora);
  for (const e of await empresas()) {
    const ativos = new Set<string>();
    for (const r of estado.filter((x) => x.atrasada && x.rotina !== "resumo")) {
      const chave = `rotina:${r.rotina}:${iso(hojeSP(agora))}`;
      ativos.add(chave);
      await abrirAlerta(db, { empresaId: e.id, tipo: "ROTINA_ATRASADA", gravidade: "CRITICA", chave,
        titulo: `Rotina automática atrasada: ${r.nome}`,
        detalhe: `Última execução bem-sucedida: ${r.ultimaOk?.toISOString() ?? "nunca"}. ${r.erro ? `Último erro: ${r.erro.slice(0, 300)}` : "Verifique se o worker está rodando."}` });
    }
    await resolverAusentes(db, e.id, "ROTINA_ATRASADA", ativos);
  }
  return estado;
}
