import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

/** Asks questions on the terminal; answers to `hidden` ones are not shown while typing. */
export function createPrompt() {
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  const lines = rl[Symbol.asyncIterator]();

  const ask = async (question: string, hidden = false): Promise<string> => {
    process.stdout.write(question);
    muted = hidden;
    const { value } = await lines.next();
    muted = false;
    if (hidden) process.stdout.write('\n');
    return value ?? '';
  };
  const askNewPassword = async (): Promise<string> => {
    const password = await ask('New password (10 to 128 characters, not shown): ', true);
    if (password.length < 10 || password.length > 128) throw new Error('The password must be 10 to 128 characters');
    if ((await ask('Same password again: ', true)) !== password) throw new Error('The two passwords are different');
    return password;
  };
  return { ask, askNewPassword, close: () => rl.close() };
}
