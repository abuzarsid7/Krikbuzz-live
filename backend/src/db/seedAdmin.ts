import { pool } from './pool.js';
import { ensureBootstrapAdmin, promoteUserByEmail } from '../services/adminService.js';

async function main(): Promise<void> {
  const emailArg = process.argv[2]?.trim();

  if (emailArg) {
    const user = await promoteUserByEmail(emailArg);
    console.log(`Promoted ${user.email} (${user.name}) to admin.`);
    return;
  }

  const admin = await ensureBootstrapAdmin();
  if (!admin) {
    console.error(
      'No email argument provided and ADMIN_EMAIL / ADMIN_PASSWORD are not set in environment.',
    );
    console.error('Usage: npm run admin:seed  OR  npm run admin:promote -- user@example.com');
    process.exitCode = 1;
    return;
  }

  console.log(`Admin account ready: ${admin.email} (${admin.name}).`);
}

main()
  .catch((err: unknown) => {
    console.error('Admin setup failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
