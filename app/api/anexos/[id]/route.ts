import { readFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";
import { lerSessao } from "@/lib/auth/sessao";
import { pode } from "@/lib/permissoes";
import { PASTA_ANEXOS } from "@/lib/armazenamento";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await lerSessao();
  if (!s || (s.exige2fa && !s.sessao.segundoFator)) return new Response("Não autenticado", { status: 401 });
  const { id } = await params;
  const a = await db.anexo.findUnique({ where: { id }, include: { conta: true } });
  if (!a || a.conta.empresaId !== s.usuario.empresaId || !pode(s.papeis, "conta.ver", a.conta.filialId) || !a.caminho) return new Response("Não encontrado", { status: 404 });
  const buf = await readFile(path.join(PASTA_ANEXOS, path.basename(a.caminho)));
  return new Response(new Uint8Array(buf), { headers: { "Content-Type": a.mime, "Content-Disposition": `inline; filename="${encodeURIComponent(a.nomeArquivo)}"`, "X-Content-Type-Options": "nosniff" } });
}
