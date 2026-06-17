# Local Keycloak SSO Demo

This project now includes a local Keycloak stack plus a tiny NestJS app that demonstrates brokered SSO login with a single button.

## What is included

- `docker-compose.yml`
  - PostgreSQL for Keycloak
  - Keycloak with realm import
  - one-shot IdP bootstrap container
  - demo NestJS app
- imported realm `local-sso`
- pre-created OIDC client `local-demo-app`
- demo app route with one button: `Sign in with SSO`
- callback flow that exchanges the Keycloak authorization code for tokens and fetches user info

## Local URLs

- Demo app: [http://localhost:3000](http://localhost:3000)
- Keycloak: [http://localhost:8080](http://localhost:8080)
- Keycloak admin console: [http://localhost:8080/admin](http://localhost:8080/admin)

## Default local credentials

- Keycloak admin username: `admin`
- Keycloak admin password: `admin`
- Local fallback user: `localuser`
- Local fallback password: `Localpass123!`

## Files added for the SSO flow

- [docker-compose.yml](/Users/lakshmaiahperuri/Documents/node-march-7/lakshmaiah/docker-compose.yml)
- [Dockerfile](/Users/lakshmaiahperuri/Documents/node-march-7/lakshmaiah/Dockerfile)
- [.env.example](/Users/lakshmaiahperuri/Documents/node-march-7/lakshmaiah/.env.example)
- [keycloak/realm-import/local-sso-realm.json](/Users/lakshmaiahperuri/Documents/node-march-7/lakshmaiah/keycloak/realm-import/local-sso-realm.json)
- [keycloak/scripts/configure-idp.sh](/Users/lakshmaiahperuri/Documents/node-march-7/lakshmaiah/keycloak/scripts/configure-idp.sh)

## Quick start

1. Copy the env file.

```bash
cp .env.example .env
```

2. Start everything.

```bash
docker compose up --build
```

3. Open the demo app.

```text
http://localhost:3000
```

4. Click `Sign in with SSO`.

Out of the box, the button lands on Keycloak login so you can test with the imported local user. Once you enable an external IdP and set `SSO_IDP_HINT`, the same button jumps directly into that SSO provider.

## How the login works

1. The home page button calls `/auth/login`.
2. The server redirects to Keycloak's OIDC authorization endpoint.
3. If `SSO_IDP_HINT` is set, the request includes `kc_idp_hint=<alias>`.
4. Keycloak brokers the login to the configured external IdP such as Okta.
5. After successful login, Keycloak redirects back to `/auth/callback`.
6. The app exchanges the authorization code for tokens and renders the result.

## Running with Okta

Set these values in `.env`:

```dotenv
KEYCLOAK_PUBLIC_BASE_URL=https://<your-ngrok-host>
IDP_ENABLED=true
IDP_ALIAS=okta
IDP_DISPLAY_NAME=Okta SSO
IDP_PROVIDER_ID=oidc
IDP_CLIENT_ID=<okta-client-id>
IDP_CLIENT_SECRET=<okta-client-secret>
IDP_ISSUER=<okta-issuer>
IDP_AUTHORIZATION_URL=<okta-authorization-url>
IDP_TOKEN_URL=<okta-token-url>
IDP_USER_INFO_URL=<okta-userinfo-url>
IDP_JWKS_URL=<okta-jwks-url>
IDP_LOGOUT_URL=<okta-logout-url>
SSO_IDP_HINT=okta
```

For example:

```dotenv
KEYCLOAK_PUBLIC_BASE_URL=https://81b5-182-76-41-42.ngrok-free.app
```

For Okta, the redirect URI configured on the Okta application should point to Keycloak's broker endpoint:

```text
https://<your-ngrok-host>/realms/local-sso/broker/okta/endpoint
```

The demo app itself uses this callback URI on the Keycloak client:

```text
http://localhost:3000/auth/callback
```

## Useful notes

- If `IDP_ENABLED=false`, the IdP bootstrap container exits without making changes.
- If the external IdP is not configured but `SSO_IDP_HINT` is still set, login will fail until the alias exists in Keycloak.
- The imported realm contains a local Keycloak user so you can still test the client and callback flow.
- Keep `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`, and `KEYCLOAK_CLIENT_SECRET` aligned with the imported realm file unless you also update [keycloak/realm-import/local-sso-realm.json](/Users/lakshmaiahperuri/Documents/node-march-7/lakshmaiah/keycloak/realm-import/local-sso-realm.json).
- For brokered SAML login, use one consistent Keycloak public host through the whole flow. If Okta posts back to ngrok, `KEYCLOAK_PUBLIC_BASE_URL` must be that same ngrok URL, and the demo app will use that same value to start the login.
- After changing hostname settings, restart the stack and clear cookies for both `localhost` and the ngrok domain before retrying login.

## Local development without Docker for the app

If you only want Keycloak in Docker and the app on your machine:

```bash
cp .env.example .env
docker compose up postgres keycloak keycloak-idp-bootstrap
npm install
npm run start:dev
```

Use these local app values:

```dotenv
APP_BASE_URL=http://localhost:3000
KEYCLOAK_BASE_URL=http://localhost:8080
```

## Verification

Run the test suite:

```bash
npm test
npm run test:e2e
```
