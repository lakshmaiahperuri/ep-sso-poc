import { Controller, Get, Header, Query, Redirect } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @Header('content-type', 'text/html; charset=utf-8')
  getHomePage(): string {
    return this.appService.getHomePageHtml();
  }

  @Get('/auth/login')
  @Redirect()
  loginWithSso(): { url: string } {
    return { url: this.appService.buildLoginUrl() };
  }

  @Get('/auth/callback')
  @Header('content-type', 'text/html; charset=utf-8')
  async handleCallback(
    @Query('code') code?: string,
    @Query('error') error?: string,
    @Query('error_description') errorDescription?: string,
  ): Promise<string> {
    if (error) {
      return this.appService.getResultPageHtml({
        title: 'SSO login failed',
        summary: 'Keycloak returned an authentication error before the token exchange completed.',
        details: {
          error,
          errorDescription,
        },
        isError: true,
      });
    }

    if (!code) {
      return this.appService.getResultPageHtml({
        title: 'Missing authorization code',
        summary: 'The callback was reached without an authorization code from Keycloak.',
        details: {},
        isError: true,
      });
    }

    try {
      const tokens = await this.appService.exchangeCodeForTokens(code);
      const accessToken = tokens.access_token;
      const userInfo =
        typeof accessToken === 'string'
          ? await this.appService.fetchUserInfo(accessToken)
          : null;

      return this.appService.getResultPageHtml({
        title: 'SSO login succeeded',
        summary:
          'The app redirected to Keycloak, completed brokered login, and exchanged the authorization code for tokens.',
        details: {
          userInfo,
          tokens,
        },
      });
    } catch (callbackError) {
      const message =
        callbackError instanceof Error
          ? callbackError.message
          : 'Unexpected callback handling error';

      return this.appService.getResultPageHtml({
        title: 'Token exchange failed',
        summary: 'The authorization callback returned, but the server could not exchange the code.',
        details: {
          message,
        },
        isError: true,
      });
    }
  }
}
