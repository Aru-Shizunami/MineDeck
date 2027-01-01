# Security Specification — MineDeck Firestore Rules

## 1. Data Invariants
1. Every document under `/users/{userId}` and its subcollections (`settings`, `fcmTokens`, `alerts`) belongs strictly to the authenticated, email-verified user with `request.auth.uid == userId`.
2. `ownerId` is immutable after creation and must always equal `request.auth.uid`.
3. `createdAt` and `updatedAt` timestamps must match `request.time`.
4. FCM tokens (`fcmTokens`) are private credentials and must never be readable or listable by any other user.
5. Numeric alert thresholds (`cpuThreshold`, `ramThreshold`) must be integers/numbers within `[50, 99]`.
6. No extra ("shadow") fields are allowed on create or update; updates strictly restrict `affectedKeys().hasOnly(...)`.

## 2. Adversarial ("Dirty Dozen") Test Payloads
1. Unauthenticated read of `/users/alice/fcmTokens/tok1` -> DENIED
2. Authenticated user `bob` reading `/users/alice/fcmTokens/tok1` -> DENIED
3. Authenticated user `bob` listing `/users/alice/alerts` -> DENIED
4. User `alice` with `email_verified: false` creating `/users/alice/settings/alerts` -> DENIED
5. User `alice` creating `/users/alice/fcmTokens/tok1` with `ownerId: "bob"` -> DENIED
6. User `alice` creating `/users/alice/fcmTokens/tok1` with extra field `isAdmin: true` -> DENIED
7. User `alice` creating `/users/alice/fcmTokens/tok1` with invalid platform `"symbian"` -> DENIED
8. User `alice` creating `/users/alice/settings/alerts` with `cpuThreshold: 150` -> DENIED
9. User `alice` creating `/users/alice/alerts/a1` with client-forged `createdAt` timestamp -> DENIED
10. User `alice` updating `/users/alice/alerts/a1` to change `title` or `ownerId` (only `read` allowed) -> DENIED
11. User `alice` creating `/users/alice/fcmTokens/{200-char-junk-id}` -> DENIED
12. User `alice` listing `/users` collection globally -> DENIED
