"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { exigirPermissao } from "@/lib/auth/sessao";
import { filiaisPermitidas } from "@/lib/permissoes";
import { criarContaDoLancamento, ignorarLancamento, reabrirLancamento, filtroLancamentos } from "@/lib/integracoes/ssw677";
import { DuplicidadeSuspeita } from "@/lib/dominio/contas";
import { lerData, lerValor } from "@/lib/integracoes/ssw";

const txt = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
function voltar(fd: FormData, tipo: "ok" | "erro", msg: string): never {
  const pedido = txt(fd, "voltar");
  const base = pedido.startsWith("/integracoes/ssw/lancamentos") ? pedido : "/integracoes/ssw/lancamentos";
  redirect(`${base}${base.includes("?") ? "&" : "?"}${tipo}=${encodeURIComponent(msg)}`);
}
const msg = (e: unknown) => (e instanceof DuplicidadeSuspeita
  ? `${e.message} Já existe: ${e.suspeitas.map((s) => s.descricao).join("; ")}.`
  : e instanceof Error ? e.message : String(e));

export async function criarConta(fd: FormData) {
  const l = await db.lancamentoSsw.findUniqueOrThrow({ where: { id: txt(fd, "id") } });
  const filialId = l.filialId ?? (txt(fd, "filialId") || null);
  const u = await exigirPermissao("conta.criar", filialId);
  const vencimento = lerData(txt(fd, "vencimento"));
  if (!vencimento) voltar(fd, "erro", "Informe o vencimento.");
  try {
    await criarContaDoLancamento(db, u.ator, l.id, {
      vencimento: vencimento!, categoriaId: txt(fd, "categoriaId"), filialId,
      documento: txt(fd, "documento") || null, nomeFornecedor: txt(fd, "nomeFornecedor") || null,
      descricao: txt(fd, "descricao") || null, valor: lerValor(txt(fd, "valor")), justificativaDuplicidade: txt(fd, "justificativa") || null,
    });
  } catch (e) { voltar(fd, "erro", `Lançamento ${l.sigla} ${l.numero}: ${msg(e)}`); }
  revalidatePath("/", "layout");
  voltar(fd, "ok", `Conta criada para o lançamento ${l.sigla} ${l.numero}. Ela segue o fluxo normal (aprovação, avisos, pagamento).`);
}

export async function ignorar(fd: FormData) {
  const l = await db.lancamentoSsw.findUniqueOrThrow({ where: { id: txt(fd, "id") } });
  const u = await exigirPermissao("conta.criar", l.filialId);
  try { await ignorarLancamento(db, u.ator, l.id, txt(fd, "motivo")); }
  catch (e) { voltar(fd, "erro", msg(e)); }
  revalidatePath("/", "layout");
  voltar(fd, "ok", `Lançamento ${l.sigla} ${l.numero} marcado como "não precisa de conta".`);
}

export async function reabrir(fd: FormData) {
  const l = await db.lancamentoSsw.findUniqueOrThrow({ where: { id: txt(fd, "id") } });
  const u = await exigirPermissao("conta.criar", l.filialId);
  try { await reabrirLancamento(db, u.ator, l.id); }
  catch (e) { voltar(fd, "erro", msg(e)); }
  revalidatePath("/", "layout");
  voltar(fd, "ok", `Lançamento ${l.sigla} ${l.numero} voltou para a fila.`);
}

/** Mesmo filtro da tela (unidade e busca). Só age se a quantidade bater com a que a pessoa viu. */
export async function ignorarFiltrados(fd: FormData) {
  const u = await exigirPermissao("conta.criar");
  const sigla = txt(fd, "sigla"), termo = txt(fd, "q"), motivo = txt(fd, "motivo");
  if (!sigla && !termo) voltar(fd, "erro", "Filtre por unidade ou busca antes de registrar em lote.");
  const itens = await db.lancamentoSsw.findMany({ where: filtroLancamentos({ empresaId: u.empresaId, situacao: "PENDENTE", filiais: filiaisPermitidas(u.papeis), sigla, termo }), select: { id: true } });
  if (String(itens.length) !== txt(fd, "esperado")) voltar(fd, "erro", "A fila mudou desde que a tela foi aberta. Confira e tente de novo.");
  try { for (const i of itens) await ignorarLancamento(db, u.ator, i.id, motivo); }
  catch (e) { voltar(fd, "erro", msg(e)); }
  revalidatePath("/", "layout");
  voltar(fd, "ok", `${itens.length} lançamento(s) registrados como "não precisam de conta".`);
}
