// Sets a new password for an account and logs it out everywhere:
//   npm run reset-password
import 'dotenv/config';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createPrompt } from './prompt';

async function main() {
  const prisma = new PrismaService();
  const prompt = createPrompt();
  try {
    const email = (await prompt.ask('Email of the account: ')).trim().toLowerCase();
    await new AuthService(prisma).resetPassword(email, await prompt.askNewPassword());
    console.log('Password changed. Every device was logged out of this account.');
  } finally {
    prompt.close();
    await prisma.$disconnect();
  }
}

main().catch((err: Error) => {
  console.error(`Password not changed: ${err.message}`);
  process.exitCode = 1;
});
