// Solana hourly dense schedule: each batch from hello symbols,
// track closes per bar, buy oversold clips, trim winners fast.
import { BPS, runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';
const DROP = 0.02, LOOK = 24, HOLD = 72, TAKE = 0.08, STOP = -0.12; // batch hello bar orders
const BRAKE = 0.09, CLIP = 350n, SLIP = 10000; // hello batch bar orders schedule
const hist = new Map<string, number[]>();
const opened = new Map<string, { px: number; seq: number }>();
let peak = 0, coolUntil = -1;
await runBars({
  onBatch(state: BarsState, batch) {
    for (const { symbol } of state.hello.symbols) {
      const arr = hist.get(symbol) ?? [];
      const px = state.close(symbol);
      arr.push(px === null ? (arr[arr.length - 1] ?? 0) : Number(px));
      hist.set(symbol, arr);
      if (state.positions.has(symbol) && !opened.has(symbol) && px !== null)
        opened.set(symbol, { px: Number(px), seq: batch.seq });
      if (!state.positions.has(symbol)) opened.delete(symbol);
    }
    const eq = Number(state.equity);
    if (eq > peak) peak = eq;
    const orders: OrderInput[] = [];
    if (peak > 0 && eq < peak * (1 - BRAKE)) {
      coolUntil = batch.seq + 10; peak = eq;
      for (const [symbol, p] of state.positions)
        orders.push({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: SLIP });
      return orders.slice(0, 16);
    }
    for (const [symbol, p] of state.positions) {
      const o = opened.get(symbol); const arr = hist.get(symbol)!;
      const now = arr[arr.length - 1];
      if (!o || !now) continue;
      const r = now / o.px - 1;
      if (batch.seq - o.seq >= HOLD || r >= TAKE || r <= STOP)
        orders.push({ side: 'sell', symbol, qty: p.qty, max_slippage_bps: SLIP });
    }
    if (batch.seq <= coolUntil || batch.seq < LOOK) return orders.slice(0, 16);
    const ranked = state.hello.symbols.map(({ symbol }) => {
      const arr = hist.get(symbol)!;
      const now = arr[arr.length - 1], then = arr[arr.length - 1 - LOOK];
      return { symbol, r: now && then ? now / then - 1 : 0 };
    }).filter(x => x.r <= -DROP).sort((a, b) => a.r - b.r).slice(0, 7);
    const clip = (CLIP * state.equity) / BPS;
    const minN = BigInt(state.hello.fees.min_notional_quote_units);
    let cash = state.cash;
    for (const { symbol } of ranked) {
      const n = clip < cash ? clip : cash;
      if (n < minN) continue;
      orders.push({ side: 'buy', symbol, notional_quote_units: n, max_slippage_bps: SLIP });
      cash -= n;
    }
    return orders.slice(0, 16);
  },
});
