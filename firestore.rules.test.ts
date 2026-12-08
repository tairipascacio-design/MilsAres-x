/**
 * Security Rule Verification Matrix for ARES-X Multi-User Vault
 * Maps the 12 Dirty Dozen adversarial payloads against firestore.rules invariants.
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  authUid: string | null;
  emailVerified: boolean;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
  enforcedBy: string;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated vault read',
    operation: 'get',
    path: '/usuarios/userA/boveda/principal',
    authUid: null,
    emailVerified: false,
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'isOwner(uid) requires request.auth != null',
  },
  {
    id: 2,
    name: 'Cross-tenant vault read',
    operation: 'get',
    path: '/usuarios/userA/boveda/principal',
    authUid: 'userB',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'request.auth.uid == uid',
  },
  {
    id: 3,
    name: 'Cross-tenant vault write',
    operation: 'create',
    path: '/usuarios/userA/boveda/principal',
    authUid: 'userB',
    emailVerified: true,
    payload: { ownerId: 'userB' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'request.auth.uid == uid && data.ownerId == uid',
  },
  {
    id: 4,
    name: 'Unverified email write',
    operation: 'create',
    path: '/usuarios/userA/boveda/principal',
    authUid: 'userA',
    emailVerified: false,
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'isVerifiedEmail() checks request.auth.token.email_verified == true',
  },
  {
    id: 5,
    name: 'OwnerId spoofing',
    operation: 'create',
    path: '/usuarios/userB/boveda/principal',
    authUid: 'userB',
    emailVerified: true,
    payload: { ownerId: 'userA' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'isValidUserVault validates data.ownerId == uid && data.ownerId == request.auth.uid',
  },
  {
    id: 6,
    name: 'Shadow field injection (isAdmin)',
    operation: 'create',
    path: '/usuarios/userA/boveda/principal',
    authUid: 'userA',
    emailVerified: true,
    payload: { ownerId: 'userA', isAdmin: true },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'data.keys().hasOnly([...]) rejects unknown keys',
  },
  {
    id: 7,
    name: 'Orphaned vault document without parent /usuarios/{uid}',
    operation: 'create',
    path: '/usuarios/userA/boveda/principal',
    authUid: 'userA',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'Master Gate checks exists(/databases/$(database)/documents/usuarios/$(uid))',
  },
  {
    id: 8,
    name: 'ID Poisoning (>128 chars or invalid chars)',
    operation: 'create',
    path: `/usuarios/userA/boveda/${'a'.repeat(130)}`,
    authUid: 'userA',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'isValidId(bovedaId) enforces <= 128 chars & ^[a-zA-Z0-9_-]+$',
  },
  {
    id: 9,
    name: 'Client-forged timestamp',
    operation: 'create',
    path: '/usuarios/userA/boveda/principal',
    authUid: 'userA',
    emailVerified: true,
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().createdAt == request.time && incoming().updatedAt == request.time',
  },
  {
    id: 10,
    name: 'Immutable ownerId/createdAt mutation on update',
    operation: 'update',
    path: '/usuarios/userA/boveda/principal',
    authUid: 'userA',
    emailVerified: true,
    payload: { ownerId: 'userB' },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'incoming().ownerId == existing().ownerId && affectedKeys().hasOnly(...)',
  },
  {
    id: 11,
    name: 'Value poisoning (oversized key / invalid protocol)',
    operation: 'update',
    path: '/usuarios/userA/boveda/principal',
    authUid: 'userA',
    emailVerified: true,
    payload: { selectedProtocol: 'UNKNOWN_DEX', agentPrivateKey: 'x'.repeat(2048) },
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'isValidUserVault enforces enum & regex + size bounds',
  },
  {
    id: 12,
    name: 'Collection list scraping on /usuarios or /usuarios/{uid}/boveda',
    operation: 'list',
    path: '/usuarios',
    authUid: 'userA',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
    enforcedBy: 'allow list: if false',
  },
];
