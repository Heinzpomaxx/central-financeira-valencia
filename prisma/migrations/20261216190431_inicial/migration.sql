-- CreateEnum
CREATE TYPE "Perfil" AS ENUM ('ADMIN', 'DIRETORIA', 'GESTOR', 'ANALISTA', 'ASSISTENTE', 'CONSULTA', 'AUDITOR');

-- CreateEnum
CREATE TYPE "SituacaoConta" AS ENUM ('AGUARDANDO_APROVACAO', 'APROVADA', 'PROGRAMADA', 'AGUARDANDO_CONFIRMACAO', 'PAGA', 'EM_CONTESTACAO', 'CANCELADA');

-- CreateEnum
CREATE TYPE "Prioridade" AS ENUM ('BAIXA', 'MEDIA', 'ALTA');

-- CreateEnum
CREATE TYPE "Criticidade" AS ENUM ('NORMAL', 'ALTA', 'CRITICA');

-- CreateEnum
CREATE TYPE "OrigemConta" AS ENUM ('MANUAL', 'SSW', 'RECORRENCIA');

-- CreateEnum
CREATE TYPE "RegraDiaNaoUtil" AS ENUM ('ANTECIPAR', 'POSTERGAR', 'MANTER');

-- CreateEnum
CREATE TYPE "TipoDespesa" AS ENUM ('FIXA', 'VARIAVEL');

-- CreateEnum
CREATE TYPE "SituacaoPagamento" AS ENUM ('PROGRAMADO', 'ENVIADO_BANCO', 'CONFIRMADO', 'REJEITADO', 'CANCELADO');

-- CreateEnum
CREATE TYPE "CanalNotificacao" AS ENUM ('SISTEMA', 'EMAIL', 'WHATSAPP', 'PUSH');

-- CreateEnum
CREATE TYPE "SituacaoNotificacao" AS ENUM ('PENDENTE', 'ENVIADA', 'FALHOU');

-- CreateEnum
CREATE TYPE "AbrangenciaFeriado" AS ENUM ('NACIONAL', 'ESTADUAL', 'MUNICIPAL', 'BANCARIO');

-- CreateEnum
CREATE TYPE "TipoAlerta" AS ENUM ('SSW_FALHA', 'SSW_SEM_IMPORTACAO', 'DUPLICIDADE', 'RECORRENTE_FALTANTE', 'VALOR_FORA_PADRAO', 'SEM_RESPONSAVEL', 'SEM_DOCUMENTO', 'PAGAMENTO_REJEITADO', 'PAGAMENTO_SEM_CONFIRMACAO', 'NOTIFICACAO_FALHOU', 'DADO_BANCARIO_ALTERADO', 'CONCENTRACAO_PAGAMENTOS', 'DIVERGENCIA_VALOR', 'ROTINA_ATRASADA', 'ACESSO_NEGADO', 'FERIADOS_NAO_CARREGADOS');

-- CreateEnum
CREATE TYPE "Gravidade" AS ENUM ('INFO', 'ATENCAO', 'CRITICA');

-- CreateTable
CREATE TABLE "Empresa" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "cnpj" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Empresa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Configuracao" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "diasLembrete" INTEGER[] DEFAULT ARRAY[30, 15, 7, 3, 1, 0]::INTEGER[],
    "escalarSupervisorDiasAtraso" INTEGER NOT NULL DEFAULT 1,
    "escalarDiretoriaDiasAtraso" INTEGER NOT NULL DEFAULT 3,
    "limiteConferenciaDupla" DECIMAL(14,2) NOT NULL DEFAULT 5000,
    "limiteConcentracaoDia" DECIMAL(14,2) NOT NULL DEFAULT 50000,
    "horaLimiteImportacaoSsw" INTEGER NOT NULL DEFAULT 10,
    "diasSemDocumentoAlerta" INTEGER NOT NULL DEFAULT 3,
    "diasSemConfirmacaoBanco" INTEGER NOT NULL DEFAULT 2,
    "exigir2faPerfis" "Perfil"[] DEFAULT ARRAY['ADMIN', 'DIRETORIA', 'GESTOR']::"Perfil"[],
    "fatorValorForaPadrao" DECIMAL(5,2) NOT NULL DEFAULT 1.5,

    CONSTRAINT "Configuracao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Filial" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "cnpj" TEXT,
    "uf" CHAR(2) NOT NULL,
    "municipio" TEXT NOT NULL,
    "ativa" BOOLEAN NOT NULL DEFAULT true,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Filial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Usuario" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "telefone" TEXT,
    "senhaHash" TEXT NOT NULL,
    "totpSecret" TEXT,
    "totpAtivo" BOOLEAN NOT NULL DEFAULT false,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "tentativasFalhas" INTEGER NOT NULL DEFAULT 0,
    "bloqueadoAte" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Usuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PapelUsuario" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "perfil" "Perfil" NOT NULL,
    "filialId" TEXT,

    CONSTRAINT "PapelUsuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sessao" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultimoUso" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "segundoFator" BOOLEAN NOT NULL DEFAULT false,
    "revogadaEm" TIMESTAMP(3),

    CONSTRAINT "Sessao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ausencia" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "substitutoId" TEXT NOT NULL,
    "inicio" DATE NOT NULL,
    "fim" DATE NOT NULL,
    "motivo" TEXT NOT NULL,

    CONSTRAINT "Ausencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Fornecedor" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "documento" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Fornecedor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DadoBancarioFornecedor" (
    "id" TEXT NOT NULL,
    "fornecedorId" TEXT NOT NULL,
    "banco" TEXT NOT NULL,
    "agencia" TEXT NOT NULL,
    "conta" TEXT NOT NULL,
    "chavePix" TEXT,
    "origem" TEXT NOT NULL,
    "vigenteDesde" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ativo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "DadoBancarioFornecedor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Categoria" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "grupo" TEXT NOT NULL,
    "tipo" "TipoDespesa" NOT NULL DEFAULT 'VARIAVEL',
    "regraDiaNaoUtil" "RegraDiaNaoUtil" NOT NULL DEFAULT 'ANTECIPAR',

    CONSTRAINT "Categoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CentroCusto" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,

    CONSTRAINT "CentroCusto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conta" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "filialId" TEXT NOT NULL,
    "fornecedorId" TEXT NOT NULL,
    "categoriaId" TEXT NOT NULL,
    "centroCustoId" TEXT,
    "descricao" TEXT NOT NULL,
    "numeroDocumento" TEXT,
    "numeroNotaFiscal" TEXT,
    "valor" DECIMAL(14,2) NOT NULL,
    "emissao" DATE,
    "vencimento" DATE NOT NULL,
    "vencimentoEfetivo" DATE NOT NULL,
    "parcela" INTEGER,
    "totalParcelas" INTEGER,
    "linhaDigitavel" TEXT,
    "situacao" "SituacaoConta" NOT NULL DEFAULT 'AGUARDANDO_APROVACAO',
    "prioridade" "Prioridade" NOT NULL DEFAULT 'MEDIA',
    "criticidade" "Criticidade" NOT NULL DEFAULT 'NORMAL',
    "responsavelId" TEXT,
    "substitutoId" TEXT,
    "origem" "OrigemConta" NOT NULL DEFAULT 'MANUAL',
    "idSsw" TEXT,
    "situacaoSsw" TEXT,
    "recorrenciaId" TEXT,
    "competencia" TEXT,
    "duplicidadeJustificativa" TEXT,
    "criadoPorId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,
    "versao" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Conta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recorrencia" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "fornecedorId" TEXT NOT NULL,
    "categoriaId" TEXT NOT NULL,
    "filialId" TEXT NOT NULL,
    "diaVencimento" INTEGER NOT NULL,
    "diaLimiteLancamento" INTEGER NOT NULL,
    "valorEsperado" DECIMAL(14,2) NOT NULL,
    "gerarAutomatico" BOOLEAN NOT NULL DEFAULT false,
    "ativa" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Recorrencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Anexo" (
    "id" TEXT NOT NULL,
    "contaId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "nomeArquivo" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "tamanho" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "caminho" TEXT NOT NULL,
    "enviadoPor" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Anexo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegraAprovacao" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "valorMinimo" DECIMAL(14,2) NOT NULL,
    "categoriaId" TEXT,
    "filialId" TEXT,
    "nivel" INTEGER NOT NULL,
    "perfilMinimo" "Perfil" NOT NULL,
    "ativa" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "RegraAprovacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Aprovacao" (
    "id" TEXT NOT NULL,
    "contaId" TEXT NOT NULL,
    "nivel" INTEGER NOT NULL,
    "regraNome" TEXT NOT NULL,
    "decisao" TEXT,
    "usuarioId" TEXT,
    "comentario" TEXT,
    "decididaEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Aprovacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Pagamento" (
    "id" TEXT NOT NULL,
    "contaId" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "banco" TEXT NOT NULL,
    "dataProgramada" DATE NOT NULL,
    "valorProgramado" DECIMAL(14,2) NOT NULL,
    "situacao" "SituacaoPagamento" NOT NULL DEFAULT 'PROGRAMADO',
    "dataEfetiva" DATE,
    "valorPago" DECIMAL(14,2),
    "juros" DECIMAL(14,2),
    "multa" DECIMAL(14,2),
    "motivoRejeicao" TEXT,
    "evidencia" TEXT,
    "movimentoId" TEXT,
    "conferidoPorId" TEXT,
    "confirmadoPorId" TEXT,
    "criadoPorId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pagamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArquivoBancario" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "banco" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "enviadoPor" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resumo" JSONB NOT NULL,

    CONSTRAINT "ArquivoBancario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimentoBancario" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "arquivoId" TEXT NOT NULL,
    "banco" TEXT NOT NULL,
    "data" DATE NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "descricao" TEXT NOT NULL,
    "codigoRef" TEXT,
    "ocorrencia" TEXT,
    "situacao" TEXT NOT NULL,
    "conciliado" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "MovimentoBancario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Importacao" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "origem" TEXT NOT NULL,
    "arquivo" TEXT,
    "usuarioId" TEXT,
    "iniciadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalizadaEm" TIMESTAMP(3),
    "sucesso" BOOLEAN NOT NULL DEFAULT false,
    "erro" TEXT,
    "novas" INTEGER NOT NULL DEFAULT 0,
    "alteradas" INTEGER NOT NULL DEFAULT 0,
    "inalteradas" INTEGER NOT NULL DEFAULT 0,
    "rejeitadas" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Importacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DivergenciaImportacao" (
    "id" TEXT NOT NULL,
    "importacaoId" TEXT NOT NULL,
    "linha" INTEGER,
    "idSsw" TEXT,
    "tipo" TEXT NOT NULL,
    "detalhe" TEXT NOT NULL,

    CONSTRAINT "DivergenciaImportacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Feriado" (
    "id" TEXT NOT NULL,
    "data" DATE NOT NULL,
    "nome" TEXT NOT NULL,
    "abrangencia" "AbrangenciaFeriado" NOT NULL,
    "uf" CHAR(2),
    "municipio" TEXT,
    "conferido" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Feriado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notificacao" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "contaId" TEXT,
    "alertaId" TEXT,
    "chave" TEXT NOT NULL,
    "canal" "CanalNotificacao" NOT NULL,
    "nivel" INTEGER NOT NULL DEFAULT 1,
    "titulo" TEXT NOT NULL,
    "mensagem" TEXT NOT NULL,
    "situacao" "SituacaoNotificacao" NOT NULL DEFAULT 'PENDENTE',
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "ultimoErro" TEXT,
    "enviadaEm" TIMESTAMP(3),
    "lidaEm" TIMESTAMP(3),
    "cienciaEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notificacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailSimulado" (
    "id" TEXT NOT NULL,
    "para" TEXT NOT NULL,
    "assunto" TEXT NOT NULL,
    "corpo" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailSimulado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Excecao" (
    "id" TEXT NOT NULL,
    "contaId" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,
    "solicitadaPor" TEXT NOT NULL,
    "autorizadaPor" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ativa" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Excecao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alerta" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "tipo" "TipoAlerta" NOT NULL,
    "gravidade" "Gravidade" NOT NULL,
    "titulo" TEXT NOT NULL,
    "detalhe" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "contaId" TEXT,
    "filialId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvidoEm" TIMESTAMP(3),
    "resolvidoPor" TEXT,
    "resolucao" TEXT,

    CONSTRAINT "Alerta_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Auditoria" (
    "id" BIGSERIAL NOT NULL,
    "empresaId" TEXT,
    "usuarioId" TEXT,
    "usuarioNome" TEXT,
    "acao" TEXT NOT NULL,
    "entidade" TEXT NOT NULL,
    "entidadeId" TEXT,
    "antes" JSONB,
    "depois" JSONB,
    "ip" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hashAnterior" TEXT NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "Auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExecucaoRotina" (
    "id" TEXT NOT NULL,
    "rotina" TEXT NOT NULL,
    "inicio" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fim" TIMESTAMP(3),
    "sucesso" BOOLEAN,
    "detalhe" TEXT,

    CONSTRAINT "ExecucaoRotina_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SimuladorSsw" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "forcarFalha" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "SimuladorSsw_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Empresa_cnpj_key" ON "Empresa"("cnpj");

-- CreateIndex
CREATE UNIQUE INDEX "Configuracao_empresaId_key" ON "Configuracao"("empresaId");

-- CreateIndex
CREATE UNIQUE INDEX "Filial_empresaId_nome_key" ON "Filial"("empresaId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_email_key" ON "Usuario"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Fornecedor_empresaId_documento_key" ON "Fornecedor"("empresaId", "documento");

-- CreateIndex
CREATE UNIQUE INDEX "Categoria_empresaId_nome_key" ON "Categoria"("empresaId", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "CentroCusto_empresaId_codigo_key" ON "CentroCusto"("empresaId", "codigo");

-- CreateIndex
CREATE INDEX "Conta_empresaId_vencimentoEfetivo_idx" ON "Conta"("empresaId", "vencimentoEfetivo");

-- CreateIndex
CREATE INDEX "Conta_empresaId_fornecedorId_numeroDocumento_idx" ON "Conta"("empresaId", "fornecedorId", "numeroDocumento");

-- CreateIndex
CREATE UNIQUE INDEX "Conta_empresaId_idSsw_key" ON "Conta"("empresaId", "idSsw");

-- CreateIndex
CREATE INDEX "Anexo_sha256_idx" ON "Anexo"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "Pagamento_codigo_key" ON "Pagamento"("codigo");

-- CreateIndex
CREATE UNIQUE INDEX "Pagamento_movimentoId_key" ON "Pagamento"("movimentoId");

-- CreateIndex
CREATE UNIQUE INDEX "ArquivoBancario_empresaId_sha256_key" ON "ArquivoBancario"("empresaId", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "Feriado_data_abrangencia_uf_municipio_key" ON "Feriado"("data", "abrangencia", "uf", "municipio");

-- CreateIndex
CREATE INDEX "Notificacao_usuarioId_lidaEm_idx" ON "Notificacao"("usuarioId", "lidaEm");

-- CreateIndex
CREATE UNIQUE INDEX "Notificacao_chave_key" ON "Notificacao"("chave");

-- CreateIndex
CREATE UNIQUE INDEX "Alerta_chave_key" ON "Alerta"("chave");

-- CreateIndex
CREATE INDEX "Auditoria_entidade_entidadeId_idx" ON "Auditoria"("entidade", "entidadeId");

-- CreateIndex
CREATE INDEX "ExecucaoRotina_rotina_inicio_idx" ON "ExecucaoRotina"("rotina", "inicio");

-- AddForeignKey
ALTER TABLE "Configuracao" ADD CONSTRAINT "Configuracao_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Filial" ADD CONSTRAINT "Filial_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Usuario" ADD CONSTRAINT "Usuario_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PapelUsuario" ADD CONSTRAINT "PapelUsuario_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PapelUsuario" ADD CONSTRAINT "PapelUsuario_filialId_fkey" FOREIGN KEY ("filialId") REFERENCES "Filial"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sessao" ADD CONSTRAINT "Sessao_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ausencia" ADD CONSTRAINT "Ausencia_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ausencia" ADD CONSTRAINT "Ausencia_substitutoId_fkey" FOREIGN KEY ("substitutoId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DadoBancarioFornecedor" ADD CONSTRAINT "DadoBancarioFornecedor_fornecedorId_fkey" FOREIGN KEY ("fornecedorId") REFERENCES "Fornecedor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conta" ADD CONSTRAINT "Conta_filialId_fkey" FOREIGN KEY ("filialId") REFERENCES "Filial"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conta" ADD CONSTRAINT "Conta_fornecedorId_fkey" FOREIGN KEY ("fornecedorId") REFERENCES "Fornecedor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conta" ADD CONSTRAINT "Conta_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "Categoria"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conta" ADD CONSTRAINT "Conta_centroCustoId_fkey" FOREIGN KEY ("centroCustoId") REFERENCES "CentroCusto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conta" ADD CONSTRAINT "Conta_responsavelId_fkey" FOREIGN KEY ("responsavelId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conta" ADD CONSTRAINT "Conta_substitutoId_fkey" FOREIGN KEY ("substitutoId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conta" ADD CONSTRAINT "Conta_recorrenciaId_fkey" FOREIGN KEY ("recorrenciaId") REFERENCES "Recorrencia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recorrencia" ADD CONSTRAINT "Recorrencia_fornecedorId_fkey" FOREIGN KEY ("fornecedorId") REFERENCES "Fornecedor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recorrencia" ADD CONSTRAINT "Recorrencia_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "Categoria"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Anexo" ADD CONSTRAINT "Anexo_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "Conta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegraAprovacao" ADD CONSTRAINT "RegraAprovacao_categoriaId_fkey" FOREIGN KEY ("categoriaId") REFERENCES "Categoria"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Aprovacao" ADD CONSTRAINT "Aprovacao_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "Conta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pagamento" ADD CONSTRAINT "Pagamento_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "Conta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pagamento" ADD CONSTRAINT "Pagamento_movimentoId_fkey" FOREIGN KEY ("movimentoId") REFERENCES "MovimentoBancario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimentoBancario" ADD CONSTRAINT "MovimentoBancario_arquivoId_fkey" FOREIGN KEY ("arquivoId") REFERENCES "ArquivoBancario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DivergenciaImportacao" ADD CONSTRAINT "DivergenciaImportacao_importacaoId_fkey" FOREIGN KEY ("importacaoId") REFERENCES "Importacao"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notificacao" ADD CONSTRAINT "Notificacao_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notificacao" ADD CONSTRAINT "Notificacao_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "Conta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Excecao" ADD CONSTRAINT "Excecao_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "Conta"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alerta" ADD CONSTRAINT "Alerta_contaId_fkey" FOREIGN KEY ("contaId") REFERENCES "Conta"("id") ON DELETE CASCADE ON UPDATE CASCADE;
