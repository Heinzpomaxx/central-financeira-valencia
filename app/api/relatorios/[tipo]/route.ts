import { NextResponse, type NextRequest } from "next/server";
import { lerSessao, registrarAcessoNegado, infoRequisicao } from "@/lib/auth/sessao";
import { pode } from "@/lib/permissoes";
import { montarRelatorio, RELATORIOS, type TipoRelatorio } from "@/lib/relatorios";
import { exportar, type Formato } from "@/lib/exportar";
import { auditar } from "@/lib/auditoria";
import { db } from "@/lib/db";
import { iso, hojeSP } from "@/lib/datas";

export async function GET(req: NextRequest, { params }: { params: Promise<{ tipo: string }> }) {
  const { tipo } = await params;
  const s = await lerSessao();
  if (!s || (s.exige2fa && !s.sessao.segundoFator)) return new NextResponse("Faça login", { status: 401 });
  const { ip } = await infoRequisicao();
  const ator = { id: s.usuario.id, nome: s.usuario.nome, empresaId: s.usuario.empresaId, ip };
  const acao = tipo === "contas" ? "conta.ver" : tipo === "alteracoes" ? "auditoria.ver" : "relatorio.ver";
  if (!pode(s.papeis, acao)) { await registrarAcessoNegado(ator, acao, `relatorio:${tipo}`); return new NextResponse("Sem acesso", { status: 403 }); }
  if (tipo !== "contas" && !(tipo in RELATORIOS)) return new NextResponse("Relatório desconhecido", { status: 404 });
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const formato = (["xlsx", "csv", "pdf"].includes(sp.formato) ? sp.formato : "xlsx") as Formato;
  const r = await montarRelatorio(tipo as TipoRelatorio, { empresaId: s.usuario.empresaId, filiais: s.filiais }, sp);
  const arq = await exportar(r, formato, s.usuario.nome);
  await auditar(db, ator, "RELATORIO_EXPORTADO", "Relatorio", tipo, null, { formato, filtros: sp, linhas: r.linhas.length });
  return new NextResponse(new Uint8Array(arq.corpo), {
    headers: { "content-type": arq.tipo, "content-disposition": `attachment; filename="${tipo}-${iso(hojeSP())}.${arq.ext}"`, "cache-control": "no-store" },
  });
}
