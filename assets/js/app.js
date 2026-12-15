(() => {
  "use strict";

  const MESES = [
    "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
    "Jul", "Ago", "Set", "Out", "Nov", "Dez",
  ];

  const PALETTE = {
    teal: "#23A1B0",
    tealDeep: "#1B8794",
    soft: "#6DACB4",
    muted: "#A2C9CE",
    slate: "#44546A",
    gray: "#C8D0D6",
    grayFill: "rgba(200, 208, 214, 0.4)",
    series: ["#23A1B0", "#44546A", "#6DACB4", "#1B8794", "#A2C9CE", "#2F6F78", "#7E95A3"],
  };

  const YEAR_COLORS = {
    2023: "#A2C9CE",
    2024: "#44546A",
    2025: "#6DACB4",
    2026: "#23A1B0",
  };

  const state = {
    records: [],
    meta: null,
    filters: {
      equipes: new Set(),
      anos: new Set(),
      meses: new Set(),
      situacoes: new Set(["Atendido"]),
      tipos: new Set(),
      profissionais: new Set(),
    },
    charts: {},
    bound: false,
  };

  const el = (id) => document.getElementById(id);

  const fmtInt = (n) =>
    Number(n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 0 });

  const fmtNum = (n, digits = 1) =>
    Number(n || 0).toLocaleString("pt-BR", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });

  const fmtMoney = (n) =>
    Number(n || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      maximumFractionDigits: 0,
    });

  const fmtPct = (n) =>
    `${Number(n || 0).toLocaleString("pt-BR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}%`;

  const SMALL_WORDS = new Set(["de", "da", "do", "das", "dos", "e"]);

  /** Ex.: "RAUL RAFAEL FURLANI" → "Raul Rafael Furlani" */
  function formatName(name) {
    if (!name) return "";
    return String(name)
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .map((word, i) => {
        if (i > 0 && SMALL_WORDS.has(word)) return word;
        return word.charAt(0).toUpperCase() + word.slice(1);
      })
      .join(" ");
  }

  function shortName(name) {
    const formatted = formatName(name);
    const parts = formatted.split(" ");
    return parts.length > 2 ? `${parts[0]} ${parts[parts.length - 1]}` : formatted;
  }

  function parseISODate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function daysBetween(aIso, bIso) {
    const a = parseISODate(aIso);
    const b = parseISODate(bIso);
    return Math.round((b - a) / 86400000);
  }

  function uniqueSorted(values) {
    return [...new Set(values)].filter((v) => v !== null && v !== undefined && v !== "")
      .sort((a, b) => {
        if (typeof a === "number" && typeof b === "number") return a - b;
        return String(a).localeCompare(String(b), "pt-BR");
      });
  }

  function chartDefaults() {
    Chart.defaults.font.family = "'Manrope', system-ui, sans-serif";
    Chart.defaults.color = PALETTE.slate;
    Chart.defaults.plugins.legend.labels.boxWidth = 12;
    Chart.defaults.plugins.legend.labels.usePointStyle = true;
  }

  function createOrUpdate(key, canvasId, config) {
    const canvas = el(canvasId);
    if (!canvas) return;
    const panel = canvas.closest(".panel");
    if (panel && getComputedStyle(panel).display === "none") {
      if (state.charts[key]) {
        state.charts[key].destroy();
        delete state.charts[key];
      }
      return;
    }
    if (state.charts[key]) state.charts[key].destroy();
    state.charts[key] = new Chart(canvas, config);
  }

  function sumBy(rows, keyFn, valueFn) {
    const map = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      map.set(k, (map.get(k) || 0) + valueFn(r));
    }
    return map;
  }

  function financeEnabled() {
    return document.body.classList.contains("show-finance");
  }

  function matchesBaseFilters(r, { ignoreSituacao = false, ignore = [] } = {}) {
    const ign = new Set(ignore);
    const { equipes, anos, meses, situacoes, tipos, profissionais } = state.filters;
    if (!ign.has("equipes") && equipes.size && !equipes.has(r.equipe)) return false;
    if (!ign.has("anos") && anos.size && !anos.has(r.ano)) return false;
    if (!ign.has("meses") && meses.size && !meses.has(r.mes)) return false;
    if (!ignoreSituacao && !ign.has("situacoes") && situacoes.size && !situacoes.has(r.situacao)) {
      return false;
    }
    if (!ign.has("tipos") && tipos.size && !tipos.has(r.tipo)) return false;
    if (!ign.has("profissionais") && profissionais.size && !profissionais.has(r.profissional)) {
      return false;
    }
    return true;
  }

  function getFiltered(ignore = []) {
    return state.records.filter((r) => matchesBaseFilters(r, { ignore }));
  }

  function getFilteredForFaltas() {
    return state.records.filter((r) => matchesBaseFilters(r, { ignoreSituacao: true }));
  }

  function attendedOf(rows) {
    return rows.filter((r) => r.situacao === "Atendido");
  }

  function toggleFilterValue(set, value) {
    if (set.has(value)) set.delete(value);
    else set.add(value);
  }

  function applyChartFilter(dim, value) {
    if (value == null || value === "Outros") return;
    const set = state.filters[dim];
    if (!set) return;
    toggleFilterValue(set, value);
    renderAllFilterControls();
    refresh();
  }

  /** Clique em ponto mensal: seleciona aquele ano+mês (ou limpa se já era só ele). */
  function applyYearMonthFilter(ano, mes) {
    const onlyThis =
      state.filters.anos.size === 1 &&
      state.filters.anos.has(ano) &&
      state.filters.meses.size === 1 &&
      state.filters.meses.has(mes);
    state.filters.anos.clear();
    state.filters.meses.clear();
    if (!onlyThis) {
      state.filters.anos.add(ano);
      state.filters.meses.add(mes);
    }
    renderAllFilterControls();
    refresh();
  }

  function seriesColors(categories, selectedSet, palette = PALETTE.series) {
    const active = selectedSet.size > 0;
    return categories.map((cat, i) => {
      if (!active) return palette[i % palette.length];
      return selectedSet.has(cat) ? palette[i % palette.length] : PALETTE.gray;
    });
  }

  function solidColors(categories, selectedSet, activeColor) {
    const active = selectedSet.size > 0;
    return categories.map((cat) =>
      !active || selectedSet.has(cat) ? activeColor : PALETTE.gray
    );
  }

  function yearLineColor(ano, idx) {
    const active = state.filters.anos.size > 0;
    const base = YEAR_COLORS[ano] || PALETTE.series[idx % PALETTE.series.length];
    if (!active) return base;
    return state.filters.anos.has(ano) ? base : PALETTE.gray;
  }

  function computeConversao(rows) {
    const byPatient = new Map();
    for (const r of rows) {
      if (r.situacao !== "Atendido") continue;
      const key = `${r.equipe}||${r.paciente}`;
      if (!byPatient.has(key)) byPatient.set(key, []);
      byPatient.get(key).push(r);
    }

    let avaliacoes = 0;
    let convertidas = 0;

    for (const list of byPatient.values()) {
      list.sort((a, b) => a.data.localeCompare(b.data));
      for (const ev of list.filter((r) => r.avaliacao)) {
        avaliacoes += 1;
        if (list.some((r) => !r.avaliacao && r.data > ev.data)) convertidas += 1;
      }
    }

    return {
      avaliacoes,
      convertidas,
      naoConvertidas: Math.max(avaliacoes - convertidas, 0),
      taxa: avaliacoes ? (convertidas / avaliacoes) * 100 : 0,
    };
  }

  function computePacienteMetrics(rows) {
    const attended = rows.filter((r) => r.situacao === "Atendido");
    const byPatient = new Map();

    for (const r of attended) {
      const key = `${r.equipe}||${r.paciente}`;
      let bucket = byPatient.get(key);
      if (!bucket) {
        bucket = { count: 0, min: r.data, max: r.data };
        byPatient.set(key, bucket);
      }
      bucket.count += 1;
      if (r.data < bucket.min) bucket.min = r.data;
      if (r.data > bucket.max) bucket.max = r.data;
    }

    const permanencias = [];
    const sessoes = [];
    for (const b of byPatient.values()) {
      sessoes.push(b.count);
      permanencias.push(Math.max(daysBetween(b.min, b.max), 0));
    }

    return {
      pacientes: byPatient.size,
      avgPermanencia: permanencias.length
        ? permanencias.reduce((a, b) => a + b, 0) / permanencias.length
        : 0,
      avgSessoes: sessoes.length
        ? sessoes.reduce((a, b) => a + b, 0) / sessoes.length
        : 0,
      permanencias,
      sessoes,
    };
  }

  function bucketPermanencia(daysList) {
    const labels = ["0–7", "8–30", "31–90", "91–180", "181–365", "365+"];
    const counts = [0, 0, 0, 0, 0, 0];
    for (const d of daysList) {
      if (d <= 7) counts[0] += 1;
      else if (d <= 30) counts[1] += 1;
      else if (d <= 90) counts[2] += 1;
      else if (d <= 180) counts[3] += 1;
      else if (d <= 365) counts[4] += 1;
      else counts[5] += 1;
    }
    return { labels, counts };
  }

  function bucketSessoes(list) {
    const labels = ["1", "2–3", "4–6", "7–12", "13–24", "25+"];
    const counts = [0, 0, 0, 0, 0, 0];
    for (const n of list) {
      if (n <= 1) counts[0] += 1;
      else if (n <= 3) counts[1] += 1;
      else if (n <= 6) counts[2] += 1;
      else if (n <= 12) counts[3] += 1;
      else if (n <= 24) counts[4] += 1;
      else counts[5] += 1;
    }
    return { labels, counts };
  }

  function countBy(rows, keyFn) {
    const map = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  }

  function topN(map, n = 10) {
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
  }

  function renderKpis(rows) {
    const attended = rows.filter((r) => r.situacao === "Atendido");
    const baseFaltas = getFilteredForFaltas();
    const faltas = baseFaltas.filter((r) => r.situacao.startsWith("Falta"));
    const receita = attended.reduce((s, r) => s + (r.valor || 0), 0);
    const ticket = attended.length ? receita / attended.length : 0;
    const conv = computeConversao(rows);
    const pac = computePacienteMetrics(rows);
    const taxaFaltas = baseFaltas.length ? (faltas.length / baseFaltas.length) * 100 : 0;

    el("kpiAtendimentos").textContent = fmtInt(attended.length);
    el("kpiAtendimentosSub").textContent =
      state.filters.situacoes.size === 1 && state.filters.situacoes.has("Atendido")
        ? "somente atendidos"
        : `${fmtInt(rows.length)} no filtro`;
    el("kpiPacientes").textContent = fmtInt(pac.pacientes);
    el("kpiReceita").textContent = fmtMoney(receita);
    el("kpiTicket").textContent = fmtMoney(ticket);
    el("kpiConversao").textContent = fmtPct(conv.taxa);
    el("kpiConversaoSub").textContent = `${fmtInt(conv.convertidas)} de ${fmtInt(conv.avaliacoes)} avaliações`;
    el("kpiPermanencia").textContent = pac.pacientes
      ? `${fmtNum(pac.avgPermanencia, 0)} dias`
      : "—";
    el("kpiMediaPaciente").textContent = pac.pacientes ? fmtNum(pac.avgSessoes, 1) : "—";
    el("kpiFaltas").textContent = fmtPct(taxaFaltas);
    el("kpiFaltasSub").textContent = `${fmtInt(faltas.length)} de ${fmtInt(baseFaltas.length)} lançamentos`;

    return { conv, pac, attended };
  }

  function renderFunnel(conv) {
    const root = el("funnelConversao");
    const max = Math.max(conv.avaliacoes, 1);
    const rows = [
      { label: "Avaliações", value: conv.avaliacoes, pct: 100, muted: false },
      {
        label: "Convertidas",
        value: conv.convertidas,
        pct: (conv.convertidas / max) * 100,
        muted: false,
      },
      {
        label: "Não convertidas",
        value: conv.naoConvertidas,
        pct: (conv.naoConvertidas / max) * 100,
        muted: true,
      },
    ];

    root.innerHTML = rows
      .map(
        (r) => `
      <div class="funnel-row">
        <div class="funnel-row__label">${r.label}</div>
        <div class="funnel-row__bar">
          <div class="funnel-row__fill ${r.muted ? "is-muted" : ""}" style="width:${Math.max(r.pct, 2)}%"></div>
        </div>
        <div class="funnel-row__value">${fmtInt(r.value)}</div>
      </div>`
      )
      .join("");
  }

  function renderCharts(rows, extras) {
    const { conv, pac, attended } = extras;

    // Bases com highlight: mantém categorias da dimensão clicada, cinza no não selecionado
    const attTipo = attendedOf(getFiltered(["tipos"]));
    const attProf = attendedOf(getFiltered(["profissionais"]));
    const attAno = attendedOf(getFiltered(["anos"]));
    const attMesAno = attendedOf(getFiltered(["anos", "meses"]));

    // --- Linha do tempo (clique → ano + mês) ---
    const monthMap = countBy(attMesAno, (r) => `${r.ano}-${String(r.mes).padStart(2, "0")}`);
    const monthKeys = [...monthMap.keys()].sort();
    const monthPointColors = monthKeys.map((k) => {
      const [y, m] = k.split("-").map(Number);
      const yearOk = !state.filters.anos.size || state.filters.anos.has(y);
      const monthOk = !state.filters.meses.size || state.filters.meses.has(m);
      const active = state.filters.anos.size > 0 || state.filters.meses.size > 0;
      if (!active) return PALETTE.teal;
      return yearOk && monthOk ? PALETTE.teal : PALETTE.gray;
    });
    createOrUpdate("evolucao", "chartEvolucao", {
      type: "line",
      data: {
        labels: monthKeys.map((k) => {
          const [y, m] = k.split("-");
          return `${MESES[Number(m) - 1]}/${y.slice(2)}`;
        }),
        datasets: [
          {
            label: "Atendimentos",
            data: monthKeys.map((k) => monthMap.get(k)),
            borderColor: PALETTE.teal,
            backgroundColor: "rgba(35, 161, 176, 0.18)",
            fill: true,
            tension: 0.35,
            pointRadius: 4,
            pointHoverRadius: 6,
            pointBackgroundColor: monthPointColors,
            pointBorderColor: monthPointColors,
            segment: {
              borderColor: (ctx) => {
                const i = ctx.p1DataIndex;
                return monthPointColors[i] || PALETTE.teal;
              },
            },
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, grid: { color: "rgba(68,84,106,0.08)" } },
        },
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          const key = monthKeys[elements[0].index];
          if (!key) return;
          const [y, m] = key.split("-").map(Number);
          applyYearMonthFilter(y, m);
        },
      },
    });

    // --- Mix por tipo ---
    const tipoMap = countBy(attTipo, (r) => r.tipo);
    const topTipos = topN(tipoMap, 8);
    const topSum = topTipos.reduce((s, [, v]) => s + v, 0);
    const totalTipos = [...tipoMap.values()].reduce((a, b) => a + b, 0);
    if (totalTipos > topSum) topTipos.push(["Outros", totalTipos - topSum]);
    const tipoLabels = topTipos.map(([k]) => k);

    createOrUpdate("tipos", "chartTipos", {
      type: "doughnut",
      data: {
        labels: tipoLabels,
        datasets: [
          {
            data: topTipos.map(([, v]) => v),
            backgroundColor: seriesColors(tipoLabels, state.filters.tipos),
            borderWidth: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "bottom", labels: { font: { size: 10 } } },
        },
        cutout: "58%",
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          applyChartFilter("tipos", tipoLabels[elements[0].index]);
        },
      },
    });

    // --- Comparativo anual (clique na linha/legenda → ano; clique no ponto → mês) ---
    const byYearMonth = countBy(attAno, (r) => `${r.ano}-${r.mes}`);
    const anosPresentes = uniqueSorted(attAno.map((r) => r.ano));
    createOrUpdate("comparativoAnual", "chartComparativoAnual", {
      type: "line",
      data: {
        labels: MESES,
        datasets: anosPresentes.map((ano, idx) => {
          const color = yearLineColor(ano, idx);
          return {
            label: String(ano),
            data: Array.from({ length: 12 }, (_, i) => {
              const v = byYearMonth.get(`${ano}-${i + 1}`);
              return v === undefined ? null : v;
            }),
            borderColor: color,
            backgroundColor: "transparent",
            tension: 0.3,
            spanGaps: false,
            pointRadius: 3,
            pointHoverRadius: 5,
            borderWidth: 2.5,
            pointBackgroundColor: color,
          };
        }),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "top",
            align: "end",
            onClick: (_e, legendItem) => {
              applyChartFilter("anos", Number(legendItem.text));
            },
          },
          tooltip: {
            callbacks: {
              title: (items) => (items[0] ? items[0].label : ""),
              label: (ctx) =>
                ctx.parsed.y == null
                  ? `${ctx.dataset.label}: sem dados`
                  : `${ctx.dataset.label}: ${fmtInt(ctx.parsed.y)} atend.`,
            },
          },
        },
        scales: {
          x: { grid: { display: false } },
          y: {
            beginAtZero: true,
            title: { display: true, text: "Atendimentos" },
            grid: { color: "rgba(68,84,106,0.08)" },
          },
        },
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          const elHit = elements[0];
          applyYearMonthFilter(anosPresentes[elHit.datasetIndex], elHit.index + 1);
        },
      },
    });

    // --- Financeiro ---
    if (financeEnabled()) {
      const receitaMes = sumBy(
        attMesAno,
        (r) => `${r.ano}-${String(r.mes).padStart(2, "0")}`,
        (r) => r.valor || 0
      );
      const receitaKeys = [...receitaMes.keys()].sort();
      const receitaBarColors = receitaKeys.map((k) => {
        const [y, m] = k.split("-").map(Number);
        const yearOk = !state.filters.anos.size || state.filters.anos.has(y);
        const monthOk = !state.filters.meses.size || state.filters.meses.has(m);
        const active = state.filters.anos.size > 0 || state.filters.meses.size > 0;
        if (!active) return "rgba(35, 161, 176, 0.75)";
        return yearOk && monthOk ? "rgba(35, 161, 176, 0.75)" : PALETTE.gray;
      });
      createOrUpdate("receitaTempo", "chartReceitaTempo", {
        type: "bar",
        data: {
          labels: receitaKeys.map((k) => {
            const [y, m] = k.split("-");
            return `${MESES[Number(m) - 1]}/${y.slice(2)}`;
          }),
          datasets: [
            {
              label: "Receita",
              data: receitaKeys.map((k) => receitaMes.get(k)),
              backgroundColor: receitaBarColors,
              borderRadius: 6,
              maxBarThickness: 28,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (ctx) => fmtMoney(ctx.parsed.y) } },
          },
          scales: {
            x: { grid: { display: false } },
            y: {
              beginAtZero: true,
              grid: { color: "rgba(68,84,106,0.08)" },
              ticks: {
                callback: (v) =>
                  Number(v).toLocaleString("pt-BR", {
                    style: "currency",
                    currency: "BRL",
                    notation: "compact",
                    maximumFractionDigits: 1,
                  }),
              },
            },
          },
          onClick: (_evt, elements) => {
            if (!elements.length) return;
            const key = receitaKeys[elements[0].index];
            if (!key) return;
            const [y, m] = key.split("-").map(Number);
            applyYearMonthFilter(y, m);
          },
        },
      });

      const receitaYearMonth = sumBy(attAno, (r) => `${r.ano}-${r.mes}`, (r) => r.valor || 0);
      createOrUpdate("receitaAnual", "chartReceitaAnual", {
        type: "line",
        data: {
          labels: MESES,
          datasets: anosPresentes.map((ano, idx) => {
            const color = yearLineColor(ano, idx);
            return {
              label: String(ano),
              data: Array.from({ length: 12 }, (_, i) => {
                const v = receitaYearMonth.get(`${ano}-${i + 1}`);
                return v === undefined ? null : v;
              }),
              borderColor: color,
              backgroundColor: "transparent",
              tension: 0.3,
              spanGaps: false,
              pointRadius: 3,
              borderWidth: 2.5,
              pointBackgroundColor: color,
            };
          }),
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: "top",
              align: "end",
              onClick: (_e, legendItem) => {
                applyChartFilter("anos", Number(legendItem.text));
              },
            },
            tooltip: {
              callbacks: {
                label: (ctx) =>
                  ctx.parsed.y == null
                    ? `${ctx.dataset.label}: sem dados`
                    : `${ctx.dataset.label}: ${fmtMoney(ctx.parsed.y)}`,
              },
            },
          },
          scales: {
            x: { grid: { display: false } },
            y: {
              beginAtZero: true,
              grid: { color: "rgba(68,84,106,0.08)" },
              ticks: {
                callback: (v) =>
                  Number(v).toLocaleString("pt-BR", {
                    style: "currency",
                    currency: "BRL",
                    notation: "compact",
                    maximumFractionDigits: 1,
                  }),
              },
            },
          },
          onClick: (_evt, elements) => {
            if (!elements.length) return;
            const hit = elements[0];
            applyYearMonthFilter(anosPresentes[hit.datasetIndex], hit.index + 1);
          },
        },
      });

      const receitaTipo = sumBy(attTipo, (r) => r.tipo, (r) => r.valor || 0);
      const topRecTipo = topN(receitaTipo, 8);
      const sumTopRec = topRecTipo.reduce((s, [, v]) => s + v, 0);
      const totalRecTipo = [...receitaTipo.values()].reduce((a, b) => a + b, 0);
      if (totalRecTipo > sumTopRec) topRecTipo.push(["Outros", totalRecTipo - sumTopRec]);
      const recTipoLabels = topRecTipo.map(([k]) => k);
      createOrUpdate("receitaTipo", "chartReceitaTipo", {
        type: "doughnut",
        data: {
          labels: recTipoLabels,
          datasets: [
            {
              data: topRecTipo.map(([, v]) => v),
              backgroundColor: seriesColors(recTipoLabels, state.filters.tipos),
              borderWidth: 0,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: "bottom", labels: { font: { size: 10 } } },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.label}: ${fmtMoney(ctx.parsed)}`,
              },
            },
          },
          cutout: "58%",
          onClick: (_evt, elements) => {
            if (!elements.length) return;
            applyChartFilter("tipos", recTipoLabels[elements[0].index]);
          },
        },
      });

      const receitaProf = topN(
        sumBy(attProf, (r) => r.profissional, (r) => r.valor || 0),
        10
      ).reverse();
      const recProfKeys = receitaProf.map(([k]) => k);
      createOrUpdate("receitaProf", "chartReceitaProf", {
        type: "bar",
        data: {
          labels: recProfKeys.map(shortName),
          datasets: [
            {
              data: receitaProf.map(([, v]) => v),
              backgroundColor: solidColors(recProfKeys, state.filters.profissionais, PALETTE.tealDeep),
              borderRadius: 6,
              maxBarThickness: 22,
            },
          ],
        },
        options: {
          indexAxis: "y",
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: { label: (ctx) => fmtMoney(ctx.parsed.x) },
            },
          },
          scales: {
            x: {
              beginAtZero: true,
              grid: { color: "rgba(68,84,106,0.08)" },
              ticks: {
                callback: (v) =>
                  Number(v).toLocaleString("pt-BR", {
                    notation: "compact",
                    maximumFractionDigits: 1,
                  }),
              },
            },
            y: { grid: { display: false }, ticks: { font: { size: 10 } } },
          },
          onClick: (_evt, elements) => {
            if (!elements.length) return;
            applyChartFilter("profissionais", recProfKeys[elements[0].index]);
          },
        },
      });
    } else {
      ["receitaTempo", "receitaAnual", "receitaTipo", "receitaProf"].forEach((key) => {
        if (state.charts[key]) {
          state.charts[key].destroy();
          delete state.charts[key];
        }
      });
    }

    const profTop = topN(countBy(attProf, (r) => r.profissional), 10).reverse();
    const profKeys = profTop.map(([k]) => k);
    createOrUpdate("profissionais", "chartProfissionais", {
      type: "bar",
      data: {
        labels: profKeys.map(shortName),
        datasets: [
          {
            label: "Atendimentos",
            data: profTop.map(([, v]) => v),
            backgroundColor: solidColors(profKeys, state.filters.profissionais, PALETTE.soft),
            borderRadius: 6,
            maxBarThickness: 22,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { beginAtZero: true, grid: { color: "rgba(68,84,106,0.08)" } },
          y: { grid: { display: false }, ticks: { font: { size: 10 } } },
        },
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          applyChartFilter("profissionais", profKeys[elements[0].index]);
        },
      },
    });

    renderFunnel(conv);

    const perm = bucketPermanencia(pac.permanencias);
    createOrUpdate("permanencia", "chartPermanencia", {
      type: "bar",
      data: {
        labels: perm.labels.map((l) => `${l} d`),
        datasets: [
          {
            data: perm.counts,
            backgroundColor: PALETTE.tealDeep,
            borderRadius: 8,
            maxBarThickness: 42,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, grid: { color: "rgba(68,84,106,0.08)" } },
        },
      },
    });

    const sess = bucketSessoes(pac.sessoes);
    createOrUpdate("sessoes", "chartSessoes", {
      type: "bar",
      data: {
        labels: sess.labels.map((l) => `${l} atend.`),
        datasets: [
          {
            data: sess.counts,
            backgroundColor: PALETTE.muted,
            borderRadius: 8,
            maxBarThickness: 48,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false } },
          y: {
            beginAtZero: true,
            title: { display: true, text: "Pacientes" },
            grid: { color: "rgba(68,84,106,0.08)" },
          },
        },
      },
    });
  }

  function refresh() {
    const rows = getFiltered();
    const extras = renderKpis(rows);
    renderCharts(rows, extras);

    if (state.meta?.periodo) {
      const ini = state.meta.periodo.inicio.split("-").reverse().join("/");
      const fim = state.meta.periodo.fim.split("-").reverse().join("/");
      el("periodoLabel").textContent =
        `Base consolidada: ${ini} → ${fim} · ${fmtInt(state.meta.total_registros)} registros únicos após deduplicação`;
    }
  }

  function renderChipGroup(containerId, values, selectedSet, labelFn = (v) => String(v)) {
    const root = el(containerId);
    root.innerHTML = "";
    values.forEach((value) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `chip${selectedSet.has(value) ? " is-active" : ""}`;
      btn.textContent = labelFn(value);
      btn.addEventListener("click", () => {
        if (selectedSet.has(value)) selectedSet.delete(value);
        else selectedSet.add(value);
        btn.classList.toggle("is-active", selectedSet.has(value));
        refresh();
      });
      root.appendChild(btn);
    });
  }

  function syncMultiSelect(selectId, selectedSet) {
    const sel = el(selectId);
    [...sel.options].forEach((opt) => {
      opt.selected = selectedSet.has(opt.value);
    });
  }

  function fillMultiSelect(selectId, values, labelFn = (v) => v) {
    const sel = el(selectId);
    sel.innerHTML = "";
    values.forEach((value) => {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = labelFn(value);
      sel.appendChild(opt);
    });
  }

  function renderAllFilterControls() {
    const equipes = uniqueSorted(state.records.map((r) => r.equipe));
    const anos = uniqueSorted(state.records.map((r) => r.ano));
    const situacoes = uniqueSorted(state.records.map((r) => r.situacao));
    const tipos = uniqueSorted(state.records.map((r) => r.tipo));
    const profissionais = uniqueSorted(state.records.map((r) => r.profissional));

    renderChipGroup("filterEquipe", equipes, state.filters.equipes);
    renderChipGroup("filterAno", anos, state.filters.anos);
    renderChipGroup("filterMes", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], state.filters.meses, (m) => MESES[m - 1]);
    renderChipGroup("filterSituacao", situacoes, state.filters.situacoes);

    fillMultiSelect("filterTipo", tipos);
    fillMultiSelect("filterProfissional", profissionais, formatName);
    syncMultiSelect("filterTipo", state.filters.tipos);
    syncMultiSelect("filterProfissional", state.filters.profissionais);
  }

  function bindStaticEvents() {
    if (state.bound) return;
    state.bound = true;

    el("filterTipo").addEventListener("change", () => {
      state.filters.tipos.clear();
      [...el("filterTipo").selectedOptions].forEach((o) => state.filters.tipos.add(o.value));
      refresh();
    });

    el("filterProfissional").addEventListener("change", () => {
      state.filters.profissionais.clear();
      [...el("filterProfissional").selectedOptions].forEach((o) =>
        state.filters.profissionais.add(o.value)
      );
      refresh();
    });

    el("btnResetFiltros").addEventListener("click", () => {
      state.filters.equipes.clear();
      state.filters.anos.clear();
      state.filters.meses.clear();
      state.filters.tipos.clear();
      state.filters.profissionais.clear();
      state.filters.situacoes.clear();
      state.filters.situacoes.add("Atendido");
      renderAllFilterControls();
      refresh();
    });

    el("toggleFinanceiro").addEventListener("change", (e) => {
      document.body.classList.toggle("show-finance", e.target.checked);
      // Recria gráficos financeiros após o layout ficar visível
      requestAnimationFrame(() => refresh());
    });
  }

  async function init() {
    try {
      const res = await fetch("data/atendimentos.json");
      if (!res.ok) throw new Error(`Falha ao carregar dados (${res.status})`);
      const payload = await res.json();
      state.records = payload.registros || [];
      state.meta = payload.meta || null;

      chartDefaults();
      renderAllFilterControls();
      bindStaticEvents();
      refresh();

      el("footerMeta").textContent =
        `Dados gerados em ${state.meta?.gerado_em || "—"} · Overlap out–dez deduplicado (planilha mais recente prevalece) · Conversão = avaliação seguida de tratamento`;
    } catch (err) {
      console.error(err);
      el("footerMeta").textContent =
        "Não foi possível carregar data/atendimentos.json. Use um servidor local (não abra via file://).";
      alert(
        "Erro ao carregar os dados.\n\nAbra com servidor local:\npython -m http.server 8080\n\nDepois acesse http://localhost:8080"
      );
    } finally {
      el("loading").classList.add("is-hidden");
    }
  }

  init();
})();
