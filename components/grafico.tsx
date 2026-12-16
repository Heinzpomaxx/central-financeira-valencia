"use client";
import { useEffect, useState } from "react";
import ReactECharts from "echarts-for-react";

const fmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const fmtCurto = (v: number) => (v >= 1e6 ? `R$ ${(v / 1e6).toFixed(1).replace(".", ",")} mi` : v >= 1e3 ? `R$ ${Math.round(v / 1e3)} mil` : `R$ ${Math.round(v)}`);

function useEscuro() {
  const [e, setE] = useState(false);
  useEffect(() => {
    const f = () => setE(document.documentElement.classList.contains("dark"));
    f();
    const o = new MutationObserver(f);
    o.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => o.disconnect();
  }, []);
  return e;
}

/** Gráfico de uma série (cor única da marca). Coluna = tempo; barra horizontal = ranking. */
export function Grafico({ tipo, rotulos, valores, limite, altura = 260, destaque }: {
  tipo: "colunas" | "barras"; rotulos: string[]; valores: number[]; limite?: number; altura?: number; destaque?: boolean[];
}) {
  const escuro = useEscuro();
  const cor = escuro ? "#6f8bd6" : "#1A3272";
  const alerta = escuro ? "#e0a030" : "#c27c0e";
  const texto = escuro ? "#a9b4d0" : "#5b6478";
  const grade = escuro ? "rgba(255,255,255,0.07)" : "rgba(15,23,42,0.07)";
  const horizontal = tipo === "barras";
  const eixoCat = { type: "category" as const, data: rotulos, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: texto, fontFamily: "Nunito Sans", fontSize: 11 }, inverse: horizontal };
  const eixoVal = { type: "value" as const, splitLine: { lineStyle: { color: grade } }, axisLabel: { color: texto, fontFamily: "Nunito Sans", fontSize: 11, formatter: fmtCurto } };
  const option = {
    animationDuration: 300,
    grid: { left: horizontal ? 8 : 8, right: horizontal ? 64 : 16, top: 16, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: escuro ? "rgba(255,255,255,0.05)" : "rgba(26,50,114,0.06)" } },
      backgroundColor: escuro ? "#14254f" : "#ffffff", borderColor: escuro ? "#233f85" : "#d9e1f4", textStyle: { color: escuro ? "#e7ecf7" : "#14223f", fontFamily: "Nunito Sans" },
      formatter: (p: { name: string; value: number }[]) => `<b style="font-size:14px">${fmt.format(p[0].value)}</b><br/><span style="opacity:.75">${p[0].name}</span>`,
    },
    xAxis: horizontal ? { ...eixoVal, axisLabel: { show: false }, splitLine: { show: false } } : eixoCat,
    yAxis: horizontal ? eixoCat : eixoVal,
    series: [{
      type: "bar", barMaxWidth: horizontal ? 14 : 22,
      data: valores.map((v, i) => ({ value: Math.round(v * 100) / 100, itemStyle: { color: destaque?.[i] ? alerta : cor, borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] } })),
      label: horizontal ? { show: true, position: "right", color: texto, fontSize: 11, fontFamily: "Nunito Sans", formatter: (p: { value: number }) => fmtCurto(p.value) } : { show: false },
      markLine: limite ? { symbol: "none", silent: true, lineStyle: { color: alerta, type: "dashed", width: 1.5 }, label: { formatter: `limite diário ${fmtCurto(limite)}`, color: alerta, fontSize: 11, position: "insideEndTop" }, data: [{ yAxis: limite }] } : undefined,
    }],
  };
  return <ReactECharts option={option} style={{ height: altura, width: "100%" }} notMerge opts={{ renderer: "svg" }} />;
}
