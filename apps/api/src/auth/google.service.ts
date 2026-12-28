import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { finishGoogleSchema, GooglePending } from '@offsite/shared';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';

export const googleEnabled = () => !!(config.google.clientId && config.google.clientSecret);

export const GOOGLE_MINUTES = 10;
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const ADMINS_ONLY = 'Google sign-in is for Admins. Sign in with your email and password.';

/** Why someone is sent back to the sign-in page, which has the words for each. */
export type GoogleProblem = 'cancelled' | 'failed' | 'unverified' | 'team';
export class GoogleError extends Error {
  constructor(
    readonly problem: GoogleProblem,
    detail: string = problem,
  ) {
    super(detail);
  }
}

const startSchema = z.object({ state: z.string(), nonce: z.string(), verifier: z.string() });
const personSchema = z.object({ googleId: z.string().min(1), email: z.string(), name: z.string() });
type Person = z.output<typeof personSchema>;

const claimsSchema = z.object({
  iss: z.string(),
  aud: z.string(),
  exp: z.number(),
  nonce: z.string(),
  sub: z.string().min(1).max(255),
  email: z.email(),
  email_verified: z.boolean(),
  name: z.string().optional(),
});

const random = () => randomBytes(32).toString('base64url');

/**
 * Sign in with Google, for Admins: OpenID Connect's authorization code flow with PKCE, run by this server. An account is
 * known by Google's id for the person, never by email alone. Between steps, what we need to remember is in a signed,
 * short-lived cookie.
 */
@Injectable()
export class GoogleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
  ) {}

  private get redirectUri() {
    return `${config.webOrigin}/api/auth/google/callback`;
  }

  /** Google's address to send the browser to, and what to keep until it comes back. */
  async start() {
    const start = { state: random(), nonce: random(), verifier: random() };
    const url = new URL(config.google.authUrl);
    url.search = new URLSearchParams({
      client_id: config.google.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: start.state,
      nonce: start.nonce,
      code_challenge: createHash('sha256').update(start.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return { url: url.toString(), cookie: await this.seal('google-start', start) };
  }

  /** Back from Google: a session for an Admin we know, or a cookie for the last step. */
  async callback(cookie: string | undefined, query: { state?: string; code?: string; error?: string }) {
    const start = await this.unseal('google-start', startSchema, cookie);
    if (!start || start.state !== query.state) throw new GoogleError('failed', 'the state does not match');
    if (query.error) throw new GoogleError(query.error === 'access_denied' ? 'cancelled' : 'failed', 'Google answered with an error');
    if (!query.code) throw new GoogleError('failed', 'no code');
    const person = await this.exchange(query.code, start);

    const known = await this.prisma.user.findUnique({ where: { googleSub: person.googleId }, select: { id: true } });
    if (known) {
      if (!(await this.isAdmin(known.id))) throw new GoogleError('team');
      return { session: await this.auth.issueSession(known.id) };
    }
    const sameEmail = await this.prisma.user.findUnique({ where: { email: person.email }, select: { id: true } });
    if (sameEmail && !(await this.isAdmin(sameEmail.id))) throw new GoogleError('team');
    return { pending: await this.seal('google-person', person) };
  }

  async pending(cookie: string | undefined): Promise<GooglePending> {
    const { name, email } = await this.person(cookie);
    const hasAccount = !!(await this.prisma.user.count({ where: { email } }));
    const invited = hasAccount ? [] : await this.prisma.invitation.findMany({ where: { email, expiresAt: { gte: new Date() } }, select: { company: { select: { name: true } } } });
    return { name, email, step: hasAccount ? 'password' : 'company', invitedTo: invited.map((i) => i.company.name) };
  }

  /** Makes the new owner's company, or connects Google to the account with this email once its password is given. */
  async finish(cookie: string | undefined, input: z.output<typeof finishGoogleSchema>) {
    const { googleId, email, name } = await this.person(cookie);
    const refuse = (path: string, message: string) => new BadRequestException({ message, errors: [{ path, message }] });
    // Sent twice: the first one did the work.
    const known = await this.prisma.user.findUnique({ where: { googleSub: googleId }, select: { id: true } });
    if (known) {
      if (!(await this.isAdmin(known.id))) throw new ForbiddenException(ADMINS_ONLY);
      return this.auth.issueSession(known.id);
    }
    if (!(await this.prisma.user.count({ where: { email } }))) {
      if (!input.companyName) throw refuse('companyName', 'Enter your company name');
      return this.auth.createOwner({ name, email, companyName: input.companyName, passwordHash: null, googleSub: googleId });
    }
    // Email alone isn't proof: whoever made the account may never have shown that the address is theirs.
    if (!input.password) throw refuse('password', 'Enter your password');
    const user = await this.auth.withPassword(email, input.password);
    if (!user) throw refuse('password', 'That isn’t the password of your Offsite account');
    if (!(await this.isAdmin(user.id))) throw new ForbiddenException(ADMINS_ONLY);
    await this.prisma.user.update({ where: { id: user.id }, data: { googleSub: googleId } });
    return this.auth.issueSession(user.id);
  }

  private async isAdmin(userId: string) {
    return !!(await this.prisma.companyMember.count({ where: { userId, status: 'active', role: { isAdmin: true } } }));
  }

  /**
   * Swaps the code for who the person is. The token comes straight from Google over HTTPS in answer to our secret, so
   * its signature needs no check (OpenID Connect Core 3.1.3.7); its claims do.
   */
  private async exchange(code: string, start: z.output<typeof startSchema>): Promise<Person> {
    const res = await fetch(config.google.tokenUrl, {
      method: 'POST',
      body: new URLSearchParams({
        code,
        client_id: config.google.clientId,
        client_secret: config.google.clientSecret,
        redirect_uri: this.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: start.verifier,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json()) as { id_token?: unknown; error?: unknown };
    // Google's short reason, like "redirect_uri_mismatch" or "invalid_client", says what to fix in the settings.
    if (!res.ok) throw new GoogleError('failed', `Google refused the code (${res.status} ${String(body.error).slice(0, 60)})`);
    const parsed = claimsSchema.safeParse(this.jwt.decode(String(body.id_token)));
    if (!parsed.success) throw new GoogleError('failed', 'the ID token is incomplete');
    const c = parsed.data;
    if (!ISSUERS.includes(c.iss) || c.aud !== config.google.clientId || c.nonce !== start.nonce || c.exp * 1000 < Date.now()) {
      throw new GoogleError('failed', 'the ID token is not for this sign-in');
    }
    if (!c.email_verified) throw new GoogleError('unverified');
    const email = c.email.toLowerCase();
    return { googleId: c.sub, email, name: (c.name?.trim() || email.split('@')[0]).slice(0, 100) };
  }

  private async person(cookie: string | undefined) {
    const person = await this.unseal('google-person', personSchema, cookie);
    if (!person) throw new BadRequestException({ message: 'This took too long. Continue with Google again.', code: 'GOOGLE_ENDED' });
    return person;
  }

  // The refresh secret signs nothing else, so these can never pass for an access token.
  private seal(audience: string, data: object) {
    return this.jwt.signAsync(data, { secret: config.jwtRefreshSecret, audience, expiresIn: `${GOOGLE_MINUTES}m` });
  }

  private async unseal<T extends z.ZodType>(audience: string, schema: T, cookie: string | undefined): Promise<z.output<T> | null> {
    if (!cookie) return null;
    const data = await this.jwt.verifyAsync<object>(cookie, { secret: config.jwtRefreshSecret, audience }).catch(() => null);
    return data && schema.parse(data);
  }
}
