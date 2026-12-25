# Security Specification — NusaOTP Firestore Rules

## 1. Data Invariants
1. **Strict Ownership**: Every `devices`, `apiKeys`, `otpTemplates`, and `otpLogs` document belongs to an authenticated `ownerId` equal to `request.auth.uid`. Users can only read, list, update, or delete their own records; admins can manage all records.
2. **No Self-Assigned Privilege Escalation**: Regular users registering `/users/{userId}` can ONLY set `role: "user"`, `status: "active"`, `monthlyQuota: 1000`, `otpSentThisMonth: 0`. Only the verified bootstrapped admin (`301withlove@gmail.com` with `email_verified == true`) or an existing `/admins/{uid}` record can grant/modify roles or quotas.
3. **PII Isolation**: `/users/{userId}` contains `email` and is strictly readable only by `isOwner(userId) || isAdmin()`. `list` on `/users` is strictly restricted to `isAdmin()`.
4. **No Plaintext Secrets in DB**: `apiKeys` stores only a 64-char lowercase hex SHA-256 `keyHash` and masked `keyPrefix`; `otpLogs` stores only masked message previews.
5. **Terminal State Locking**: Once an `apiKeys` record is `revoked` or an `otpLogs` record reaches `verified`/`expired`/`failed`, non-admin users cannot re-open or alter its outcome.
6. **Temporal & Structural Integrity**: All IDs match `^[a-zA-Z0-9_\-]+$`, all strings and arrays enforce strict size bounds, `createdAt` equals `request.time` on create and is immutable, and `updatedAt` equals `request.time` on write.

## 2. Dirty Dozen Payloads (Must All Be Denied)
1. **Role Self-Escalation**: Non-admin creates `/users/u1` with `role: "admin"`.
2. **Quota Tampering**: User updates `/users/u1` setting `monthlyQuota: 999999`.
3. **Cross-User PII Read**: User `u2` performs `get` on `/users/u1`.
4. **Unverified Admin Email Spoof**: Caller with `email: "301withlove@gmail.com"` and `email_verified: false` lists `/users`.
5. **Shadow Field Injection**: User creates `/devices/d1` with extra field `isVerified: true`.
6. **Owner Spoofing**: User `u1` creates `/apiKeys/k1` with `ownerId: "u2"`.
7. **Plaintext API Key Storage**: User creates `/apiKeys/k1` with `keyHash: "wbg_live_secret_key"` (fails 64-char hex regex).
8. **Revoked Key Resurrection**: Non-admin updates a `revoked` `/apiKeys/k1` back to `status: "active"`.
9. **ID Poisoning**: User creates `/devices/<150-char string>` or ID containing `$` / spaces.
10. **Forged Timestamp**: User creates `/otpLogs/l1` with backdated `createdAt: "2020-01-01T00:00:00Z"`.
11. **Unbounded Array**: User creates `/apiKeys/k1` with 20 elements in `scopes`.
12. **Blanket Query Scraping**: Non-admin runs unfiltered `list` on `/otpLogs` without `where("ownerId", "==", uid)`.
