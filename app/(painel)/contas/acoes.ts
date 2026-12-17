"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { db } from "@/lib/db";
import { exigirPermissao, exigirUsuario } from "@/lib/auth/sessao";
import { auditar } from "@/lib/auditoria";
import { sha256 } from "@/lib/cripto";
import { dia } from "@/lib/datas";
import { abrirAlerta } from "@/lib/dominio/alertas";
import {
  criarConta, editarConta, decidirAprovacao, programarPagamento, marcarEnviadoAoBanco, confirmarPagamentoManual,
  conferirPagamento, cancelarConta, contestarConta, retomarConta, registrarExcecao, DuplicidadeSuspeita, proximaParcela,
  type SuspeitaDuplicidade,
} from "@/lib/dominio/contas";
import { AcessoNegado, RegraNegocio } from "@/lib/permissoes";

import { PASTA_ANEXOS } from "@/lib/armazenamento";

function txt(fd: FormData, k: string) { const v = fd.get(k); return v === null ? "" : String(v).trim(); }
function numero(fd: FormData, k: string) { const s = txt(fd, k).replace(/\./g, "").replace(",", "."); const n = Number(s); return Number.isFinite(n) ? n : NaN; }
function msg(e: unknown) { return e instanceof RegraNegocio || e instanceof AcessoNegado ? e.message : e instanceof Error ? `Erro inesperado: ${e.message}` : "Erro inesperado"; }
function voltar(url: string, tipo: "ok" | "erro", texto: string): never {
  const sep = url.includes("?") ? "&" : "?";
  redirect(`${url}${sep}${tipo}=${encodeURIComponent(texto)}`);
}

export type EstadoNovaConta = { erro?: string; suspeitas?: SuspeitaDuplicidade[] } | undefined;

export async function salvarNovaConta(_: EstadoNovaConta, fd: FormData): Promise<EstadoNovaConta> {
  const filialId = txt(fd, "filialId");
  const u = await exigirPermissao("conta.criar", filialId);
  const valor = numero(fd, "valor");
  const venc = txt(fd, "vencimento");
  if (!filialId || !txt(fd, "fornecedorId") || !txt(fd, "categoriaId") || !venc || !(valor > 0)) return { erro: "Preencha filial, fornecedor, categoria, valor e vencimento." };
  const parcelas = Math.max(1, Math.min(120, Number(txt(fd, "parcelas") || "1")));
  const recorrente = fd.get("recorrente") === "on";
  const base = {
    empresaId: u.empresaId, filialId, fornecedorId: txt(fd, "fornecedorId"), categoriaId: txt(fd, "categoriaId"),
    centroCustoId: txt(fd, "centroCustoId") || null, descricao: txt(fd, "descricao"),
    numeroDocumento: txt(fd, "numeroDocumento") || null, numeroNotaFiscal: txt(fd, "numeroNotaFiscal") || null,
    emissao: txt(fd, "emissao") ? dia(txt(fd, "emissao")) : null, linhaDigitavel: txt(fd, "linhaDigitavel").replace(/\D/g, "") || null,
    prioridade: (txt(fd, "prioridade") || "MEDIA") as never, criticidade: (txt(fd, "criticidade") || "NORMAL") as never,
    responsavelId: txt(fd, "responsavelId") || null, substitutoId: txt(fd, "substitutoId") || null,
  };
  let primeiraId = "";
  try {
    await db.$transaction(async (tx) => {
      const valorParcela = parcelas > 1 ? Math.round((valor / parcelas) * 100) / 100 : valor;
      for (let p = 1; p <= parcelas; p++) {
        const v = p === parcelas && parcelas > 1 ? Math.round((valor - valorParcela * (parcelas - 1)) * 100) / 100 : valorParcela;
        const c = await criarConta(tx, u.ator, {
          ...base, valor: v, vencimento: proximaParcela(dia(venc), p - 1),
          parcela: parcelas > 1 ? p : null, totalParcelas: parcelas > 1 ? parcelas : null,
        }, { justificativaDuplicidade: txt(fd, "justificativa") || null });
        if (p === 1) primeiraId = c.id;
      }
      if (recorrente) {
        const d = dia(venc);
        await tx.recorrencia.create({ data: {
          empresaId: u.empresaId, descricao: base.descricao, fornecedorId: base.fornecedorId, categoriaId: base.categoriaId, filialId,
          diaVencimento: d.getUTCDate(), diaLimiteLancamento: Math.max(1, d.getUTCDate() - 5), valorEsperado: valor, gerarAutomatico: fd.get("valorFixo") === "on",
        } });
      }
    });
  } catch (e) {
    if (e instanceof DuplicidadeSuspeita) return { erro: e.message, suspeitas: e.suspeitas };
    return { erro: msg(e) };
  }
  revalidatePath("/contas");
  redirect(`/contas/${primeiraId}?ok=${encodeURIComponent(parcelas > 1 ? `${parcelas} parcelas lançadas.` : "Conta lançada.")}`);
}

export async function salvarEdicao(fd: FormData) {
  const id = txt(fd, "id");
  const c = await db.conta.findUniqueOrThrow({ where: { id } });
  const url = `/contas/${id}`;
  try {
    const u = await exigirPermissao("conta.editar", c.filialId);
    await editarConta(db, u.ator, id, {
      descricao: txt(fd, "descricao"), valor: numero(fd, "valor"), vencimento: dia(txt(fd, "vencimento")),
      numeroDocumento: txt(fd, "numeroDocumento") || null, numeroNotaFiscal: txt(fd, "numeroNotaFiscal") || null,
      categoriaId: txt(fd, "categoriaId"), centroCustoId: txt(fd, "centroCustoId") || null,
      responsavelId: txt(fd, "responsavelId") || null, substitutoId: txt(fd, "substitutoId") || null,
      prioridade: txt(fd, "prioridade") as never, criticidade: txt(fd, "criticidade") as never,
      linhaDigitavel: txt(fd, "linhaDigitavel").replace(/\D/g, "") || null,
    });
  } catch (e) { voltar(url, "erro", msg(e)); }
  voltar(url, "ok", "Alterações salvas.");
}

async function acaoConta(fd: FormData, fn: (u: Awaited<ReturnType<typeof exigirUsuario>>, contaId: string) => Promise<string>) {
  const id = txt(fd, "contaId");
  const pedido = txt(fd, "voltar");
  const url = pedido.startsWith("/") && !pedido.startsWith("//") ? pedido : `/contas/${id}`; // só caminhos internos
  let ok = "";
  try { ok = await fn(await exigirUsuario(), id); }
  catch (e) { voltar(url, "erro", msg(e)); }
  revalidatePath("/", "layout");
  voltar(url, "ok", ok);
}

async function filialDa(id: string) { return (await db.conta.findUniqueOrThrow({ where: { id } })).filialId; }

/** A permissão é checada pela filial da conta; o pagamento precisa ser DESSA conta. */
async function pagamentoDa(contaId: string, fd: FormData) {
  const pagamentoId = txt(fd, "pagamentoId");
  const pg = await db.pagamento.findUnique({ where: { id: pagamentoId }, select: { contaId: true } });
  if (!pg || pg.contaId !== contaId) throw new AcessoNegado("Pagamento não pertence a esta conta.");
  return pagamentoId;
}

export async function aprovar(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("conta.aprovar", await filialDa(id));
    const s = await db.$transaction((tx) => decidirAprovacao(tx, u.ator, u.papeis, id, "APROVADA", txt(fd, "comentario") || undefined));
    return s === "APROVADA" ? "Conta aprovada." : "Etapa aprovada. Aguardando o próximo nível.";
  });
}
export async function recusar(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("conta.aprovar", await filialDa(id));
    await db.$transaction((tx) => decidirAprovacao(tx, u.ator, u.papeis, id, "RECUSADA", txt(fd, "comentario")));
    return "Aprovação recusada. A conta foi para contestação.";
  });
}
export async function programar(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("pagamento.programar", await filialDa(id));
    await db.$transaction((tx) => programarPagamento(tx, u.ator, id, { data: dia(txt(fd, "data")), banco: txt(fd, "banco") }));
    return "Pagamento programado. Lembre-se: programado não é pago. A conta segue monitorada até a confirmação do banco.";
  });
}
export async function enviadoAoBanco(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("pagamento.programar", await filialDa(id));
    const pagamentoId = await pagamentoDa(id, fd);
    await db.$transaction((tx) => marcarEnviadoAoBanco(tx, u.ator, pagamentoId));
    return "Registrado como agendado no banco. Aguardando confirmação (retorno CNAB, extrato ou comprovante).";
  });
}
export async function confirmarManual(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("pagamento.confirmar", await filialDa(id));
    const pagamentoId = await pagamentoDa(id, fd);
    const r = await db.$transaction((tx) => confirmarPagamentoManual(tx, u.ator, pagamentoId, { valorPago: numero(fd, "valorPago"), dataEfetiva: dia(txt(fd, "dataEfetiva")) }));
    return r.conferenciaPendente ? "Confirmação registrada. Por ser acima do limite, outra pessoa precisa conferir antes de a conta ficar paga." : "Pagamento confirmado com comprovante. Conta paga.";
  });
}
export async function conferir(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("pagamento.conferir", await filialDa(id));
    const pagamentoId = await pagamentoDa(id, fd);
    await db.$transaction((tx) => conferirPagamento(tx, u.ator, pagamentoId));
    return "Conferência registrada. Conta paga.";
  });
}
export async function cancelar(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("conta.cancelar", await filialDa(id));
    await db.$transaction((tx) => cancelarConta(tx, u.ator, id, txt(fd, "motivo")));
    return "Conta cancelada.";
  });
}
export async function contestar(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("conta.contestar", await filialDa(id));
    await db.$transaction((tx) => contestarConta(tx, u.ator, id, txt(fd, "motivo")));
    return "Conta em contestação. Os alertas de prazo continuam até a resolução.";
  });
}
export async function retomar(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("conta.contestar", await filialDa(id));
    await db.$transaction((tx) => retomarConta(tx, u.ator, id));
    return "Contestação encerrada; a conta voltou ao fluxo.";
  });
}
export async function excecao(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const u = await exigirPermissao("excecao.autorizar", await filialDa(id));
    await db.$transaction((tx) => registrarExcecao(tx, u.ator, id, txt(fd, "motivo")));
    return "Exceção registrada e autorizada. Os alertas desta conta foram suspensos.";
  });
}

const TIPOS_PERMITIDOS = ["application/pdf", "image/png", "image/jpeg", "image/webp", "application/xml", "text/xml"];

export async function anexar(fd: FormData) {
  await acaoConta(fd, async (_u, id) => {
    const conta = await db.conta.findUniqueOrThrow({ where: { id } });
    const u = await exigirPermissao("conta.editar", conta.filialId).catch(async () => exigirPermissao("pagamento.confirmar", conta.filialId));
    const arq = fd.get("arquivo");
    if (!(arq instanceof File) || !arq.size) throw new RegraNegocio("Escolha um arquivo.");
    if (arq.size > 10 * 1024 * 1024) throw new RegraNegocio("Arquivo acima de 10 MB.");
    if (!TIPOS_PERMITIDOS.includes(arq.type)) throw new RegraNegocio("Formato não aceito. Use PDF, imagem ou XML.");
    const buf = Buffer.from(await arq.arrayBuffer());
    const hash = sha256(buf);
    const repetido = await db.anexo.findFirst({ where: { sha256: hash, contaId: { not: id }, conta: { empresaId: u.empresaId, situacao: { not: "CANCELADA" } } }, include: { conta: true } });
    await mkdir(PASTA_ANEXOS, { recursive: true });
    const nome = `${hash}${path.extname(arq.name).slice(0, 8)}`;
    await writeFile(path.join(PASTA_ANEXOS, nome), buf);
    const tipo = txt(fd, "tipo") || "OUTRO";
    const a = await db.anexo.create({ data: { contaId: id, tipo, nomeArquivo: arq.name.slice(0, 200), mime: arq.type, tamanho: arq.size, sha256: hash, caminho: nome, enviadoPor: u.usuario.nome } });
    await auditar(db, u.ator, "ANEXO_INCLUIDO", "Conta", id, null, { anexoId: a.id, tipo, nome: arq.name, sha256: hash });
    if (repetido) {
      await abrirAlerta(db, { empresaId: u.empresaId, tipo: "DUPLICIDADE", gravidade: "CRITICA", chave: `anexo-dup:${hash}:${id}`, contaId: id, filialId: conta.filialId,
        titulo: "O mesmo arquivo foi anexado em duas contas", detalhe: `"${arq.name}" já está anexado à conta "${repetido.conta.descricao}". Pode ser o mesmo boleto lançado duas vezes.` });
      return "Arquivo anexado. ATENÇÃO: este mesmo arquivo já está em outra conta. Foi aberto um alerta de possível duplicidade.";
    }
    return "Arquivo anexado.";
  });
}
