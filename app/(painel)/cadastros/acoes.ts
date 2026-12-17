"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { exigirPermissao } from "@/lib/auth/sessao";
import { auditar } from "@/lib/auditoria";
import { dia } from "@/lib/datas";
import { documentoValido, cnpjValido } from "@/lib/documentos";
import { reatribuirLancamentosSsw, cnpjSugeridoPeloSsw } from "@/lib/dominio/filiais";
import { registrarDadoBancario } from "@/lib/integracoes/ssw";
import { recalcularVencimentos } from "@/lib/dominio/contas";

const t = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const volta = (aba: string, tipo: "ok" | "erro", m: string): never => redirect(`/cadastros?aba=${aba}&${tipo}=${encodeURIComponent(m)}`);
const valor = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

async function emp() {
  return exigirPermissao("cadastro.editar");
}

// ── Empresas do grupo ──
export async function salvarEmpresaGrupo(fd: FormData) {
  const u = await emp();
  const id = t(fd, "id");
  const cnpjRaiz = t(fd, "cnpjRaiz").replace(/\D/g, "").slice(0, 8);
  const dados = { nome: t(fd, "nome"), razaoSocial: t(fd, "razaoSocial") || null, cnpjRaiz: cnpjRaiz || null, ativa: id ? fd.get("ativa") === "on" : true };
  if (!dados.nome) volta("filiais", "erro", "Informe o nome da empresa.");
  if (cnpjRaiz && cnpjRaiz.length !== 8) volta("filiais", "erro", "A raiz do CNPJ tem 8 dígitos (os primeiros do CNPJ).");
  const repetida = await db.empresaGrupo.findFirst({ where: { empresaId: u.empresaId, nome: { equals: dados.nome, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) } });
  if (repetida) volta("filiais", "erro", `Já existe a empresa ${repetida.nome}.`);
  if (id) {
    const antes = await db.empresaGrupo.findFirstOrThrow({ where: { id, empresaId: u.empresaId }, include: { filiais: { select: { nome: true, cnpj: true } } } });
    const fora = cnpjRaiz ? antes.filiais.find((f) => f.cnpj && !f.cnpj.startsWith(cnpjRaiz)) : null;
    if (fora) volta("filiais", "erro", `A filial ${fora.nome} tem CNPJ de outra raiz. Corrija a filial antes.`);
    const { filiais: _f, ...semFiliais } = antes;
    await db.empresaGrupo.update({ where: { id }, data: dados });
    await auditar(db, u.ator, "EMPRESA_GRUPO_ALTERADA", "EmpresaGrupo", id, semFiliais, dados);
  } else {
    const g = await db.empresaGrupo.create({ data: { ...dados, empresaId: u.empresaId } });
    await auditar(db, u.ator, "EMPRESA_GRUPO_CRIADA", "EmpresaGrupo", g.id, null, dados);
  }
  revalidatePath("/", "layout");
  volta("filiais", "ok", "Empresa salva.");
}

// ── Filiais ──
export async function salvarFilial(fd: FormData) {
  const u = await emp();
  const id = t(fd, "id");
  const cnpj = t(fd, "cnpj").replace(/\D/g, "");
  const dados = {
    nome: t(fd, "nome"), uf: t(fd, "uf").toUpperCase().slice(0, 2), municipio: t(fd, "municipio"), empresaGrupoId: t(fd, "empresaGrupoId"),
    cnpj: cnpj || null,
    responsavelPadraoId: t(fd, "responsavelPadraoId") || null, substitutoPadraoId: t(fd, "substitutoPadraoId") || null,
    ativa: id ? fd.get("ativa") === "on" : true,
    siglasSsw: [...new Set(t(fd, "siglasSsw").toUpperCase().split(/[\s,;]+/).filter(Boolean))],
  };
  if (!dados.nome || dados.uf.length !== 2 || !dados.municipio) volta("filiais", "erro", "Informe nome, UF e município.");
  const grupo = await db.empresaGrupo.findFirst({ where: { id: dados.empresaGrupoId, empresaId: u.empresaId } });
  if (!grupo) volta("filiais", "erro", "Escolha a empresa do grupo a que a filial pertence.");
  if (cnpj && !cnpjValido(cnpj)) volta("filiais", "erro", "CNPJ da filial inválido.");
  if (cnpj && grupo!.cnpjRaiz && !cnpj.startsWith(grupo!.cnpjRaiz)) volta("filiais", "erro", `O CNPJ não é da ${grupo!.nome} (a raiz cadastrada é ${grupo!.cnpjRaiz}).`);
  if (cnpj) {
    const mesmo = await db.filial.findFirst({ where: { empresaId: u.empresaId, cnpj, ...(id ? { id: { not: id } } : {}) }, select: { nome: true } });
    if (mesmo) volta("filiais", "erro", `CNPJ já cadastrado na filial ${mesmo.nome}. No SSW, siglas do mesmo CNPJ (matriz, filial, frota) ficam na mesma filial.`);
  }
  const outras = await db.filial.findMany({ where: { empresaId: u.empresaId, ...(id ? { id: { not: id } } : {}), siglasSsw: { hasSome: dados.siglasSsw } }, select: { nome: true, siglasSsw: true } });
  if (outras.length) volta("filiais", "erro", `Sigla do SSW já usada na filial ${outras[0].nome}.`);
  if (dados.responsavelPadraoId && dados.responsavelPadraoId === dados.substitutoPadraoId) volta("filiais", "erro", "Responsável e substituto precisam ser pessoas diferentes.");
  if (id) {
    const antes = await db.filial.findFirstOrThrow({ where: { id, empresaId: u.empresaId } });
    await db.filial.update({ where: { id }, data: dados });
    await auditar(db, u.ator, "FILIAL_ALTERADA", "Filial", id, antes, dados);
    if (antes.uf !== dados.uf || antes.municipio !== dados.municipio) await recalcularVencimentos(db, u.empresaId);
  } else {
    const f = await db.filial.create({ data: { ...dados, empresaId: u.empresaId } });
    await auditar(db, u.ator, "FILIAL_CRIADA", "Filial", f.id, null, dados);
  }
  const religados = await reatribuirLancamentosSsw(db, u.empresaId);
  revalidatePath("/", "layout");
  volta("filiais", "ok", religados ? `Filial salva. ${religados} lançamento(s) do SSW tiveram a filial atualizada.` : "Filial salva.");
}

/** Preenche o CNPJ da filial com o que o relatório 677 informa para as siglas dela (só quando alguém clica). */
export async function usarCnpjDoSsw(fd: FormData) {
  const u = await emp();
  const filial = await db.filial.findFirst({ where: { id: t(fd, "id"), empresaId: u.empresaId }, include: { empresaGrupo: true } });
  if (!filial) volta("filiais", "erro", "Filial não encontrada.");
  if (filial!.cnpj) volta("filiais", "erro", "A filial já tem CNPJ.");
  const cnpj = await cnpjSugeridoPeloSsw(db, u.empresaId, filial!.siglasSsw);
  if (!cnpj || !cnpjValido(cnpj)) volta("filiais", "erro", "O SSW não informa um CNPJ único e válido para as siglas desta filial.");
  if (filial!.empresaGrupo.cnpjRaiz && !cnpj!.startsWith(filial!.empresaGrupo.cnpjRaiz)) volta("filiais", "erro", `O CNPJ que o SSW informa não é da ${filial!.empresaGrupo.nome}. Confira as siglas.`);
  const mesmo = await db.filial.findFirst({ where: { empresaId: u.empresaId, cnpj }, select: { nome: true } });
  if (mesmo) volta("filiais", "erro", `Esse CNPJ já está na filial ${mesmo.nome}.`);
  await db.filial.update({ where: { id: filial!.id }, data: { cnpj } });
  await auditar(db, u.ator, "FILIAL_ALTERADA", "Filial", filial!.id, { cnpj: null }, { cnpj, origem: "relatório 677 do SSW" });
  if (!filial!.empresaGrupo.cnpjRaiz) {
    await db.empresaGrupo.update({ where: { id: filial!.empresaGrupoId }, data: { cnpjRaiz: cnpj!.slice(0, 8) } });
    await auditar(db, u.ator, "EMPRESA_GRUPO_ALTERADA", "EmpresaGrupo", filial!.empresaGrupoId, { cnpjRaiz: null }, { cnpjRaiz: cnpj!.slice(0, 8), origem: "CNPJ da filial " + filial!.nome });
  }
  await reatribuirLancamentosSsw(db, u.empresaId);
  revalidatePath("/", "layout");
  volta("filiais", "ok", `CNPJ da filial ${filial!.nome} preenchido.`);
}

// ── Fornecedores ──
export async function novoFornecedor(fd: FormData) {
  const u = await emp();
  const nome = t(fd, "nome"); const documento = t(fd, "documento").replace(/\D/g, "");
  if (!nome) volta("fornecedores", "erro", "Informe o nome.");
  if (!documentoValido(documento)) volta("fornecedores", "erro", "CNPJ ou CPF inválido (confira os dígitos).");
  const existe = await db.fornecedor.findUnique({ where: { empresaId_documento: { empresaId: u.empresaId, documento } } });
  if (existe) volta("fornecedores", "erro", `Já existe fornecedor com esse documento: ${existe.nome}.`);
  const f = await db.fornecedor.create({ data: { empresaId: u.empresaId, nome, documento } });
  await auditar(db, u.ator, "FORNECEDOR_CRIADO", "Fornecedor", f.id, null, { nome, documento });
  volta("fornecedores", "ok", "Fornecedor cadastrado.");
}

export async function alterarDadosBancarios(fd: FormData) {
  const u = await emp();
  const id = t(fd, "id");
  const f = await db.fornecedor.findFirstOrThrow({ where: { id, empresaId: u.empresaId } });
  const dados = { banco: t(fd, "banco"), agencia: t(fd, "agencia"), conta: t(fd, "conta"), chavePix: t(fd, "chavePix") || null };
  if (!dados.banco || !dados.agencia || !dados.conta) volta("fornecedores", "erro", "Informe banco, agência e conta.");
  if (t(fd, "confirmacao") !== "on") volta("fornecedores", "erro", "Confirme que a mudança foi validada por telefone com o fornecedor.");
  const r = await registrarDadoBancario(db, u.empresaId, f.id, f.nome, dados, `MANUAL (${u.usuario.nome})`);
  await auditar(db, u.ator, "DADO_BANCARIO_ALTERADO", "Fornecedor", f.id, null, { ...dados, validadoPorTelefone: true });
  revalidatePath("/", "layout");
  volta("fornecedores", "ok", r.alterado ? "Dados bancários alterados. Um alerta crítico foi aberto para segunda conferência antes do próximo pagamento." : "Dados bancários registrados.");
}

// ── Categorias ──
export async function salvarCategoria(fd: FormData) {
  const u = await emp();
  const id = t(fd, "id");
  const dados = { nome: t(fd, "nome"), grupo: t(fd, "grupo") || "Outros", tipo: (t(fd, "tipo") || "VARIAVEL") as "FIXA" | "VARIAVEL", regraDiaNaoUtil: (t(fd, "regraDiaNaoUtil") || "ANTECIPAR") as "ANTECIPAR" | "POSTERGAR" | "MANTER" };
  if (!dados.nome) volta("categorias", "erro", "Informe o nome.");
  if (id) {
    const antes = await db.categoria.findFirstOrThrow({ where: { id, empresaId: u.empresaId } });
    await db.categoria.update({ where: { id }, data: dados });
    await auditar(db, u.ator, "CATEGORIA_ALTERADA", "Categoria", id, antes, dados);
    if (antes.regraDiaNaoUtil !== dados.regraDiaNaoUtil) {
      const n = await recalcularVencimentos(db, u.empresaId);
      volta("categorias", "ok", `Categoria salva. ${n} conta(s) em aberto tiveram o vencimento efetivo recalculado.`);
    }
  } else {
    const c = await db.categoria.create({ data: { ...dados, empresaId: u.empresaId } });
    await auditar(db, u.ator, "CATEGORIA_CRIADA", "Categoria", c.id, null, dados);
  }
  volta("categorias", "ok", "Categoria salva.");
}

// ── Centros de custo ──
export async function novoCentro(fd: FormData) {
  const u = await emp();
  const dados = { codigo: t(fd, "codigo").toUpperCase(), nome: t(fd, "nome") };
  if (!dados.codigo || !dados.nome) volta("centros", "erro", "Informe código e nome.");
  const c = await db.centroCusto.create({ data: { ...dados, empresaId: u.empresaId } }).catch(() => null);
  if (!c) volta("centros", "erro", "Já existe um centro de custo com esse código.");
  await auditar(db, u.ator, "CENTRO_CRIADO", "CentroCusto", c!.id, null, dados);
  volta("centros", "ok", "Centro de custo criado.");
}

// ── Feriados ──
export async function novoFeriado(fd: FormData) {
  const u = await emp();
  const abr = t(fd, "abrangencia") as "NACIONAL" | "ESTADUAL" | "MUNICIPAL" | "BANCARIO";
  const dados = { data: dia(t(fd, "data")), nome: t(fd, "nome"), abrangencia: abr, uf: abr === "NACIONAL" || abr === "BANCARIO" ? null : t(fd, "uf").toUpperCase() || null, municipio: abr === "MUNICIPAL" ? t(fd, "municipio") || null : null, conferido: true };
  if (!t(fd, "data") || !dados.nome) volta("feriados", "erro", "Informe data e nome.");
  if (abr === "ESTADUAL" && !dados.uf) volta("feriados", "erro", "Feriado estadual precisa da UF.");
  if (abr === "MUNICIPAL" && (!dados.uf || !dados.municipio)) volta("feriados", "erro", "Feriado municipal precisa da UF e do município.");
  const f = await db.feriado.create({ data: dados }).catch(() => null);
  if (!f) volta("feriados", "erro", "Esse feriado já está cadastrado.");
  await auditar(db, u.ator, "FERIADO_CRIADO", "Feriado", f!.id, null, dados);
  const n = await recalcularVencimentos(db, u.empresaId);
  revalidatePath("/", "layout");
  volta("feriados", "ok", `Feriado incluído. ${n} conta(s) tiveram o vencimento efetivo recalculado.`);
}

export async function conferirFeriado(fd: FormData) {
  const u = await emp();
  const id = t(fd, "id");
  await db.feriado.update({ where: { id }, data: { conferido: true } });
  await auditar(db, u.ator, "FERIADO_CONFERIDO", "Feriado", id, { conferido: false }, { conferido: true });
  revalidatePath("/", "layout");
  volta("feriados", "ok", "Feriado marcado como conferido.");
}

export async function removerFeriado(fd: FormData) {
  const u = await emp();
  const id = t(fd, "id");
  const antes = await db.feriado.findUniqueOrThrow({ where: { id } });
  if (antes.abrangencia === "NACIONAL" && !antes.uf) volta("feriados", "erro", "Feriados nacionais são calculados pela lei e não podem ser removidos.");
  await db.feriado.delete({ where: { id } });
  await auditar(db, u.ator, "FERIADO_REMOVIDO", "Feriado", id, antes, null);
  const n = await recalcularVencimentos(db, u.empresaId);
  volta("feriados", "ok", `Feriado removido. ${n} conta(s) tiveram o vencimento efetivo recalculado.`);
}

// ── Recorrências ──
export async function salvarRecorrencia(fd: FormData) {
  const u = await emp();
  const id = t(fd, "id");
  if (id) {
    const antes = await db.recorrencia.findFirstOrThrow({ where: { id, empresaId: u.empresaId } });
    const dados = { ativa: fd.get("ativa") === "on", valorEsperado: valor(t(fd, "valorEsperado")) };
    if (!(dados.valorEsperado > 0)) volta("recorrencias", "erro", "Valor esperado inválido.");
    await db.recorrencia.update({ where: { id }, data: dados });
    await auditar(db, u.ator, "RECORRENCIA_ALTERADA", "Recorrencia", id, { ativa: antes.ativa, valorEsperado: antes.valorEsperado }, dados);
    volta("recorrencias", "ok", "Recorrência atualizada.");
  }
  const dados = {
    empresaId: u.empresaId, descricao: t(fd, "descricao"), fornecedorId: t(fd, "fornecedorId"), categoriaId: t(fd, "categoriaId"), filialId: t(fd, "filialId"),
    diaVencimento: Number(t(fd, "diaVencimento")), diaLimiteLancamento: Number(t(fd, "diaLimiteLancamento")), valorEsperado: valor(t(fd, "valorEsperado")),
    gerarAutomatico: fd.get("gerarAutomatico") === "on",
  };
  if (!dados.descricao || !dados.fornecedorId || !dados.categoriaId || !dados.filialId) volta("recorrencias", "erro", "Preencha descrição, fornecedor, categoria e filial.");
  if (!(dados.diaVencimento >= 1 && dados.diaVencimento <= 31 && dados.diaLimiteLancamento >= 1 && dados.diaLimiteLancamento <= 31)) volta("recorrencias", "erro", "Dias precisam estar entre 1 e 31.");
  if (!(dados.valorEsperado > 0)) volta("recorrencias", "erro", "Valor esperado inválido.");
  const r = await db.recorrencia.create({ data: dados });
  await auditar(db, u.ator, "RECORRENCIA_CRIADA", "Recorrencia", r.id, null, dados);
  volta("recorrencias", "ok", "Recorrência criada. A central passa a vigiar se a conta foi lançada a cada mês.");
}
