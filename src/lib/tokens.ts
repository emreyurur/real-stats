export interface TokenMeta {
  symbol: string;
  name: string;
  logo: string;
  accent: string;
}

export const TOKEN_MAP: Record<string, TokenMeta> = {
  BTC: {
    symbol: "BTC",
    name: "Bitcoin",
    logo: "/tokens/btc.svg",
    accent: "#F7931A",
  },
  ETH: {
    symbol: "ETH",
    name: "Ethereum",
    logo: "/tokens/eth.svg",
    accent: "#627EEA",
  },
  SOL: {
    symbol: "SOL",
    name: "Solana",
    logo: "/tokens/sol.svg?v=2",
    accent: "#9945FF",
  },
  HYPE: {
    symbol: "HYPE",
    name: "Hyperliquid",
    logo: "/tokens/hype.png",
    accent: "#53EAA4",
  },
  XAUT: {
    symbol: "XAUT",
    name: "Tether Gold",
    logo: "/tokens/xaut.png",
    accent: "#F6B51E",
  },
  XRP: {
    symbol: "XRP",
    name: "XRP",
    logo: "/tokens/xrp.svg",
    accent: "#356BF8",
  },
  BNB: {
    symbol: "BNB",
    name: "BNB",
    logo: "/tokens/bnb.png",
    accent: "#F3BA2F",
  },
  NEAR: {
    symbol: "NEAR",
    name: "NEAR Protocol",
    logo: "/tokens/near.jpg",
    accent: "#00EC97",
  },
  ZEC: {
    symbol: "ZEC",
    name: "Zcash",
    logo: "/tokens/zec.png",
    accent: "#F4B728",
  },
  XMR: {
    symbol: "XMR",
    name: "Monero",
    logo: "/tokens/xmr.png",
    accent: "#FF6600",
  },
  ENA: {
    symbol: "ENA",
    name: "Ethena",
    logo: "/tokens/ena.png",
    accent: "#85E6FF",
  },
  LIT: {
    symbol: "LIT",
    name: "Lighter",
    logo: "/tokens/lit.png",
    accent: "#F4F4F7",
  },
  DOGE: {
    symbol: "DOGE",
    name: "Dogecoin",
    logo: "/tokens/doge.png",
    accent: "#C2A633",
  },
  NVDA: {
    symbol: "NVDA",
    name: "NVIDIA",
    logo: "/tokens/nvda.png",
    accent: "#76B900",
  },
  USDT: {
    symbol: "USDT",
    name: "Tether USD",
    logo: "/tokens/usdt.svg",
    accent: "#26A17B",
  },
  USDT0: {
    symbol: "USDT0",
    name: "USDT0",
    logo: "/tokens/usdt.svg",
    accent: "#26A17B",
  },
};

export const KNOWN_MARKETS: Record<string, { symbol: string; underlying: string }> = {
  "0xe6bcdc29b032c00b3614c6d9236f601fb5a15670f1c9aa7aeab8ddee86fdba38": {
    symbol: "ENA-USDT",
    underlying: "ENA",
  },
  "0x8def23de67380cb320decaa86398baad39e7744d07373a4f88e039fd827f4635": {
    symbol: "XMR-USDT",
    underlying: "XMR",
  },
  "0x0bcb88ff6a2c7b394e2579bd0ef659d6344143f9d3e0dd8fb64e86300bc2f010": {
    symbol: "NEAR-USDT",
    underlying: "NEAR",
  },
  "0xd77974a7c47965d7cdbb7f13b238aecab4fa6d2d9995317fe05136d03c778114": {
    symbol: "LIT-USDT",
    underlying: "LIT",
  },
  "0x0255d21d230632a4963ae67ba6e543f9d2a80b1d5a3069fd84da525124bfcd66": {
    symbol: "ZEC-USDT",
    underlying: "ZEC",
  },
  "0x8a7c11d4d1aa1383658eda14cca21be864fe21c911277d4fb2caeb0364f53e68": {
    symbol: "BNB-USDT",
    underlying: "BNB",
  },
  "0xc314a4bc10a6937259f74d480ced63f55add6de39b13b983eea74bbb319c6d98": {
    symbol: "XRP-USDT",
    underlying: "XRP",
  },
  "0x16e576efa4a6f5e27380390c100196c91f89abc5e07307d0e342ed0e61823cd6": {
    symbol: "XAUT-USDT",
    underlying: "XAUT",
  },
  "0x7fa781f5e1d1da7165cf96e5a6898235f55f2d812dd429d3feed69ff776dfa70": {
    symbol: "HYPE-USDT",
    underlying: "HYPE",
  },
  "0xca22f2b22f8c16be70d29e5cc8434bedb778c51d6cb224b64c3ee7d152567936": {
    symbol: "SOL-USDT",
    underlying: "SOL",
  },
  "0xc677aafef3f33649973c8d86acb0f929f54fe1a6168b200399b9465d9e0fd00c": {
    symbol: "ETH-USDT",
    underlying: "ETH",
  },
  "0x03d9f492be9ec3289c0ecbd5b60e9df3c8c74bb5fd51f697a2b85f065f51a9d5": {
    symbol: "BTC-USDT",
    underlying: "BTC",
  },
};

export function getTokenMeta(symbolOrPair?: string): TokenMeta {
  if (!symbolOrPair) {
    return TOKEN_MAP.USDT0;
  }
  const upper = symbolOrPair.toUpperCase();
  const base = upper.split("-")[0].split("/")[0].trim();
  return (
    TOKEN_MAP[base] ||
    TOKEN_MAP[upper] || {
      symbol: base || "TOKEN",
      name: base || "Token",
      logo: "/tokens/usdt.svg",
      accent: "#356BF8",
    }
  );
}

