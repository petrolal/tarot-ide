# Design: OAuth2 PKCE & JWT Session Auth (`auth-oauth2` · v3)

## Architecture

```text
Client ──(PKCE S256 + state)──▶ /auth/oauth2/authorize
  │
  ▼ (authorization_code + code_verifier)
/auth/oauth2/token ──▶ TokenIssuer (EdDSA/RS256, 15m TTL) + RefreshFamilyStore
  │
  ▼ (Bearer JWT)
src/auth/jwt.rs ──▶ JwtVerifier (strict alg allowlist, exp/iss/aud, 30s skew max)
```

## Key Components

1. **`src/auth/pkce.rs`**: Generates and verifies `S256` code verifiers (`43..128` chars) and constant-time `state` comparison.
2. **`src/auth/jwt.rs`**: Strict JWT verification (`EdDSA` / `RS256` allowlist only), returning typed `AuthError` variants (`Expired`, `InvalidSignature`, `InvalidClaim`).
3. **`src/auth/refresh_store.rs`**: Tracks refresh token generations (`family_id`, `generation`, `revoked`) to detect and neutralize replay attacks.
4. **`src/auth/oidc_client.rs`**: Fetches OIDC `.well-known/openid-configuration` and JWKS only after `url_safety::validate_safe_https_url` succeeds.

## Correctness Properties (PBT)

- **Property 1 (PKCE Soundness)**: For any valid `code_verifier`, `verify_s256(verifier, challenge(verifier)) == true`, and any 1-bit mutation of `verifier` fails verification.
- **Property 2 (Algorithm Confusion Immunity)**: Any JWT header with `alg: none` or `HS256` presented to an asymmetric verifier is rejected unconditionally.
- **Property 3 (Replay Family Revocation)**: Reusing any superseded refresh token revokes all descendant tokens in the same `family_id`.
