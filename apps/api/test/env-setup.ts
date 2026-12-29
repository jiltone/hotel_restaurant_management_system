// Point every test process at the throwaway test database before the app loads.
import 'dotenv/config';

if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is not set');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.AUTH_RATE_LIMIT = process.env.AUTH_RATE_LIMIT_TEST ?? '1000';
