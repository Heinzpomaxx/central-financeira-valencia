import { exigirPermissao } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { Cabecalho, Card } from "@/components/ui";
import { FormNovaConta } from "@/components/form-nova-conta";

export const metadata = { title: "Nova conta" };

export default async function NovaConta() {
  const u = await exigirPermissao("conta.criar");
  const [filiais, fornecedores, categorias, centros, usuarios] = await Promise.all([
    db.filial.findMany({ where: { empresaId: u.empresaId, ativa: true, ...(u.filiais ? { id: { in: u.filiais } } : {}) }, orderBy: { nome: "asc" } }),
    db.fornecedor.findMany({ where: { empresaId: u.empresaId }, orderBy: { nome: "asc" } }),
    db.categoria.findMany({ where: { empresaId: u.empresaId }, orderBy: [{ grupo: "asc" }, { nome: "asc" }] }),
    db.centroCusto.findMany({ where: { empresaId: u.empresaId }, orderBy: { nome: "asc" } }),
    db.usuario.findMany({ where: { empresaId: u.empresaId, ativo: true }, orderBy: { nome: "asc" } }),
  ]);
  return (
    <>
      <Cabecalho titulo="Nova conta a pagar" subtitulo="Contas lançadas aqui também são monitoradas, mesmo que ainda não estejam no SSW." />
      <Card><FormNovaConta filiais={filiais} fornecedores={fornecedores.map((f) => ({ id: f.id, nome: f.nome, documento: f.documento }))} categorias={categorias} centros={centros} usuarios={usuarios} /></Card>
    </>
  );
}
