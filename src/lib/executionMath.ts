export interface OrderbookLevel {
  price: number;
  size: number;
  notional: number;
  cumulativeNotional: number;
  cumulativeSize: number;
  bpsFromMid: number;
}

export interface SlippageSimulationResult {
  side: "buy" | "sell";
  orderType: "market" | "limit";
  targetUsd: number;
  filledUsd: number;
  filledBase: number;
  fillPct: number;
  exhausted: boolean;
  midPrice: number;
  bestPrice: number;
  avgFillPrice: number;
  worstPrice: number;
  slippageBps: number; // vs mid price (positive = worse than mid, negative = better than mid for passive limit)
  priceImpactBps: number; // vs best bid/ask
  feeBps: number;
  allInCostBps: number;
  slippageUsd: number;
  feeUsd: number;
  allInCostUsd: number;
  levelsConsumed: number;
  immediateFillUsd: number;
  restingMakerUsd: number;
  queueAheadUsd: number;
  limitPrice?: number;
}

export interface DepthBand {
  bps: number;
  label: string;
  bidUsd: number;
  askUsd: number;
  totalUsd: number;
  imbalancePct: number; // -100 (all ask) to +100 (all bid)
}

export const SLIPPAGE_PRESET_SIZES = [
  10_000,
  25_000,
  50_000,
  100_000,
  250_000,
  500_000,
  1_000_000,
] as const;

export function normalizeOrderbookSide(
  rawLevels: Array<{ price_level?: string; volume?: string; price?: number; size?: number }>,
  side: "bid" | "ask",
  midPrice: number
): OrderbookLevel[] {
  const parsed = rawLevels
    .map((lvl) => {
      const price =
        typeof lvl.price === "number"
          ? lvl.price
          : parseFloat(lvl.price_level || "0");
      const size =
        typeof lvl.size === "number"
          ? lvl.size
          : parseFloat(lvl.volume || "0");
      return { price, size };
    })
    .filter((l) => Number.isFinite(l.price) && Number.isFinite(l.size) && l.price > 0 && l.size > 0);

  // Bids highest first, Asks lowest first
  parsed.sort((a, b) => (side === "bid" ? b.price - a.price : a.price - b.price));

  let cumNotional = 0;
  let cumSize = 0;
  return parsed.map((l) => {
    const notional = l.price * l.size;
    cumNotional += notional;
    cumSize += l.size;
    const bpsFromMid =
      midPrice > 0 ? ((l.price - midPrice) / midPrice) * 10_000 : 0;
    return {
      price: l.price,
      size: l.size,
      notional,
      cumulativeNotional: cumNotional,
      cumulativeSize: cumSize,
      bpsFromMid,
    };
  });
}

export function simulateOrderExecution(params: {
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  side: "buy" | "sell";
  targetUsd: number;
  midPrice: number;
  takerFeeBps: number;
  makerFeeBps: number;
  orderType?: "market" | "limit";
  limitOffsetBps?: number; // signed offset from midPrice: e.g. -5 = 5bps below mid, +5 = 5bps above mid
}): SlippageSimulationResult {
  const {
    bids,
    asks,
    side,
    targetUsd,
    midPrice,
    takerFeeBps,
    makerFeeBps,
    orderType = "market",
    limitOffsetBps = 0,
  } = params;

  const book = side === "buy" ? asks : bids;
  const sameSideBook = side === "buy" ? bids : asks;
  const bestPrice = book[0]?.price || midPrice || 0;
  const safeMid = midPrice > 0 ? midPrice : bestPrice;

  if (targetUsd <= 0 || safeMid <= 0) {
    return {
      side,
      orderType,
      targetUsd,
      filledUsd: 0,
      filledBase: 0,
      fillPct: 0,
      exhausted: false,
      midPrice: safeMid,
      bestPrice,
      avgFillPrice: bestPrice,
      worstPrice: bestPrice,
      slippageBps: 0,
      priceImpactBps: 0,
      feeBps: orderType === "market" ? takerFeeBps : makerFeeBps,
      allInCostBps: orderType === "market" ? takerFeeBps : makerFeeBps,
      slippageUsd: 0,
      feeUsd: 0,
      allInCostUsd: 0,
      levelsConsumed: 0,
      immediateFillUsd: 0,
      restingMakerUsd: 0,
      queueAheadUsd: 0,
    };
  }

  // Limit price simulation
  const limitPrice =
    orderType === "limit"
      ? safeMid * (1 + limitOffsetBps / 10_000)
      : undefined;

  let remainingUsd = targetUsd;
  let immediateFillUsd = 0;
  let immediateFillBase = 0;
  let worstPrice = bestPrice;
  let levelsConsumed = 0;

  for (const lvl of book) {
    if (remainingUsd <= 1e-6) break;
    if (orderType === "limit" && limitPrice !== undefined) {
      if (side === "buy" && lvl.price > limitPrice) break;
      if (side === "sell" && lvl.price < limitPrice) break;
    }

    const takeUsd = Math.min(remainingUsd, lvl.notional);
    const takeBase = takeUsd / lvl.price;
    immediateFillUsd += takeUsd;
    immediateFillBase += takeBase;
    remainingUsd -= takeUsd;
    worstPrice = lvl.price;
    levelsConsumed += 1;
  }

  if (orderType === "limit" && limitPrice !== undefined) {
    const restingMakerUsd = Math.max(0, targetUsd - immediateFillUsd);
    const restingMakerBase = limitPrice > 0 ? restingMakerUsd / limitPrice : 0;
    const totalBase = immediateFillBase + restingMakerBase;
    const avgFillPrice = totalBase > 0 ? targetUsd / totalBase : limitPrice;

    // Queue ahead on same side book if passive
    let queueAheadUsd = 0;
    for (const lvl of sameSideBook) {
      if (side === "buy" && lvl.price >= limitPrice) {
        queueAheadUsd += lvl.notional;
      } else if (side === "sell" && lvl.price <= limitPrice) {
        queueAheadUsd += lvl.notional;
      }
    }

    const slippageBps =
      side === "buy"
        ? ((avgFillPrice - safeMid) / safeMid) * 10_000
        : ((safeMid - avgFillPrice) / safeMid) * 10_000;

    const priceImpactBps =
      bestPrice > 0
        ? side === "buy"
          ? ((avgFillPrice - bestPrice) / bestPrice) * 10_000
          : ((bestPrice - avgFillPrice) / bestPrice) * 10_000
        : 0;

    const takerShare = targetUsd > 0 ? immediateFillUsd / targetUsd : 0;
    const makerShare = 1 - takerShare;
    const blendedFeeBps = takerShare * takerFeeBps + makerShare * makerFeeBps;
    const allInCostBps = slippageBps + blendedFeeBps;
    const slippageUsd = (slippageBps / 10_000) * targetUsd;
    const feeUsd = (blendedFeeBps / 10_000) * targetUsd;
    const allInCostUsd = slippageUsd + feeUsd;

    return {
      side,
      orderType: "limit",
      targetUsd,
      filledUsd: targetUsd,
      filledBase: totalBase,
      fillPct: 100,
      exhausted: false,
      midPrice: safeMid,
      bestPrice,
      avgFillPrice,
      worstPrice: immediateFillUsd > 0 ? worstPrice : limitPrice,
      slippageBps,
      priceImpactBps,
      feeBps: blendedFeeBps,
      allInCostBps,
      slippageUsd,
      feeUsd,
      allInCostUsd,
      levelsConsumed,
      immediateFillUsd,
      restingMakerUsd,
      queueAheadUsd,
      limitPrice,
    };
  }

  // Market order execution
  const filledUsd = immediateFillUsd;
  const filledBase = immediateFillBase;
  const fillPct = targetUsd > 0 ? (filledUsd / targetUsd) * 100 : 0;
  const exhausted = remainingUsd > 1;
  const avgFillPrice = filledBase > 0 ? filledUsd / filledBase : bestPrice;

  const slippageBps =
    filledUsd > 0
      ? side === "buy"
        ? ((avgFillPrice - safeMid) / safeMid) * 10_000
        : ((safeMid - avgFillPrice) / safeMid) * 10_000
      : 0;

  const priceImpactBps =
    filledUsd > 0 && bestPrice > 0
      ? side === "buy"
        ? ((avgFillPrice - bestPrice) / bestPrice) * 10_000
        : ((bestPrice - avgFillPrice) / bestPrice) * 10_000
      : 0;

  const feeBps = takerFeeBps;
  const allInCostBps = slippageBps + feeBps;
  const slippageUsd = (slippageBps / 10_000) * filledUsd;
  const feeUsd = (feeBps / 10_000) * filledUsd;
  const allInCostUsd = slippageUsd + feeUsd;

  return {
    side,
    orderType: "market",
    targetUsd,
    filledUsd,
    filledBase,
    fillPct,
    exhausted,
    midPrice: safeMid,
    bestPrice,
    avgFillPrice,
    worstPrice,
    slippageBps,
    priceImpactBps,
    feeBps,
    allInCostBps,
    slippageUsd,
    feeUsd,
    allInCostUsd,
    levelsConsumed,
    immediateFillUsd: filledUsd,
    restingMakerUsd: 0,
    queueAheadUsd: 0,
  };
}

export function computeDepthBands(
  bids: OrderbookLevel[],
  asks: OrderbookLevel[],
  midPrice: number
): DepthBand[] {
  const bandDefs = [
    { bps: 5, label: "±5 bps" },
    { bps: 10, label: "±10 bps" },
    { bps: 25, label: "±25 bps" },
    { bps: 50, label: "±50 bps" },
    { bps: 100, label: "±100 bps" },
    { bps: 999999, label: "Full Book" },
  ];

  return bandDefs.map(({ bps, label }) => {
    let bidUsd = 0;
    let askUsd = 0;
    for (const b of bids) {
      const dist =
        midPrice > 0 ? ((midPrice - b.price) / midPrice) * 10_000 : 0;
      if (bps >= 999999 || dist <= bps) {
        bidUsd += b.notional;
      }
    }
    for (const a of asks) {
      const dist =
        midPrice > 0 ? ((a.price - midPrice) / midPrice) * 10_000 : 0;
      if (bps >= 999999 || dist <= bps) {
        askUsd += a.notional;
      }
    }
    const totalUsd = bidUsd + askUsd;
    const imbalancePct =
      totalUsd > 0 ? ((bidUsd - askUsd) / totalUsd) * 100 : 0;

    return {
      bps,
      label,
      bidUsd,
      askUsd,
      totalUsd,
      imbalancePct,
    };
  });
}

export function computeSafeMaxOrderUsd(
  levels: OrderbookLevel[],
  side: "buy" | "sell",
  midPrice: number,
  maxSlippageBps = 10
): number {
  if (!levels.length || midPrice <= 0) return 0;
  let cumUsd = 0;
  let cumBase = 0;

  for (const lvl of levels) {
    const nextUsd = cumUsd + lvl.notional;
    const nextBase = cumBase + lvl.size;
    const avgPrice = nextUsd / nextBase;
    const slipBps =
      side === "buy"
        ? ((avgPrice - midPrice) / midPrice) * 10_000
        : ((midPrice - avgPrice) / midPrice) * 10_000;

    if (slipBps <= maxSlippageBps) {
      cumUsd = nextUsd;
      cumBase = nextBase;
    } else {
      // Solve exact partial fill within this level that keeps VWAP at maxSlippageBps
      const targetAvg =
        side === "buy"
          ? midPrice * (1 + maxSlippageBps / 10_000)
          : midPrice * (1 - maxSlippageBps / 10_000);
      // (cumUsd + x) / (cumBase + x / lvl.price) = targetAvg
      // cumUsd + x = targetAvg * cumBase + (targetAvg / lvl.price) * x
      // x * (1 - targetAvg / lvl.price) = targetAvg * cumBase - cumUsd
      const denom = 1 - targetAvg / lvl.price;
      if (Math.abs(denom) > 1e-9) {
        const x = (targetAvg * cumBase - cumUsd) / denom;
        if (x > 0 && x <= lvl.notional) {
          cumUsd += x;
        }
      }
      break;
    }
  }
  return Math.max(0, cumUsd);
}
