import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { lerSessao } from "@/lib/auth/sessao";
import { pode } from "@/lib/permissoes";

/** Planilha-modelo com as colunas que a central reconhece. Linhas de exemplo são FICTÍCIAS. */
export async function GET() {
  const s = await lerSessao();
  if (!s || !pode(s.papeis, "importar.ssw")) return new NextResponse("Sem acesso", { status: 403 });
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Contas a pagar");
  ws.columns = [
    ["ID Lançamento", 16], ["Fornecedor", 34], ["CNPJ/CPF", 18], ["Nº Documento", 14], ["Nº NF", 10], ["Descrição", 36], ["Valor", 12],
    ["Emissão", 12], ["Vencimento", 12], ["Filial", 14], ["Centro de Custo", 14], ["Categoria", 22], ["Parcela", 8], ["Situação", 12],
    ["Banco", 8], ["Agência", 8], ["Conta Corrente", 14], ["Linha Digitável", 50],
  ].map(([header, width]) => ({ header: header as string, width: width as number }));
  ws.addRow(["EX-0001", "Fornecedor Exemplo Ltda (FICTÍCIO)", "11222333000181", "DOC-123", "4567", "Exemplo de lançamento", 1234.56, new Date(), new Date(Date.now() + 15 * 864e5), "Guarulhos", "ADM", "Material de escritório", "1/1", "Em aberto"]);
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A3272" } };
  ws.getColumn(7).numFmt = "#,##0.00";
  ws.getColumn(8).numFmt = ws.getColumn(9).numFmt = "dd/mm/yyyy";
  const ajuda = wb.addWorksheet("Leia-me");
  [
    "Obrigatórias: ID Lançamento, Fornecedor, CNPJ/CPF, Valor, Vencimento, Filial.",
    "Os nomes das colunas podem variar (ex.: 'Favorecido' no lugar de 'Fornecedor', 'Vcto' no lugar de 'Vencimento'): a central reconhece sinônimos comuns.",
    "Valores aceitos: 1.234,56 ou 1234.56. Datas: dd/mm/aaaa, aaaa-mm-dd ou data do Excel.",
    "Reimportar a mesma planilha não duplica nada: o ID Lançamento identifica cada conta.",
    "Situação 'Liquidado/Pago' no SSW NÃO marca a conta como paga na central: isso exige retorno bancário ou comprovante.",
    "A linha de exemplo é FICTÍCIA. Apague-a antes de usar.",
  ].forEach((t) => ajuda.addRow([t]));
  ajuda.getColumn(1).width = 120;
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(Buffer.from(buf), {
    headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": 'attachment; filename="modelo-importacao-ssw.xlsx"' },
  });
}
