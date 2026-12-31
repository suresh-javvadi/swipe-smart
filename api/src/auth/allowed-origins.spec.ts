import { isAllowedOrigin } from './allowed-origins';

describe('isAllowedOrigin', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env, CORS_ORIGIN: 'http://localhost:5173, http://localhost:5174', NODE_ENV: 'test' };
    delete process.env.ALLOW_LOCAL_NETWORK;
  });
  afterAll(() => {
    process.env = env;
  });

  const homeAddresses = ['http://192.168.0.96:5173', 'http://192.168.1.5:5174', 'http://10.0.0.7:5173', 'http://172.16.0.2:5173', 'http://172.31.9.9:5173'];

  it('accepts only the listed addresses by default', () => {
    expect(isAllowedOrigin('http://localhost:5174')).toBe(true);
    for (const origin of [...homeAddresses, undefined, '', 'null']) expect(isAllowedOrigin(origin)).toBe(false);
  });

  it('accepts home-network addresses when switched on', () => {
    process.env.ALLOW_LOCAL_NETWORK = 'true';
    for (const origin of [...homeAddresses, 'http://localhost:5173']) expect(isAllowedOrigin(origin)).toBe(true);
  });

  it.each([
    'http://evil.test:5173',
    'http://192.168.0.96.evil.test:5173',
    'http://evil.test/http://192.168.0.96:5173',
    'http://192.168.0.96:5173.evil.test',
    'http://192.168.0.96:8080',
    'http://192.168.0.96',
    'http://8.8.8.8:5173',
    'http://172.15.0.1:5173',
    'http://172.32.0.1:5173',
    'null',
    undefined,
  ])('still refuses %s when switched on', (origin) => {
    process.env.ALLOW_LOCAL_NETWORK = 'true';
    expect(isAllowedOrigin(origin)).toBe(false);
  });

  it('is ignored in production', () => {
    process.env.ALLOW_LOCAL_NETWORK = 'true';
    process.env.NODE_ENV = 'production';
    for (const origin of homeAddresses) expect(isAllowedOrigin(origin)).toBe(false);
  });
});
