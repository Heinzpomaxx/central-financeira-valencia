import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { Relatorio, Coluna, Linha } from "./relatorios";
import { brl, fmtDia, fmtDataHoraSP } from "./datas";

export type Formato = "xlsx" | "csv" | "pdf";

/** Texto de uma célula para CSV/PDF/tela. */
export function textoCelula(col: Coluna, v: Linha[string]): string {
  if (v === null || v === undefined || v === "") return "";
  switch (col.tipo) {
    case "moeda": return brl(Number(v));
    case "data": return v instanceof Date ? fmtDia(v) : String(v);
    case "datahora": return v instanceof Date ? fmtDataHoraSP(v) : String(v);
    case "numero": return Number(v).toLocaleString("pt-BR");
    case "pct": return `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
    default: return String(v);
  }
}

export async function exportar(r: Relatorio, formato: Formato, geradoPor: string): Promise<{ corpo: Buffer; tipo: string; ext: string }> {
  if (formato === "csv") return { corpo: csv(r), tipo: "text/csv; charset=utf-8", ext: "csv" };
  if (formato === "xlsx") return { corpo: await xlsx(r, geradoPor), tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" };
  return { corpo: await pdf(r, geradoPor), tipo: "application/pdf", ext: "pdf" };
}

/** CSV no padrão do Excel brasileiro: separador ";", vírgula decimal e BOM para acentos. */
function csv(r: Relatorio): Buffer {
  const esc = (s: string) => (/[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const val = (col: Coluna, v: Linha[string]) => {
    if (v === null || v === undefined) return "";
    if (col.tipo === "moeda" || col.tipo === "numero" || col.tipo === "pct") return String(v).replace(".", ",");
    return textoCelula(col, v);
  };
  const ls = [r.colunas.map((c) => esc(c.rotulo)).join(";"), ...r.linhas.map((l) => r.colunas.map((c) => esc(val(c, l[c.chave]))).join(";"))];
  return Buffer.from("﻿" + ls.join("\r\n") + "\r\n", "utf8");
}

async function xlsx(r: Relatorio, geradoPor: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Central Financeira Valência";
  const ws = wb.addWorksheet(r.titulo.slice(0, 31).replace(/[\\/?*[\]:]/g, "-"), { views: [{ state: "frozen", ySplit: 4 }] });
  ws.addRow([r.titulo]).font = { bold: true, size: 14, color: { argb: "FF1A3272" } };
  ws.addRow([`${r.subtitulo} · gerado por ${geradoPor} em ${fmtDataHoraSP(new Date())}`]).font = { italic: true, color: { argb: "FF64748B" } };
  ws.addRow([]);
  const cab = ws.addRow(r.colunas.map((c) => c.rotulo));
  cab.font = { bold: true, color: { argb: "FFFFFFFF" } };
  cab.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A3272" } }; });
  for (const l of r.linhas) ws.addRow(r.colunas.map((c) => valorXlsx(c, l[c.chave])));
  if (r.totais) {
    const t = ws.addRow(r.colunas.map((c) => valorXlsx(c, r.totais![c.chave] ?? null)));
    t.font = { bold: true };
    t.eachCell((cell) => { cell.border = { top: { style: "thin" } }; });
  }
  r.colunas.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.tipo === "moeda") col.numFmt = '"R$" #,##0.00;[Red]-"R$" #,##0.00';
    if (c.tipo === "data") col.numFmt = "dd/mm/yyyy";
    if (c.tipo === "datahora") col.numFmt = "dd/mm/yyyy hh:mm";
    if (c.tipo === "pct") col.numFmt = '0.0"%"';
    const larg = Math.max(c.rotulo.length, ...r.linhas.slice(0, 300).map((l) => textoCelula(c, l[c.chave]).length));
    col.width = Math.min(60, Math.max(10, larg + 2));
  });
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: r.colunas.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function valorXlsx(c: Coluna, v: Linha[string]) {
  if (v === null || v === undefined) return null;
  if (c.tipo === "datahora" && v instanceof Date) return new Date(v.getTime() - 3 * 3600_000); // Excel não tem fuso: grava horário de Brasília
  return v;
}

async function pdf(r: Relatorio, geradoPor: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 32, bufferPages: true, info: { Title: r.titulo, Author: "Central Financeira Valência" } });
  const partes: Buffer[] = [];
  doc.on("data", (b: Buffer) => partes.push(b));
  const fim = new Promise<Buffer>((ok) => doc.on("end", () => ok(Buffer.concat(partes))));
  const largura = doc.page.width - 64;
  const pesos = r.colunas.map((c) => (c.tipo === "texto" ? (["descricao", "antes", "depois", "fornecedor", "nome", "comentario"].includes(c.chave) ? 2.2 : 1.2) : c.tipo === "moeda" ? 1.4 : c.tipo === "data" || c.tipo === "datahora" ? 1.2 : 1));
  const somaPesos = pesos.reduce((a, b) => a + b, 0);
  const larguras = pesos.map((p) => (p / somaPesos) * largura);
  const alinhar = (c: Coluna) => (c.tipo === "moeda" || c.tipo === "numero" || c.tipo === "pct" ? "right" : "left");

  const cabecalhoPagina = () => {
    doc.rect(32, 24, largura, 4).fill("#6ABF2E");
    doc.fillColor("#1A3272").font("Helvetica-Bold").fontSize(15).text(r.titulo, 32, 36);
    doc.fillColor("#475569").font("Helvetica").fontSize(8.5).text(`${r.subtitulo} · Transportadora Valência · gerado por ${geradoPor} em ${fmtDataHoraSP(new Date())}`, 32, 55);
    let x = 32; const y = 74;
    doc.font("Helvetica-Bold").fontSize(7.5);
    const alt = Math.max(16, ...r.colunas.map((c, i) => doc.heightOfString(c.rotulo, { width: larguras[i] - 6 }) + 8));
    doc.rect(32, y, largura, alt).fill("#1A3272");
    doc.fillColor("#FFFFFF");
    r.colunas.forEach((c, i) => { doc.text(c.rotulo, x + 3, y + 4, { width: larguras[i] - 6, align: alinhar(c) }); x += larguras[i]; });
    return y + alt + 2;
  };
  let y = cabecalhoPagina();
  const linhaTabela = (l: Linha, negrito = false, zebra = false) => {
    doc.font(negrito ? "Helvetica-Bold" : "Helvetica").fontSize(7.5);
    const textos = r.colunas.map((c) => textoCelula(c, l[c.chave] ?? null));
    const alt = Math.min(40, Math.max(12, ...textos.map((t, i) => doc.heightOfString(t, { width: larguras[i] - 6 }) + 4)));
    if (y + alt > doc.page.height - 40) { doc.addPage(); y = cabecalhoPagina(); doc.font(negrito ? "Helvetica-Bold" : "Helvetica").fontSize(7.5); }
    if (zebra) doc.rect(32, y, largura, alt).fill("#F1F5F9");
    doc.fillColor("#0F172A");
    let x = 32;
    textos.forEach((t, i) => { doc.text(t, x + 3, y + 2, { width: larguras[i] - 6, height: alt - 2, align: alinhar(r.colunas[i]), ellipsis: true }); x += larguras[i]; });
    y += alt;
  };
  r.linhas.forEach((l, i) => linhaTabela(l, false, i % 2 === 1));
  if (!r.linhas.length) doc.fillColor("#64748B").font("Helvetica").fontSize(9).text("Nenhum registro no período.", 32, y + 6);
  if (r.totais) { doc.moveTo(32, y).lineTo(32 + largura, y).strokeColor("#1A3272").stroke(); linhaTabela(r.totais, true); }
  const paginas = doc.bufferedPageRange();
  for (let i = 0; i < paginas.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // escrever o rodapé sem criar página nova
    doc.fillColor("#94A3B8").font("Helvetica").fontSize(7).text(`Página ${i + 1} de ${paginas.count}`, 32, doc.page.height - 26, { width: largura, align: "right", lineBreak: false });
  }
  doc.end();
  return fim;
}
