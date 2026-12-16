import { exigirUsuario } from "@/lib/auth/sessao";
import { db } from "@/lib/db";
import { NOME_PERFIL } from "@/lib/permissoes";
import { Cabecalho, Card, Botao, BotaoLink, Flash, Selo, Campo } from "@/components/ui";
import { fmtDataHoraSP, fmtDia, hojeSP } from "@/lib/datas";
import { trocarSenha, encerrarSessaoRemota } from "./acoes";

export const metadata = { title: "Meu perfil" };

function navegador(ua?: string | null) {
  if (!ua) return "Navegador desconhecido";
  const b = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Navegador";
  const so = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return `${b}${so ? ` no ${so}` : ""}`;
}

export default async function Perfil({ searchParams }: { searchParams: Promise<{ ok?: string; erro?: string }> }) {
  const sp = await searchParams;
  const u = await exigirUsuario();
  const [papeis, sessoes, ausencias] = await Promise.all([
    db.papelUsuario.findMany({ where: { usuarioId: u.usuario.id }, include: { filial: true } }),
    db.sessao.findMany({ where: { usuarioId: u.usuario.id, revogadaEm: null, expiraEm: { gt: new Date() } }, orderBy: { ultimoUso: "desc" } }),
    db.ausencia.findMany({ where: { OR: [{ usuarioId: u.usuario.id }, { substitutoId: u.usuario.id }], fim: { gte: hojeSP() } }, include: { usuario: true, substituto: true } }),
  ]);
  return (
    <>
      <Cabecalho titulo={u.usuario.nome} subtitulo={u.usuario.email} />
      <Flash sp={sp} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card titulo="Acessos">
          <ul className="space-y-1.5 text-sm">{papeis.map((p) => <li key={p.id}><Selo tom="azul">{NOME_PERFIL[p.perfil]}</Selo> {p.filial ? `filial ${p.filial.nome}` : "todas as filiais"}</li>)}</ul>
          {ausencias.length > 0 && <div className="mt-4 space-y-1 text-sm">{ausencias.map((a) => <p key={a.id}>{a.usuarioId === u.usuario.id ? `Você estará ausente de ${fmtDia(a.inicio)} a ${fmtDia(a.fim)}; ${a.substituto.nome} cobre.` : `Você cobre ${a.usuario.nome} de ${fmtDia(a.inicio)} a ${fmtDia(a.fim)}.`}</p>)}</div>}
        </Card>
        <Card titulo="Verificação em duas etapas">
          {u.usuario.totpAtivo
            ? <p className="text-sm"><Selo tom="verde">Ativa</Selo> Para trocar de celular, peça a um administrador para zerar o 2FA.</p>
            : <div className="space-y-3 text-sm"><p><Selo tom="ambar">Desativada</Selo> {u.exige2fa ? "Seu perfil exige 2FA." : "Recomendado: protege a conta mesmo se a senha vazar."}</p><BotaoLink href="/login/configurar-2fa">Ativar agora</BotaoLink></div>}
        </Card>
        <Card titulo="Trocar senha">
          <form action={trocarSenha} className="space-y-3">
            <Campo rotulo="Senha atual"><input type="password" name="atual" required autoComplete="current-password" className="campo" /></Campo>
            <Campo rotulo="Nova senha" ajuda="Mínimo 10 caracteres, com maiúsculas, minúsculas e números."><input type="password" name="nova" required autoComplete="new-password" className="campo" /></Campo>
            <Campo rotulo="Repita a nova senha"><input type="password" name="confirmacao" required autoComplete="new-password" className="campo" /></Campo>
            <Botao>Trocar senha</Botao>
          </form>
        </Card>
        <Card titulo="Sessões abertas" sem_padding>
          <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500 dark:border-marinho-800">Sessões encerram sozinhas após 1 hora sem uso e, no máximo, 12 horas depois do login.</p>
          <ul className="divide-y divide-slate-100 text-sm dark:divide-marinho-800">{sessoes.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1"><p className="font-semibold">{navegador(s.userAgent)} {s.id === u.sessao.id && <Selo tom="verde">esta sessão</Selo>}</p><p className="text-xs text-slate-500">IP {s.ip ?? "?"} · entrou {fmtDataHoraSP(s.criadaEm)} · último uso {fmtDataHoraSP(s.ultimoUso)}</p></div>
              {s.id !== u.sessao.id && <form action={encerrarSessaoRemota}><input type="hidden" name="id" value={s.id} /><Botao variante="secundario" className="!py-1 text-xs">Encerrar</Botao></form>}
            </li>))}</ul>
        </Card>
      </div>
    </>
  );
}
