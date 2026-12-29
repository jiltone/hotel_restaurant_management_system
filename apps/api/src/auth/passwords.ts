import * as argon2 from 'argon2';

const OPTIONS: argon2.Options = { type: argon2.argon2id };

export const hashSecret = (plain: string) => argon2.hash(plain, OPTIONS);

export async function verifySecret(hash: string | null | undefined, plain: string): Promise<boolean> {
  if (!hash) {
    // Spend comparable time when there is no user, so response timing doesn't reveal usernames.
    await argon2.hash(plain, OPTIONS);
    return false;
  }
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}
