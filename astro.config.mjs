// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// Site static, output complet HTML. Fără JS de framework by default.
// `site` se va seta la domeniul final înainte de lansare (folosit pentru sitemap/canonical).
export default defineConfig({
  // Subdomeniu sub madeinro.eu (digital-compass.ro e luat). Ușor de schimbat.
  site: 'https://compass.madeinro.eu',
  trailingSlash: 'ignore',
  // RO rămâne la rădăcină (URL-urile istorice nu se schimbă); EN sub /en/.
  i18n: {
    defaultLocale: 'ro',
    locales: ['ro', 'en', 'hu', 'pl', 'cs', 'sk', 'it', 'fr', 'de'],
    routing: { prefixDefaultLocale: false },
  },
  integrations: [
    sitemap({
      i18n: {
        defaultLocale: 'ro',
        locales: {
          ro: 'ro',
          en: 'en',
          hu: 'hu',
          pl: 'pl',
          cs: 'cs',
          sk: 'sk',
          it: 'it',
          fr: 'fr',
          de: 'de',
        },
      },
    }),
  ],
  // Astro 7 (8 dec 2026): compresia HTML implicită lipește cuvintele de
  // elementele inline vecine („licensed<a…”, „</strong>and”, pictograma de
  // codul limbii). Oprită, HTML-ul e același ca sub Astro 5 (verificat pe
  // toate cele 346 de pagini + capturi în 9 limbi); costul e ~3 KB/pagină
  // necomprimat, pe care gzip/brotli îl anulează.
  compressHTML: false,
  build: {
    inlineStylesheets: 'auto',
  },
});
