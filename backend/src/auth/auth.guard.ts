import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService, SESSION_COOKIE } from './auth.service';
import { IS_PUBLIC } from './public.decorator';

export type AuthedRequest = Request & { admin?: { id: number; email: string } };

/** Guard global: semua endpoint wajib login kecuali yang ditandai @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const admin = await this.auth.validate(req.cookies?.[SESSION_COOKIE]);
    if (!admin) throw new UnauthorizedException('Silakan login');
    req.admin = admin;
    return true;
  }
}
