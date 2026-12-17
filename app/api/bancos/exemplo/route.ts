import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { lerSessao } from "@/lib/auth/sessao";
import { pode } from "@/lib/permissoes";
import { gerarRetornoCnab240, gerarOfx, type ItemRetorno } from "@/lib/integracoes/bancos";
import { hojeSP, iso } from "@/lib/datas";

/**
 * Gera arquivos bancários FICTÍCIOS a partir dos pagamentos programados da própria central,
 * para demonstrar a conciliação sem precisar de um banco real. Só funciona com DEMO=true.
 */
export async function GET(req: NextRequest) {
  const s = await lerSessao();
  if (!s || !pode(s.papeis, "bancos.conciliar")) return new NextResponse("Sem acesso", { status: 403 });
  if (process.env.DEMO !== "true") return new NextResponse("Gerador de arquivos fictícios desativado (DEMO != true).", { status: 404 });
  const tipo = req.nextUrl.searchParams.get("tipo") === "ofx" ? "ofx" : "cnab";
  const banco = req.nextUrl.searchParams.get("banco") === "077" ? "077" : "237";
  const nomeBanco = banco === "077" ? "Banco Inter" : "Bradesco";
  const pgs = await db.pagamento.findMany({
    where: { conta: { empresaId: s.usuario.empresaId }, situacao: { in: ["PROGRAMADO", "ENVIADO_BANCO"] }, banco: nomeBanco },
    include: { conta: { include: { fornecedor: true } } }, orderBy: { dataProgramada: "asc" }, take: 20,
  });
  const hoje = hojeSP();
  const carimbo = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  if (tipo === "ofx") {
    const debitos = pgs.map((p) => ({ data: p.dataProgramada < hoje ? p.dataProgramada : hoje, valor: Number(p.valorProgramado), memo: `PAGTO ${p.conta.fornecedor.nome.slice(0, 30)} FICTICIO`, id: `FIC${carimbo}${p.codigo}` }));
    debitos.push({ data: hoje, valor: 437.9, memo: "TARIFA PACOTE SERVICOS FICTICIA", id: `FIC${carimbo}TARIFA` });
    return arquivo(gerarOfx(banco, debitos), `extrato-${banco}-FICTICIO-${iso(hoje)}.ofx`);
  }
  // CNAB: todos efetivados ("00"), exceto o último, rejeitado por conta inválida, para demonstrar o tratamento.
  const itens: ItemRetorno[] = pgs.map((p, i) => ({
    tipo: p.conta.linhaDigitavel ? "J" : "A", codigo: p.codigo, favorecido: p.conta.fornecedor.nome.toUpperCase().normalize("NFD").replace(/[^\x20-\x7E]/g, ""),
    valor: Number(p.valorProgramado), data: p.dataProgramada < hoje ? p.dataProgramada : hoje,
    ocorrencia: pgs.length > 1 && i === pgs.length - 1 ? "AG" : "00",
  }));
  return arquivo(gerarRetornoCnab240(banco, itens), `retorno-${banco}-FICTICIO-${iso(hoje)}.ret`);
}

function arquivo(conteudo: string, nome: string) {
  return new NextResponse(Buffer.from(conteudo, "latin1"), {
    headers: { "content-type": "text/plain; charset=latin1", "content-disposition": `attachment; filename="${nome}"` },
  });
}
