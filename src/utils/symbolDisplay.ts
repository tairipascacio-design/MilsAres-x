// Pure frontend symbol mapping helper (Hyperliquid L1 internal coin ID <-> UI display pair)
// Zero imports from server/ allowed here.

export function toInternalCoin(symbol: string): string {
  return String(symbol || 'BTC')
    .trim()
    .toUpperCase()
    .replace('/USDC', '')
    .replace('-PERP', '')
    .replace('USDT', '');
}

export function toInternalPerp(symbol: string): string {
  const coin = toInternalCoin(symbol);
  return coin ? `${coin}-PERP` : 'BTC-PERP';
}

export function formatSymbolDisplay(symbol: string): string {
  const coin = toInternalCoin(symbol);
  return coin ? `${coin}/USDC` : 'BTC/USDC';
}
