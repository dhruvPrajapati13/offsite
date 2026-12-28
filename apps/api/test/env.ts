// Point the app at the test database before any app module is imported.
import 'dotenv/config';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testDatabaseUrl } from './db-url.js';

process.env.DATABASE_URL = testDatabaseUrl();
process.env.UPLOAD_DIR = join(tmpdir(), 'offsite-e2e-uploads');
// Whatever .env says: tests must never send real mail. The mail tests turn on an in-memory mailbox.
process.env.MAIL_TRANSPORT = 'off';
process.env.GOOGLE_CLIENT_ID = '';
process.env.GOOGLE_CLIENT_SECRET = '';
