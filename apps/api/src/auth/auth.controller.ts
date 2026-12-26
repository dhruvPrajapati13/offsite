import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { minutes, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  acceptInvitationSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  invitationSchema,
  loginSchema,
  registerSchema,
  resendSignupSchema,
  resetPasswordSchema,
  verifySignupSchema,
} from '@offsite/shared';
import type { z } from 'zod';
import { AuthService, type Session } from './auth.service.js';
import { AllowTemporaryPassword, CurrentUser, Public, type AppRequest, type AuthUser } from '../common/request-context.js';
import { OwnTransactions } from '../common/unit-of-work.interceptor.js';
import { MailService } from '../mail/mail.service.js';
import { InvitationsService } from '../members/invitations.service.js';
import { config } from '../config.js';

export const REFRESH_COOKIE = 'offsite_rt';

@Controller('auth')
@OwnTransactions()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly invitations: InvitationsService,
  ) {}

  private setRefreshCookie(res: Response, token: string, expires: Date) {
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      path: '/',
      expires,
    });
  }

  private respond(res: Response, session: Session) {
    this.setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt);
    return { accessToken: session.accessToken, ...session.me };
  }

  @Public()
  @Post('register')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  async register(
    @Body({ schema: registerSchema }) body: z.output<typeof registerSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.register(body);
    return 'verification' in result ? result : this.respond(res, result);
  }

  /** The code mailed at sign-up. */
  @Public()
  @Post('register/verify')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  @HttpCode(200)
  async verifySignup(@Body({ schema: verifySignupSchema }) body: z.output<typeof verifySignupSchema>, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.verifySignup(body.id, body.code));
  }

  @Public()
  @Post('register/resend')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  @HttpCode(204)
  async resendCode(@Body({ schema: resendSignupSchema }) body: z.output<typeof resendSignupSchema>) {
    await this.auth.resendCode(body.id);
  }

  /** What an invitation link is for. A POST, so the token isn't in the address and its logs. */
  @Public()
  @Post('invitation')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: minutes(1) } })
  @HttpCode(200)
  invitation(@Body({ schema: invitationSchema }) body: z.output<typeof invitationSchema>) {
    return this.invitations.view(body.token);
  }

  @Public()
  @Post('invitation/accept')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  @HttpCode(200)
  async acceptInvitation(@Body({ schema: acceptInvitationSchema }) body: z.output<typeof acceptInvitationSchema>, @Res({ passthrough: true }) res: Response) {
    const { companyId, session } = await this.invitations.accept(body.token, body.password);
    return { ...this.respond(res, session), companyId };
  }

  @Public()
  @Post('login')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: minutes(1) } })
  @HttpCode(200)
  async login(
    @Body({ schema: loginSchema }) body: z.output<typeof loginSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(res, await this.auth.login(body.email, body.password));
  }

  /** What the sign-in page can offer. */
  @Public()
  @Get('options')
  options() {
    return { email: this.mail.enabled };
  }

  @Public()
  @Post('forgot-password')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  @HttpCode(204)
  async forgotPassword(@Body({ schema: forgotPasswordSchema }) body: z.output<typeof forgotPasswordSchema>) {
    await this.auth.forgotPassword(body.email);
  }

  @Public()
  @Post('reset-password')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: minutes(1) } })
  @HttpCode(200)
  async resetPassword(@Body({ schema: resetPasswordSchema }) body: z.output<typeof resetPasswordSchema>, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.resetPassword(body.token, body.newPassword));
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    try {
      return this.respond(res, await this.auth.refresh(req.cookies?.[REFRESH_COOKIE]));
    } catch (e) {
      res.clearCookie(REFRESH_COOKIE, { path: '/' });
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: '/' });
  }

  @Get('me')
  @AllowTemporaryPassword()
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @Post('change-password')
  @AllowTemporaryPassword()
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body({ schema: changePasswordSchema }) body: z.output<typeof changePasswordSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respond(res, await this.auth.changePassword(user.id, body.currentPassword, body.newPassword));
  }
}
