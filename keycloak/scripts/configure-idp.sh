#!/bin/bash
set -euo pipefail

KEYCLOAK_BASE_URL="${KEYCLOAK_BASE_URL:-http://keycloak:8080}"
KEYCLOAK_REALM="${KEYCLOAK_REALM:-local-sso}"
KEYCLOAK_ADMIN_USERNAME="${KEYCLOAK_ADMIN_USERNAME:-admin}"
KEYCLOAK_ADMIN_PASSWORD="${KEYCLOAK_ADMIN_PASSWORD:-admin}"
IDP_ENABLED="${IDP_ENABLED:-false}"
IDP_ALIAS="${IDP_ALIAS:-okta}"
IDP_DISPLAY_NAME="${IDP_DISPLAY_NAME:-Okta SSO}"
IDP_PROVIDER_ID="${IDP_PROVIDER_ID:-oidc}"
IDP_CLIENT_ID="${IDP_CLIENT_ID:-}"
IDP_CLIENT_SECRET="${IDP_CLIENT_SECRET:-}"
IDP_ISSUER="${IDP_ISSUER:-}"
IDP_AUTHORIZATION_URL="${IDP_AUTHORIZATION_URL:-}"
IDP_TOKEN_URL="${IDP_TOKEN_URL:-}"
IDP_USER_INFO_URL="${IDP_USER_INFO_URL:-}"
IDP_JWKS_URL="${IDP_JWKS_URL:-}"
IDP_LOGOUT_URL="${IDP_LOGOUT_URL:-}"

if [[ "${IDP_ENABLED}" != "true" ]]; then
  echo "IDP_ENABLED is false; skipping identity provider bootstrap."
  exit 0
fi

if [[ -z "${IDP_CLIENT_ID}" || -z "${IDP_CLIENT_SECRET}" || -z "${IDP_AUTHORIZATION_URL}" || -z "${IDP_TOKEN_URL}" ]]; then
  echo "Missing required IdP configuration. Set IDP_CLIENT_ID, IDP_CLIENT_SECRET, IDP_AUTHORIZATION_URL, and IDP_TOKEN_URL."
  exit 1
fi

echo "Waiting for Keycloak admin endpoint at ${KEYCLOAK_BASE_URL} ..."
until /opt/keycloak/bin/kcadm.sh config credentials \
  --server "${KEYCLOAK_BASE_URL}" \
  --realm master \
  --user "${KEYCLOAK_ADMIN_USERNAME}" \
  --password "${KEYCLOAK_ADMIN_PASSWORD}" >/dev/null 2>&1; do
  sleep 5
done

declare -a IDP_ARGS
IDP_ARGS+=(-s "alias=${IDP_ALIAS}")
IDP_ARGS+=(-s "displayName=${IDP_DISPLAY_NAME}")
IDP_ARGS+=(-s "providerId=${IDP_PROVIDER_ID}")
IDP_ARGS+=(-s "enabled=true")
IDP_ARGS+=(-s "trustEmail=true")
IDP_ARGS+=(-s "storeToken=true")
IDP_ARGS+=(-s "firstBrokerLoginFlowAlias=first broker login")
IDP_ARGS+=(-s "config.clientId=${IDP_CLIENT_ID}")
IDP_ARGS+=(-s "config.clientSecret=${IDP_CLIENT_SECRET}")
IDP_ARGS+=(-s "config.authorizationUrl=${IDP_AUTHORIZATION_URL}")
IDP_ARGS+=(-s "config.tokenUrl=${IDP_TOKEN_URL}")
IDP_ARGS+=(-s "config.defaultScope=openid profile email")
IDP_ARGS+=(-s 'config.syncMode=FORCE')

if [[ -n "${IDP_ISSUER}" ]]; then
  IDP_ARGS+=(-s "config.issuer=${IDP_ISSUER}")
fi

if [[ -n "${IDP_USER_INFO_URL}" ]]; then
  IDP_ARGS+=(-s "config.userInfoUrl=${IDP_USER_INFO_URL}")
fi

if [[ -n "${IDP_JWKS_URL}" ]]; then
  IDP_ARGS+=(-s "config.jwksUrl=${IDP_JWKS_URL}")
  IDP_ARGS+=(-s 'config.useJwksUrl=true')
  IDP_ARGS+=(-s 'config.validateSignature=true')
fi

if [[ -n "${IDP_LOGOUT_URL}" ]]; then
  IDP_ARGS+=(-s "config.logoutUrl=${IDP_LOGOUT_URL}")
fi

if /opt/keycloak/bin/kcadm.sh get "identity-provider/instances/${IDP_ALIAS}" -r "${KEYCLOAK_REALM}" >/dev/null 2>&1; then
  echo "Updating identity provider ${IDP_ALIAS} in realm ${KEYCLOAK_REALM}"
  /opt/keycloak/bin/kcadm.sh update "identity-provider/instances/${IDP_ALIAS}" \
    -r "${KEYCLOAK_REALM}" \
    "${IDP_ARGS[@]}"
else
  echo "Creating identity provider ${IDP_ALIAS} in realm ${KEYCLOAK_REALM}"
  /opt/keycloak/bin/kcadm.sh create identity-provider/instances \
    -r "${KEYCLOAK_REALM}" \
    "${IDP_ARGS[@]}"
fi

echo "Identity provider bootstrap finished."
