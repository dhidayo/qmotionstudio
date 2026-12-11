import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { BRAND, FORMERLY } from './brand';
import { COMPANY } from './legal/company';
import { brandTerms, isHistory, scan } from '../scripts/brand-scan';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

describe('the brand module (D-197)', () => {
  it('is the only place the name, domain and file extension are written', () => {
    const strays = scan(ROOT)
      .filter((hit) => hit.term.guarded && !isHistory(hit.file))
      .map((hit) => `${hit.file}:${hit.line} has the ${hit.term.label} "${hit.term.text}": read it from src/brand.ts`);
    expect(strays).toEqual([]);
  });

  it('keeps the values a rename must keep consistent', () => {
    expect(BRAND.watermark.endsWith(BRAND.name)).toBe(true);
    expect(BRAND.siteUrl).toBe(`https://${BRAND.domain}`);
    expect(BRAND.projectFile.acceptedExtensions[0]).toBe(BRAND.projectFile.extension);
    expect(BRAND.projectFile.acceptedFormats).toContain(BRAND.projectFile.format);
    expect(COMPANY.tradingName.value).toBe(BRAND.name);
    expect(BRAND.kitFile.acceptedExtensions[0]).toBe(BRAND.kitFile.extension);
    expect(BRAND.kitFile.acceptedFormats).toContain(BRAND.kitFile.format);
  });

  it('still opens files saved under the former name (D-198)', () => {
    expect(BRAND.projectFile.acceptedExtensions).toContain(FORMERLY.projectExtension);
    expect(BRAND.projectFile.acceptedFormats).toContain(FORMERLY.projectFormat);
    expect(BRAND.kitFile.acceptedExtensions).toContain(FORMERLY.kitExtension);
    expect(BRAND.kitFile.acceptedFormats).toContain(FORMERLY.kitFormat);
  });

  it('guards the name even when the short name is the same text', () => {
    const texts = brandTerms().map((term) => term.text);
    expect(new Set(texts).size).toBe(texts.length);
    expect(brandTerms().find((term) => term.text === BRAND.name)?.guarded).toBe(true);
    expect(brandTerms().find((term) => term.text === FORMERLY.name)?.guarded).toBe(true);
  });
});
