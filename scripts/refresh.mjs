// refresh.mjs — LongTail Lens data refresh (no dependencies)
// Fetches live snapshots from CoinGecko API + GeckoTerminal into data/snapshot.json.
// Uses curl (robust behind proxies) with retries and polite delays.
// Optional env: COINGECKO_API_KEY (Analyst key raises CoinGecko limits; never commit it).
// Usage: node scripts/refresh.mjs

import { execFile } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const OUT = new URL("../data/snapshot.json", import.meta.url);
const API_KEY = process.env.COINGECKO_API_KEY || "";
const GT = "https://api.geckoterminal.com/api/v2";
const CG = "https://api.coingecko.com/api/v3";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, { headers = {}, tries = 3 } = {}) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const args = ["-sS", "--max-time", "30", "-H", "Accept: application/json"];
      for (const [k, v] of Object.entries(headers)) args.push("-H", `${k}: ${v}`);
      args.push("-w", "\n__HTTP__:%{http_code}", url);
      const { stdout } = await execFileAsync("curl", args);
      const marker = stdout.lastIndexOf("\n__HTTP__:");
      const status = Number(stdout.slice(marker + 10).trim());
      const body = stdout.slice(0, marker);
      if (status === 429 || status >= 500) throw new Error(`HTTP ${status}`);
      if (status !== 200) throw new Error(`HTTP ${status}`);
      return JSON.parse(body);
    } catch (err) {
      const last = attempt === tries;
      console.error(`  [${attempt}/${tries}] ${url} -> ${String(err.message || err).slice(0, 120)}`);
      if (last) return null;
      await sleep(1500 * attempt);
    }
  }
  return null;
}

function normPool(p) {
  const a = p.attributes || {};
  const tx = a.transactions || {};
  const vol = a.volume_usd || {};
  const chg = a.price_change_percentage || {};
  const h24 = tx.h24 || {};
  const name = a.name || "";
  const symbol = name.split(" / ")[0].trim();
  return {
    address: a.address || "",
    name,
    symbol,
    price_usd: a.base_token_price_usd ? Number(a.base_token_price_usd) : null,
    fdv_usd: a.fdv_usd ? Number(a.fdv_usd) : null,
    market_cap_usd: a.market_cap_usd ? Number(a.market_cap_usd) : null,
    reserve_usd: a.reserve_in_usd ? Number(a.reserve_in_usd) : null,
    created_at: a.pool_created_at || null,
    change: {
      m5: chg.m5 != null ? Number(chg.m5) : null,
      h1: chg.h1 != null ? Number(chg.h1) : null,
      h6: chg.h6 != null ? Number(chg.h6) : null,
      h24: chg.h24 != null ? Number(chg.h24) : null,
    },
    volume: {
      h1: vol.h1 != null ? Number(vol.h1) : null,
      h6: vol.h6 != null ? Number(vol.h6) : null,
      h24: vol.h24 != null ? Number(vol.h24) : null,
    },
    tx: {
      buys_h24: h24.buys ?? null,
      sells_h24: h24.sells ?? null,
      buyers_h24: h24.buyers ?? null,
      sellers_h24: h24.sellers ?? null,
    },
  };
}

async function main() {
  console.log("LongTail Lens refresh —", new Date().toISOString());
  const snap = { fetched_at: new Date().toISOString(), trending: [], new_pools: [], ohlcv: {}, categories: {} };

  // 1) GeckoTerminal trending pools (pages 1-2)
  for (const page of [1, 2]) {
    console.log(`GT trending page ${page}...`);
    const d = await getJson(`${GT}/networks/solana/trending_pools?page=${page}`);
    if (d?.data) snap.trending.push(...d.data.map(normPool));
    await sleep(1200);
  }

  // 2) GeckoTerminal new pools (pages 1-3)
  for (const page of [1, 2, 3]) {
    console.log(`GT new pools page ${page}...`);
    const d = await getJson(`${GT}/networks/solana/new_pools?page=${page}`);
    if (d?.data) snap.new_pools.push(...d.data.map(normPool));
    await sleep(1200);
  }

  // 3) OHLCV (daily, 14 candles) for the leaderboard: union of top 15 by 24h
  // volume and top 15 by Survival Score (leaderboard is score-sorted).
  // Score formula duplicated from app.js survivalScore — keep in sync.
  const scoreOf = (p) => {
    const age = p.created_at ? (Date.now() - new Date(p.created_at).getTime()) / 86400000 : null;
    const agePts = age == null ? 0 : Math.min(age / 30, 1) * 25;
    const ratio = p.reserve_usd != null && p.fdv_usd ? p.reserve_usd / p.fdv_usd : 0;
    const liqPts = Math.min(ratio / 0.1, 1) * 25;
    const volPts = Math.min(Math.log10((p.volume?.h24 || 0) + 1) / 6, 1) * 25;
    const buys = p.tx?.buys_h24 ?? 0, sells = p.tx?.sells_h24 ?? 0;
    const buyRatio = buys + sells > 0 ? buys / (buys + sells) : 0.5;
    const buyPts = Math.max(0, Math.min((buyRatio - 0.3) / 0.4, 1)) * 25;
    let total = agePts + liqPts + volPts + buyPts;
    if (p.reserve_usd != null && p.reserve_usd < 50) total = Math.min(total, 10);
    return Math.round(Math.min(total, 100));
  };
  const byVol = [...snap.trending].filter((p) => p.address).sort((a, b) => (b.volume.h24 || 0) - (a.volume.h24 || 0)).slice(0, 15);
  const byScore = [...snap.trending].filter((p) => p.address).sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, 15);
  const top = [...new Map([...byVol, ...byScore].map((p) => [p.address, p])).values()];
  for (const p of top) {
    console.log(`GT ohlcv ${p.symbol}...`);
    const d = await getJson(`${GT}/networks/solana/pools/${p.address}/ohlcv/day?aggregate=1&limit=14`);
    const list = d?.data?.attributes?.ohlcv_list;
    if (Array.isArray(list)) snap.ohlcv[p.address] = list;
    await sleep(1200);
  }

  // 4) CoinGecko category reference (established narratives)
  const cgHeaders = API_KEY ? { "x-cg-demo-api-key": API_KEY } : {};
  const cats = [
    ["meme", "meme-token"],
    ["ai", "artificial-intelligence"],
    ["defi", "decentralized-finance-defi"],
    ["gaming", "gaming"],
    ["depin", "depin"],
  ];
  for (const [key, cat] of cats) {
    console.log(`CG category ${cat}...`);
    const d = await getJson(
      `${CG}/coins/markets?vs_currency=usd&category=${cat}&order=market_cap_desc&per_page=25&page=1&price_change_percentage=24h`,
      { headers: cgHeaders }
    );
    if (Array.isArray(d)) {
      snap.categories[key] = d.map((c) => ({
        id: c.id, symbol: c.symbol, name: c.name,
        price: c.current_price, market_cap: c.market_cap,
        volume_24h: c.total_volume, change_24h: c.price_change_percentage_24h,
      }));
    }
    await sleep(2000);
  }

  mkdirSync(new URL("../data", import.meta.url), { recursive: true });
  writeFileSync(OUT, JSON.stringify(snap, null, 2));
  console.log(`Wrote ${OUT.pathname}`);
  console.log(`  trending: ${snap.trending.length}, new: ${snap.new_pools.length}, ohlcv: ${Object.keys(snap.ohlcv).length}, categories: ${Object.keys(snap.categories).length}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
