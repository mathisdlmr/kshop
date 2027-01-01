import { Metadata } from '@grpc/grpc-js';
import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { parseCookie } from 'cookie';
import type { CookieOptions, Request, Response } from 'express';
import { Keycloak, type Tokens, type User } from './keycloak.js';

// The JavaScript of a page cannot read these cookies, and another site cannot send them in a POST.
export const COOKIE: CookieOptions = { httpOnly: true, secure: true, sameSite: 'lax' };

export function readCookies(request: Request) {
  return parseCookie(request.headers.cookie ?? '');
}

// The browser drops each cookie when its token expires.
export function keepTokens(response: Response, tokens: Tokens) {
  const { access_token, expires_in, refresh_token, refresh_expires_in } = tokens;
  response.cookie('access_token', access_token, { ...COOKIE, maxAge: expires_in * 1000 });
  response.cookie('refresh_token', refresh_token, { ...COOKIE, maxAge: refresh_expires_in * 1000 });
}

export function dropTokens(response: Response) {
  response.clearCookie('access_token', COOKIE);
  response.clearCookie('refresh_token', COOKIE);
}

export type UserRequest = Request & { user?: User };

// @UseGuards(UserGuard): the route answers 401 to a visitor who is not logged in.
@Injectable()
export class UserGuard implements CanActivate {
  protected readonly logger = new Logger('session');

  constructor(@Inject(Keycloak) private readonly keycloak: Keycloak) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<UserRequest>();
    request.user = await this.identify(request, context.switchToHttp().getResponse());
    return true;
  }

  private async identify(request: Request, response: Response) {
    const { access_token, refresh_token } = readCookies(request);
    if (access_token) {
      try {
        return await this.keycloak.verify(access_token);
      } catch (error) {
        this.logger.warn(`access token refused: ${error}`);
      }
    }
    if (!refresh_token) throw new UnauthorizedException('log in first');
    const tokens = await this.keycloak.refresh(refresh_token).catch((error) => {
      // Not when Keycloak is down: the session may still be good.
      if (error instanceof UnauthorizedException) dropTokens(response);
      throw error;
    });
    const user = await this.keycloak.verify(tokens.access_token);
    keepTokens(response, tokens);
    return user;
  }
}

// @UseGuards(OptionalUserGuard): the route is open to everyone, but knows who is logged in. When the
// login does not work, the visitor is like any other.
@Injectable()
export class OptionalUserGuard extends UserGuard {
  override async canActivate(context: ExecutionContext) {
    const { access_token, refresh_token } = readCookies(context.switchToHttp().getRequest());
    if (!access_token && !refresh_token) return true;
    return super.canActivate(context).catch((error) => {
      this.logger.warn(`visitor not identified: ${error}`);
      return true;
    });
  }
}

// @UseGuards(AdminGuard): also answers 403 to a user without the "admin" role.
@Injectable()
export class AdminGuard extends UserGuard {
  override async canActivate(context: ExecutionContext) {
    await super.canActivate(context);
    const { user } = context.switchToHttp().getRequest<UserRequest>();
    if (!user?.isAdmin) throw new ForbiddenException('only for admins');
    return true;
  }
}

// @UserMetadata() gives a route who the user is, ready to be sent to a service. Empty for a visitor
// who is not logged in.
export const UserMetadata = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { user } = context.switchToHttp().getRequest<UserRequest>();
  const metadata = new Metadata();
  if (!user) return metadata;
  metadata.set('x-user-id', user.id);
  metadata.set('x-user-email', user.email);
  return metadata;
});
