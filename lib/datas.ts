// Datas "somente dia" são representadas como Date em meia-noite UTC (igual ao que o Postgres DATE devolve).
// O "hoje" da empresa é sempre o dia civil em America/Sao_Paulo.

export const FUSO = "America/Sao_Paulo";
const DIA_MS = 86_400_000;

export function dia(iso: string): Date {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

export function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Dia civil em São Paulo para um instante. */
export function hojeSP(agora: Date = new Date()): Date {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(agora);
  return dia(partes);
}

/** Hora (0-23) em São Paulo. */
export function horaSP(agora: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: FUSO, hour: "2-digit", hour12: false }).format(agora));
}

export function somarDias(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DIA_MS);
}

export function diferencaDias(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / DIA_MS);
}

export function fimDoMes(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

export function competencia(d: Date): string {
  return iso(d).slice(0, 7);
}

export function diaDaSemana(d: Date): number {
  return d.getUTCDay();
}

const fmtData = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
export function fmtDia(d: Date | null | undefined): string {
  return d ? fmtData.format(d) : "—";
}

const fmtMoeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export function brl(v: number | string | { toString(): string } | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return fmtMoeda.format(Number(v.toString()));
}

const fmtDataHora = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, dateStyle: "short", timeStyle: "short" });
export function fmtDataHoraSP(d: Date | null | undefined): string {
  return d ? fmtDataHora.format(d) : "—";
}
