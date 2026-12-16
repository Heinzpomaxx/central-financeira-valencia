/**
 * Worker de rotinas 24 h. Roda separado do site, então lembretes, escalonamentos e
 * monitoramentos funcionam mesmo sem ninguém com o sistema aberto.
 *
 * Usa pg-boss (fila e agendamento dentro do próprio PostgreSQL): se o servidor cair,
 * as rotinas voltam ao subir e o motor de lembretes recupera o que ficou para trás sem duplicar.
 */
import "dotenv/config";
import { PgBoss } from "pg-boss";
import { rotinaLembretes, rotinaDeteccoes, rotinaResumo, rotinaSsw, vigiarRotinas } from "../lib/rotinas";
import { db } from "../lib/db";
import { horaSP, hojeSP, iso } from "../lib/datas";

const FUSO = "America/Sao_Paulo";

async function pingExterno(ok: boolean) {
  const url = process.env.HEALTHCHECK_PING_URL;
  if (!url) return;
  try { await fetch(ok ? url : `${url}/fail`, { method: "POST", signal: AbortSignal.timeout(10_000) }); }
  catch (e) { console.error("[worker] falha ao avisar monitor externo:", e); }
}

async function rodar(nome: string, fn: () => Promise<unknown>) {
  const t = Date.now();
  try {
    await fn();
    console.log(`[worker] ${nome} ok (${Date.now() - t} ms)`);
    await pingExterno(true);
  } catch (e) {
    console.error(`[worker] ${nome} FALHOU`, e);
    await pingExterno(false);
    throw e; // pg-boss registra a falha e tenta de novo
  }
}

/** Ao subir (inclusive depois de uma queda), recupera o que ficou para trás. */
async function recuperar() {
  // Ordem importa: detecções e SSW podem criar contas, que já entram nos lembretes.
  await rodar("detecções (recuperação)", () => rotinaDeteccoes());
  await rodar("SSW (recuperação)", () => rotinaSsw());
  await rodar("lembretes (recuperação)", () => rotinaLembretes());
  const hoje = iso(hojeSP());
  const resumoHoje = await db.execucaoRotina.findFirst({ where: { rotina: "resumo", sucesso: true, inicio: { gte: new Date(`${hoje}T03:00:00Z`) } } });
  if (!resumoHoje && horaSP() >= 7) await rodar("resumo diário (recuperação)", () => rotinaResumo());
}

async function main() {
  const boss = new PgBoss({ connectionString: process.env.DATABASE_URL!, schema: "pgboss" });
  boss.on("error", (e) => console.error("[worker] pg-boss erro:", e));
  await boss.start();

  const filas: [string, string, () => Promise<unknown>][] = [
    ["lembretes", "*/5 * * * *", () => rotinaLembretes()],
    ["deteccoes", "7 * * * *", () => rotinaDeteccoes()],
    ["resumo", "0 7 * * *", () => rotinaResumo()],
    ["ssw", "*/30 * * * *", () => rotinaSsw()],
    ["vigia", "*/10 * * * *", () => vigiarRotinas()],
  ];
  for (const [nome, cron, fn] of filas) {
    await boss.createQueue(nome).catch(() => undefined);
    await boss.schedule(nome, cron, null, { tz: FUSO });
    await boss.work(nome, async () => { await rodar(nome, fn); });
  }
  console.log("[worker] rotinas agendadas:", filas.map((f) => `${f[0]} (${f[1]})`).join(", "));
  await recuperar();

  const parar = async () => { console.log("[worker] encerrando…"); await boss.stop({ graceful: true }); process.exit(0); };
  process.on("SIGTERM", parar);
  process.on("SIGINT", parar);
}

main().catch((e) => { console.error("[worker] erro fatal", e); process.exit(1); });
