import { formatEther } from 'viem';
import { Web3WalletState } from '../types/protocols';
import { createAgentKeypair } from './hyperliquidExchange';
import { safeReadJson } from './safeFetch';
import { authorizedFetch } from '../firebase';

export function getUserStorageKey(uid: string, suffix: string): string {
  return `ares_u_${uid}_${suffix}`;
}

export function purgeLegacyGlobalWalletStorage() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('ares_imported_address');
    localStorage.removeItem('ares_hl_agent_pk');
    localStorage.removeItem('ares_hl_agent_addr');
    localStorage.removeItem('ares_ai_autonomy_enabled');
    localStorage.removeItem('ares_gemini_veto_enabled');
    localStorage.removeItem('ares_voice_narrator');
    localStorage.removeItem('ares_background_mode');
  } catch {
    // Ignore storage restriction
  }
}

export function loadStoredWalletAddress(uid?: string | null): string | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const saved = localStorage.getItem(getUserStorageKey(uid, 'imported_address'));
    if (saved && /^0x[a-fA-F0-9]{40}$/.test(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage restriction
  }
  return null;
}

export function saveStoredWalletAddress(address: string, uid?: string | null) {
  if (typeof window === 'undefined' || !uid) return;
  try {
    localStorage.setItem(getUserStorageKey(uid, 'imported_address'), address);
  } catch {
    // Ignore storage restriction
  }
}

export function clearStoredWalletAddress(uid?: string | null) {
  if (typeof window === 'undefined' || !uid) return;
  try {
    localStorage.removeItem(getUserStorageKey(uid, 'imported_address'));
  } catch {
    // Ignore storage restriction
  }
}

export function loadStoredAgentCredentials(
  uid?: string | null
): { address: string; privateKey: string } | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const pk = localStorage.getItem(getUserStorageKey(uid, 'hl_agent_pk'));
    const addr = localStorage.getItem(getUserStorageKey(uid, 'hl_agent_addr'));
    if (pk && addr && /^0x[a-fA-F0-9]{40}$/.test(addr) && /^0x[a-fA-F0-9]{64}$/.test(pk)) {
      return { address: addr, privateKey: pk };
    }
  } catch {
    // Ignore storage restriction
  }
  return null;
}

export function saveStoredAgentCredentials(
  address: string,
  privateKey: string,
  uid?: string | null
) {
  if (typeof window === 'undefined' || !uid) return;
  try {
    localStorage.setItem(getUserStorageKey(uid, 'hl_agent_addr'), address);
    localStorage.setItem(getUserStorageKey(uid, 'hl_agent_pk'), privateKey);
  } catch {
    // Ignore storage restriction
  }
}

export function clearStoredAgentCredentials(uid?: string | null) {
  if (typeof window === 'undefined' || !uid) return;
  try {
    localStorage.removeItem(getUserStorageKey(uid, 'hl_agent_addr'));
    localStorage.removeItem(getUserStorageKey(uid, 'hl_agent_pk'));
  } catch {
    // Ignore storage restriction
  }
}

export function clearAllUserWalletStorage(uid?: string | null) {
  clearStoredWalletAddress(uid);
  clearStoredAgentCredentials(uid);
  purgeLegacyGlobalWalletStorage();
}

// Default initial wallet state (always 100% disconnected, zero balances, no global credentials)
export const DEFAULT_WALLET_STATE: Web3WalletState = {
  isConnected: false,
  address: null,
  chainId: 42161,
  chainName: 'Arbitrum One',
  ethBalance: '0.0000 ETH',
  arbUsdcBalance: '0.00 USDC',
  usdcBalance: '0.00 USDC',
  isMetaMask: false,
  isAuthorized: false,
  isImported: false,
  hyperliquidState: null,
  agentWallet: null,
};

// Chain ID to human name mapping
export const CHAIN_NAMES: Record<number, string> = {
  1: 'Ethereum Mainnet',
  42161: 'Arbitrum One',
  421614: 'Arbitrum Sepolia Testnet',
  998: 'Hyperliquid EVM Bridge',
  1001: 'dYdX Cosmos Subnet',
};

// Check if MetaMask or compatible EIP-1193 injected provider is available
export function getEthereumProvider(): any {
  if (typeof window !== 'undefined' && (window as any).ethereum) {
    return (window as any).ethereum;
  }
  return null;
}

// Connect MetaMask with real EIP-1193 provider and real Hyperliquid + Arbitrum USDC/ETH sync
export async function connectMetaMask(): Promise<Partial<Web3WalletState>> {
  const provider = getEthereumProvider();

  if (!provider) {
    throw new Error(
      'MetaMask no detectado en esta ventana. Usa la pestaña normal de Chrome/MetaMask o pega tu dirección 0x en IMPORTAR BILLETERA.'
    );
  }

  const accounts: string[] = await provider.request({
    method: 'eth_requestAccounts',
  });

  if (!accounts || accounts.length === 0) {
    throw new Error('No se seleccionó ninguna cuenta en MetaMask.');
  }

  const address = accounts[0];
  const chainIdHex = await provider.request({ method: 'eth_chainId' });
  const chainId = parseInt(chainIdHex, 16);

  let ethBalance = '0.0000 ETH';
  let arbUsdcBalance = '0.00 USDC';
  let hlData: any = null;
  let usdcFormatted = '0.00 USDC';

  try {
    const syncRes = await authorizedFetch('/api/wallet/sync-imported', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address }),
    });
    if (syncRes.ok) {
      const syncJson = await safeReadJson(syncRes, 'Sync Hyperliquid');
      hlData = syncJson.hyperliquid;
      if (syncJson.ethBalance) ethBalance = syncJson.ethBalance;
      if (syncJson.arbUsdcBalance) arbUsdcBalance = syncJson.arbUsdcBalance;
      const withdrawable = Number(hlData?.withdrawable ?? hlData?.accountValue ?? 0);
      usdcFormatted = `${withdrawable.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} USDC`;
    }
  } catch (hlErr) {
    console.warn('Could not sync Hyperliquid clearinghouse for MetaMask:', hlErr);
  }

  if (ethBalance === '0.0000 ETH') {
    try {
      const balanceHex = await provider.request({
        method: 'eth_getBalance',
        params: [address, 'latest'],
      });
      ethBalance = `${Number(formatEther(BigInt(balanceHex))).toFixed(4)} ETH`;
    } catch {
      // keep 0.0000 ETH
    }
  }

  return {
    isConnected: true,
    address,
    chainId,
    chainName: CHAIN_NAMES[chainId] || `Red ChainId ${chainId}`,
    ethBalance,
    arbUsdcBalance,
    usdcBalance: usdcFormatted,
    isMetaMask: !!provider.isMetaMask,
    isAuthorized: true,
    isImported: true,
    hyperliquidState: hlData,
  };
}

// Switch Chain on MetaMask
export async function switchMetaMaskChain(targetChainId: number): Promise<boolean> {
  const provider = getEthereumProvider();
  if (!provider) return false;

  const hexChainId = `0x${targetChainId.toString(16)}`;

  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
    return true;
  } catch (switchError: any) {
    if (switchError.code === 4902 && targetChainId === 42161) {
      try {
        await provider.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: '0xa4b1',
              chainName: 'Arbitrum One',
              rpcUrls: ['https://arb1.arbitrum.io/rpc'],
              nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
              blockExplorerUrls: ['https://arbiscan.io'],
            },
          ],
        });
        return true;
      } catch (addError) {
        console.error('Failed to add Arbitrum One chain:', addError);
        return false;
      }
    }
    return false;
  }
}

// Generate REAL secp256k1 Agent Wallet keypair for Hyperliquid L1 API Delegation
export function generateAgentWallet(
  spendingLimitUsdc: number = 25000,
  expiresInHours: number = 24,
  uid?: string | null
) {
  const { address, privateKey } = createAgentKeypair();
  saveStoredAgentCredentials(address, privateKey, uid);

  return {
    address,
    privateKey,
    isAuthorized: true,
    onChainApproved: false,
    spendingLimitUsdc,
    expiresInHours,
  };
}
