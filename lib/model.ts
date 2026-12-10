// Token Radar model, version "radar-2".
//
// The model reads one sealed DefiLlama snapshot and turns it into a ranked board of
// genuine pre-token protocols. Nothing here is a house constant: every multiple is
// calibrated from the snapshot itself, as the median market-cap-to-TVL ratio of the
// live-token protocols in the same snapshot.
//
// The pipeline, in order:
//   1. Calibrate. A "live peer" is a protocol whose token trades and whose market cap
//      and TVL are both positive numbers. The global multiple is the median ratio
//      across all live peers. A category with three or more live peers gets its own
//      median instead; anything else falls back to the global one. Multiples are
//      clamped to 0.05x-3x.
//   2. Select. A protocol is ranked only when it records no token and is not a
//      wrapped, staked or bridged product of a token that already trades. That is the
//      watchlist's own visible rule, applied to every protocol in the snapshot, not
//      just the ones above the watchlist's TVL floor.
//   3. Score. implied = round(tvl x multiple x growth x maturity), where growth
//      bends the value by half of the seven-day TVL change (clamped to -60%/+120%)
//      and maturity rewards a protocol for having run longer with no token, up to
//      three years. A protocol with no listing date is scored as if it were a year
//      old; a protocol with no seven-day change is scored as flat.
//   4. Farm. Every ranked row carries a six-step farm plan. The plan's size follows
//      the protocol's TVL, its holding time follows the protocol's age, and its
//      verbs follow the protocol's category, so a lending market and a DEX do not
//      get the same instructions.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's own numbers, written into data.js so the page can recompute a row. */
export interface ModelParams {
  growthWeight: number;
  growthFloor: number;
  growthCap: number;
  maturityFloor: number;
  maturityRange: number;
  maturityDays: number;
  unknownAgeDays: number;
  multipleFloor: number;
  multipleCap: number;
  minPeers: number;
}

export const MODEL_PARAMS: ModelParams = {
  growthWeight: 0.5,
  growthFloor: -60,
  growthCap: 120,
  maturityFloor: 0.6,
  maturityRange: 0.4,
  maturityDays: 1095,
  unknownAgeDays: 365,
  multipleFloor: 0.05,
  multipleCap: 3,
  minPeers: 3,
};

export const MODEL_VERSION = 'radar-2';

/** One category's calibrated multiple, as the dashboard's calibration table shows it. */
export interface CalibrationEntry {
  category: string;
  multiple: number;
  peers: number;
  source: 'category';
}

export interface Calibration {
  /** Median ratio across every live peer. */
  globalMultiple: number;
  /** How many live peers the global median stands on. */
  globalPeers: number;
  /** Per-category medians, strongest first. Only categories with enough peers. */
  entries: CalibrationEntry[];
  /** Category name -> its calibrated multiple, for scoring. */
  byCategory: Map<string, number>;
}

/** The model's arithmetic for one row, carried in board.json and shown in the drawer. */
export interface ModelDetail {
  multiple: number;
  multiple_source: string;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: ModelDetail;
  farm_steps: string[];
}

/** A board row as the dashboard reads it: the same figures, flattened, no token record. */
export interface DashboardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  multiple: number;
  multiple_source: string;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_steps: string[];
}

/** One live-token protocol, set aside from the ranking as the calibration's evidence. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  /** Market cap over TVL, rounded to four decimals. */
  multiple: number;
}

/** Everything the entry writes, from one snapshot. */
export interface RadarBuild {
  rows: BoardRow[];
  /** The window.RADAR object, written to data.js. */
  data: {
    as_of: string;
    source: string;
    floor_usd: number;
    model: {
      growth_weight: number;
      growth_floor: number;
      growth_cap: number;
      maturity_floor: number;
      maturity_range: number;
      maturity_days: number;
      unknown_age_days: number;
      multiple_floor: number;
      multiple_cap: number;
      min_peers: number;
    };
    model_version: string;
    watchlist_size: number;
    board_size: number;
    early_size: number;
    live_size: number;
    calibration: CalibrationEntry[];
    global_multiple: number;
    global_peers: number;
    rows: DashboardRow[];
    live: LiveRow[];
  };
}

// ---------------------------------------------------------------- helpers

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A YYYY-MM-DD day as UTC milliseconds, so a difference in days is exact. */
function dayMillis(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return Date.UTC(year!, month! - 1, date!);
}

/** Whole days from a listing day to the snapshot day; null when never listed. */
function ageInDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  return Math.round((dayMillis(asOf) - dayMillis(listedAt)) / 86400000);
}

// ---------------------------------------------------------------- selection

/** Categories that mark a wrapped, staked or bridged product, never a launch. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names a protocol name must not begin with. */
const EXCHANGE_NAMES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
];

/** A version marker at the end of a name: a space, then V2, v2, 2.0 or the like. */
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word that marks a wrapped or staked product. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/**
 * Whether a protocol is a genuine pre-token subject: it records no token, and
 * nothing about it says it is a product of a token that already trades. This is
 * the watchlist's own visible rule, with the TVL floor left off, so it also
 * covers the protocols below the floor.
 */
export function isGenuinePreToken(p: SnapshotProtocol): boolean {
  if (p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSION_TAIL.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_NAMES.some((exchange) => p.name.startsWith(exchange))) return false;
  return true;
}

// ---------------------------------------------------------------- calibration

/** A live peer: its token trades, and both its market cap and its TVL are positive. */
function isLivePeer(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0;
}

function ratioOf(p: SnapshotProtocol): number {
  return (p.mcap_usd as number) / p.tvl_usd;
}

/**
 * Calibrate the multiples from the snapshot. The global multiple is the median
 * ratio across every live peer. A category with at least minPeers live peers gets
 * its own median; the rest fall back to the global one. Every multiple is
 * clamped to the model's floor and cap.
 */
export function calibrate(
  protocols: SnapshotProtocol[],
  params: ModelParams = MODEL_PARAMS,
): Calibration {
  const peers = protocols.filter(isLivePeer);
  const globalMultiple = clamp(
    median(peers.map(ratioOf)),
    params.multipleFloor,
    params.multipleCap,
  );
  const byCategory = new Map<string, number>();
  const entries: CalibrationEntry[] = [];
  const perCategory = new Map<string, SnapshotProtocol[]>();
  for (const peer of peers) {
    if (peer.category === null) continue;
    const list = perCategory.get(peer.category) ?? [];
    list.push(peer);
    perCategory.set(peer.category, list);
  }
  for (const [category, list] of perCategory) {
    if (list.length < params.minPeers) continue;
    const multiple = clamp(median(list.map(ratioOf)), params.multipleFloor, params.multipleCap);
    byCategory.set(category, multiple);
    entries.push({ category, multiple, peers: list.length, source: 'category' });
  }
  entries.sort((a, b) => b.multiple - a.multiple || (a.category < b.category ? -1 : 1));
  return { globalMultiple, globalPeers: peers.length, entries, byCategory };
}

/** The multiple a protocol scores with, and where it came from. */
function multipleFor(
  category: string | null,
  calibration: Calibration,
): { multiple: number; source: string } {
  if (category !== null) {
    const own = calibration.byCategory.get(category);
    if (own !== undefined) {
      const peers = calibration.entries.find((e) => e.category === category)!.peers;
      return { multiple: own, source: `${category} median, ${peers} live peers` };
    }
  }
  return {
    multiple: calibration.globalMultiple,
    source: `global median, ${calibration.globalPeers} live peers`,
  };
}

// ---------------------------------------------------------------- scoring

/**
 * Score one protocol: its age, its growth and maturity multipliers, and the
 * implied value of a token launched on its record as it stands.
 */
export function scoreProtocol(
  p: SnapshotProtocol,
  multiple: number,
  multipleSource: string,
  asOf: string,
  params: ModelParams = MODEL_PARAMS,
): { ageDays: number | null; impliedValueUsd: number; detail: ModelDetail } {
  const ageDays = ageInDays(p.listed_at, asOf);
  // The growth the model actually scores on: the seven-day change, held
  // inside the model's floor and cap, and flat when the change is not recorded.
  const growthPct = p.change_7d === null ? 0 : clamp(p.change_7d, params.growthFloor, params.growthCap);
  const growthMultiplier = 1 + (growthPct / 100) * params.growthWeight;
  const effectiveAge = ageDays === null ? params.unknownAgeDays : ageDays;
  const maturityMultiplier =
    params.maturityFloor +
    (Math.min(effectiveAge, params.maturityDays) / params.maturityDays) * params.maturityRange;
  const impliedValueUsd = Math.round(p.tvl_usd * multiple * growthMultiplier * maturityMultiplier);
  const detail: ModelDetail = {
    multiple,
    multiple_source: multipleSource,
    growth_pct: growthPct,
    growth_multiplier: growthMultiplier,
    maturity_multiplier: maturityMultiplier,
    age_days: ageDays,
  };
  return { ageDays, impliedValueUsd, detail };
}

// ---------------------------------------------------------------- farm plans

/** How much capital a farm plan asks for, by the protocol's TVL. */
function farmCapital(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

/** Gas for the first step, by the capital asked for. */
function farmGas(capital: number): number {
  return capital >= 150 ? 8 : 4;
}

/**
 * How long a farm plan holds the position, by the protocol's age: a young
 * protocol needs a longer hold before its activity is counted, an old one does
 * not. An unlisted age holds thirty days, the same as a year-old protocol.
 */
function holdDays(ageDays: number | null): number {
  if (ageDays === null || ageDays >= 365) return 30;
  if (ageDays >= 180) return 45;
  return 60;
}

/** The chains a step names: the first two, or the only one. */
function chainPhrase(chains: string[]): string {
  if (chains.length >= 2) return `${chains[0]} or ${chains[1]}`;
  return chains[0] ?? 'an unnamed chain';
}

/**
 * One category's farm verbs. `{AMT}` is the capital, `{NAME}` the protocol,
 * `{CHAINS}` the chain phrase; a template with no `{CHAINS}` names no chain.
 * The weekly phrase fills "such as ..." in the second step.
 */
interface Playbook {
  action: string;
  weekly: string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  'Risk Curators': {
    action: 'Deposit {AMT} into a {NAME} vault on {CHAINS} and keep the shares.',
    weekly: 'a deposit or a vote',
  },
  'Onchain Capital Allocator': {
    action: 'Deposit {AMT} into a {NAME} vault on {CHAINS} and keep the shares.',
    weekly: 'a deposit or a vote',
  },
  'Basis Trading': {
    action: "Deposit {AMT} into {NAME}'s basis vault on {CHAINS} and keep the position open.",
    weekly: 'a deposit, a swap or a vote',
  },
  CDP: {
    action:
      'Supply {AMT} of USDC to {NAME} on {CHAINS}, then borrow $10 of it back once so both sides of the position are on record.',
    weekly: 'a deposit, a borrow, a repay or a vote',
  },
  'CDP Manager': {
    action:
      'Supply {AMT} of USDC to {NAME} on {CHAINS}, then borrow $10 of it back once so both sides of the position are on record.',
    weekly: 'a deposit, a borrow, a repay or a vote',
  },
  'Collateral Markets': {
    action:
      'Supply {AMT} of USDC to {NAME} on {CHAINS}, then borrow $10 of it back once so both sides of the position are on record.',
    weekly: 'a deposit, a borrow, a repay or a vote',
  },
  Lending: {
    action:
      'Supply {AMT} of USDC to {NAME} on {CHAINS}, then borrow $10 of it back once so both sides of the position are on record.',
    weekly: 'a deposit, a borrow, a repay or a vote',
  },
  'Uncollateralized Lending': {
    action:
      'Supply {AMT} of USDC to {NAME} on {CHAINS}, then borrow $10 of it back once so both sides of the position are on record.',
    weekly: 'a deposit, a borrow, a repay or a vote',
  },
  Dexs: {
    action: "Provide {AMT} of liquidity to {NAME}'s main pool on {CHAINS} and keep the position open.",
    weekly: 'a swap, a deposit or a claim',
  },
  Indexes: {
    action: "Provide {AMT} of liquidity to {NAME}'s main pool on {CHAINS} and keep the position open.",
    weekly: 'a swap, a deposit or a claim',
  },
  'Leveraged Farming': {
    action: "Provide {AMT} of liquidity to {NAME}'s main pool on {CHAINS} and keep the position open.",
    weekly: 'a swap, a deposit or a claim',
  },
  Yield: {
    action: "Provide {AMT} of liquidity to {NAME}'s main pool on {CHAINS} and keep the position open.",
    weekly: 'a swap, a deposit or a claim',
  },
  'Yield Aggregator': {
    action: "Provide {AMT} of liquidity to {NAME}'s main pool on {CHAINS} and keep the position open.",
    weekly: 'a swap, a deposit or a claim',
  },
  RWA: {
    action: "Mint {AMT} of the protocol's yield asset on {CHAINS} and hold it.",
    weekly: 'a deposit, a swap or a vote',
  },
  'Staking Pool': {
    action: "Stake {AMT} of the chain's staking asset through {NAME} and keep the receipt.",
    weekly: 'a stake, a restake or a claim',
  },
  Restaking: {
    action: "Restake {AMT} of the chain's staking asset through {NAME} and keep the receipt.",
    weekly: 'a stake, a restake or a claim',
  },
  Derivatives: {
    action: 'Deposit {AMT} of USDC as margin on {NAME} and open one small hedge.',
    weekly: 'a trade or a hedge',
  },
  'Interest Rate Derivatives': {
    action: 'Deposit {AMT} of USDC as margin on {NAME} and open one small hedge.',
    weekly: 'a trade or a hedge',
  },
  'Prediction Market': {
    action: 'Fund {AMT} and place one market position on {NAME}.',
    weekly: 'a market position',
  },
  'Cross Chain Bridge': {
    action: 'Bridge {AMT} of USDC to {CHAINS} through {NAME} and use the bridged funds in its app.',
    weekly: 'a bridge or a swap',
  },
  Chain: {
    action: 'Move {AMT} onto {NAME} and use its flagship app once a week.',
    weekly: 'a deposit, a swap or a vote',
  },
  'Dual-Token Stablecoin': {
    action: 'Mint or deposit {AMT} of the stable asset through {NAME} on {CHAINS}.',
    weekly: 'a deposit, a swap or a vote',
  },
  'Stablecoin Wrapper': {
    action: 'Mint or deposit {AMT} of the stable asset through {NAME} on {CHAINS}.',
    weekly: 'a deposit, a swap or a vote',
  },
  'Anchor BTC': {
    action: 'Deposit {AMT} of USDC into {NAME} on {CHAINS} and keep the position open.',
    weekly: 'a deposit, a swap or a vote',
  },
  'Crypto Card Issuer': {
    action: 'Deposit {AMT} of USDC into {NAME} on {CHAINS} and keep the position open.',
    weekly: 'a deposit, a swap or a vote',
  },
  'Decentralized BTC': {
    action: 'Deposit {AMT} of USDC into {NAME} on {CHAINS} and keep the position open.',
    weekly: 'a deposit, a swap or a vote',
  },
  Farm: {
    action: 'Deposit {AMT} of USDC into {NAME} on {CHAINS} and keep the position open.',
    weekly: 'a deposit, a swap or a vote',
  },
  'OTC Marketplace': {
    action: 'Deposit {AMT} of USDC into {NAME} on {CHAINS} and keep the position open.',
    weekly: 'a deposit, a swap or a vote',
  },
  CeDeFi: {
    action: 'Deposit {AMT} into {NAME} on {CHAINS} and keep the position open.',
    weekly: 'a deposit, a swap or a vote',
  },
  'Governance Incentives': {
    action: 'Deposit {AMT} with {NAME} on {CHAINS} and vote once on its governance.',
    weekly: 'a vote or a deposit',
  },
  Insurance: {
    action: 'Buy {AMT} of cover from {NAME} on {CHAINS} and keep the policy.',
    weekly: 'a deposit, a swap or a vote',
  },
  'Liquidity Manager': {
    action: 'Deposit {AMT} into a {NAME} managed position on {CHAINS} and keep the shares.',
    weekly: 'a deposit, a swap or a vote',
  },
  Payments: {
    action: 'Route {AMT} of payments through {NAME} on {CHAINS} and keep the receipts.',
    weekly: 'a deposit, a swap or a vote',
  },
};

/** A category the table does not name gets the plain deposit plan. */
const DEFAULT_PLAYBOOK: Playbook = {
  action: 'Deposit {AMT} of USDC into {NAME} on {CHAINS} and keep the position open.',
  weekly: 'a deposit, a swap or a vote',
};

/** The six-step farm plan for one ranked protocol. */
export function farmPlan(p: SnapshotProtocol, ageDays: number | null): string[] {
  const capital = farmCapital(p.tvl_usd);
  const gas = farmGas(capital);
  const hold = holdDays(ageDays);
  const playbook =
    p.category !== null ? (PLAYBOOKS[p.category] ?? DEFAULT_PLAYBOOK) : DEFAULT_PLAYBOOK;
  const chains = chainPhrase(p.chains);
  // A function replacer, so a name or chain that happens to hold a `$` is
  // written out as it stands instead of being read as a replacement pattern.
  const action = playbook.action
    .replaceAll('{AMT}', () => `$${capital}`)
    .replaceAll('{NAME}', () => p.name)
    .replaceAll('{CHAINS}', () => chains);
  return [
    'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline. Cost: under $3 of gas for the first transaction. Time: 5 minutes.',
    `${action} Cost: $${capital} of capital and about $${gas} of gas. Time: 15 minutes to set up.`,
    `Make one qualifying action each week, such as ${playbook.weekly}. Cost: about $2 of gas a week. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot. Cost: the $${capital} stays in the position. Time: ${hold} days.`,
    "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes. Cost: no fee to check, and never pay to claim. Time: 10 minutes.",
    'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it. Cost: nothing but the log. Time: 5 minutes.',
  ];
}

// ---------------------------------------------------------------- the board

/** The live-token protocols set aside from the ranking, strongest market cap first. */
export function liveBenchmarks(protocols: SnapshotProtocol[], count = 24): LiveRow[] {
  const candidates = protocols
    .filter(isLivePeer)
    .filter((p) => p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number))
    .slice(0, count);
  return candidates.map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd as number,
    change_7d: p.change_7d,
    multiple: Math.round(ratioOf(p) * 10000) / 10000,
  }));
}

/**
 * Build the whole entry from a snapshot: the ranked board and the dashboard's
 * data. The board carries every genuine pre-token protocol, the watchlist
 * included, ranked by implied value, strongest first.
 */
export function buildRadar(snapshot: Snapshot, params: ModelParams = MODEL_PARAMS): RadarBuild {
  const calibration = calibrate(snapshot.protocols, params);
  const watchlist = new Set(snapshot.watchlist);
  const scored: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!isGenuinePreToken(p)) continue;
    const { multiple, source } = multipleFor(p.category, calibration);
    const { ageDays, impliedValueUsd, detail } = scoreProtocol(
      p,
      multiple,
      source,
      snapshot.as_of,
      params,
    );
    scored.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      age_days: ageDays,
      implied_value_usd: impliedValueUsd,
      model: detail,
      farm_steps: farmPlan(p, ageDays),
    });
  }
  scored.sort(
    (a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1),
  );
  scored.forEach((row, index) => {
    row.rank = index + 1;
  });

  const dashboardRows: DashboardRow[] = scored.map((row) => ({
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    multiple: row.model.multiple,
    multiple_source: row.model.multiple_source,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    farm_steps: row.farm_steps,
  }));

  const live = liveBenchmarks(snapshot.protocols);
  const watchlistCovered = scored.filter((row) => watchlist.has(row.slug)).length;
  const data = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: {
      growth_weight: params.growthWeight,
      growth_floor: params.growthFloor,
      growth_cap: params.growthCap,
      maturity_floor: params.maturityFloor,
      maturity_range: params.maturityRange,
      maturity_days: params.maturityDays,
      unknown_age_days: params.unknownAgeDays,
      multiple_floor: params.multipleFloor,
      multiple_cap: params.multipleCap,
      min_peers: params.minPeers,
    },
    model_version: MODEL_VERSION,
    watchlist_size: watchlist.size,
    board_size: scored.length,
    early_size: scored.length - watchlistCovered,
    live_size: live.length,
    calibration: calibration.entries,
    global_multiple: calibration.globalMultiple,
    global_peers: calibration.globalPeers,
    rows: dashboardRows,
    live,
  };
  return { rows: scored, data };
}
