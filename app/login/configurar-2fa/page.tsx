import { redirect } from "next/navigation";
import { lerSessao } from "@/lib/auth/sessao";
import { TelaLogin } from "@/components/tela-login";
import { FormSimples } from "@/components/form-login";
import { ativarTotp, prepararTotp } from "../acoes";

export default async function Configurar2fa() {
  const s = await lerSessao();
  if (!s) redirect("/login");
  if (s.usuario.totpAtivo) redirect("/login/2fa");
  const { qr, segredo } = await prepararTotp();
  return (
    <TelaLogin titulo="Ative a verificação em duas etapas" subtitulo={`${s.exige2fa ? "Seu perfil exige 2FA." : "Recomendado para todos."} Escaneie o código com Google Authenticator, Microsoft Authenticator ou similar.`}>
      <div className="mb-4 flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-white p-4 dark:border-marinho-800 dark:bg-marinho-900">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr} alt="QR code do autenticador" width={200} height={200} />
        <p className="text-xs text-slate-500">Ou digite a chave: <code className="break-all">{segredo}</code></p>
      </div>
      <FormSimples acao={ativarTotp} botao="Ativar e entrar">
        <label className="block"><span className="rotulo">Código gerado pelo aplicativo</span>
          <input name="codigo" inputMode="numeric" pattern="[0-9 ]{6,7}" required className="campo text-center text-2xl tracking-[0.4em]" /></label>
      </FormSimples>
    </TelaLogin>
  );
}
