import type { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { db, OperationType, handleFirestoreError } from '../firebase';
import { ProtocolId } from '../types/protocols';

export interface IsolatedVaultRecord {
  masterAddress: string;
  agentAddress: string;
  agentPrivateKey: string;
  agentAuthorized: boolean;
  agentOnChainApproved: boolean;
  spendingLimitUsdc: number;
  expiresInHours: number;
  selectedProtocol: ProtocolId;
}

const VALID_PROTOCOLS: ProtocolId[] = ['HYPERLIQUID', 'GMX_V2', 'DYDX'];

function sanitizeEvmAddress(val?: string | null): string {
  const clean = String(val || '').trim();
  return /^0x[a-fA-F0-9]{40}$/.test(clean) ? clean : '';
}

function sanitizeAgentPk(val?: string | null): string {
  const clean = String(val || '').trim();
  return /^0x[a-fA-F0-9]{64}$/.test(clean) ? clean : '';
}

function sanitizeProtocol(val?: string | null): ProtocolId {
  return VALID_PROTOCOLS.includes(val as ProtocolId)
    ? (val as ProtocolId)
    : 'HYPERLIQUID';
}

export async function ensureUserAccountDoc(user: User): Promise<void> {
  const uid = user.uid;
  const userPath = `usuarios/${uid}`;
  const ref = doc(db, 'usuarios', uid);
  const cleanEmail = String(user.email || '').trim().slice(0, 254);
  const cleanName = String(user.displayName || '').trim().slice(0, 120);

  if (!cleanEmail) return;

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        email: cleanEmail,
        displayName: cleanName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      if (existing?.email !== cleanEmail || existing?.displayName !== cleanName) {
        await updateDoc(ref, {
          email: cleanEmail,
          displayName: cleanName,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function loadUserVaultFromFirestore(
  uid: string
): Promise<IsolatedVaultRecord | null> {
  if (!uid) return null;
  const path = `usuarios/${uid}/boveda/principal`;
  try {
    const snap = await getDoc(doc(db, 'usuarios', uid, 'boveda', 'principal'));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      masterAddress: sanitizeEvmAddress(d?.masterAddress),
      agentAddress: sanitizeEvmAddress(d?.agentAddress),
      agentPrivateKey: sanitizeAgentPk(d?.agentPrivateKey),
      agentAuthorized: Boolean(d?.agentAuthorized),
      agentOnChainApproved: Boolean(d?.agentOnChainApproved),
      spendingLimitUsdc: Number.isFinite(Number(d?.spendingLimitUsdc))
        ? Math.max(0, Math.min(10_000_000, Number(d?.spendingLimitUsdc)))
        : 25000,
      expiresInHours: Number.isFinite(Number(d?.expiresInHours))
        ? Math.max(0, Math.min(8760, Number(d?.expiresInHours)))
        : 24,
      selectedProtocol: sanitizeProtocol(d?.selectedProtocol),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserVaultToFirestore(
  user: User,
  payload: Partial<IsolatedVaultRecord>
): Promise<void> {
  const uid = user.uid;
  if (!uid) return;
  await ensureUserAccountDoc(user);

  const path = `usuarios/${uid}/boveda/principal`;
  const ref = doc(db, 'usuarios', uid, 'boveda', 'principal');

  try {
    const existingSnap = await getDoc(ref);
    const prev = existingSnap.exists() ? existingSnap.data() : null;

    const nextMaster =
      payload.masterAddress !== undefined
        ? sanitizeEvmAddress(payload.masterAddress)
        : sanitizeEvmAddress(prev?.masterAddress);
    const nextAgentAddr =
      payload.agentAddress !== undefined
        ? sanitizeEvmAddress(payload.agentAddress)
        : sanitizeEvmAddress(prev?.agentAddress);
    const nextAgentPk =
      payload.agentPrivateKey !== undefined
        ? sanitizeAgentPk(payload.agentPrivateKey)
        : sanitizeAgentPk(prev?.agentPrivateKey);
    const nextAuthorized =
      payload.agentAuthorized !== undefined
        ? Boolean(payload.agentAuthorized)
        : Boolean(prev?.agentAuthorized);
    const nextOnChain =
      payload.agentOnChainApproved !== undefined
        ? Boolean(payload.agentOnChainApproved)
        : Boolean(prev?.agentOnChainApproved);
    const nextLimit =
      payload.spendingLimitUsdc !== undefined
        ? Math.max(0, Math.min(10_000_000, Number(payload.spendingLimitUsdc) || 0))
        : Math.max(0, Math.min(10_000_000, Number(prev?.spendingLimitUsdc ?? 25000)));
    const nextHours =
      payload.expiresInHours !== undefined
        ? Math.max(0, Math.min(8760, Number(payload.expiresInHours) || 0))
        : Math.max(0, Math.min(8760, Number(prev?.expiresInHours ?? 24)));
    const nextProtocol =
      payload.selectedProtocol !== undefined
        ? sanitizeProtocol(payload.selectedProtocol)
        : sanitizeProtocol(prev?.selectedProtocol);

    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        masterAddress: nextMaster,
        agentAddress: nextAgentAddr,
        agentPrivateKey: nextAgentPk,
        agentAuthorized: nextAuthorized,
        agentOnChainApproved: nextOnChain,
        spendingLimitUsdc: nextLimit,
        expiresInHours: nextHours,
        selectedProtocol: nextProtocol,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        masterAddress: nextMaster,
        agentAddress: nextAgentAddr,
        agentPrivateKey: nextAgentPk,
        agentAuthorized: nextAuthorized,
        agentOnChainApproved: nextOnChain,
        spendingLimitUsdc: nextLimit,
        expiresInHours: nextHours,
        selectedProtocol: nextProtocol,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function clearUserVaultInFirestore(uid: string): Promise<void> {
  if (!uid) return;
  const path = `usuarios/${uid}/boveda/principal`;
  try {
    await deleteDoc(doc(db, 'usuarios', uid, 'boveda', 'principal'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
