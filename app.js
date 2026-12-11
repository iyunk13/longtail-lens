// LongTail Lens — Analytics track, Long Tail hackathon (CoinGecko API x Superteam)
// All numbers come from live CoinGecko API / GeckoTerminal calls, or from the
// timestamped snapshot (data/snapshot.json) when a live call fails. Never invented.

const GT = "https://api.geckoterminal.com/api/v2";
const CG = "https://api.coingecko.com/api/v3";
const $ = (s) => document.querySelector(s);

// ---------- formatting ----------
const fmtUSD = (n, dp = 2) => {
  if (n == null || !isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (abs >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (abs >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + n.toFixed(dp);
};
const fmtPrice = (n) => {
  if (n == null || !isFinite(n)) return "—";
  if (n === 0) return "$0";
  if (Math.abs(n) >= 1) return "$" + n.toFixed(2);
  const s = n.toPrecision(3);
  return "$" + s;
};
const fmtPct = (n) => (n == null || !isFinite(n) ? "—" : (n > 0 ? "+" : "") + n.toFixed(1) + "%");
const fmtInt = (n) => (n == null || !isFinite(n) ? "—" : Math.round(n).toLocaleString("en-US"));
const fmtAge = (iso) => {
  if (!iso) return "—";
  const d = (Date.now() - new Date(iso).getTime()) / 86400000;
  if (d < 1) return Math.max(1, Math.round(d * 24)) + "h";
  if (d < 30) return Math.round(d) + "d";
  return (d / 30).toFixed(1) + "mo";
};
const ageDays = (iso) => (iso ? (Date.now() - new Date(iso).getTime()) / 86400000 : null);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const timeAgo = (iso) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + " min ago";
  const h = Math.round(m / 60);
  if (h < 24) return h + "h ago";
  return Math.round(h / 24) + "d ago";
};

// ---------- Survival Score (0-100), transparent formula ----------
// age 25 + liquidity retention 25 + volume health 25 + buyer balance 25
export function survivalScore(p) {
  const age = ageDays(p.created_at);
  const agePts = age == null ? 0 : Math.min(age / 30, 1) * 25;
  const ratio = p.reserve_usd != null && p.fdv_usd ? p.reserve_usd / p.fdv_usd : 0;
  const liqPts = Math.min(ratio / 0.1, 1) * 25;
  const vol = p.volume?.h24 || 0;
  const volPts = Math.min(Math.log10(vol + 1) / 6, 1) * 25;
  const buys = p.tx?.buys_h24 ?? 0, sells = p.tx?.sells_h24 ?? 0;
  const buyRatio = buys + sells > 0 ? buys / (buys + sells) : 0.5;
  const buyPts = Math.max(0, Math.min((buyRatio - 0.3) / 0.4, 1)) * 25;
  let total = agePts + liqPts + volPts + buyPts;
  // near-dead pools (almost no liquidity left) cap out low no matter what
  if (p.reserve_usd != null && p.reserve_usd < 50) total = Math.min(total, 10);
  return {
    total: Math.round(Math.min(total, 100)),
    parts: { age: Math.round(agePts), liquidity: Math.round(liqPts), volume: Math.round(volPts), buyers: Math.round(buyPts) },
    buyRatio, ageDays: age,
  };
}
export function scoreLabel(s) {
  if (s >= 75) return "Thriving";
  if (s >= 55) return "Surviving";
  if (s >= 35) return "Fragile";
  return "Dying";
}

// ---------- Narrative classification (heuristic keyword signals) ----------
const NARRATIVES = [
  { key: "rwa", label: "RWA / Tokenized Stocks", words: ["xstock", "aaplx", "tslax", "spyx", "stock", "rwa", "gold", "xau", "treasury", "tbill", "ondo", "etf"] },
  { key: "ai", label: "AI & Agents", words: ["gpt", "agent", "agen", "llm", "neural", "neura", "grok", "deepseek", "neuro", "cortex", "aix", "agi", "sentient", "swarm", "pippin", "claud", "ai"] },
  { key: "gaming", label: "Gaming", words: ["game", "gaming", "play", "arena", "quest", "hero", "battle", "pvp", "metaverse", "arcade", "nft"] },
  { key: "defi", label: "DeFi", words: ["swap", "dex", "yield", "farm", "stake", "lend", "vault", "perp", "defi", "finance", "dao", "amm", "jup", "ray", "orca", "stable"] },
  { key: "meme", label: "Meme", words: ["doge", "pepe", "shib", "bonk", "wif", "popcat", "mooncat", "pump", "turbo", "meme", "ponke", "bome", "sloth", "pengu", "mog", "brett", "andy", "fart", "goat", "retard", "sigma", "chad", "wojak", "cat", "dog", "frog", "ape", "stonk", "useless", "trump", "elon", "musk", "lmao", "cate"] },
  { key: "infra", label: "Infra", words: ["node", "rpc", "bridge", "oracle", "chain", "layer", "infra", "sdk", "api", "dev", "tool", "index", "depin", "weth", "wbtc", "wsol", "zec", "xmr"] },
];
// "cat"/"dog" may also match as a substring of the symbol (OPCAT, CATE, WEIRDCAT);
// other short keywords match as whole words only, to avoid false positives.
// Longer keywords may match as a substring of the symbol (e.g. MOONCAT -> mooncat).
// Classified on the base token only — the pool name's " / SOL" quote part is
// stripped first, otherwise every pool would match "sol".
const SUBSTR_SHORT = new Set(["cat", "dog"]);
export function classifyNarrative(p) {
  const symbol = (p.symbol || "").toLowerCase();
  const baseName = (p.name || "").split(" / ")[0].toLowerCase();
  const words = new Set(`${symbol} ${baseName}`.split(/[^a-z0-9]+/).filter(Boolean));
  for (const n of NARRATIVES) {
    for (const w of n.words) {
      if (words.has(w)) return n.key;
      if ((w.length > 3 || SUBSTR_SHORT.has(w)) && symbol.includes(w)) return n.key;
    }
  }
  return "other";
}
const NARR_LABEL = Object.fromEntries(NARRATIVES.map((n) => [n.key, n.label]));
NARR_LABEL.other = "Other / Unclassified";

// ---------- data loading: live first, snapshot fallback ----------
async function fetchJson(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

function normPool(p) {
  const a = p.attributes || {};
  const tx = a.transactions || {};
  const vol = a.volume_usd || {};
  const chg = a.price_change_percentage || {};
  const h24 = tx.h24 || {};
  const name = a.name || "";
  return {
    address: a.address || "",
    name, symbol: name.split(" / ")[0].trim(),
    price_usd: a.base_token_price_usd ? Number(a.base_token_price_usd) : null,
    fdv_usd: a.fdv_usd ? Number(a.fdv_usd) : null,
    market_cap_usd: a.market_cap_usd ? Number(a.market_cap_usd) : null,
    reserve_usd: a.reserve_in_usd ? Number(a.reserve_in_usd) : null,
    created_at: a.pool_created_at || null,
    change: { m5: num(chg.m5), h1: num(chg.h1), h6: num(chg.h6), h24: num(chg.h24) },
    volume: { h1: num(vol.h1), h6: num(vol.h6), h24: num(vol.h24) },
    tx: { buys_h24: h24.buys ?? null, sells_h24: h24.sells ?? null, buyers_h24: h24.buyers ?? null, sellers_h24: h24.sellers ?? null },
  };
}
const num = (v) => (v != null ? Number(v) : null);

async function loadData() {
  const state = { live: { trending: false, newPools: false, ohlcv: false, categories: false }, snapshotAt: null };
  let snap = null;
  try {
    const r = await fetch("data/snapshot.json");
    if (r.ok) { snap = await r.json(); state.snapshotAt = snap.fetched_at || null; }
  } catch { /* snapshot optional */ }

  const data = { trending: [], newPools: [], ohlcv: {}, categories: {} };
  const dedupe = (ps) => {
    const seen = new Set();
    return ps.filter((p) => {
      if (!p.address || seen.has(p.address)) return false;
      seen.add(p.address);
      return true;
    });
  };

  // GeckoTerminal trending (live)
  try {
    const pages = await Promise.all([
      fetchJson(`${GT}/networks/solana/trending_pools?page=1`),
      fetchJson(`${GT}/networks/solana/trending_pools?page=2`),
    ]);
    for (const d of pages) if (d?.data) data.trending.push(...d.data.map(normPool));
    data.trending = dedupe(data.trending);
    if (data.trending.length) state.live.trending = true;
  } catch { /* fallback below */ }
  if (!data.trending.length && snap?.trending?.length) data.trending = dedupe(snap.trending);

  // GeckoTerminal new pools (live)
  try {
    const pages = await Promise.all([
      fetchJson(`${GT}/networks/solana/new_pools?page=1`),
      fetchJson(`${GT}/networks/solana/new_pools?page=2`),
    ]);
    for (const d of pages) if (d?.data) data.newPools.push(...d.data.map(normPool));
    data.newPools = dedupe(data.newPools);
    if (data.newPools.length) state.live.newPools = true;
  } catch { /* fallback below */ }
  if (!data.newPools.length && snap?.new_pools?.length) data.newPools = dedupe(snap.new_pools);

  // OHLCV sparklines for the leaderboard: union of top 15 by 24h volume and
  // top 15 by Survival Score (the leaderboard is score-sorted, so volume-only
  // coverage would leave most rows without a chart). Batches of 5 to stay polite.
  const byVol = [...data.trending].sort((a, b) => (b.volume.h24 || 0) - (a.volume.h24 || 0)).slice(0, 15);
  const byScore = [...data.trending].sort((a, b) => survivalScore(b).total - survivalScore(a).total).slice(0, 15);
  const top = [...new Map([...byVol, ...byScore].map((p) => [p.address, p])).values()].filter((p) => p.address);
  for (let i = 0; i < top.length; i += 5) {
    await Promise.all(top.slice(i, i + 5).map(async (p) => {
      if (!p.address) return;
      try {
        const d = await fetchJson(`${GT}/networks/solana/pools/${p.address}/ohlcv/day?aggregate=1&limit=14`, 12000);
        const list = d?.data?.attributes?.ohlcv_list;
        if (Array.isArray(list) && list.length) { data.ohlcv[p.address] = list; state.live.ohlcv = true; }
      } catch { /* per-pool fallback */ }
    }));
  }
  if (snap?.ohlcv) for (const [k, v] of Object.entries(snap.ohlcv)) if (!data.ohlcv[k]) data.ohlcv[k] = v;

  // CoinGecko categories (live attempt; snapshot fallback)
  const cgCats = [["meme", "meme-token"], ["ai", "artificial-intelligence"], ["defi", "decentralized-finance-defi"], ["gaming", "gaming"], ["depin", "depin"]];
  for (const [key, cat] of cgCats) {
    try {
      const d = await fetchJson(`${CG}/coins/markets?vs_currency=usd&category=${cat}&order=market_cap_desc&per_page=25&page=1&price_change_percentage=24h`, 12000);
      if (Array.isArray(d) && d.length) {
        data.categories[key] = d.map((c) => ({ id: c.id, symbol: c.symbol, name: c.name, price: c.current_price, market_cap: c.market_cap, volume_24h: c.total_volume, change_24h: c.price_change_percentage_24h }));
        state.live.categories = true;
      }
    } catch { /* fallback per category */ }
    if (!data.categories[key] && snap?.categories?.[key]) data.categories[key] = snap.categories[key];
  }

  return { data, state };
}

// ---------- sparkline (inline SVG, no library) ----------
function sparkline(closes, w = 120, h = 32) {
  if (!closes || closes.length < 2) return `<span class="spark-none">no chart</span>`;
  const min = Math.min(...closes), max = Math.max(...closes);
  const range = max - min || 1;
  const pts = closes.map((v, i) => `${(i / (closes.length - 1)) * w},${h - 3 - ((v - min) / range) * (h - 6)}`).join(" ");
  const up = closes[closes.length - 1] >= closes[0];
  const color = up ? "#22c55e" : "#ef4444";
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

// ---------- render ----------
function setStatus(state) {
  const liveCount = Object.values(state.live).filter(Boolean).length;
  const el = $("#data-status");
  const snapNote = state.snapshotAt ? ` · snapshot ${timeAgo(state.snapshotAt)}` : "";
  el.innerHTML = liveCount === 4
    ? `<span class="dot live"></span> Live — CoinGecko API + GeckoTerminal`
    : `<span class="dot partial"></span> Partially live (${liveCount}/4 sources) — some panels use snapshot${snapNote}`;
  $("#snapshot-note").textContent = state.snapshotAt
    ? `Snapshot data/snapshot.json fetched ${new Date(state.snapshotAt).toLocaleString()} — refresh with: node scripts/refresh.mjs`
    : "";
}

function renderLeaderboard(data) {
  const scored = data.trending
    .map((p) => ({ ...p, score: survivalScore(p) }))
    .sort((a, b) => b.score.total - a.score.total)
    .slice(0, 15);
  const rows = scored.map((p, i) => {
    const closes = (data.ohlcv[p.address] || []).map((c) => c[4]);
    const chg = p.change.h24;
    return `<tr>
      <td class="rank">${i + 1}</td>
      <td><div class="tok"><span class="sym">${esc(p.symbol)}</span><span class="sub">${esc(p.name)} · ${fmtAge(p.created_at)}</span></div></td>
      <td><span class="score s${p.score.total >= 75 ? "hi" : p.score.total >= 55 ? "mid" : p.score.total >= 35 ? "low" : "dead"}">${p.score.total}</span><span class="sub"> ${scoreLabel(p.score.total)}</span></td>
      <td>${fmtPrice(p.price_usd)}</td>
      <td class="${chg > 0 ? "up" : chg < 0 ? "down" : ""}">${fmtPct(chg)}</td>
      <td>${fmtUSD(p.fdv_usd)}</td>
      <td>${fmtUSD(p.volume.h24)}</td>
      <td>${fmtInt(p.tx.buys_h24)} / ${fmtInt(p.tx.sells_h24)}</td>
      <td>${sparkline(closes)}</td>
      <td class="breakdown" title="Age ${p.score.parts.age} · Liquidity ${p.score.parts.liquidity} · Volume ${p.score.parts.volume} · Buyers ${p.score.parts.buyers} (each /25)">${p.score.parts.age}/${p.score.parts.liquidity}/${p.score.parts.volume}/${p.score.parts.buyers}</td>
    </tr>`;
  }).join("");
  $("#leaderboard-body").innerHTML = rows || `<tr><td colspan="10" class="empty">Data unavailable — live endpoints and snapshot both failed.</td></tr>`;
}

function renderNarratives(data) {
  const byKey = {};
  for (const p of data.trending) {
    const k = classifyNarrative(p);
    (byKey[k] = byKey[k] || []).push(p);
  }
  const cards = Object.entries(byKey)
    .map(([k, ps]) => {
      const vol = ps.reduce((s, p) => s + (p.volume.h24 || 0), 0);
      const med = median(ps.map((p) => p.change.h24).filter((x) => x != null));
      const risers = ps.filter((p) => (p.change.h24 || 0) > 0).length;
      return { k, label: NARR_LABEL[k] || k, count: ps.length, vol, med, risers };
    })
    .sort((a, b) => b.vol - a.vol);
  const totalVol = cards.reduce((s, c) => s + c.vol, 0) || 1;
  $("#narrative-cards").innerHTML = cards.map((c) => `
    <div class="ncard">
      <div class="ncard-top"><span class="ncard-name">${esc(c.label)}</span><span class="ncard-count">${c.count} tokens</span></div>
      <div class="ncard-vol">${fmtUSD(c.vol)} <span class="sub">24h · ${((c.vol / totalVol) * 100).toFixed(1)}% share</span></div>
      <div class="bar"><div class="bar-fill" style="width:${Math.min((c.vol / totalVol) * 100, 100)}%"></div></div>
      <div class="ncard-meta">median 24h <span class="${c.med > 0 ? "up" : c.med < 0 ? "down" : ""}">${fmtPct(c.med)}</span> · ${c.risers}/${c.count} risers</div>
    </div>`).join("") || `<p class="empty">Data unavailable.</p>`;

  // Established narratives from CoinGecko categories
  const catNames = { meme: "Meme", ai: "AI", defi: "DeFi", gaming: "Gaming", depin: "DePIN" };
  const rows = Object.entries(data.categories).map(([k, coins]) => {
    if (!coins?.length) return "";
    const vol = coins.reduce((s, c) => s + (c.volume_24h || 0), 0);
    const med = median(coins.map((c) => c.change_24h).filter((x) => x != null));
    const top = [...coins].sort((a, b) => (b.volume_24h || 0) - (a.volume_24h || 0))[0];
    return `<tr><td>${catNames[k] || k}</td><td>${coins.length}</td><td>${fmtUSD(vol)}</td>
      <td class="${med > 0 ? "up" : med < 0 ? "down" : ""}">${fmtPct(med)}</td>
      <td>${esc(top?.symbol?.toUpperCase() || "—")} (${fmtPct(top?.change_24h)})</td></tr>`;
  }).join("");
  $("#category-body").innerHTML = rows || `<tr><td colspan="5" class="empty">CoinGecko category data unavailable.</td></tr>`;
}

function renderSurvival(data) {
  const seen = new Map();
  for (const p of [...data.newPools, ...data.trending]) if (p.address && !seen.has(p.address)) seen.set(p.address, p);
  const pools = [...seen.values()];
  const buckets = [
    { label: "0–1 day", test: (d) => d < 1 },
    { label: "1–7 days", test: (d) => d >= 1 && d < 7 },
    { label: "7–30 days", test: (d) => d >= 7 && d < 30 },
    { label: "30+ days", test: (d) => d >= 30 },
  ];
  const alive = (p) => (p.volume.h24 || 0) > 100 && (p.reserve_usd || 0) > 100;
  $("#survival-cards").innerHTML = buckets.map((b) => {
    const inBucket = pools.filter((p) => { const d = ageDays(p.created_at); return d != null && b.test(d); });
    const nAlive = inBucket.filter(alive).length;
    const rate = inBucket.length ? (nAlive / inBucket.length) * 100 : null;
    return `<div class="scard">
      <div class="scard-label">${b.label}</div>
      <div class="scard-rate">${rate == null ? "—" : rate.toFixed(0) + "%"}</div>
      <div class="sub">surviving · ${nAlive}/${inBucket.length} pools</div>
      <div class="bar"><div class="bar-fill ${rate != null && rate < 30 ? "bad" : ""}" style="width:${rate || 0}%"></div></div>
    </div>`;
  }).join("");
  const total = pools.length, nAlive = pools.filter(alive).length;
  $("#survival-note").textContent = `Across ${total} tracked pools, ${nAlive} (${total ? ((nAlive / total) * 100).toFixed(0) : 0}%) are still actively trading. "Surviving" = 24h volume > $100 and liquidity > $100.`;
}

function renderRecap(data) {
  const scored = data.trending.map((p) => ({ ...p, score: survivalScore(p) }));
  if (!scored.length) { $("#recap-text").textContent = "Daily recap unavailable — no live data."; return; }
  const byKey = {};
  for (const p of scored) { const k = classifyNarrative(p); (byKey[k] = byKey[k] || []).push(p); }
  const topNarr = Object.entries(byKey)
    .map(([k, ps]) => ({ label: NARR_LABEL[k], vol: ps.reduce((s, p) => s + (p.volume.h24 || 0), 0) }))
    .sort((a, b) => b.vol - a.vol)[0];
  const gainer = [...scored].sort((a, b) => (b.change.h24 || -999) - (a.change.h24 || -999))[0];
  const loser = [...scored].sort((a, b) => (a.change.h24 || 999) - (b.change.h24 || 999))[0];
  const topScore = [...scored].sort((a, b) => b.score.total - a.score.total)[0];
  const young = data.newPools.filter((p) => { const d = ageDays(p.created_at); return d != null && d < 1; });
  const youngAlive = young.filter((p) => (p.volume.h24 || 0) > 100 && (p.reserve_usd || 0) > 100).length;
  const totalVol = scored.reduce((s, p) => s + (p.volume.h24 || 0), 0);
  const date = new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  $("#recap-text").innerHTML = `
    <strong>${date} — Solana long tail, in one paragraph.</strong>
    ${esc(topNarr.label)} led today's long-tail flow with ${fmtUSD(topNarr.vol)} in 24h volume across the tracked pools (${fmtUSD(totalVol)} total).
    Biggest mover: <strong>${esc(gainer.symbol)}</strong> at ${fmtPct(gainer.change.h24)} in 24h, while <strong>${esc(loser.symbol)}</strong> fell hardest at ${fmtPct(loser.change.h24)}.
    Strongest survivor is <strong>${esc(topScore.symbol)}</strong> (Survival Score ${topScore.score.total}/100, ${scoreLabel(topScore.score.total)}).
    Of ${young.length} pools born in the last 24h, ${youngAlive} are still actively trading — the rest are already fading.
    <span class="sub">Generated automatically from live CoinGecko API / GeckoTerminal data — no editorial input.</span>`;
}

async function main() {
  $("#data-status").innerHTML = `<span class="dot spin"></span> Loading live data…`;
  const { data, state } = await loadData();
  setStatus(state);
  renderLeaderboard(data);
  renderNarratives(data);
  renderSurvival(data);
  renderRecap(data);
  $("#updated-at").textContent = "Updated " + new Date().toLocaleTimeString();
}

document.addEventListener("DOMContentLoaded", main);
