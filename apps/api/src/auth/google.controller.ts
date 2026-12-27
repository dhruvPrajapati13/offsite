import { Body, Controller, Get, HttpCode, Logger, NotFoundException, Post, Query, Redirect, Req, Res, UseGuards } from '@nestjs/common';
import { minutes, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { finishGoogleSchema } from '@offsite/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { Public, type AppRequest } from '../common/request-context.js';
import { OwnTransactions } from '../common/unit-of-work.interceptor.js';
import { config } from '../config.js';
import { GOOGLE_MINUTES, googleEnabled, GoogleError, GoogleService } from './google.service.js';
import { cookieOptions, startSession } from './session-cookie.js';

const START_COOKIE = 'offsite_google';
const PERSON_COOKIE = 'offsite_google_person';
const shortLived = { ...cookieOptions, maxAge: minutes(GOOGLE_MINUTES) };

const text = z.string().max(4000).optional().catch(undefined);
const callbackSchema = z.object({ state: text, code: text, error: text });

@Controller('auth/google')
@OwnTransactions()
@Public()
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 30, ttl: minutes(1) } })
export class GoogleController {
  private readonly logger = new Logger(GoogleController.name);
  constructor(private readonly google: GoogleService) {}

  /** The button: sends the browser to Google. */
  @Get()
  @Redirect()
  async start(@Res({ passthrough: true }) res: Response) {
    if (!googleEnabled()) throw new NotFoundException('Google sign-in is not set up here');
    const { url, cookie } = await this.google.start();
    res.cookie(START_COOKIE, cookie, shortLived);
    return { url };
  }

  /** Where Google sends the browser back to. Always ends on a page of the web app. */
  @Get('callback')
  @Redirect()
  async callback(@Req() req: AppRequest, @Query({ schema: callbackSchema }) query: z.output<typeof callbackSchema>, @Res({ passthrough: true }) res: Response) {
    if (!googleEnabled()) throw new NotFoundException('Google sign-in is not set up here');
    res.clearCookie(START_COOKIE, cookieOptions);
    try {
      const result = await this.google.callback(req.cookies?.[START_COOKIE], query);
      if (result.session) {
        startSession(res, result.session);
        return { url: `${config.webOrigin}/` };
      }
      res.cookie(PERSON_COOKIE, result.pending, shortLived);
      return { url: `${config.webOrigin}/google` };
    } catch (e) {
      const problem = e instanceof GoogleError ? e.problem : 'failed';
      if (problem === 'failed') this.logger.warn(`Google sign-in failed: ${(e as Error).message}`);
      return { url: `${config.webOrigin}/login?google=${problem}` };
    }
  }

  /** Who Google said this is, for the last step. */
  @Get('pending')
  pending(@Req() req: AppRequest) {
    return this.google.pending(req.cookies?.[PERSON_COOKIE]);
  }

  @Post('finish')
  @HttpCode(200)
  async finish(@Req() req: AppRequest, @Body({ schema: finishGoogleSchema }) body: z.output<typeof finishGoogleSchema>, @Res({ passthrough: true }) res: Response) {
    const session = await this.google.finish(req.cookies?.[PERSON_COOKIE], body);
    res.clearCookie(PERSON_COOKIE, cookieOptions);
    return startSession(res, session);
  }
}
