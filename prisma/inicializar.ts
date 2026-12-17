/**
 * Instalação de PRODUÇÃO: cria a empresa, o primeiro administrador e os cadastros básicos, SEM dados fictícios.
 * Roda uma única vez. Uso (variáveis de ambiente):
 *   INIT_EMPRESA="Transportadora Valência" INIT_CNPJ="00000000000000" \
 *   INIT_ADMIN_NOME="Nome" INIT_ADMIN_EMAIL="email@empresa.com.br" INIT_ADMIN_SENHA="SenhaForte123" \
 *   npm run setup
 */
import "dotenv/config";
import { db } from "../lib/db";
import { hashSenha, senhaForte } from "../lib/auth/senha";
import { garantirFeriados } from "../lib/deteccoes";
import { auditar } from "../lib/auditoria";
import { cnpjValido } from "../lib/documentos";

// Siglas das unidades no SSW (conferidas no relatório 677 da Valência). Outras siglas (MTZ, MTB, FRT, FRB, SAO, CNL, CLO...)
// aparecem como "unidade sem filial" na importação até alguém dizer, em Cadastros › Filiais, a qual filial pertencem.
const FILIAIS = [["Guarulhos", "SP", "Guarulhos", ["GRU"]], ["Londrina", "PR", "Londrina", ["LDA", "LDB"]], ["Maringá", "PR", "Maringá", ["MGA", "MGB"]]] as const;
const CATEGORIAS: [string, string, "FIXA" | "VARIAVEL", "ANTECIPAR" | "POSTERGAR" | "MANTER"][] = [
  ["Tributos federais", "Tributos e impostos", "VARIAVEL", "ANTECIPAR"], ["ICMS", "Tributos e impostos", "VARIAVEL", "ANTECIPAR"],
  ["Folha de pagamento", "Pessoal", "FIXA", "ANTECIPAR"], ["FGTS e INSS", "Pessoal", "VARIAVEL", "ANTECIPAR"],
  ["Combustível", "Frota", "VARIAVEL", "POSTERGAR"], ["Manutenção de veículos", "Frota", "VARIAVEL", "POSTERGAR"],
  ["Pneus", "Frota", "VARIAVEL", "POSTERGAR"], ["Pedágio", "Frota", "VARIAVEL", "POSTERGAR"],
  ["Seguros", "Seguros", "FIXA", "POSTERGAR"], ["Financiamento de veículos", "Financiamentos", "FIXA", "POSTERGAR"],
  ["Aluguel", "Ocupação", "FIXA", "POSTERGAR"], ["Energia elétrica", "Ocupação", "VARIAVEL", "POSTERGAR"],
  ["Água e esgoto", "Ocupação", "VARIAVEL", "POSTERGAR"], ["Telefonia e internet", "Serviços", "FIXA", "POSTERGAR"],
  ["Sistemas e software", "Serviços", "FIXA", "POSTERGAR"], ["Contratos e serviços", "Serviços", "VARIAVEL", "POSTERGAR"],
  ["A classificar", "A classificar", "VARIAVEL", "ANTECIPAR"],
];

async function main() {
  const e = process.env;
  const faltando = ["INIT_EMPRESA", "INIT_ADMIN_NOME", "INIT_ADMIN_EMAIL", "INIT_ADMIN_SENHA"].filter((k) => !e[k]);
  if (faltando.length) throw new Error(`Defina: ${faltando.join(", ")}`);
  if (await db.empresa.count()) throw new Error("Já existe empresa cadastrada. A inicialização só roda em banco vazio.");
  const fraca = senhaForte(e.INIT_ADMIN_SENHA!); if (fraca) throw new Error(fraca);
  const cnpj = (e.INIT_CNPJ ?? "").replace(/\D/g, "");
  if (cnpj && !cnpjValido(cnpj)) throw new Error("INIT_CNPJ inválido.");

  const empresa = await db.empresa.create({ data: { nome: e.INIT_EMPRESA!, cnpj: cnpj || "00000000000000" } });
  await db.configuracao.create({ data: { empresaId: empresa.id } });
  await db.simuladorSsw.upsert({ where: { id: "singleton" }, update: { ativo: false }, create: { id: "singleton", ativo: false } }); // simulador DESLIGADO em produção
  if (e.INIT_SEM_FILIAIS !== "true") for (const [nome, uf, municipio, siglas] of FILIAIS) await db.filial.create({ data: { empresaId: empresa.id, nome, uf, municipio, siglasSsw: [...siglas] } });
  for (const [nome, grupo, tipo, regra] of CATEGORIAS) await db.categoria.create({ data: { empresaId: empresa.id, nome, grupo, tipo, regraDiaNaoUtil: regra } });
  await db.regraAprovacao.createMany({ data: [
    { empresaId: empresa.id, nome: "A partir de R$ 1.000 — analista", valorMinimo: 1000, nivel: 1, perfilMinimo: "ANALISTA" },
    { empresaId: empresa.id, nome: "A partir de R$ 20.000 — gestor financeiro", valorMinimo: 20000, nivel: 2, perfilMinimo: "GESTOR" },
    { empresaId: empresa.id, nome: "A partir de R$ 100.000 — diretoria", valorMinimo: 100000, nivel: 3, perfilMinimo: "DIRETORIA" },
  ] });
  const admin = await db.usuario.create({ data: { empresaId: empresa.id, nome: e.INIT_ADMIN_NOME!, email: e.INIT_ADMIN_EMAIL!.toLowerCase(), senhaHash: await hashSenha(e.INIT_ADMIN_SENHA!), papeis: { create: [{ perfil: "ADMIN", filialId: null }] } } });
  await garantirFeriados(db, empresa.id, new Date());
  await auditar(db, { id: admin.id, nome: "Instalação", empresaId: empresa.id }, "INSTALACAO", "Empresa", empresa.id, null, { empresa: empresa.nome, admin: admin.email });
  console.log(`Pronto. Empresa "${empresa.nome}" criada. Entre com ${admin.email}; o sistema vai pedir para ativar o 2FA.`);
  console.log("Próximos passos: cadastre os usuários, os responsáveis padrão de cada filial e confira os feriados estaduais e municipais.");
}

main().then(() => db.$disconnect()).catch(async (err) => { console.error(err instanceof Error ? err.message : err); await db.$disconnect(); process.exit(1); });
