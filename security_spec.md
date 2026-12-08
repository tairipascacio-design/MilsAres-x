# ARES-X Firestore Security Specification

## 1. Data Invariants
1. A `UserAccount` document at `/usuarios/{uid}` can only be read, created, updated, or deleted by the authenticated user whose `request.auth.uid == uid` (with `email_verified == true` for writes).
2. A `UserVault` document at `/usuarios/{uid}/boveda/{bovedaId}` can only exist when parent `/usuarios/{uid}` exists and belongs to `request.auth.uid == uid`.
3. `ownerId` and `createdAt` are immutable after document creation.
4. All timestamps (`createdAt`, `updatedAt`) MUST match `request.time`.
5. No user may list `/usuarios` or `/usuarios/{uid}/boveda` (`allow list: if false`), preventing user enumeration or cross-tenant scraping.
6. Every EVM address (`masterAddress`, `agentAddress`) and delegated Agent Private Key (`agentPrivateKey`) must match strict regex and length bounds (`maxLength <= 64` or `128`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated read on `/usuarios/userA/boveda/principal`** -> Expected: `PERMISSION_DENIED`.
2. **Cross-user read (`/usuarios/userA/boveda/principal` as `userB`)** -> Expected: `PERMISSION_DENIED`.
3. **Cross-user write (`/usuarios/userA/boveda/principal` as `userB`)** -> Expected: `PERMISSION_DENIED`.
4. **Unverified email write (`email_verified: false`)** -> Expected: `PERMISSION_DENIED`.
5. **Identity spoofing (`ownerId: "userA"` while signed in as `userB` on `/usuarios/userB/boveda/principal`)** -> Expected: `PERMISSION_DENIED`.
6. **Shadow/Ghost field injection (`isAdmin: true`, `role: "superadmin"`) on create or update** -> Expected: `PERMISSION_DENIED`.
7. **Orphan subcollection write (`/usuarios/userA/boveda/principal` without parent `/usuarios/userA`)** -> Expected: `PERMISSION_DENIED`.
8. **ID Poisoning (`bovedaId` containing >128 chars or invalid characters like `../evil`)** -> Expected: `PERMISSION_DENIED`.
9. **Client-forged timestamp (`createdAt` or `updatedAt` != `request.time`)** -> Expected: `PERMISSION_DENIED`.
10. **Immutable field mutation (`ownerId` or `createdAt` changed on update)** -> Expected: `PERMISSION_DENIED`.
11. **Value poisoning (`agentPrivateKey` 1MB string or invalid protocol `'MALICIOUS_DEX'`)** -> Expected: `PERMISSION_DENIED`.
12. **Collection listing attempt (`list` on `/usuarios` or `/usuarios/userA/boveda`)** -> Expected: `PERMISSION_DENIED`.
