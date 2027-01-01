# Restricted WorkOS desk

Use Node.js 22.17+ with the existing desk-store.mjs and desk-demo.json. No dependencies or login flow.

    node --test workos-desk.test.mjs
    node workos-desk.mjs --demo
    node workos-desk.mjs --serve --db desk.sqlite --config owner-map.json

Demo and tests use an in-memory desk, real loopback HTTP, synthetic JWTs and injected provider responses. They make no live provider calls. Serve opens the specified database without demo seed or fallback. Do not run the unauthenticated demo UI against the same database.

## Trusted owner-map.json

    {
      "issuer": "https://your-issuer.example",
      "clientId": "client_REPLACE",
      "audience": "desk",
      "tenants": {"tenant-a": "org_A"},
      "memberships": {"user_A": {"org_A": "om_A"}}
    }

Use the exact HTTPS issuer origin without a trailing slash. Set `audience` to the exact access token audience, for example the environment client ID or the requested resource identifier. Several tenants may intentionally map to the same organization and share all grants. Isolation is at the organization level.

Supply WORKOS_CLIENT_SECRET and WORKOS_API_KEY only through the runtime environment. Never commit credentials to the repository. Use a scoped server API key with `users:read` and `authz:read`. Protect the configuration and database from untrusted writers.

## HTTP

Use http://127.0.0.1:8787 with Authorization Bearer access tokens. Origin and cookie headers are rejected. There is no browser UI.

| Method | Path | Required scopes and current permissions |
| --- | --- | --- |
| GET | /cases or /cases/{id} | cfa:read |
| POST | /cases/{id}/request | cfa:read cfa:request |
| POST | /cases/{id}/replace | cfa:read cfa:replace |

Only replacement accepts a body. Send application/json with deliveryCase and envelope objects, up to 256 KiB. IDs use letters, digits, underscores and hyphens. Unknown and cross-organization cases return 404. Store-denied replacements return 409 and record a DENIED audit entry. Exact successful replacement replays are accepted.

Remote introspection authenticates the exact token. JWT payload decoding recovers granted scope after identity and expiry checks. There is no independent JWT signature verification. Current active membership and organization role permissions are fetched on each authorized operation. Provider reads and local mutations cannot be made remotely atomic. Loopback HTTP requires a trusted local machine. No production guarantee.

## WorkOS references

- [Token introspection](https://workos.com/docs/reference/workos-connect/introspection)
- [Get custom role](https://workos.com/docs/reference/roles/custom-role/get)
- [Get organization membership](https://workos.com/docs/reference/authkit/organization-membership/get)
- [Connect token claims](https://workos.com/docs/authkit/connect/token-claims)

