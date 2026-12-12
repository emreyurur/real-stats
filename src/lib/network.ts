export type RealNetwork = "mainnet" | "testnet";

export interface RealNetworkConfig {
  id: RealNetwork;
  label: string;
  shortLabel: string;
  apiBase: string;
  wsUrl: string;
  appUrl: string;
  explorerUrl: string;
}

const NETWORK_CONFIGS: Record<RealNetwork, RealNetworkConfig> = {
  mainnet: {
    id: "mainnet",
    label: "REAL Mainnet",
    shortLabel: "Mainnet",
    apiBase: "https://indexer.api.real.xyz/api/v1",
    wsUrl: "wss://indexer.api.real.xyz/api/v1/streams/events?heartbeat=true",
    appUrl: "https://app.real.xyz",
    explorerUrl: "https://realscan.xyz",
  },
  testnet: {
    id: "testnet",
    label: "REAL Testnet",
    shortLabel: "Testnet",
    apiBase: "https://indexer.api.testnet.real.xyz/api/v1",
    wsUrl: "wss://indexer.api.testnet.real.xyz/api/v1/streams/events?heartbeat=true",
    appUrl: "https://testnet.real.xyz",
    explorerUrl: "https://realscan.xyz",
  },
};

export function parseNetwork(raw?: string | null): RealNetwork {
  return String(raw || "").toLowerCase() === "testnet" ? "testnet" : "mainnet";
}

export function getNetworkConfig(network: RealNetwork): RealNetworkConfig {
  return NETWORK_CONFIGS[network] || NETWORK_CONFIGS.mainnet;
}
