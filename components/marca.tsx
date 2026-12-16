export function Marca({ compacta = false }: { compacta?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <svg viewBox="0 0 64 64" className="h-9 w-9 shrink-0" aria-hidden><rect width="64" height="64" rx="14" fill="#1A3272" className="dark:fill-marinho-600" /><path d="M16 18h9l7 19 7-19h9L36 48h-8z" fill="#fff" /><circle cx="48" cy="46" r="6" fill="#6ABF2E" /></svg>
      {!compacta && (
        <div className="leading-none">
          <p className="titulo text-lg font-bold tracking-wide text-white">VALÊNCIA</p>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-verde-400">Central financeira</p>
        </div>
      )}
    </div>
  );
}
