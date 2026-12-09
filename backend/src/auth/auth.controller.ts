import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { body, optString, reqString } from '../common/validate';
import type { AuthedRequest } from './auth.guard';
import { AuthService, SESSION_COOKIE } from './auth.service';
import { Public } from './public.decorator';

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get('setup/status')
  async setupStatus() {
    return { needsSetup: await this.auth.needsSetup() };
  }

  @Public()
  @Post('setup')
  async setup(@Body() raw: unknown) {
    const b = body(raw);
    const user = await this.auth.setup(reqString(b, 'email', { max: 200 }), reqString(b, 'password', { max: 200 }), optString(b, 'apiKey', 500));
    return { id: user.id, email: user.email };
  }

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  async login(@Body() raw: unknown, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const b = body(raw);
    const { token, expiresAt } = await this.auth.login(reqString(b, 'email', { max: 200 }), reqString(b, 'password', { max: 200 }), req.ip ?? '-');
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: req.secure, expires: expiresAt, path: '/' });
    return { ok: true };
  }

  @Post('auth/logout')
  @HttpCode(200)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[SESSION_COOKIE]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('auth/me')
  me(@Req() req: AuthedRequest) {
    return req.admin;
  }
}
