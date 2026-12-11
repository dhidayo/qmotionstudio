import { fileURLToPath } from 'node:url';
import { BRAND } from '../src/brand';
import { PICTURES, brandTerms, isHistory, readers, scan } from './brand-scan';

/**
 * `npm run rename:check` (D-197): every place the product's name, domain and
 * project file extension come from, for the day the name is final.
 *
 * It changes nothing. Lines outside src/brand.ts and the history files mean
 * the guard test (src/brand.test.ts) is failing too. The steps outside the
 * code are in docs/rename-checklist.md.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const terms = brandTerms();
const hits = scan(ROOT, terms);

console.log('Brand values (src/brand.ts):');
console.log(`  name                ${BRAND.name}`);
console.log(`  shortName           ${BRAND.shortName}`);
console.log(`  pronunciation       ${BRAND.pronunciation}`);
console.log(`  tagline             ${BRAND.tagline}`);
console.log(`  watermark           ${BRAND.watermark}`);
console.log(`  fileStem            ${BRAND.fileStem}`);
console.log(`  siteUrl             ${BRAND.siteUrl}`);
console.log(`  domain              ${BRAND.domain}`);
console.log(`  supportEmail        ${BRAND.supportEmail.isPlaceholder ? '(not yet supplied)' : BRAND.supportEmail.value}`);
console.log(`  social              ${Object.keys(BRAND.social).length > 0 ? JSON.stringify(BRAND.social) : '(none)'}`);
console.log(`  project extension   ${BRAND.projectFile.extension} (opens ${BRAND.projectFile.acceptedExtensions.join(', ')})`);
console.log(`  project format id   ${BRAND.projectFile.format} (opens ${BRAND.projectFile.acceptedFormats.join(', ')})`);
console.log(`  kit extension       ${BRAND.kitFile.extension} (opens ${BRAND.kitFile.acceptedExtensions.join(', ')})`);
console.log(`  kit format id       ${BRAND.kitFile.format} (opens ${BRAND.kitFile.acceptedFormats.join(', ')})`);
console.log('  legal entity        src/legal/company.ts (trading name read from the brand module)');

console.log('\nFiles that read the brand module:');
for (const file of readers(ROOT)) console.log(`  ${file}`);

let strays = 0;
for (const term of terms) {
  const found = hits.filter((hit) => hit.term === term);
  console.log(`\n${term.label}: "${term.text}" (${found.length} line${found.length === 1 ? '' : 's'})`);
  if (term.note) console.log(`  ${term.note}`);
  for (const hit of found) {
    const where = hit.file === 'src/brand.ts' ? 'source' : PICTURES.includes(hit.file) ? 'picture' : isHistory(hit.file) ? 'history' : term.guarded ? 'HARD-CODED' : 'id';
    if (where === 'HARD-CODED') strays++;
    console.log(`  [${where}] ${hit.file}:${hit.line}  ${hit.text.slice(0, 140)}`);
  }
}

console.log('\nOutside this repository (docs/rename-checklist.md):');
console.log('  wrangler.jsonc on accounts-prep: APP_URL, PASSKEY_RP_ID, EMAIL_FROM, the Worker and database names');
console.log('  server/ on accounts-prep: the email templates\' and Better Auth\'s product name');
console.log('  Cloudflare Pages custom domain, Google OAuth origins and redirect URI, Resend sending domain,');
console.log('  Turnstile hostnames, Cloudflare Access applications');
console.log(`  Pictures with the name in them: ${PICTURES.join(', ')} (their <title>)`);
console.log('  The site address: BRAND.siteUrl and BRAND.domain, once the new .com is connected');

if (strays > 0) {
  console.log(`\n${strays} line${strays === 1 ? '' : 's'} write a brand value outside src/brand.ts.`);
  process.exitCode = 1;
} else {
  console.log('\nNothing outside src/brand.ts and the history files writes a brand value.');
}
