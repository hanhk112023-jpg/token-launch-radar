// Token Launch Radar — ranks protocols that record no token by what a token
// would be worth if it launched against today's record, and says how to farm each.
//
// Model (all inputs from the sealed snapshot, nothing hardcoded per protocol):
//   implied = TVL x category multiple x capture x growth x maturity x breadth
// The category multiple is the median mcap/TVL of protocols in the same category
// whose token already trades (TVL >= $10M), shrunk toward the global median by
// n/(n+12) so a single comp cannot shout. Capture is the share of TVL economics
// a token could plausibly claim: curators and allocators route other protocols'
// deposits and earn fees on them, so their TVL is haircut; a venue that owns its
// order flow is not. Growth uses the 7-day TVL change
// through a tanh squash, maturity rewards time tracked with no token recorded
// (log-scaled, capped), breadth rewards multi-chain presence (log-scaled, capped).
//
// Reads /input/snapshot.json (or --input), writes /output/board.json,
// /output/data.js, copies dashboard/ + screenshots/, writes /output/dossier.json.
// Local run: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[]; }

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(1);
}
const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
mkdirSync(out, { recursive: true });

// ---------- eligibility: records no token, not a wrapped/staked/bridged product ----------
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const recordsNoToken = (p: Protocol) => p.gecko_id === null && p.symbol === null;
const isProductOfTraded = (p: Protocol) =>
  (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) ||
  VERSION_SUFFIX.test(p.name) || WRAPPED_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name);
const watchlist = new Set(snap.watchlist);

// ---------- comparable multiples from protocols whose token already trades ----------
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const traded = snap.protocols.filter((p) => !recordsNoToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd >= 10_000_000);
const ratioOf = (p: Protocol) => clamp((p.mcap_usd as number) / p.tvl_usd, 0.005, 2.5);
const globalMultiple = median(traded.map(ratioOf));
const byCategory = new Map<string, number[]>();
for (const p of traded) {
  if (!p.category) continue;
  const list = byCategory.get(p.category) ?? [];
  list.push(ratioOf(p));
  byCategory.set(p.category, list);
}
interface Comp { category: string; n: number; median: number; used: number; }
const comps: Comp[] = [...byCategory.entries()]
  .map(([category, rs]) => {
    const m = median(rs);
    const w = rs.length / (rs.length + 12); // shrinkage toward the global median
    return { category, n: rs.length, median: m, used: Math.min(0.85, w * m + (1 - w) * globalMultiple) };
  })
  .sort((a, b) => b.used - a.used);
const compFor = (category: string | null): Comp =>
  comps.find((c) => c.category === category) ??
  { category: category ?? 'Uncategorised', n: 0, median: globalMultiple, used: globalMultiple };

// ---------- factors ----------
const asOfMs = Date.parse(`${snap.as_of}T00:00:00Z`);
const ageMonths = (p: Protocol) =>
  p.listed_at ? Math.max(0, (asOfMs - Date.parse(`${p.listed_at}T00:00:00Z`)) / (30.44 * 86_400_000)) : null;
const growthFactor = (p: Protocol) => (p.change_7d === null ? 1 : 1 + 0.45 * Math.tanh(p.change_7d / 18));
const maturityFactor = (p: Protocol) => {
  const m = ageMonths(p);
  return m === null ? 1 : clamp(0.86 + 0.11 * Math.log2(1 + m / 6), 0.86, 1.22);
};
const breadthFactor = (p: Protocol) => 1 + 0.035 * Math.log2(Math.max(1, p.chains.length));
// Capture: how much of the TVL's economics a token could claim. Fee-on-routed-TVL
// categories (curators, allocators, managers) and asset-backed ones (RWA, CDP,
// wrappers) are haircut; venues that own their flow keep the full multiple.
const CAPTURE: Record<string, number> = {
  'Risk Curators': 0.45, 'Onchain Capital Allocator': 0.6, 'Liquidity Manager': 0.6,
  'Yield Aggregator': 0.7, 'RWA': 0.65, 'CDP': 0.6, 'Stablecoin Wrapper': 0.5,
  'Chain': 0.85, 'CeDeFi': 0.7, 'Governance Incentives': 0.7, 'Insurance': 0.8,
};
const captureFactor = (p: Protocol) => CAPTURE[p.category ?? ''] ?? 1;

// Radar score 0-100: a farming-priority blend, separate from implied value.
function radarScore(p: Protocol, multiple: number): number {
  const tvlPart = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 6.7) / (9.7 - 6.7), 0, 1) * 38;
  const growthPart = p.change_7d === null ? 7 : clamp(0.5 + p.change_7d / 40, 0, 1) * 18;
  const m = ageMonths(p);
  const agePart = m === null ? 6 : clamp(Math.log2(1 + m / 6) / 3, 0, 1) * 16;
  const breadthPart = clamp(Math.log2(Math.max(1, p.chains.length)) / 4, 0, 1) * 12;
  const multiplePart = clamp(Math.log10(multiple / globalMultiple + 1) / Math.log10(11), 0, 1) * 16;
  return Math.round(tvlPart + growthPart + agePart + breadthPart + multiplePart);
}

// ---------- farm plans: category playbooks, sized and timed ----------
const money = (x: number) =>
  x >= 1e9 ? `$${(x / 1e9).toFixed(2)}B` : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(0)}k` : `$${Math.round(x)}`;
const gasNote = (p: Protocol) =>
  p.chains[0] === 'Ethereum'
    ? 'Ethereum gas: prefer its L2 deployments where offered, batch mainnet moves, budget $5-25 per mainnet transaction at quiet times'
    : `cheap-chain gas on ${p.chains[0] ?? 'its home chain'}: budget $0.05-1 per transaction`;
const capitalTier = (rank: number) =>
  rank <= 15 ? { capital: '$1,000-5,000 core position', time: '30-45 min setup, then 15 min/week for 8-12 weeks' }
  : rank <= 50 ? { capital: '$500-2,000 position', time: '20-30 min setup, then 10 min/week for 8 weeks' }
  : rank <= 110 ? { capital: '$200-750 position', time: '15-20 min setup, then 10 min every two weeks' }
  : { capital: '$100-300 probe position', time: '15 min setup, then a monthly 10 min check-in' };

const PLAYBOOK: Record<string, { action: string; repeat: string; risk: string }> = {
  'Lending': { action: 'supply a blue-chip asset (ETH or a major stablecoin) to the main lending market and borrow a small amount against it', repeat: 'keep utilisation healthy: top up collateral if health factor nears 1.3, and add one fresh supply or repay each week', risk: 'liquidation if collateral falls; never borrow above 50% LTV while farming' },
  'Dexs': { action: 'provide liquidity to the deepest pool (a major pair, not a long-tail token) and do a few genuine swaps through the interface', repeat: 'rebalance the LP weekly, claim and restake any fees, and route one real swap a week through the venue', risk: 'impermanent loss on volatile pairs; prefer stable or correlated pairs for a passive farm' },
  'Yield': { action: 'deposit into the flagship yield vault with a major stablecoin or ETH', repeat: 'compound weekly, rotate a slice into a second vault, and keep the deposit live rather than hopping in and out', risk: 'strategy and smart-contract risk; check what the vault actually holds before sizing up' },
  'Yield Aggregator': { action: 'deposit into the flagship aggregator vault with a major stablecoin or ETH', repeat: 'compound weekly and split across two strategies so activity reads as a real user, not a one-off deposit', risk: 'underlying strategy risk stacks; read the vault breakdown before depositing' },
  'RWA': { action: 'complete any KYC the issuer requires, then hold the tokenised asset or treasury product in your own wallet', repeat: 'add a small monthly top-up and keep the position through a full yield cycle instead of flipping it', risk: 'KYC, jurisdiction and issuer risk; some products cannot be held from every country' },
  'Risk Curators': { action: 'deposit into a curated vault run by this curator on a lending venue (Morpho-style vaults are the usual surface)', repeat: 'stay deposited through rebalances, add weekly, and spread across two of the curator\'s vaults', risk: 'curator allocation risk; check the vault\'s market list and caps before depositing' },
  'Onchain Capital Allocator': { action: 'deposit into the allocator\'s flagship vault and hold the receipt token', repeat: 'compound weekly, try a second strategy sleeve, and keep a steady balance for 8+ weeks', risk: 'allocation can shift into riskier markets; monitor what the vault holds' },
  'Basis Trading': { action: 'run the delta-neutral trade the protocol is built for: long spot or yield asset against a short perp, sized to stay market-neutral', repeat: 'check funding daily for the first week, then weekly; rebalance the hedge whenever drift passes 5%', risk: 'funding can flip negative and liquidation risk sits on the short leg; keep margin buffer' },
  'CDP': { action: 'lock collateral and mint the stablecoin at a conservative ratio, then put the minted stable to work in a lending market', repeat: 'keep the collateral ratio above 200%, add collateral on dips, and transact monthly so the vault stays active', risk: 'depeg and liquidation risk; a thin stablecoin is hard to exit at size' },
  'Restaking': { action: 'restake ETH or a liquid staking token through the protocol and delegate to an operator', repeat: 'stay delegated, add monthly, and use one integrated service so the stake is doing real work', risk: 'slashing and lock-up risk; withdrawals may take days to weeks' },
  'Collateral Markets': { action: 'deposit collateral into a vault and delegate it to secure a network or service', repeat: 'keep the delegation live, add monthly, and diversify across two operators or networks', risk: 'slashing risk and long withdrawal queues; size as a long lock-up' },
  'Chain': { action: 'bridge a modest amount onto the chain and use its native apps: a swap, a lending deposit and a mint or claim if one exists', repeat: 'transact weekly across at least three different apps and keep a small native balance parked on-chain', risk: 'bridge risk and a thin ecosystem; never bridge more than you can afford to strand' },
  'Derivatives': { action: 'open small, genuine perp or options positions and close them cleanly; volume quality beats wash volume', repeat: 'trade a few times a week at modest size, vary pairs, and keep margin in the account between sessions', risk: 'trading losses are the farm cost here; cap weekly loss before you start' },
  'Payments': { action: 'route real payments or transfers through the network and keep a working balance in its wallet or channel', repeat: 'make at least one genuine transfer a week and keep liquidity available rather than draining it', risk: 'channel and custody risk; test with a small amount first' },
  'Insurance': { action: 'buy cover for a position you actually hold, or underwrite a small slice of a pool if that side is open', repeat: 'renew cover monthly and keep the underwriting stake in place through a full epoch', risk: 'underwriting can be slashed by claims; cover may not pay as expected' },
  'Staking Pool': { action: 'stake the native asset through the pool and hold the receipt', repeat: 'compound rewards monthly and keep the stake delegated to an active validator', risk: 'validator and lock-up risk; check unbonding time before staking' },
  'Stablecoin Wrapper': { action: 'wrap a major stablecoin into the protocol\'s yield-bearing form and hold it', repeat: 'keep the wrapped balance live, add monthly, and use it once in a lending market', risk: 'wrapper and underlying issuer risk stack; verify redemption works with a test amount' },
  'Governance Incentives': { action: 'lock or stake into the incentive programme and vote or delegate whenever a proposal is live', repeat: 'vote every epoch, claim and relock rewards, and keep the lock through at least two cycles', risk: 'lock-ups bite if you need the capital back; check exit terms first' },
  'CeDeFi': { action: 'open the account, complete verification, and hold a yield or trading balance on the platform', repeat: 'keep a steady balance, transact monthly, and export statements so your history is provable', risk: 'custodial and counterparty risk; this is not self-custody, so cap the balance' },
  'Liquidity Manager': { action: 'deposit into a managed LP vault on a major pair and let it rebalance', repeat: 'stay in through volatility, compound fees weekly, and compare against holding the pair outright', risk: 'managed LP still carries impermanent loss; fees must outrun it' },
};
const FALLBACK = { action: 'use the protocol\'s core product with a real position: deposit, trade or stake, whichever it is built for', repeat: 'return weekly with a genuine transaction and keep a live balance rather than a one-off visit', risk: 'smart-contract risk; start with a test amount and verify withdrawals work' };

function farmSteps(p: Protocol, rank: number, implied: number): string[] {
  const play = PLAYBOOK[p.category ?? ''] ?? FALLBACK;
  const tier = capitalTier(rank);
  const chains = p.chains.slice(0, 3).join(', ') || 'its home chain';
  return [
    `Verify first: open ${p.name} only from its official site or docs (never a search ad), confirm it still records no token, and test a $25 deposit and withdrawal before sizing up.`,
    `Position: ${play.action} on ${chains}. Target a ${tier.capital}; ${gasNote(p)}.`,
    `Cadence (${tier.time}): ${play.repeat}. Steady, varied activity is what snapshot-style airdrops have historically rewarded.`,
    `Watch the signal: implied value here is ${money(implied)} against ${money(p.tvl_usd)} TVL${p.change_7d === null ? '' : `, TVL ${p.change_7d >= 0 ? 'up' : 'down'} ${Math.abs(p.change_7d).toFixed(1)}% in 7 days`}. Re-check monthly; if TVL halves or a token is announced, reassess the farm.`,
    `Risk budget: ${play.risk}. No token is promised — treat any future allocation as a bonus on a position you would hold anyway.`,
    `Exit plan: if a token launches, claim promptly from the official announcement, check vesting and lock terms before selling or staking, and keep records of deposits for taxes.`,
  ];
}

function whyLines(p: Protocol, comp: Comp, implied: number): string[] {
  const m = ageMonths(p);
  const lines = [
    `${money(p.tvl_usd)} TVL x ${comp.used.toFixed(3)} category multiple (${comp.n} traded ${comp.category} comps, median ${comp.median.toFixed(3)}, shrunk to global ${globalMultiple.toFixed(3)}) x ${captureFactor(p).toFixed(2)} capture${captureFactor(p) < 1 ? ' (fee-on-routed or asset-backed TVL is haircut)' : ''}`,
    p.change_7d === null ? '7-day TVL change unreported: growth factor held at 1.00'
      : `7-day TVL change ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% -> growth factor ${growthFactor(p).toFixed(2)}`,
    m === null ? 'Tracking start unreported: maturity factor held at 1.00'
      : `Tracked ${m.toFixed(0)} months with no token recorded -> maturity factor ${maturityFactor(p).toFixed(2)}`,
    `${p.chains.length} chain${p.chains.length === 1 ? '' : 's'} (${p.chains.slice(0, 4).join(', ')}${p.chains.length > 4 ? ', ...' : ''}) -> breadth factor ${breadthFactor(p).toFixed(2)}`,
    `Implied launch value ${money(implied)} if the record stayed as it is; a claim of this model, not a prediction that a token comes.`,
  ];
  return lines;
}

// ---------- build the board: whole watchlist + best pre-token protocols below the floor ----------
// A no-token protocol at or above the floor that the watchlist leaves out was
// excluded by the house rule for a reason the snapshot does not carry (a parent
// protocol): it is a product of something else, so it stays off the board.
// Below the floor that test cannot run, so the name/category exclusions apply.
const candidates = snap.protocols.filter((p) =>
  recordsNoToken(p) && !isProductOfTraded(p) && (watchlist.has(p.slug) || p.tvl_usd < snap.floor_usd));
const scored = candidates.map((p) => {
  const comp = compFor(p.category);
  const implied = Math.max(1, Math.round(p.tvl_usd * comp.used * captureFactor(p) * growthFactor(p) * maturityFactor(p) * breadthFactor(p)));
  return { p, comp, implied, score: radarScore(p, comp.used) };
}).sort((a, b) => b.implied - a.implied || a.p.slug.localeCompare(b.p.slug));

const BOARD_SIZE = 160;
const chosen = scored.slice(0, BOARD_SIZE);
for (const s of scored) {
  if (watchlist.has(s.p.slug) && !chosen.includes(s)) chosen.push(s); // watchlist is a floor
}
chosen.sort((a, b) => b.implied - a.implied || a.p.slug.localeCompare(b.p.slug));

const rows = chosen.map((s, i) => {
  const rank = i + 1;
  const tier = capitalTier(rank);
  return {
    rank, slug: s.p.slug, name: s.p.name, category: s.p.category ?? 'Uncategorised',
    chains: s.p.chains, tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d,
    listed_at: s.p.listed_at, age_months: ageMonths(s.p) === null ? null : Math.round(ageMonths(s.p) as number),
    implied_value_usd: s.implied, multiple: Number(s.comp.used.toFixed(4)),
    comp_n: s.comp.n, comp_median: Number(s.comp.median.toFixed(4)),
    capture_factor: captureFactor(s.p),
    growth_factor: Number(growthFactor(s.p).toFixed(3)),
    maturity_factor: Number(maturityFactor(s.p).toFixed(3)),
    breadth_factor: Number(breadthFactor(s.p).toFixed(3)),
    score: s.score, watchlist: watchlist.has(s.p.slug),
    capital: tier.capital, time: tier.time,
    why: whyLines(s.p, s.comp, s.implied),
    farm_steps: farmSteps(s.p, rank, s.implied),
  };
});

const board = {
  as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd,
  model: 'implied = TVL x shrunk category mcap/TVL multiple x capture x growth x maturity x breadth',
  global_multiple: Number(globalMultiple.toFixed(4)), traded_comps: traded.length,
  rows: rows.map((r) => ({
    slug: r.slug, name: r.name, rank: r.rank, implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps, category: r.category, tvl_usd: r.tvl_usd,
    change_7d: r.change_7d, chains: r.chains, watchlist: r.watchlist, score: r.score,
  })),
};
writeFileSync(join(out, 'board.json'), `${JSON.stringify(board)}\n`);

const radar = {
  asOf: snap.as_of, source: snap.source, floorUsd: snap.floor_usd,
  globalMultiple: Number(globalMultiple.toFixed(4)), tradedComps: traded.length,
  protocolCount: snap.protocols.length, watchlistCount: snap.watchlist.length,
  candidateCount: candidates.length,
  comps: comps.map((c) => ({ category: c.category, n: c.n, median: Number(c.median.toFixed(4)), used: Number(c.used.toFixed(4)) })),
  rows,
};
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

// ---------- copy dashboard + screenshots, then the dossier ----------
function copyDir(src: string, dst: string): string[] {
  mkdirSync(dst, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(src).sort()) {
    const from = join(src, name);
    if (statSync(from).isDirectory()) names.push(...copyDir(from, join(dst, name)));
    else { copyFileSync(from, join(dst, name)); names.push(name); }
  }
  return names;
}
copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length !== 3) process.stderr.write(`token radar: screenshots/ holds ${shots.length} images, expected 3\n`);
writeFileSync(join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
process.stderr.write(`token radar: ${rows.length} rows, watchlist ${rows.filter((r) => r.watchlist).length}/${snap.watchlist.length}, top ${rows[0].name} ${money(rows[0].implied_value_usd)}\n`);
