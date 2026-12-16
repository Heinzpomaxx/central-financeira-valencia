import nodemailer from "nodemailer";
import { db } from "../db";

export type Email = { para: string; assunto: string; texto: string };
export type Transporte = { nome: string; simulado: boolean; enviar(e: Email): Promise<void> };

/**
 * Transporte SIMULADO: não envia nada para fora; grava o e-mail na tabela EmailSimulado
 * (visível em Saúde do sistema). Endereços terminados em ".invalid" simulam falha de entrega.
 */
export const transporteSimulado: Transporte = {
  nome: "E-mail SIMULADO (nada é enviado de verdade)",
  simulado: true,
  async enviar(e) {
    if (e.para.toLowerCase().endsWith(".invalid")) throw new Error(`Caixa de destino inexistente: ${e.para} (falha simulada)`);
    await db.emailSimulado.create({ data: { para: e.para, assunto: e.assunto, corpo: e.texto } });
  },
};

export function transporteSmtp(): Transporte {
  const t = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return {
    nome: `SMTP ${process.env.SMTP_HOST}`,
    simulado: false,
    async enviar(e) {
      await t.sendMail({ from: process.env.SMTP_FROM ?? "Central Financeira <nao-responda@localhost>", to: e.para, subject: e.assunto, text: e.texto });
    },
  };
}

export function transportePadrao(): Transporte {
  return process.env.SMTP_HOST ? transporteSmtp() : transporteSimulado;
}
