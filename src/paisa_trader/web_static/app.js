let state = null;
let selectedSymbol = null;
let activePanel = "overview";
let marketFilter = "";
let watchFilter = "";
let wsConnected = false;
let pollTimer = null;

const fmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const inr = (v) => "₹" + fmt.format(v ?? 0);
const signedInr = (v) => `${Number(v) >= 0 ? "+" : "-"}₹${fmt.format(Math.abs(Number(v) || 0))}`;
const tone = (v) => (Number(v) > 0 ? "pos" : Number(v) < 0 ? "neg" : "muted");

function isWarming() {
  return !!state?.warming_up;
}

function hasLiveData() {
  return state && !state.warming_up && Object.keys(state.symbols || {}).length > 0;
}

function isLive() {
  return state?.mode === "live";
}

function symbols() {
  return Object.keys(state?.symbols || {});
}

function symbolState(symbol) {
  return state?.symbols?.[symbol] || null;
}

function stats() {
  return state?.trade_pnl_stats || {};
}

function capital() {
  return stats().capital || {};
}

function applyState(next) {
  if (!next || typeof next !== "object") return;
  state = next;
  try {
    render();
  } catch (err) {
    console.error("dashboard render failed", err);
    document.getElementById("pageMeta").textContent = "Render error — check browser console";
  }
  if (hasLiveData() && pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function fetchState() {
  try {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (!res.ok) return;
    applyState(await res.json());
  } catch (err) {
    console.warn("state fetch failed", err);
  }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    if (!hasLiveData()) fetchState();
  }, 2000);
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    wsConnected = true;
    setConnection("connected");
    fetchState();
    startPolling();
  };
  ws.onclose = () => {
    wsConnected = false;
    setConnection("reconnecting");
    startPolling();
    setTimeout(connect, 1500);
  };
  ws.onerror = () => {
    wsConnected = false;
    setConnection("error");
    startPolling();
  };
  ws.onmessage = (event) => {
    try {
      applyState(JSON.parse(event.data));
    } catch (err) {
      console.error("websocket payload parse failed", err);
    }
  };
}

function setConnection(status) {
  const labels = {
    connected: "connected",
    reconnecting: "reconnecting",
    error: "error",
  };
  const text = labels[status] || status;
  document.getElementById("sbConnection").textContent = text;
  const badge = document.getElementById("connBadge");
  badge.className = "badge " + (status === "connected" ? "live" : status === "error" ? "down" : "warn");
  document.getElementById("connLabel").textContent = status === "connected" ? "Feed" : text;
}

async function control(action) {
  await fetch(`/api/control/${action}`, { method: "POST" });
}

function setPanel(panel) {
  activePanel = panel;
  document.querySelectorAll(".nav-item[data-nav]").forEach((el) => {
    el.classList.toggle("active", el.dataset.nav === panel);
  });
  document.querySelectorAll(".panel-view").forEach((el) => {
    el.classList.toggle("active", el.id === `panel-${panel}`);
  });
}

function render() {
  if (!state) return;

  const live = isLive();
  document.body.classList.toggle("live-mode", live);

  const syms = symbols();
  if (!selectedSymbol || !state.symbols[selectedSymbol]) {
    selectedSymbol = syms[0] || null;
  }

  renderHeader(live);
  renderIndices();
  renderChartQuote();
  renderSidebar(live, syms);
  renderMetrics();
  renderKeyStatistics();
  renderSimpleCall();
  renderActiveCall();
  renderDayStats();
  renderSignal();
  renderPositions(syms);
  renderIndicators();
  renderTradeCalls();
  renderLogs();
  renderFills();
  renderLedger();
  renderMarketScreener(live);
  drawPriceChart();
  drawEquityChart();
}

function renderHeader(live) {
  const cfg = state.config || {};
  const running = !!state.running;

  document.getElementById("pageTitle").textContent = live
    ? "Live NSE paper trading"
    : "Intraday replay paper trading";

  if (isWarming()) {
    document.getElementById("pageMeta").textContent =
      "Loading models and market snapshot — first load can take up to a minute…";
  } else if (live) {
    const refresh = state.last_quote_refresh
      ? new Date(state.last_quote_refresh).toLocaleString("en-IN")
      : "pending";
    const watch = (cfg.trade_symbols || cfg.symbols || []).join(", ");
    document.getElementById("pageMeta").textContent =
      `Delayed Upstox quotes · execution at LTP only · ${cfg.strategy || "live-ensemble"} · poll ${cfg.poll_seconds}s · ${watch}`;
    document.getElementById("sbMarket").textContent =
      state.market_status === "open" ? "Open" : "Closed";
  } else {
    const sym = symbolState(selectedSymbol);
    const progress = sym ? ((sym.cursor + 1) / Math.max(1, sym.total_bars)) * 100 : 0;
    document.getElementById("pageMeta").textContent =
      `Replay ${new Date(state.generated_at).toLocaleString("en-IN")} · ${cfg.interval} bars · ${cfg.period} · ${progress.toFixed(1)}% · ${cfg.strategy}`;
    document.getElementById("sbMarket").textContent = running ? "Replaying" : "Paused";
  }

  document.getElementById("sbMode").textContent = live ? "Live paper" : "Replay";
  document.getElementById("sbSubtitle").textContent = live ? "NSE paper trading" : "NSE replay";
  document.getElementById("sbUpdated").textContent = new Date(state.generated_at).toLocaleTimeString("en-IN", {
    hour12: false,
  });

  const runningBadge = document.getElementById("runningBadge");
  runningBadge.className = "badge " + (running ? "up" : "warn");
  document.getElementById("runningLabel").textContent = running ? "Running" : "Paused";

  const pauseBtn = document.getElementById("pauseBtn");
  pauseBtn.textContent = running ? "Pause" : "Resume";

  document.getElementById("footerNote").textContent = live
    ? "Paisa · delayed Upstox NSE quotes · paper fills at LTP · no live orders"
    : "Paisa · NSE historical replay · fills at next-bar open · no live orders";
}

function quoteChange(symbol) {
  const row = symbolState(symbol) || {};
  const candles = row.candles || [];
  const ltp = Number(row.live_ltp ?? row.close ?? row.last_close ?? 0);
  const prev = candles.length >= 2 ? Number(candles[candles.length - 2].close) : Number(row.open || ltp);
  const chg = ltp - prev;
  const pct = prev ? (chg / prev) * 100 : 0;
  return { ltp, chg, pct, name: row.stock_name || symbol };
}

function universeQuote(needle) {
  const rows = state?.market_universe || [];
  const key = String(needle).toUpperCase();
  return rows.find((row) => String(row.symbol || "").toUpperCase().includes(key) || String(row.name || "").toUpperCase().includes(key));
}

function fillIndex(prefix, label, ltp, pct) {
  const nameEl = document.getElementById(`${prefix}Name`);
  const ltpEl = document.getElementById(`${prefix}Ltp`);
  const chgEl = document.getElementById(`${prefix}Chg`);
  if (!nameEl) return;
  nameEl.textContent = label;
  ltpEl.textContent = ltp ? fmt.format(ltp) : "--";
  const text = pct || pct === 0 ? `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%` : "--";
  chgEl.textContent = text;
  chgEl.className = "idx-chg " + tone(pct);
}

function renderIndices() {
  const nifty = universeQuote("NIFTY 50") || universeQuote("NIFTY");
  const sensex = universeQuote("SENSEX");
  const fallback = symbols();
  if (nifty) {
    fillIndex("idx1", "NIFTY 50", Number(nifty.ltp), Number(nifty.change_pct));
  } else if (fallback[0]) {
    const q = quoteChange(fallback[0]);
    fillIndex("idx1", fallback[0], q.ltp, q.pct);
  }
  if (sensex) {
    fillIndex("idx2", "SENSEX", Number(sensex.ltp), Number(sensex.change_pct));
  } else if (fallback[1]) {
    const q = quoteChange(fallback[1]);
    fillIndex("idx2", fallback[1], q.ltp, q.pct);
  }
}

function renderChartQuote() {
  const q = selectedSymbol ? quoteChange(selectedSymbol) : { ltp: 0, pct: 0, name: "--" };
  const symEl = document.getElementById("chartSymbol");
  if (!symEl) return;
  symEl.textContent = selectedSymbol || "--";
  document.getElementById("chartName").textContent = q.name || "--";
  document.getElementById("chartLtp").textContent = q.ltp ? fmt.format(q.ltp) : "--";
  const chg = document.getElementById("chartChg");
  chg.textContent = q.ltp ? `${q.pct >= 0 ? "+" : ""}${q.pct.toFixed(2)}%` : "--";
  chg.className = tone(q.pct);
}

function renderSidebar(live, syms) {
  const watchlist = document.getElementById("watchlistNav");
  const query = watchFilter.trim().toLowerCase();
  const filtered = query
    ? syms.filter((s) => {
        const row = symbolState(s);
        return `${s} ${row?.stock_name || ""}`.toLowerCase().includes(query);
      })
    : syms;
  const count = document.getElementById("watchCount");
  if (count) count.textContent = `(${filtered.length})`;
  watchlist.innerHTML = filtered
    .map((s) => {
      const q = quoteChange(s);
      const active = s === selectedSymbol ? " active" : "";
      const chgClass = tone(q.pct);
      return `<button type="button" class="mw-row${active}" data-symbol="${escapeHtml(s)}">
        <span class="sym">${escapeHtml(s)}</span>
        <span class="chg ${chgClass}">${q.pct >= 0 ? "+" : ""}${q.pct.toFixed(2)}%</span>
        <span class="ltp ${chgClass}">${fmt.format(q.ltp)}</span>
        <span class="mw-bs">
          <span class="mw-mini buy" data-symbol="${escapeHtml(s)}" data-side="BUY">B</span>
          <span class="mw-mini sell" data-symbol="${escapeHtml(s)}" data-side="SELL">S</span>
        </span>
      </button>`;
    })
    .join("") || `<div class="empty">No instruments</div>`;
}

function renderMetrics() {
  const portfolio = state.portfolio || {};
  const cap = capital();
  const initial = portfolio.initial_cash || 0;
  const equity = portfolio.equity || 0;
  const fills = portfolio.fills || [];
  const costs = fills.reduce((sum, f) => sum + Number(f.costs || 0), 0);
  const returnPct = portfolio.return_pct ?? 0;
  const realized = cap.realized_pnl_inr ?? stats().portfolio?.realized_pnl_inr ?? 0;
  const unrealized = cap.unrealized_pnl_inr ?? stats().portfolio?.unrealized_pnl_inr ?? 0;

  document.getElementById("mEquity").textContent = inr(equity);
  document.getElementById("mEquityDelta").textContent = `${signedInr(equity - initial)} since start`;
  document.getElementById("mCash").textContent = inr(portfolio.cash);
  const retEl = document.getElementById("mReturn");
  retEl.textContent = `${returnPct >= 0 ? "+" : ""}${Number(returnPct).toFixed(2)}%`;
  retEl.className = "value mono " + tone(returnPct);

  const realEl = document.getElementById("mRealized");
  realEl.textContent = signedInr(realized);
  realEl.className = "value mono " + tone(realized);

  const unrealEl = document.getElementById("mUnrealized");
  unrealEl.textContent = signedInr(unrealized);
  unrealEl.className = "value mono " + tone(unrealized);

  document.getElementById("mTrades").textContent = String(stats().overall?.closed_trades ?? fills.length);
  document.getElementById("mTradesDelta").textContent = `Costs ${inr(costs)}`;
}

function maxDrawdownPct(points) {
  let peak = 0;
  let maxDd = 0;
  for (const point of points || []) {
    const equity = Number(point.equity || 0);
    if (equity > peak) peak = equity;
    if (peak > 0) maxDd = Math.min(maxDd, (equity - peak) / peak);
  }
  return maxDd * 100;
}

function renderKeyStatistics() {
  const body = document.getElementById("kpiBody");
  if (!body) return;
  const overall = stats().overall || {};
  const portfolio = state.portfolio || {};
  const cap = capital();
  const curve = portfolio.equity_curve || [];
  const drawdown = maxDrawdownPct(curve);
  const winRate = Number(overall.win_rate || 0) * 100;
  const lossRate = overall.closed_trades
    ? ((overall.losing_trades || 0) / overall.closed_trades) * 100
    : 0;
  const profitFactor = overall.profit_factor;
  const rows = [
    ["Net Profit", signedInr(cap.realized_pnl_inr ?? stats().portfolio?.realized_pnl_inr ?? 0)],
    ["Unrealized", signedInr(cap.unrealized_pnl_inr ?? stats().portfolio?.unrealized_pnl_inr ?? 0)],
    ["Drawdown", `${drawdown.toFixed(2)}%`],
    ["Win Rate", `${winRate.toFixed(1)}%`],
    ["Loss Rate", `${lossRate.toFixed(1)}%`],
    ["Avg Win", signedInr(overall.avg_win_inr || 0)],
    ["Avg Loss", signedInr(overall.avg_loss_inr || 0)],
    ["Profit Factor", profitFactor == null ? "--" : Number(profitFactor).toFixed(2)],
    ["Expectancy", signedInr(overall.expectancy_inr || 0)],
    ["Costs (STT+GST+stamp)", inr(overall.total_costs_inr || 0)],
    ["Closed Trades", String(overall.closed_trades || 0)],
    ["Fills", String(overall.total_fills || 0)],
  ];
  body.innerHTML = rows
    .map(([label, value]) => `<tr><td>${label}</td><td class="mono">${value}</td></tr>`)
    .join("");
}

function pickActiveCall() {
  const preferred = selectedSymbol || symbols()[0];
  const candidates = preferred ? [preferred, ...symbols().filter((s) => s !== preferred)] : symbols();

  for (const symbol of candidates) {
    const row = symbolState(symbol);
    const openCall = state.open_trade_calls?.[symbol] || row?.open_trade_call;
    if (openCall && (openCall.status === "OPEN" || openCall.quantity > 0)) {
      return { symbol, call: openCall, source: "open" };
    }
  }

  for (const symbol of candidates) {
    const signalCall = symbolState(symbol)?.signal_trade_call;
    if (signalCall && signalCall.status === "SIGNAL") {
      return { symbol, call: signalCall, source: "signal" };
    }
  }

  const recentCalls = (state.trade_calls || []).slice().reverse();
  for (const symbol of candidates) {
    const match = recentCalls.find(
      (call) => call.symbol === symbol && (call.status === "SIGNAL" || call.status === "OPEN")
    );
    if (match) {
      return { symbol, call: match, source: "history" };
    }
  }

  for (const symbol of candidates) {
    const row = symbolState(symbol);
    if (row?.position > 0) {
      const openPos = stats().open_positions?.[symbol];
      return {
        symbol,
        call: {
          symbol,
          stock_name: symbol,
          segment: "NSE_EQ",
          call: "BUY",
          status: "OPEN",
          entry_inr: openPos?.avg_entry_inr ?? row.close ?? row.live_ltp ?? 0,
          stop_loss_inr: 0,
          target_inr: 0,
          quantity: row.position,
        },
        source: "position",
      };
    }
  }
  return null;
}

function extrapolateTargets(entry, stop, target, callSide = "BUY") {
  const side = String(callSide || "BUY").toUpperCase();
  const isBearish = side === "SELL" || side === "AVOID" || (target && entry && target < entry);
  if (isBearish) {
    const risk = Math.max(stop - entry, 0);
    if (!risk || !target) {
      return [target || null, null, null];
    }
    const reward = entry - target;
    return [target, entry - reward * 1.5, entry - reward * 2.0];
  }
  const risk = Math.max(entry - stop, 0);
  if (!risk || !target) {
    return [target || null, null, null];
  }
  const reward = target - entry;
  return [target, entry + reward * 1.5, entry + reward * 2.0];
}

function renderActiveCall() {
  const picked = pickActiveCall();
  const section = document.getElementById("activeCallSection");
  const focusSymbol = selectedSymbol || "--";

  if (!picked) {
    const row = symbolState(selectedSymbol);
    const sig = row?.next_move;
    const waiting =
      sig?.action && sig.action !== "no_trade"
        ? `Prediction: ${String(sig.action).replaceAll("_", " ")} · waiting for levels`
        : "No active trade call · monitoring watchlist";
    document.getElementById("acSymbol").textContent = focusSymbol;
    document.getElementById("acSubtitle").textContent = waiting;
    document.getElementById("acCallBadge").innerHTML = `<span class="dot"></span>--`;
    document.getElementById("acCallBadge").className = "badge";
    document.getElementById("acStatusBadge").textContent = "IDLE";
    ["acEntry", "acStop", "acQty", "acT1", "acT2", "acT3", "acQtyInline", "acLtp", "acPnl", "acPnlPct"].forEach((id) => {
      document.getElementById(id).textContent = "--";
    });
    section.classList.toggle("hidden", false);
    return;
  }

  const { symbol, call, source } = picked;
  const row = symbolState(symbol) || {};
  const ltp = row.live_ltp ?? row.close ?? call.entry_inr;
  const stop = call.trailing_sl_inr || call.stop_loss_inr || 0;
  const callLabel = call.call || "BUY";
  const [t1, t2, t3] = extrapolateTargets(call.entry_inr, stop, call.target_inr, callLabel);
  const isBullish = callLabel === "BUY";
  const isBearish = callLabel === "SELL" || callLabel === "AVOID";
  const statusLabel =
    call.status === "SIGNAL" && source === "signal"
      ? "SIGNAL"
      : call.status || (source === "signal" ? "SIGNAL" : "OPEN");
  const reasonHint = (call.signal_reasons || []).slice(0, 2).join(" · ");

  document.getElementById("acSymbol").textContent = call.symbol || symbol;
  document.getElementById("acSubtitle").textContent = [call.stock_name || symbol, call.segment || "NSE_EQ", reasonHint]
    .filter(Boolean)
    .join(" · ");
  document.getElementById("acCallBadge").innerHTML = `<span class="dot"></span>${callLabel}`;
  document.getElementById("acCallBadge").className = "badge " + (isBullish ? "up" : isBearish ? "down" : "");
  document.getElementById("acStatusBadge").textContent = statusLabel;
  document.getElementById("acEntry").textContent = inr(call.entry_inr);
  document.getElementById("acStop").textContent = stop ? inr(stop) : "--";
  document.getElementById("acQty").textContent = String(call.quantity || row.position || 0);
  document.getElementById("acT1").textContent = t1 ? inr(t1) : "--";
  document.getElementById("acT2").textContent = t2 ? inr(t2) : "--";
  document.getElementById("acT3").textContent = t3 ? inr(t3) : "--";
  document.getElementById("acQtyInline").textContent = String(call.quantity || row.position || 0);
  document.getElementById("acLtp").textContent = inr(ltp);

  const qty = Number(call.quantity || row.position || 0);
  const side = isBullish ? 1 : isBearish ? -1 : 1;
  const openPos = stats().open_positions?.[symbol];
  const hasOpenPnl = qty > 0 && (call.status === "OPEN" || source === "open" || source === "position");
  const pnl = hasOpenPnl ? (openPos?.unrealized_pnl_inr ?? (ltp - call.entry_inr) * qty * side) : null;
  const pnlPct =
    hasOpenPnl && call.entry_inr ? ((ltp - call.entry_inr) / call.entry_inr) * 100 * side : null;

  const pnlEl = document.getElementById("acPnl");
  if (pnl == null) {
    pnlEl.textContent = statusLabel === "SIGNAL" ? "Preview" : "--";
    pnlEl.className = "amt muted";
  } else {
    pnlEl.textContent = signedInr(pnl);
    pnlEl.className = "amt " + tone(pnl);
  }
  const pctEl = document.getElementById("acPnlPct");
  if (pnlPct == null) {
    pctEl.textContent = statusLabel === "SIGNAL" ? (callLabel === "AVOID" ? "Bearish" : "Actionable") : "--";
    pctEl.className = "pct muted";
  } else {
    pctEl.textContent = `${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(2)}%`;
    pctEl.className = "pct " + tone(pnlPct);
  }
  section.classList.remove("hidden");
}

const SC_SETTINGS_KEY = "paisa.simpleCall.settings";

function simpleCallSettings() {
  const capital = Number(document.getElementById("scCapital")?.value) || 0;
  const riskPct = Number(document.getElementById("scRisk")?.value) || 0;
  const trail = document.getElementById("scTrail")?.value || "step";
  return { capital, riskPct, trail };
}

function initSimpleCallSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SC_SETTINGS_KEY) || "{}");
    if (saved.capital) document.getElementById("scCapital").value = saved.capital;
    if (saved.riskPct) document.getElementById("scRisk").value = saved.riskPct;
    if (saved.trail) document.getElementById("scTrail").value = saved.trail;
  } catch {
    /* ignore corrupt settings */
  }
  ["scCapital", "scRisk", "scTrail"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => {
      localStorage.setItem(SC_SETTINGS_KEY, JSON.stringify(simpleCallSettings()));
      render();
    });
  });
}

function sizeShares(entry, stop, { capital, riskPct }) {
  if (!(entry > 0) || !(capital > 0)) return 0;
  const affordable = Math.floor(capital / entry);
  const riskPerShare = entry - stop;
  if (!(riskPerShare > 0) || !(riskPct > 0)) return affordable;
  return Math.max(0, Math.min(affordable, Math.floor((capital * riskPct) / 100 / riskPerShare)));
}

function trailPlanLines(mode, entry, stop, targets, row) {
  const [t1, t2, t3] = targets;
  if (mode === "none") {
    return [`Keep the stop-loss fixed at ${inr(stop)} until it is hit or a target is reached.`];
  }
  if (mode === "atr") {
    const gap = (row.atr || 0) * (row.trail_atr_mult || 1);
    return [
      `Keep your stop-loss about ${inr(gap)} below the highest price reached since you bought.`,
      t1 ? `Example: if the price touches ${inr(t1)}, raise the stop-loss to ${inr(t1 - gap)}.` : null,
      "Only ever move the stop-loss up, never down.",
    ].filter(Boolean);
  }
  return [
    t1 ? `When the price reaches Target 1 (${inr(t1)}), move your stop-loss up to your buy price ${inr(entry)}. Now you cannot lose on this trade.` : null,
    t2 && t1 ? `When it reaches Target 2 (${inr(t2)}), move your stop-loss up to ${inr(t1)}.` : null,
    t3 ? `Sell everything at Target 3 (${inr(t3)}), or when your stop-loss is hit.` : null,
  ].filter(Boolean);
}

function buildSimpleCall() {
  const picked = pickActiveCall();
  if (!picked) return null;
  const { symbol, call, source } = picked;
  const row = symbolState(symbol) || {};
  const settings = simpleCallSettings();
  const side = String(call.call || "BUY").toUpperCase();
  const isOpen = call.status === "OPEN" || source === "open" || source === "position";
  const entry = Number(call.entry_inr) || 0;
  const stop = Number(call.trailing_sl_inr || call.stop_loss_inr) || 0;
  const targets = side === "BUY" ? extrapolateTargets(entry, stop, call.target_inr, "BUY") : [null, null, null];
  const shares = side === "BUY" ? sizeShares(entry, stop, settings) : 0;
  const ltp = row.live_ltp || row.last_close || entry;
  const marketClosed = state.market_status !== "open";
  const priceNote =
    call.price_source === "last_close" || marketClosed
      ? `Market is closed. Levels use the last closing price ${inr(row.last_close || entry)}. Check again after 9:15 AM before acting.`
      : `Based on live price ${inr(ltp)}.`;
  return {
    symbol: call.symbol || symbol,
    name: call.stock_name || row.stock_name || symbol,
    isin: row.isin || "",
    exchange: row.exchange || "NSE",
    side,
    isOpen,
    entry,
    stop,
    targets,
    shares,
    ltp,
    settings,
    priceNote,
    confidence: row.next_move?.confidence,
    reasons: (call.signal_reasons || []).slice(0, 3),
    trailLines: side === "BUY" ? trailPlanLines(settings.trail, entry, stop, targets, row) : [],
  };
}

function simpleCallHeadline(sc) {
  if (sc.side === "BUY") return sc.isOpen ? `HOLD ${sc.symbol}` : `BUY ${sc.symbol}`;
  if (sc.side === "SELL") return `SELL / EXIT ${sc.symbol}`;
  return `DON'T BUY ${sc.symbol} NOW`;
}

function simpleCallSteps(sc) {
  if (sc.side === "BUY" && !sc.isOpen) {
    return [
      `Open your broker app (Zerodha, Groww, Upstox, etc.) and search <b>${escapeHtml(sc.symbol)}</b>. Pick the <b>NSE</b> one named "${escapeHtml(sc.name)}".`,
      `Tap <b>BUY</b>, choose <b>Limit</b> order, price <b>${inr(sc.entry)}</b>, quantity <b>${sc.shares}</b>.`,
      `Right after it is bought, place a <b>SELL</b> order of type <b>SL-M</b> (stop-loss market) with trigger price <b>${inr(sc.stop)}</b>, quantity <b>${sc.shares}</b>. This protects you automatically.`,
      `Follow the trailing plan below to take profit.`,
    ];
  }
  if (sc.side === "BUY") {
    return [
      `You should already hold ${escapeHtml(sc.symbol)}. Keep your stop-loss order at <b>${inr(sc.stop)}</b>.`,
      `Follow the trailing plan below.`,
    ];
  }
  if (sc.side === "SELL") {
    return [
      `If you hold ${escapeHtml(sc.symbol)}, open your broker app and <b>SELL</b> all your shares at market price (about ${inr(sc.ltp)}).`,
      `Cancel any pending stop-loss order for it afterwards.`,
    ];
  }
  return [`The trend looks weak. Do not buy ${escapeHtml(sc.symbol)} right now; wait for a BUY call.`];
}

function simpleCallMessage(sc) {
  const fmtP = (v) => (v ? fmt.format(v) : "--");
  const lines = [`${sc.side === "BUY" ? "🟢" : "🔴"} ${simpleCallHeadline(sc)}`, `${sc.name} (${sc.exchange}: ${sc.symbol}${sc.isin ? ", ISIN " + sc.isin : ""})`];
  if (sc.side === "BUY") {
    lines.push(
      `Buy at: ₹${fmtP(sc.entry)}`,
      `Qty: ${sc.shares} shares (≈ ₹${fmtP(sc.shares * sc.entry)})`,
      `Stop-loss: ₹${fmtP(sc.stop)}`,
      `Targets: ₹${sc.targets.filter(Boolean).map(fmtP).join(" / ₹")}`,
      `Trail: ${sc.trailLines.join(" ")}`,
    );
  } else if (sc.side === "SELL") {
    lines.push(`Exit at market: ~₹${fmtP(sc.ltp)}`);
  }
  lines.push(sc.priceNote, "Paper-trading indication only, not investment advice.");
  return lines.join("\n");
}

function renderSimpleCall() {
  const el = document.getElementById("scCard");
  if (!el) return;
  const sc = buildSimpleCall();
  document.getElementById("activeCallSection")?.style.setProperty("display", "none");
  if (!sc) {
    const warming = symbols().some((s) => /warming/i.test((symbolState(s)?.next_move?.reasons || []).join(" ")));
    el.className = "sc-card";
    el.innerHTML = warming
      ? `<div class="sc-empty">Model is analysing ${symbols().length} stocks (takes about a minute after start)…</div>`
      : `<div class="sc-empty">No call right now. The model is watching ${symbols().length} stocks; a card appears here as soon as there is something to do.</div>`;
    return;
  }
  const tone = sc.side === "BUY" ? "buy" : "sell";
  const [t1, t2, t3] = sc.targets;
  const pct = (v) => (sc.entry && v ? `${(((v - sc.entry) / sc.entry) * 100).toFixed(2)}%` : "");
  const boxes =
    sc.side === "BUY"
      ? `
      <div class="sc-box"><div class="k">${sc.isOpen ? "Bought at" : "Buy at"}</div><div class="v">${inr(sc.entry)}</div><div class="h">Limit order</div></div>
      <div class="sc-box"><div class="k">Quantity</div><div class="v">${sc.shares} shares</div><div class="h">≈ ${inr(sc.shares * sc.entry)} · 1 lot = 1 share</div></div>
      <div class="sc-box sl"><div class="k">Stop-loss</div><div class="v">${inr(sc.stop)}</div><div class="h">Max loss ≈ ${inr(sc.shares * Math.max(sc.entry - sc.stop, 0))}</div></div>
      <div class="sc-box tg"><div class="k">Target 1</div><div class="v">${t1 ? inr(t1) : "--"}</div><div class="h">${pct(t1)}</div></div>
      <div class="sc-box tg"><div class="k">Target 2</div><div class="v">${t2 ? inr(t2) : "--"}</div><div class="h">${pct(t2)}</div></div>
      <div class="sc-box tg"><div class="k">Target 3 (final exit)</div><div class="v">${t3 ? inr(t3) : "--"}</div><div class="h">${pct(t3)}</div></div>`
      : `<div class="sc-box"><div class="k">Current price</div><div class="v">${inr(sc.ltp)}</div></div>`;
  const conf = sc.confidence != null ? ` · Model confidence ${(Number(sc.confidence) * 100).toFixed(0)}%` : "";
  el.className = `sc-card ${tone}`;
  el.innerHTML = `
    <div class="sc-title ${tone}">${escapeHtml(simpleCallHeadline(sc))}</div>
    <div class="sc-name">${escapeHtml(sc.name)}</div>
    <div class="sc-ids">${escapeHtml(sc.exchange)}: ${escapeHtml(sc.symbol)}${sc.isin ? " · ISIN " + escapeHtml(sc.isin) : ""} · Equity (cash)</div>
    <div class="sc-note">${escapeHtml(sc.priceNote)}${conf}${sc.reasons.length ? " · Why: " + escapeHtml(sc.reasons.join("; ")) : ""}</div>
    <div class="sc-grid">${boxes}</div>
    <div class="k" style="font-size:12px;font-weight:600;margin-bottom:4px">What to do</div>
    <ol class="sc-steps">${simpleCallSteps(sc).map((s) => `<li>${s}</li>`).join("")}</ol>
    ${sc.trailLines.length ? `<div class="k" style="font-size:12px;font-weight:600;margin-bottom:4px">Trailing plan</div><ul class="sc-steps">${sc.trailLines.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : ""}
    <div class="sc-actions"><button type="button" class="btn primary" id="scCopyBtn">Copy call</button><span class="sc-note" id="scCopyNote"></span></div>`;
  document.getElementById("scCopyBtn").onclick = async () => {
    await navigator.clipboard.writeText(simpleCallMessage(sc));
    document.getElementById("scCopyNote").textContent = "Copied. Paste it anywhere (WhatsApp, Telegram, notes).";
  };
}

function todayRoundTrips() {
  const todayKey = new Date().toLocaleDateString("en-CA");
  return (stats().round_trips || []).filter((trip) => {
    const exitKey = new Date(trip.exit_time).toLocaleDateString("en-CA");
    return exitKey === todayKey;
  });
}

function renderDayStats() {
  const trips = todayRoundTrips();
  const pnl = trips.reduce((sum, t) => sum + Number(t.net_pnl_inr || 0), 0);
  const wins = trips.filter((t) => Number(t.net_pnl_inr) > 0).length;
  const total = trips.length;

  for (const id of ["dayPnl", "dayPnlAlt"]) {
    const el = document.getElementById(id);
    el.textContent = total ? signedInr(pnl) : signedInr(0);
    el.className = "v " + tone(pnl);
  }
  const winText = total ? `${wins}/${total} · ${Math.round((wins / total) * 100)}%` : "--";
  document.getElementById("dayWinRate").textContent = winText;
  document.getElementById("dayWinRateAlt").textContent = winText;
}

function renderSignal() {
  const row = symbolState(selectedSymbol);
  const sig = row?.next_move || {
    score: 0,
    action: "no_trade",
    direction: "neutral",
    confidence: 0,
    reasons: ["Waiting for data…"],
  };

  document.getElementById("sigScore").textContent = Number(sig.score || 0).toFixed(1);
  const actionEl = document.getElementById("sigAction");
  actionEl.textContent = String(sig.action || "no_trade").replaceAll("_", " ");
  const bullish = sig.action === "paper_long_candidate";
  const bearish = sig.action === "avoid_long_or_exit";
  actionEl.className = "badge " + (bullish ? "up" : bearish ? "down" : "");
  document.getElementById("sigDir").textContent = String(sig.direction || "neutral").toUpperCase();
  document.getElementById("sigConf").textContent = `Confidence ${(Number(sig.confidence || 0) * 100).toFixed(0)}%`;

  const parts = [];
  if (sig.reasons?.length) parts.push("<b>Why:</b> " + sig.reasons.join(" · "));
  if (sig.disqualifiers?.length) parts.push("<b>Blocked:</b> " + sig.disqualifiers.join(" · "));
  if (sig.active_regime) parts.push("<b>Regime:</b> " + sig.active_regime);
  document.getElementById("sigReasons").innerHTML = parts.join("<br>") || "No signal yet.";
}

function renderPositions(syms) {
  const rows = syms
    .filter((s) => {
      const row = symbolState(s);
      return row?.position > 0;
    })
    .map((s) => positionRow(s))
    .join("");

  const empty = `<tr><td colspan="5" class="empty">No open positions</td></tr>`;
  document.getElementById("positionsBody").innerHTML = rows || empty;

  const altRows = syms
    .filter((s) => symbolState(s)?.position > 0)
    .map((s) => positionRow(s, true))
    .join("");
  document.getElementById("positionsBodyAlt").innerHTML = altRows || `<tr><td colspan="6" class="empty">No open positions</td></tr>`;
}

function positionRow(symbol, extended = false) {
  const row = symbolState(symbol);
  const openCall = row.open_trade_call || state.open_trade_calls?.[symbol];
  const ltp = row.live_ltp ?? row.close ?? 0;
  const stop = openCall ? openCall.trailing_sl_inr || openCall.stop_loss_inr : null;
  const target = openCall?.target_inr;
  const unreal = stats().open_positions?.[symbol]?.unrealized_pnl_inr;
  const extra = extended
    ? `<td class="num mono ${tone(unreal)}">${unreal == null ? "--" : signedInr(unreal)}</td>`
    : "";
  return `<tr>
    <td>${escapeHtml(symbol)}</td>
    <td class="num mono">${row.position}</td>
    <td class="num mono">${fmt.format(ltp)}</td>
    <td class="num mono neg">${stop != null ? fmt.format(stop) : "--"}</td>
    <td class="num mono pos">${target != null ? fmt.format(target) : "--"}</td>
    ${extra}
  </tr>`;
}

function renderIndicators() {
  const row = symbolState(selectedSymbol);
  const indicators = row?.indicators || {};
  document.getElementById("indicatorBody").innerHTML = Object.entries(indicators)
    .map(([k, v]) => {
      const value = v == null ? "--" : typeof v === "number" ? fmt.format(v) : escapeHtml(String(v));
      return `<tr><td class="muted">${escapeHtml(k)}</td><td class="num mono">${value}</td></tr>`;
    })
    .join("") || `<tr><td colspan="2" class="empty">No indicators yet</td></tr>`;
}

function tradeCallStatusPill(status) {
  const key = String(status || "").toLowerCase();
  if (key.includes("target")) return '<span class="pill-sm hit">TARGET HIT</span>';
  if (key.includes("sl") || key.includes("trail") || key.includes("stop")) return '<span class="pill-sm stopped">STOPPED</span>';
  if (key === "open") return '<span class="pill-sm open">OPEN</span>';
  return `<span class="pill-sm open">${escapeHtml(status || "--")}</span>`;
}

function renderTradeCallRow(call, extended = false) {
  const time = call.closed_at || call.opened_at || state.generated_at;
  const timeStr = time ? new Date(time).toLocaleTimeString("en-IN", { hour12: false }) : "--";
  const stop = call.stop_loss_inr || call.trailing_sl_inr;
  if (extended) {
    return `<tr>
      <td class="mono muted">${time ? new Date(time).toLocaleString("en-IN") : "--"}</td>
      <td>${escapeHtml(call.stock_name || call.symbol)}<br><span class="muted" style="font-size:10.5px">${escapeHtml(call.symbol)}</span></td>
      <td>${escapeHtml(call.segment || "NSE_EQ")}</td>
      <td><span class="pill-sm ${call.call === "BUY" ? "buy" : "sell"}">${escapeHtml(call.call)}</span></td>
      <td class="num mono">${fmt.format(call.entry_inr)}</td>
      <td class="num mono neg">${fmt.format(stop)}</td>
      <td class="num mono pos">${fmt.format(call.target_inr)}</td>
      <td class="num mono">${call.exit_inr == null ? "—" : fmt.format(call.exit_inr)}</td>
      <td>${tradeCallStatusPill(call.status)}</td>
    </tr>`;
  }
  return `<tr>
    <td class="mono muted">${timeStr}</td>
    <td>${escapeHtml(call.symbol)}</td>
    <td><span class="pill-sm ${call.call === "BUY" ? "buy" : "sell"}">${escapeHtml(call.call)}</span></td>
    <td class="num mono">${fmt.format(call.entry_inr)}</td>
    <td class="num mono neg">${fmt.format(stop)}</td>
    <td class="num mono pos">${fmt.format(call.target_inr)}</td>
    <td>${tradeCallStatusPill(call.status)}</td>
  </tr>`;
}

function renderTradeCalls() {
  const calls = (state.trade_calls || []).slice().reverse();
  const signalCalls = symbols()
    .map((symbol) => {
      const preview = symbolState(symbol)?.signal_trade_call;
      return preview ? { ...preview, _live_signal: true } : null;
    })
    .filter(Boolean);
  const merged = [...signalCalls, ...calls.filter((call) => !signalCalls.some((sig) => sig.symbol === call.symbol && sig.status === "SIGNAL"))];
  const empty = `<tr><td colspan="7" class="empty">No trade calls yet</td></tr>`;
  const emptyAlt = `<tr><td colspan="9" class="empty">No trade calls yet</td></tr>`;
  document.getElementById("tradeCallsBody").innerHTML = merged.length
    ? merged.map((c) => renderTradeCallRow(c)).join("")
    : empty;
  document.getElementById("tradeCallsBodyAlt").innerHTML = merged.length
    ? merged.map((c) => renderTradeCallRow(c, true)).join("")
    : emptyAlt;
  document.getElementById("tradeCallsNote").textContent = isLive()
    ? "Entry / stop / target · live LTP execution"
    : "Replay mode · prediction signals from intelligence pipeline";
}

function renderLogs() {
  const events = (state.events || []).slice().reverse();
  if (!events.length) {
    document.getElementById("logsScroll").innerHTML = '<div class="empty">No activity yet</div>';
    return;
  }
  document.getElementById("logsScroll").innerHTML = events
    .map((e) => {
      const kind = String(e.kind || "info").toLowerCase();
      const time = new Date(e.time).toLocaleTimeString("en-IN", { hour12: false });
      const css = kind === "fill" ? "buy" : kind === "trade_call" ? "trade_call" : kind;
      return `<div class="log-line ${css}"><time>${time}</time><span>${escapeHtml(e.message)}</span></div>`;
    })
    .join("");
}

function renderFills() {
  const openPos = stats().open_positions || {};
  const roundTrips = stats().round_trips || [];
  const rows = [];

  for (const [symbol, pos] of Object.entries(openPos)) {
    if (String(symbol).startsWith("_")) continue;
    rows.push({
      symbol,
      status: "Open",
      qty: pos.quantity,
      price: pos.avg_entry_inr,
      cost: pos.cost_basis_inr,
      pnl: pos.unrealized_pnl_inr,
    });
  }
  for (const trip of roundTrips.slice().reverse()) {
    rows.push({
      symbol: trip.symbol,
      status: "Closed",
      qty: trip.quantity,
      price: trip.entry_price,
      cost: trip.entry_price * trip.quantity,
      pnl: trip.net_pnl_inr,
    });
  }

  if (!rows.length) {
    document.getElementById("fillsBody").innerHTML = `<tr><td colspan="5" class="empty">No executed trades yet</td></tr>`;
    return;
  }

  document.getElementById("fillsBody").innerHTML = rows
    .map(
      (f) => `<tr>
      <td>${escapeHtml(f.symbol)}<br><span class="muted" style="font-size:10.5px">NSE_EQ · ${f.status}</span></td>
      <td class="num mono">${f.qty}</td>
      <td class="num mono">${fmt.format(f.price)}</td>
      <td class="num mono muted">${inr(f.cost)}</td>
      <td class="num mono ${tone(f.pnl)}">${signedInr(f.pnl)}</td>
    </tr>`
    )
    .join("");
}

function renderLedger() {
  const ledger = stats().ledger || [];
  if (!ledger.length) {
    document.getElementById("ledgerBody").innerHTML = `<tr><td colspan="7" class="empty">No ledger entries yet</td></tr>`;
    return;
  }
  document.getElementById("ledgerBody").innerHTML = ledger
    .map((entry) => {
      const pnl =
        entry.pnl_inr != null
          ? signedInr(entry.pnl_inr)
          : entry.capital_inr != null
            ? inr(entry.capital_inr)
            : "--";
      return `<tr>
        <td class="mono muted">${new Date(entry.timestamp).toLocaleString("en-IN")}</td>
        <td>${escapeHtml(entry.symbol)}</td>
        <td><span class="pill-sm ${entry.side === "BUY" ? "buy" : "sell"}">${escapeHtml(entry.side)}</span></td>
        <td class="num mono">${entry.quantity}</td>
        <td class="num mono">${fmt.format(entry.price_inr)}</td>
        <td class="num mono ${tone(entry.pnl_inr)}">${pnl}</td>
        <td>${escapeHtml(entry.outcome || entry.label || "--")}</td>
      </tr>`;
    })
    .join("");
}

function renderMarketScreener(live) {
  if (!live) {
    document.getElementById("marketBody").innerHTML = `<tr><td colspan="8" class="empty">Market screener is available in live paper mode</td></tr>`;
    document.getElementById("universeCount").textContent = "0 stocks";
    return;
  }
  const rows = state.market_universe || [];
  const query = marketFilter.trim().toLowerCase();
  const filtered = query
    ? rows.filter((row) => `${row.symbol} ${row.name || ""}`.toLowerCase().includes(query))
    : rows;
  document.getElementById("universeCount").textContent = `${state.universe_count || rows.length} stocks`;
  document.getElementById("marketBody").innerHTML = filtered
    .map((row) => {
      const chg = Number(row.change_pct || 0);
      const chgClass = chg > 0 ? "pos" : chg < 0 ? "neg" : "muted";
      return `<tr>
        <td><strong>${escapeHtml(row.symbol)}</strong></td>
        <td>${escapeHtml(row.name || "--")}</td>
        <td class="num mono">${fmt.format(row.ltp)}</td>
        <td class="num mono ${chgClass}">${chg.toFixed(2)}%</td>
        <td class="num mono">${fmt.format(row.open)}</td>
        <td class="num mono">${fmt.format(row.high)}</td>
        <td class="num mono">${fmt.format(row.low)}</td>
        <td class="num mono">${fmt.format(row.volume)}</td>
      </tr>`;
    })
    .join("");
}

function renderSymbolSelect(syms) {
  const select = document.getElementById("symbolSelect");
  const key = syms.join("|");
  if (select.dataset.symbols !== key) {
    select.innerHTML = syms.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("");
    select.dataset.symbols = key;
  }
  if (selectedSymbol) select.value = selectedSymbol;
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function drawPriceChart() {
  renderSymbolSelect(symbols());
  const canvas = document.getElementById("priceChart");
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const row = symbolState(selectedSymbol);
  const candles = row?.candles || [];
  if (candles.length < 2) {
    ctx.fillStyle = cssVar("--muted-foreground");
    ctx.font = "12px system-ui";
    ctx.fillText("Waiting for candle data…", 14, 24);
    return;
  }

  const up = cssVar("--primary");
  const down = cssVar("--destructive");
  const muted = cssVar("--muted-foreground");
  const sc = buildSimpleCall();
  const showLevels = sc && sc.symbol === selectedSymbol && sc.side === "BUY";
  const levels = showLevels
    ? [
        { v: sc.entry, label: sc.isOpen ? "Bought" : "Buy", color: cssVar("--foreground"), dash: [] },
        { v: sc.stop, label: "SL", color: down, dash: [5, 4] },
        ...sc.targets.map((t, i) => ({ v: t, label: `T${i + 1}`, color: up, dash: [2, 3] })),
      ].filter((l) => l.v > 0)
    : [];

  const vals = candles.flatMap((c) => [c.high, c.low]).concat(levels.map((l) => l.v));
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const pad = (max - min) * 0.06 || 1;
  const left = 8;
  const right = w - 92;
  const y = (v) => h - 22 - ((v - min + pad) / (max - min + pad * 2)) * (h - 40);
  const step = (right - left) / candles.length;
  const x = (i) => left + step * (i + 0.5);

  ctx.strokeStyle = cssVar("--border");
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const yy = 14 + i * ((h - 30) / 3);
    ctx.beginPath();
    ctx.moveTo(6, yy);
    ctx.lineTo(w - 6, yy);
    ctx.stroke();
  }

  const bodyW = Math.max(1, step * 0.6);
  candles.forEach((c, i) => {
    const color = c.close >= c.open ? up : down;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x(i), y(c.high));
    ctx.lineTo(x(i), y(c.low));
    ctx.stroke();
    const top = y(Math.max(c.open, c.close));
    ctx.fillRect(x(i) - bodyW / 2, top, bodyW, Math.max(1, y(Math.min(c.open, c.close)) - top));
  });
  line(ctx, candles.map((c, i) => (c.sma_30 == null ? null : [x(i), y(c.sma_30)])), cssVar("--chart-5"), 1);

  ctx.font = "11px 'JetBrains Mono', monospace";
  levels.forEach((l) => {
    ctx.strokeStyle = l.color;
    ctx.setLineDash(l.dash);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(left, y(l.v));
    ctx.lineTo(right + 4, y(l.v));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = l.color;
    ctx.fillText(`${l.label} ${fmt.format(l.v)}`, right + 8, y(l.v) + 4);
  });

  const times = candles.map((c) => new Date(c.time).getTime());
  const indexAt = (iso) => {
    if (!iso) return -1;
    const t = new Date(iso).getTime();
    if (!(t >= times[0]) || t > times[times.length - 1] + 5 * 60_000) return -1;
    let best = 0;
    times.forEach((tt, i) => {
      if (Math.abs(tt - t) < Math.abs(times[best] - t)) best = i;
    });
    return best;
  };
  const marker = (i, kind, label) => {
    const c = candles[i];
    const isBuy = kind === "buy";
    const px = x(i);
    const py = isBuy ? y(c.low) + 6 : y(c.high) - 6;
    ctx.fillStyle = isBuy ? up : down;
    ctx.beginPath();
    if (isBuy) {
      ctx.moveTo(px, py);
      ctx.lineTo(px - 5, py + 8);
      ctx.lineTo(px + 5, py + 8);
    } else {
      ctx.moveTo(px, py);
      ctx.lineTo(px - 5, py - 8);
      ctx.lineTo(px + 5, py - 8);
    }
    ctx.fill();
    ctx.font = "bold 10px system-ui";
    ctx.fillText(label, px - 10, isBuy ? py + 19 : py - 11);
  };
  (state.trade_calls || [])
    .filter((c) => c.symbol === selectedSymbol)
    .forEach((c) => {
      const iOpen = indexAt(c.opened_at);
      if (iOpen >= 0 && c.call === "BUY") marker(iOpen, "buy", "BUY");
      const iClose = indexAt(c.closed_at);
      if (iClose >= 0) marker(iClose, "sell", c.status === "TARGET_HIT" ? "TGT" : "EXIT");
    });
  if (sc && sc.symbol === selectedSymbol && !sc.isOpen && (sc.side === "BUY" || sc.side === "SELL")) {
    marker(candles.length - 1, sc.side === "BUY" ? "buy" : "sell", sc.side === "BUY" ? "BUY?" : "SELL");
  }

  ctx.fillStyle = muted;
  ctx.font = "11px 'JetBrains Mono', monospace";
  const liveNote = row.live_ltp ? ` · LTP ${fmt.format(row.live_ltp)}` : ` · last close ${fmt.format(row.last_close || 0)}`;
  ctx.fillText(`${row.stock_name || selectedSymbol}${liveNote}`, 8, 12);
}

function drawEquityChart() {
  const canvas = document.getElementById("equityChart");
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const points = state.portfolio?.equity_curve || [];
  if (points.length < 2) return;

  const values = points.map((p) => p.equity);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = (max - min) * 0.1 || 1;
  const y = (v) => h - 14 - ((v - min + pad) / (max - min + pad * 2)) * (h - 24);
  const x = (i) => 6 + (i / (points.length - 1)) * (w - 12);

  line(ctx, points.map((p, i) => [x(i), y(p.equity)]), cssVar("--chart-2"), 2);

  ctx.beginPath();
  points.forEach((p, i) => {
    const px = x(i);
    const py = y(p.equity);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.lineTo(x(points.length - 1), h - 6);
  ctx.lineTo(x(0), h - 6);
  ctx.closePath();
  ctx.fillStyle = "color-mix(in oklch, " + cssVar("--chart-2") + " 14%, transparent)";
  ctx.fill();
}

function line(ctx, points, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  let open = false;
  for (const p of points) {
    if (!p) {
      open = false;
      continue;
    }
    if (!open) {
      ctx.moveTo(p[0], p[1]);
      open = true;
    } else ctx.lineTo(p[0], p[1]);
  }
  ctx.stroke();
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );
}

function setDockTab(tab) {
  document.querySelectorAll(".dock-tab").forEach((el) => {
    el.classList.toggle("active", el.dataset.dock === tab);
  });
  document.querySelectorAll(".dock-pane").forEach((el) => {
    el.classList.toggle("active", el.id === `dock-${tab}`);
  });
}

document.querySelectorAll(".nav-item[data-nav]").forEach((btn) => {
  btn.addEventListener("click", () => setPanel(btn.dataset.nav));
});

document.querySelectorAll(".dock-tab").forEach((btn) => {
  btn.addEventListener("click", () => setDockTab(btn.dataset.dock));
});

document.getElementById("watchlistNav").addEventListener("click", (event) => {
  const sideBtn = event.target.closest("[data-side]");
  const btn = event.target.closest("[data-symbol]");
  if (!btn) return;
  selectedSymbol = btn.dataset.symbol;
  setPanel("overview");
  render();
  if (sideBtn) {
    document.getElementById("simpleCallSection")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
});

document.getElementById("watchSearch")?.addEventListener("input", (e) => {
  watchFilter = e.target.value;
  if (state) renderSidebar(isLive(), symbols());
});

function focusPaperTicket() {
  setPanel("overview");
  document.getElementById("simpleCallSection")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

document.getElementById("buyBtn")?.addEventListener("click", focusPaperTicket);
document.getElementById("sellBtn")?.addEventListener("click", focusPaperTicket);

document.getElementById("symbolSelect").addEventListener("change", (e) => {
  selectedSymbol = e.target.value;
  render();
});

document.getElementById("pauseBtn").addEventListener("click", async () => {
  if (!state) return;
  await control(state.running ? "pause" : "resume");
});

document.getElementById("resetBtn").addEventListener("click", () => control("reset"));

document.getElementById("snapshotBtn").addEventListener("click", async () => {
  try {
    const res = await fetch("/api/ai-snapshot");
    const text = JSON.stringify(await res.json(), null, 2);
    await navigator.clipboard.writeText(text);
    const btn = document.getElementById("snapshotBtn");
    const prev = btn.textContent;
    btn.textContent = "Copied!";
    setTimeout(() => {
      btn.textContent = prev;
    }, 1200);
  } catch (_err) {
    /* clipboard may be blocked */
  }
});

document.getElementById("marketSearch")?.addEventListener("input", (e) => {
  marketFilter = e.target.value;
  renderMarketScreener(isLive());
});

initSimpleCallSettings();
connect();
fetchState();
startPolling();
