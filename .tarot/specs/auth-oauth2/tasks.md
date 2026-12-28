# Tasks: `auth-oauth2` (v3)

## Wave 1: Core PKCE & Discovery Foundations

- [x] 1.1 Implement `S256` PKCE verifier and constant-time `state` validation in `src/auth/pkce.rs`.
  _Requirements: Requirement 1_
  **Property 1:** PKCE Soundness
- [x] 1.2 Implement SSRF-safe OIDC discovery and JWKS fetcher in `src/auth/oidc_client.rs` using `validate_safe_https_url`.
  _Requirements: Requirement 4_

## Wave 2: JWT Verifier & Refresh Rotation

- [x] 2.1 Implement strict `EdDSA`/`RS256` JWT claim and signature verifier in `src/auth/jwt.rs`.
  _Requirements: Requirement 2_
  _Depends: 1.2_
  **Property 2:** Algorithm Confusion Immunity
- [x] 2.2 Implement refresh token family store and replay detection in `src/auth/refresh_store.rs`.
  _Requirements: Requirement 3_
  _Depends: 2.1_
  **Property 3:** Replay Family Revocation
- [ ] 2.3 Wire `/auth/oauth2/authorize` and `/auth/oauth2/token` endpoints and unit tests (`cargo test --lib auth`).
  _Requirements: Requirement 1, Requirement 2, Requirement 3_
  _Depends: 1.1, 2.1, 2.2_

## Wave 3: Integration & Verification Gate

- [ ] 3.1 Add property-based tests for PKCE, algorithm confusion, and refresh replay revocation.
  _Requirements: Requirement 1, Requirement 2, Requirement 3_
  _Depends: 2.3_
- [ ] 3.2 Run full `auth` verification suite and stage diff hunks in `HunkReviewStage` for `Gate: Review`.
  _Requirements: Requirement 1, Requirement 2, Requirement 3, Requirement 4_
  _Depends: 3.1_
