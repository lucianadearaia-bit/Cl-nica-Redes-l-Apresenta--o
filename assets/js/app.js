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

  const PERM_BUCKETS = [
    { id: "0–7", test: (d) => d <= 7 },
    { id: "8–30", test: (d) => d >= 8 && d <= 30 },
    { id: "31–90", test: (d) => d >= 31 && d <= 90 },
    { id: "91–180", test: (d) => d >= 91 && d <= 180 },
    { id: "181–365", test: (d) => d >= 181 && d <= 365 },
    { id: "365+", test: (d) => d > 365 },
  ];

  const SESS_BUCKETS = [
    { id: "1", test: (n) => n <= 1 },
    { id: "2–3", test: (n) => n >= 2 && n <= 3 },
    { id: "4–6", test: (n) => n >= 4 && n <= 6 },
    { id: "7–12", test: (n) => n >= 7 && n <= 12 },
    { id: "13–24", test: (n) => n >= 13 && n <= 24 },
    { id: "25+", test: (n) => n >= 25 },
  ];

  const PAGE_SIZE = 15;
  const AUTH_SESSION_KEY = "clinica-redes-finance-auth";

  /** Senhas de acesso ao financeiro (front-end). Troque aqui se quiser alterar. */
  const FINANCE_ACCESS = [
    { password: "034Deara", role: "ADM", equipe: null, label: "ADM · todas as equipes" },
    { password: "69518Rezende", role: "Gustavo", equipe: "Gustavo", label: "Equipe Gustavo" },
    { password: "10617Redes", role: "Raul", equipe: "Raul", label: "Equipe Raul" },
  ];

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
      permanenciaBuckets: new Set(),
      sessoesBuckets: new Set(),
    },
    charts: {},
    bound: false,
    auth: null,
    patients: {
      list: [],
      sort: "permanencia",
      search: "",
      page: 0,
    },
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
    return document.body.classList.contains("show-finance") && !!state.auth;
  }

  function resolveAccess(password) {
    const key = String(password || "").trim().toLowerCase();
    if (!key) return null;
    return FINANCE_ACCESS.find((entry) => entry.password.toLowerCase() === key) || null;
  }

  function applyAuthScope() {
    if (state.auth?.equipe) {
      state.filters.equipes.clear();
      state.filters.equipes.add(state.auth.equipe);
    }
  }

  function updateAuthUi() {
    const badge = el("authBadge");
    const equipeSlicer = el("filterEquipe")?.closest(".slicer");
    if (!badge) return;

    if (state.auth) {
      badge.hidden = false;
      badge.textContent = state.auth.label;
      if (equipeSlicer) equipeSlicer.classList.toggle("is-locked", !!state.auth.equipe);
    } else {
      badge.hidden = true;
      badge.textContent = "";
      if (equipeSlicer) equipeSlicer.classList.remove("is-locked");
    }
  }

  function setFinanceVisible(on) {
    const toggle = el("toggleFinanceiro");
    document.body.classList.toggle("show-finance", on);
    if (toggle) toggle.checked = on;
  }

  function clearAuth({ keepToggle = false } = {}) {
    state.auth = null;
    try {
      sessionStorage.removeItem(AUTH_SESSION_KEY);
    } catch (_) {
      /* ignore */
    }
    if (!keepToggle) setFinanceVisible(false);
    updateAuthUi();
  }

  function activateAuth(access) {
    state.auth = {
      role: access.role,
      equipe: access.equipe,
      label: access.label,
    };
    try {
      sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(state.auth));
    } catch (_) {
      /* ignore */
    }
    applyAuthScope();
    setFinanceVisible(true);
    updateAuthUi();
    renderAllFilterControls();
    refresh();
  }

  function restoreAuthSession() {
    try {
      const raw = sessionStorage.getItem(AUTH_SESSION_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      const match = FINANCE_ACCESS.find((entry) => entry.role === saved?.role);
      if (!match) return;
      state.auth = {
        role: match.role,
        equipe: match.equipe,
        label: match.label,
      };
      applyAuthScope();
      setFinanceVisible(true);
      updateAuthUi();
    } catch (_) {
      clearAuth();
    }
  }

  function openAuthModal() {
    const modal = el("authModal");
    const input = el("authPassword");
    const error = el("authError");
    if (!modal) return;
    if (error) error.hidden = true;
    if (input) input.value = "";
    modal.hidden = false;
    requestAnimationFrame(() => input?.focus());
  }

  function closeAuthModal() {
    const modal = el("authModal");
    if (modal) modal.hidden = true;
  }

  function submitAuthModal() {
    const input = el("authPassword");
    const error = el("authError");
    const access = resolveAccess(input?.value);
    if (!access) {
      if (error) error.hidden = false;
      input?.focus();
      input?.select();
      return;
    }
    closeAuthModal();
    activateAuth(access);
  }

  function patientKey(equipe, paciente) {
    return `${equipe}||${paciente}`;
  }

  function permanenciaBucketId(days) {
    return PERM_BUCKETS.find((b) => b.test(days))?.id || "365+";
  }

  function sessoesBucketId(n) {
    return SESS_BUCKETS.find((b) => b.test(n))?.id || "25+";
  }

  function matchesBaseFilters(r, { ignoreSituacao = false, ignore = [] } = {}) {
    const ign = new Set(ignore);
    const { equipes, anos, meses, situacoes, tipos, profissionais } = state.filters;
    if (state.auth?.equipe && r.equipe !== state.auth.equipe) return false;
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

  function allowedPatientsByBuckets(ignore = []) {
    const { permanenciaBuckets, sessoesBuckets } = state.filters;
    const ign = new Set(ignore);
    const needPerm = permanenciaBuckets.size > 0 && !ign.has("permanenciaBuckets");
    const needSess = sessoesBuckets.size > 0 && !ign.has("sessoesBuckets");
    if (!needPerm && !needSess) return null;

    const baseRows = state.records.filter((r) =>
      matchesBaseFilters(r, {
        ignore: [...ignore, "permanenciaBuckets", "sessoesBuckets"],
      })
    );
    const lista = computePacienteMetrics(baseRows).lista;
    const allowed = new Set();
    for (const p of lista) {
      if (needPerm && !permanenciaBuckets.has(permanenciaBucketId(p.permanencia))) continue;
      if (needSess && !sessoesBuckets.has(sessoesBucketId(p.atendimentos))) continue;
      allowed.add(patientKey(p.equipe, p.paciente));
    }
    return allowed;
  }

  function getFiltered(ignore = []) {
    const rows = state.records.filter((r) => matchesBaseFilters(r, { ignore }));
    const allowed = allowedPatientsByBuckets(ignore);
    if (!allowed) return rows;
    return rows.filter((r) => allowed.has(patientKey(r.equipe, r.paciente)));
  }

  function getFilteredForFaltas() {
    const rows = state.records.filter((r) => matchesBaseFilters(r, { ignoreSituacao: true }));
    const allowed = allowedPatientsByBuckets();
    if (!allowed) return rows;
    return rows.filter((r) => allowed.has(patientKey(r.equipe, r.paciente)));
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

  function chartPointer() {
    return {
      onHover: (evt, elements) => {
        const target = evt?.native?.target;
        if (target) target.style.cursor = elements.length ? "pointer" : "default";
      },
    };
  }

  function lineInteraction() {
    return {
      interaction: { mode: "nearest", intersect: false, axis: "xy" },
      ...chartPointer(),
    };
  }

  function barInteraction() {
    return {
      interaction: { mode: "nearest", intersect: true },
      ...chartPointer(),
    };
  }

  function doughnutLegendFilter(labels, dim) {
    return {
      position: "bottom",
      labels: { font: { size: 10 } },
      onClick: (_e, legendItem) => {
        applyChartFilter(dim, labels[legendItem.index]);
      },
    };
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
        bucket = {
          paciente: r.paciente,
          equipe: r.equipe,
          count: 0,
          min: r.data,
          max: r.data,
        };
        byPatient.set(key, bucket);
      }
      bucket.count += 1;
      if (r.data < bucket.min) bucket.min = r.data;
      if (r.data > bucket.max) bucket.max = r.data;
    }

    const lista = [];
    const permanencias = [];
    const sessoes = [];
    for (const b of byPatient.values()) {
      const permanencia = Math.max(daysBetween(b.min, b.max), 0);
      sessoes.push(b.count);
      permanencias.push(permanencia);
      lista.push({
        paciente: b.paciente,
        equipe: b.equipe,
        atendimentos: b.count,
        permanencia,
        inicio: b.min,
        fim: b.max,
      });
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
      lista,
    };
  }

  function bucketPermanencia(daysList) {
    const labels = PERM_BUCKETS.map((b) => b.id);
    const counts = PERM_BUCKETS.map(() => 0);
    for (const d of daysList) {
      const idx = PERM_BUCKETS.findIndex((b) => b.test(d));
      if (idx >= 0) counts[idx] += 1;
    }
    return { labels, counts };
  }

  function bucketSessoes(list) {
    const labels = SESS_BUCKETS.map((b) => b.id);
    const counts = SESS_BUCKETS.map(() => 0);
    for (const n of list) {
      const idx = SESS_BUCKETS.findIndex((b) => b.test(n));
      if (idx >= 0) counts[idx] += 1;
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
    const attAno = attendedOf(getFiltered(["anos", "meses"]));
    const attMesAno = attendedOf(getFiltered(["anos", "meses"]));
    const attPerm = attendedOf(getFiltered(["permanenciaBuckets"]));
    const attSess = attendedOf(getFiltered(["sessoesBuckets"]));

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
            pointRadius: 5,
            pointHoverRadius: 8,
            pointHitRadius: 12,
            pointBackgroundColor: monthPointColors,
            pointBorderColor: monthPointColors,
            segment: {
              borderColor: (ctx) => monthPointColors[ctx.p1DataIndex] || PALETTE.teal,
            },
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...lineInteraction(),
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
        ...barInteraction(),
        plugins: {
          legend: doughnutLegendFilter(tipoLabels, "tipos"),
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
          const pointColors = Array.from({ length: 12 }, (_, i) => {
            const mes = i + 1;
            const yearOk = !state.filters.anos.size || state.filters.anos.has(ano);
            const monthOk = !state.filters.meses.size || state.filters.meses.has(mes);
            const active = state.filters.anos.size > 0 || state.filters.meses.size > 0;
            if (!active) return color;
            return yearOk && monthOk ? color : PALETTE.gray;
          });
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
            pointRadius: 5,
            pointHoverRadius: 8,
            pointHitRadius: 14,
            borderWidth: 2.5,
            pointBackgroundColor: pointColors,
            pointBorderColor: pointColors,
          };
        }),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...lineInteraction(),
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
          ...barInteraction(),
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
            const pointColors = Array.from({ length: 12 }, (_, i) => {
              const mes = i + 1;
              const yearOk = !state.filters.anos.size || state.filters.anos.has(ano);
              const monthOk = !state.filters.meses.size || state.filters.meses.has(mes);
              const active = state.filters.anos.size > 0 || state.filters.meses.size > 0;
              if (!active) return color;
              return yearOk && monthOk ? color : PALETTE.gray;
            });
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
              pointRadius: 5,
              pointHoverRadius: 8,
              pointHitRadius: 14,
              borderWidth: 2.5,
              pointBackgroundColor: pointColors,
              pointBorderColor: pointColors,
            };
          }),
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          ...lineInteraction(),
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
          ...barInteraction(),
          plugins: {
            legend: doughnutLegendFilter(recTipoLabels, "tipos"),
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
          ...barInteraction(),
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
        ...barInteraction(),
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

    // Permanência / sessões: dados com highlight (ignora o próprio bucket)
    const permStats = computePacienteMetrics(attPerm);
    const sessStats = computePacienteMetrics(attSess);
    const perm = bucketPermanencia(permStats.permanencias);
    const sess = bucketSessoes(sessStats.sessoes);

    createOrUpdate("permanencia", "chartPermanencia", {
      type: "bar",
      data: {
        labels: perm.labels.map((l) => `${l} d`),
        datasets: [
          {
            data: perm.counts,
            backgroundColor: solidColors(
              perm.labels,
              state.filters.permanenciaBuckets,
              PALETTE.tealDeep
            ),
            borderRadius: 8,
            maxBarThickness: 42,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...barInteraction(),
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, grid: { color: "rgba(68,84,106,0.08)" } },
        },
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          applyChartFilter("permanenciaBuckets", perm.labels[elements[0].index]);
        },
      },
    });

    createOrUpdate("sessoes", "chartSessoes", {
      type: "bar",
      data: {
        labels: sess.labels.map((l) => `${l} atend.`),
        datasets: [
          {
            data: sess.counts,
            backgroundColor: solidColors(
              sess.labels,
              state.filters.sessoesBuckets,
              PALETTE.muted
            ),
            borderRadius: 8,
            maxBarThickness: 48,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...barInteraction(),
        plugins: { legend: { display: false } },
        scales: {
          x: { grid: { display: false } },
          y: {
            beginAtZero: true,
            title: { display: true, text: "Pacientes" },
            grid: { color: "rgba(68,84,106,0.08)" },
          },
        },
        onClick: (_evt, elements) => {
          if (!elements.length) return;
          applyChartFilter("sessoesBuckets", sess.labels[elements[0].index]);
        },
      },
    });
  }

  function formatPeriod(iso) {
    const [y, m, d] = iso.split("-");
    return `${d}/${m}/${y}`;
  }

  function normalizeSearch(text) {
    return String(text || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function filteredPatients(list, query) {
    const q = normalizeSearch(query);
    if (!q) return list;
    return list.filter((p) => normalizeSearch(p.paciente).includes(q));
  }

  function sortedPatients(list, sortKey) {
    const copy = [...list];
    if (sortKey === "atendimentos") {
      copy.sort(
        (a, b) =>
          b.atendimentos - a.atendimentos ||
          b.permanencia - a.permanencia ||
          a.paciente.localeCompare(b.paciente, "pt-BR")
      );
    } else if (sortKey === "nome") {
      copy.sort((a, b) => a.paciente.localeCompare(b.paciente, "pt-BR"));
    } else {
      copy.sort(
        (a, b) =>
          b.permanencia - a.permanencia ||
          b.atendimentos - a.atendimentos ||
          a.paciente.localeCompare(b.paciente, "pt-BR")
      );
    }
    return copy;
  }

  function renderPatientTable() {
    const filtered = filteredPatients(state.patients.list, state.patients.search);
    const sorted = sortedPatients(filtered, state.patients.sort);
    const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
    if (state.patients.page >= totalPages) state.patients.page = totalPages - 1;
    if (state.patients.page < 0) state.patients.page = 0;

    const start = state.patients.page * PAGE_SIZE;
    const pageRows = sorted.slice(start, start + PAGE_SIZE);
    const tbody = el("patientTableBody");

    if (!pageRows.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="patient-table__empty">Nenhum paciente no filtro atual.</td></tr>';
    } else {
      tbody.innerHTML = pageRows
        .map(
          (p, i) => `
        <tr>
          <td>${start + i + 1}</td>
          <td>${formatName(p.paciente)}</td>
          <td>${p.equipe}</td>
          <td>${fmtInt(p.atendimentos)}</td>
          <td>${fmtInt(p.permanencia)} dias</td>
          <td>${formatPeriod(p.inicio)} – ${formatPeriod(p.fim)}</td>
        </tr>`
        )
        .join("");
    }

    el("patientPageLabel").textContent = sorted.length
      ? `Página ${state.patients.page + 1} de ${totalPages} · ${fmtInt(sorted.length)} pacientes`
      : "Sem pacientes";
    el("patientPrev").disabled = state.patients.page <= 0;
    el("patientNext").disabled = state.patients.page >= totalPages - 1 || !sorted.length;
  }

  function refresh() {
    const rows = getFiltered();
    const extras = renderKpis(rows);
    renderCharts(rows, extras);

    state.patients.list = extras.pac.lista || [];
    state.patients.page = 0;
    renderPatientTable();

    if (state.meta?.periodo) {
      const ini = state.meta.periodo.inicio.split("-").reverse().join("/");
      const fim = state.meta.periodo.fim.split("-").reverse().join("/");
      el("periodoLabel").textContent = `Período da base: ${ini} → ${fim}`;
    }
  }

  function renderChipGroup(containerId, values, selectedSet, labelFn = (v) => String(v), { locked = false } = {}) {
    const root = el(containerId);
    root.innerHTML = "";
    values.forEach((value) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `chip${selectedSet.has(value) ? " is-active" : ""}`;
      btn.textContent = labelFn(value);
      btn.disabled = locked;
      if (!locked) {
        btn.addEventListener("click", () => {
          if (selectedSet.has(value)) selectedSet.delete(value);
          else selectedSet.add(value);
          btn.classList.toggle("is-active", selectedSet.has(value));
          refresh();
        });
      }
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
    applyAuthScope();
    const scoped = state.auth?.equipe
      ? state.records.filter((r) => r.equipe === state.auth.equipe)
      : state.records;
    const equipes = uniqueSorted(
      (state.auth?.equipe ? scoped : state.records).map((r) => r.equipe)
    );
    const anos = uniqueSorted(scoped.map((r) => r.ano));
    const situacoes = uniqueSorted(scoped.map((r) => r.situacao));
    const tipos = uniqueSorted(scoped.map((r) => r.tipo));
    const profissionais = uniqueSorted(scoped.map((r) => r.profissional));

    renderChipGroup("filterEquipe", equipes, state.filters.equipes, (v) => String(v), {
      locked: !!state.auth?.equipe,
    });
    renderChipGroup("filterAno", anos, state.filters.anos);
    renderChipGroup("filterMes", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], state.filters.meses, (m) => MESES[m - 1]);
    renderChipGroup("filterSituacao", situacoes, state.filters.situacoes);

    fillMultiSelect("filterTipo", tipos);
    fillMultiSelect("filterProfissional", profissionais, formatName);
    syncMultiSelect("filterTipo", state.filters.tipos);
    syncMultiSelect("filterProfissional", state.filters.profissionais);
    updateAuthUi();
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
      state.filters.permanenciaBuckets.clear();
      state.filters.sessoesBuckets.clear();
      state.filters.situacoes.clear();
      state.filters.situacoes.add("Atendido");
      applyAuthScope();
      renderAllFilterControls();
      refresh();
    });

    el("toggleFinanceiro").addEventListener("change", (e) => {
      if (e.target.checked) {
        if (state.auth) {
          applyAuthScope();
          setFinanceVisible(true);
          renderAllFilterControls();
          requestAnimationFrame(() => refresh());
          return;
        }
        e.target.checked = false;
        openAuthModal();
        return;
      }
      clearAuth();
      renderAllFilterControls();
      requestAnimationFrame(() => refresh());
    });

    el("authSubmit")?.addEventListener("click", submitAuthModal);
    el("authPassword")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitAuthModal();
      }
    });
    document.querySelectorAll("[data-auth-dismiss]").forEach((node) => {
      node.addEventListener("click", () => {
        closeAuthModal();
        setFinanceVisible(false);
      });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && el("authModal") && !el("authModal").hidden) {
        closeAuthModal();
        setFinanceVisible(false);
      }
    });

    el("patientSort").addEventListener("change", (e) => {
      state.patients.sort = e.target.value;
      state.patients.page = 0;
      renderPatientTable();
    });

    el("patientSearch").addEventListener("input", (e) => {
      state.patients.search = e.target.value;
      state.patients.page = 0;
      renderPatientTable();
    });

    el("patientPrev").addEventListener("click", () => {
      state.patients.page -= 1;
      renderPatientTable();
    });

    el("patientNext").addEventListener("click", () => {
      state.patients.page += 1;
      renderPatientTable();
    });
  }

  async function init() {
    try {
      if (typeof Chart === "undefined") {
        throw new Error("Chart.js não carregou (assets/js/vendor/chart.umd.min.js)");
      }
      const res = await fetch(`data/atendimentos.json?v=${Date.now()}`);
      if (!res.ok) throw new Error(`Falha ao carregar dados (${res.status})`);
      const payload = await res.json();
      state.records = payload.registros || [];
      state.meta = payload.meta || null;

      chartDefaults();
      restoreAuthSession();
      renderAllFilterControls();
      bindStaticEvents();
      refresh();

      el("footerMeta").textContent =
        "Clínica Redes · Painel de produção · Use os filtros e o clique nos gráficos para segmentar";
    } catch (err) {
      console.error(err);
      el("footerMeta").textContent =
        "Não foi possível carregar os dados. Use um servidor local (não abra via file://).";
      alert(
        "Erro ao carregar o painel.\n\nAbra com servidor local:\n.\\scripts\\serve.ps1\n\nDepois acesse http://127.0.0.1:8765\n\nDetalhe: " +
          (err?.message || err)
      );
    } finally {
      el("loading").classList.add("is-hidden");
    }
  }

  init();
})();
