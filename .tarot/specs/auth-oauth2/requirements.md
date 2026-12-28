# Requirements: OAuth2 PKCE & JWT Session Auth (`auth-oauth2` · v3)

## Overview

Implement OAuth2 Authorization Code Flow with PKCE and short-lived RS256/EdDSA JWT access tokens for workspace API authentication.

## EARS Requirements

### Requirement 1: PKCE Authorization Code Exchange
WHEN a client initiates `/auth/oauth2/authorize`, the auth service SHALL require a `S256` `code_challenge` and cryptographically random `state` parameter, and SHALL reject any plain-method or missing PKCE challenge with `400 Bad Request`.

### Requirement 2: Strict JWT Signature & Claims Validation
WHEN validating a bearer token on protected endpoints, the JWT verifier (`src/auth/jwt.rs`) SHALL verify the cryptographic signature, `iss`, `aud`, and `exp` claims with zero clock-skew grace above `30s`, and SHALL reject `alg: none` or HMAC-downgrade tokens.

### Requirement 3: Refresh Token Rotation & Replay Detection
IF a previously rotated refresh token is presented again, the token store SHALL revoke the entire token family immediately and emit an audit warning event.

### Requirement 4: SSRF-Safe OIDC Discovery
WHEN fetching provider JWKS or OIDC discovery metadata from a configured issuer URL, the HTTP client SHALL enforce `https://` public hosts only via `url_safety::validate_safe_https_url` and SHALL block loopback, link-local (`169.254.169.254`), and private RFC1918/ULA ranges.
