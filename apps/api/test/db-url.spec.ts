import { assertSeparateDatabase } from './global-setup.js';

describe('test database reset', () => {
  const app = 'postgresql://app@localhost:5432/offsite_dev?schema=public';

  it('refuses the application database even with another user, schema or loopback alias', () => {
    expect(() => assertSeparateDatabase(app, app)).toThrow('Refusing to reset');
    expect(() => assertSeparateDatabase('postgresql://tester@127.0.0.1/offsite_dev?schema=test', app)).toThrow('Refusing to reset');
  });

  it('allows a separate database on the same server', () => {
    expect(() => assertSeparateDatabase('postgresql://app@localhost:5432/offsite_test', app)).not.toThrow();
  });
});
