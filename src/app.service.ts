import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  private readonly appBaseUrl = process.env.APP_BASE_URL ?? 'http://localhost:3000';
  private readonly keycloakBaseUrl =
    process.env.KEYCLOAK_BASE_URL ?? 'https://69f6-2401-4900-892f-3793-297b-781f-673b-b5d0.ngrok-free.app';
  private readonly realm = process.env.KEYCLOAK_REALM ?? 'local-sso';
  private readonly clientId = process.env.KEYCLOAK_CLIENT_ID ?? 'local-demo-app';
  private readonly clientSecret =
    process.env.KEYCLOAK_CLIENT_SECRET ?? 'local-demo-secret';
  private readonly ssoIdpHint = process.env.SSO_IDP_HINT ?? '';

  getHomePageHtml(): string {
    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Keycloak SSO Demo</title>
    <style>
      :root {
        color-scheme: light;
        --bg: #f5efe5;
        --card: #fffaf3;
        --text: #1f2937;
        --muted: #6b7280;
        --accent: #0f766e;
        --accent-dark: #115e59;
        --border: #e5dccf;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        font-family: Georgia, "Times New Roman", serif;
        background:
          radial-gradient(circle at top left, rgba(15, 118, 110, 0.18), transparent 32%),
          linear-gradient(135deg, var(--bg), #fdf8f2 65%);
        color: var(--text);
      }
      .card {
        width: min(92vw, 720px);
        padding: 3rem;
        border: 1px solid var(--border);
        border-radius: 28px;
        background: rgba(255, 250, 243, 0.95);
        box-shadow: 0 24px 60px rgba(17, 24, 39, 0.12);
      }
      h1 {
        margin: 0 0 1rem;
        font-size: clamp(2rem, 4vw, 3.25rem);
        line-height: 1.05;
      }
      p {
        margin: 0 0 1rem;
        font-size: 1.05rem;
        line-height: 1.7;
        color: var(--muted);
      }
      .meta {
        margin: 1.5rem 0 2rem;
        padding: 1rem 1.25rem;
        border-radius: 16px;
        background: #f7f3ec;
        border: 1px dashed var(--border);
        color: var(--text);
        font-size: 0.95rem;
      }
      .button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0.95rem 1.5rem;
        border-radius: 999px;
        background: var(--accent);
        color: white;
        text-decoration: none;
        font-weight: 700;
        letter-spacing: 0.01em;
        transition: transform 140ms ease, background 140ms ease;
      }
      .button:hover {
        background: var(--accent-dark);
        transform: translateY(-1px);
      }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>Sign in with your enterprise SSO</h1>
      <p>
        This local app redirects into Keycloak, which then brokers the login to your external
        identity provider such as Okta.
      </p>
      <div class="meta">
        <div><strong>Realm:</strong> ${this.escapeHtml(this.realm)}</div>
        <div><strong>Client:</strong> ${this.escapeHtml(this.clientId)}</div>
        <div><strong>SSO IdP Hint:</strong> ${this.escapeHtml(this.ssoIdpHint || 'none')}</div>
      </div>
      <a class="button" href="/auth/login">Sign in with SSO</a>
    </main>
  </body>
</html>`;
  }

  buildLoginUrl(): string {
    const authUrl = new URL(
      `/realms/${this.realm}/protocol/openid-connect/auth`,
      this.keycloakBaseUrl,
    );

    authUrl.searchParams.set('client_id', this.clientId);
    authUrl.searchParams.set('redirect_uri', `${this.appBaseUrl}/auth/callback`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid profile email');

    if (this.ssoIdpHint) {
      authUrl.searchParams.set('kc_idp_hint', this.ssoIdpHint);
    }

    return authUrl.toString();
  }

  async exchangeCodeForTokens(code: string): Promise<Record<string, unknown>> {
    const tokenUrl = new URL(
      `/realms/${this.realm}/protocol/openid-connect/token`,
      this.keycloakBaseUrl,
    );

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: this.clientId,
      client_secret: this.clientSecret,
      code,
      redirect_uri: `${this.appBaseUrl}/auth/callback`,
    });

    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    });

    if (!response.ok) {
      throw new Error(`Token exchange failed with status ${response.status}`);
    }

    return (await response.json()) as Record<string, unknown>;
  }

  async fetchUserInfo(accessToken: string): Promise<Record<string, unknown>> {
    const userInfoUrl = new URL(
      `/realms/${this.realm}/protocol/openid-connect/userinfo`,
      this.keycloakBaseUrl,
    );

    const response = await fetch(userInfoUrl, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      throw new Error(`User info lookup failed with status ${response.status}`);
    }

    return (await response.json()) as Record<string, unknown>;
  }

  getResultPageHtml(args: {
    title: string;
    summary: string;
    details: Record<string, unknown>;
    isError?: boolean;
  }): string {
    const detailsHtml = this.escapeHtml(JSON.stringify(args.details, null, 2));
    const themeColor = args.isError ? '#b91c1c' : '#0f766e';

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${this.escapeHtml(args.title)}</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        padding: 2rem;
        font-family: ui-sans-serif, system-ui, sans-serif;
        background: linear-gradient(180deg, #fcfbf7, #f4f1ea);
        color: #1f2937;
      }
      .shell {
        max-width: 900px;
        margin: 0 auto;
        background: white;
        border-radius: 24px;
        padding: 2rem;
        box-shadow: 0 20px 60px rgba(17, 24, 39, 0.12);
        border-top: 8px solid ${themeColor};
      }
      h1 {
        margin-top: 0;
      }
      p {
        color: #4b5563;
        line-height: 1.6;
      }
      pre {
        overflow: auto;
        padding: 1rem;
        border-radius: 16px;
        background: #111827;
        color: #f9fafb;
      }
      a {
        color: ${themeColor};
        font-weight: 600;
      }
    </style>
  </head>
  <body>
    <main class="shell">
      <h1>${this.escapeHtml(args.title)}</h1>
      <p>${this.escapeHtml(args.summary)}</p>
      <p><a href="/">Back to home</a></p>
      <pre>${detailsHtml}</pre>
    </main>
  </body>
</html>`;
  }

  private escapeHtml(value: string): string {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }
}
