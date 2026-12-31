// Gives the data that existed before login to its owner's new account. Works
// once. Run on the machine the API runs on, while it is running:
//   npm run claim-owner
// The secret is read from OWNER_CLAIM_SECRET (api/.env), and is only ever sent
// to this same machine.
import 'dotenv/config';
import { allowedOrigins } from '../src/auth/allowed-origins';
import { createPrompt } from './prompt';

async function main() {
  const secret = process.env.OWNER_CLAIM_SECRET;
  if (!secret) throw new Error('OWNER_CLAIM_SECRET is not set in api/.env');

  const prompt = createPrompt();
  try {
    const email = await prompt.ask('Your email: ');
    const password = await prompt.askNewPassword();
    const response = await fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/api/auth/claim-owner`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: allowedOrigins()[0] },
      body: JSON.stringify({ secret, email, password }),
    });
    if (!response.ok) {
      const { message } = (await response.json()) as { message: string | string[] };
      throw new Error([message].flat().join(', '));
    }
    console.log('Done. You can log in now. Remove OWNER_CLAIM_SECRET from api/.env; it no longer does anything.');
  } finally {
    prompt.close();
  }
}

main().catch((err: Error) => {
  console.error(`Not claimed: ${err.message}`);
  process.exitCode = 1;
});
