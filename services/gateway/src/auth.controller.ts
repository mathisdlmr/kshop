import { createHash, randomBytes } from 'node:crypto';
import { env } from '@kshop/nest-kit';
import { Controller, Get, Inject, Logger, Post, Query, Req, Res } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { Keycloak } from './keycloak.js';
import { COOKIE, dropTokens, keepTokens, readCookies } from './session.js';

// Kept while the user is on the page of Keycloak, long enough to create an account.
const LOGIN_COOKIE: CookieOptions = { ...COOKIE, path: '/api/auth', maxAge: 30 * 60 * 1000 };

// The steps are explained in the README.
@Controller('api/auth')
export class AuthController {
  private readonly logger = new Logger('auth');
  private readonly shopUrl = env('SHOP_URL');

  constructor(@Inject(Keycloak) private readonly keycloak: Keycloak) {}

  @Get('login')
  login(@Res() response: Response) {
    // Comes back in the callback: proves that this browser started the login.
    const state = randomBytes(32).toString('base64url');
    // PKCE: Keycloak only sees the hash now, and asks for the value with the code.
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    response.cookie('login_state', state, LOGIN_COOKIE);
    response.cookie('login_verifier', verifier, LOGIN_COOKIE);
    response.redirect(this.keycloak.loginUrl(state, challenge));
  }

  // Keycloak sends the browser here, with a code to exchange for the tokens.
  @Get('callback')
  async callback(
    @Req() request: Request,
    @Res() response: Response,
    @Query() query: CallbackQuery,
  ) {
    const { login_state, login_verifier } = readCookies(request);
    response.clearCookie('login_state', LOGIN_COOKIE);
    response.clearCookie('login_verifier', LOGIN_COOKIE);
    if (query.code && login_state && login_verifier && query.state === login_state) {
      keepTokens(response, await this.keycloak.exchangeCode(query.code, login_verifier));
    } else {
      // Cancelled, too slow, or started by someone else: the user can click on "log in" again.
      this.logger.warn(`login refused: ${query.error ?? 'wrong state or no code'}`);
    }
    response.redirect(this.shopUrl);
  }

  // A POST: a link on another site must not log the user out.
  @Post('logout')
  async logout(@Req() request: Request, @Res() response: Response) {
    const { refresh_token } = readCookies(request);
    dropTokens(response);
    // Without this, the next login would not ask for the password.
    if (refresh_token) {
      await this.keycloak.endSession(refresh_token).catch((error) => {
        // Already over, or Keycloak is down. The shop has forgotten the user anyway.
        this.logger.warn(`the session was not ended in Keycloak: ${error}`);
      });
    }
    response.redirect(303, this.shopUrl); // 303: the browser follows with a GET
  }
}

interface CallbackQuery {
  code?: string;
  state?: string;
  error?: string;
}
