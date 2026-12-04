// Point the app at the test database before any app module is imported.
import 'dotenv/config';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!process.env.DATABASE_URL_TEST) throw new Error('Set DATABASE_URL_TEST in apps/api/.env to run e2e tests');
process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
process.env.UPLOAD_DIR = join(tmpdir(), 'offsite-e2e-uploads');
