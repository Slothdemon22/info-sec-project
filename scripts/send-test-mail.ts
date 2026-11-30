// Owner: account 4. Usage: npm run mail:test -- address [address ...]
// Sends the PolicyTwin test email to the addresses you name, using RESEND_API_KEY, MAIL_FROM and PUBLIC_URL
// from .env. It sends to nobody else, never prints the key, and exits with an error if any message fails.
import { loadEnv } from "../packages/server/src/env";
import { EmailSchema, mailFromEnv, resendSender } from "../packages/server/src/mail";
import { testMessage } from "../packages/server/src/mailTemplates";

export const MAX_ADDRESSES = 5;

/** The addresses named on the command line, checked, in lower case, without repeats. Throws if there are none or one is not valid. */
export function parseRecipients(args: string[]): string[] {
  const named = args.filter((a) => !a.startsWith("--"));
  if (named.length === 0) throw new Error("Name at least one address: npm run mail:test -- someone@example.com");
  if (named.length > MAX_ADDRESSES) throw new Error(`Name at most ${MAX_ADDRESSES} addresses.`);
  const out: string[] = [];
  for (const raw of named) {
    const parsed = EmailSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`"${raw}" is not a valid email address.`);
    if (!out.includes(parsed.data)) out.push(parsed.data);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loadEnv();
  try {
    const recipients = parseRecipients(process.argv.slice(2));
    const config = mailFromEnv();
    if (!config) throw new Error("Email is not set up: set RESEND_API_KEY and MAIL_FROM in .env.");
    const send = resendSender(config);
    let failed = 0;
    for (const to of recipients) {
      try {
        await send({ ...testMessage({ username: "the PolicyTwin team", link: config.publicUrl }), to });
        console.log(`sent to ${to}`);
      } catch (err) {
        failed++;
        console.error(`FAILED for ${to}: ${(err as Error).message}`);
      }
    }
    process.exitCode = failed === 0 ? 0 : 1;
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}
