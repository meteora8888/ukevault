#!/usr/bin/env node
// Builds the static site into docs/ (served by GitHub Pages from main /docs).
// One page per song at /tabs/<slug>/, a home page, sitemap, robots and 404.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs');
const read = (p) => readFileSync(join(root, p), 'utf8');

const config = JSON.parse(read('site.config.json'));
const songs = JSON.parse(read('src/songs.json'));
const template = read('src/page.html');
const appJs = read('src/app.js');
const listenJs = read('src/listen.js');
// the worklet needs OnsetDetector, so it gets listen.js prepended
const workletJs = `${listenJs}\n${read('src/onset-worklet.js')}`;
const siteUrl = config.siteUrl.replace(/\/$/, '');
const base = config.basePath.replace(/\/$/, '');

const slugs = new Set();
for (const song of songs) {
  if (!/^[a-z0-9-]+$/.test(song.slug)) throw new Error(`Bad slug: ${song.slug}`);
  if (slugs.has(song.slug)) throw new Error(`Duplicate slug: ${song.slug}`);
  slugs.add(song.slug);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'assets'), { recursive: true });

// Tailwind (v3, same config the CDN build used) compiled to one minified file
execFileSync('npx', ['--yes', 'tailwindcss@3.4.17', '-c', 'tailwind.config.js', '-i', 'src/styles.css',
  '-o', 'docs/assets/site.css', '--minify'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });

const songsJs = `window.SONG_DATABASE = ${JSON.stringify(songs)};\n`;
writeFileSync(join(out, 'assets/songs.js'), songsJs);
writeFileSync(join(out, 'assets/app.js'), appJs);
writeFileSync(join(out, 'assets/listen.js'), listenJs);
writeFileSync(join(out, 'assets/onset-worklet.js'), workletJs);
const css = readFileSync(join(out, 'assets/site.css'), 'utf8');
const version = createHash('sha256').update(css + songsJs + appJs + workletJs).digest('hex').slice(0, 10);

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonInHtml = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

const publicConfig = {
  siteUrl,
  basePath: base,
  adsenseClient: config.adsenseClient || '',
  adSlots: config.adSlots || {},
  inFeedAdEveryNParts: config.inFeedAdEveryNParts || 2,
  strictAdblockWall: Boolean(config.strictAdblockWall),
  version,
};
const adsenseHead = publicConfig.adsenseClient
  ? `    <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(publicConfig.adsenseClient)}" crossorigin="anonymous"></script>`
  : '';

const songUrl = (s) => `${siteUrl}/tabs/${s.slug}/`;
const songLinks = songs
  .map((s) => `<a href="${base}/tabs/${s.slug}/" class="hover:text-crimson-700 transition">${esc(s.title)} ukulele tab</a>`)
  .join('<span class="text-stone-300">•</span>');
const songMeta = (s) => [
  `<span><strong>Artist:</strong> ${esc(s.artist)}</span>`,
  `<span><strong>Tuning:</strong> ${esc(s.tuning)}</span>`,
  `<span><strong>Difficulty:</strong> ${esc(s.difficulty)}</span>`,
  `<span><strong>Tempo:</strong> ${esc(s.defaultBpm)} BPM</span>`,
].join('\n                            <span class="text-stone-300">•</span>\n                            ');

function render(song, { title, description, canonical, schema }) {
  const values = {
    BASE: base,
    VERSION: version,
    SLUG: song.slug,
    PAGE_TITLE: esc(title),
    DESCRIPTION: esc(description),
    CANONICAL: esc(canonical),
    SCHEMA_JSON: jsonInHtml(schema),
    ADSENSE_HEAD: adsenseHead,
    SONG_TITLE: esc(song.title),
    SONG_META: songMeta(song),
    SONG_LINKS: songLinks,
    CONFIG_JSON: jsonInHtml(publicConfig),
  };
  const html = template.replace(/\{\{([A-Z_]+)\}\}/g, (m, key) => {
    if (!(key in values)) throw new Error(`Unknown template key ${m}`);
    return values[key];
  });
  return html;
}

const write = (rel, content) => {
  mkdirSync(dirname(join(out, rel)), { recursive: true });
  writeFileSync(join(out, rel), content);
};

// Song pages
for (const song of songs) {
  const url = songUrl(song);
  write(`tabs/${song.slug}/index.html`, render(song, {
    title: `${song.title} Ukulele Tab | UkeVault Interactive Tabs`,
    description: song.seoDescription,
    canonical: url,
    schema: {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'MusicComposition', name: song.title, composer: { '@type': 'Person', name: song.artist },
          instrument: `Ukulele (${song.tuning})`, url },
        { '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteUrl}/` },
          { '@type': 'ListItem', position: 2, name: 'Ukulele Tabs', item: `${siteUrl}/#song-library` },
          { '@type': 'ListItem', position: 3, name: song.title, item: url },
        ] },
      ],
    },
  }));
}

// Home page: the catalog with the first song open
write('index.html', render(songs[0], {
  title: 'UkeVault – Free Interactive Ukulele Tabs with Mic Practice',
  description: 'Free interactive ukulele tabs with a playable fretboard, proportional 4/4 rhythm, aligned lyrics and live microphone pitch detection. Standard G-C-E-A tuning.',
  canonical: `${siteUrl}/`,
  schema: {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: 'UkeVault', url: `${siteUrl}/` },
      { '@type': 'ItemList', itemListElement: songs.map((s, i) => ({ '@type': 'ListItem', position: i + 1, name: s.title, url: songUrl(s) })) },
    ],
  },
}));

write('404.html', `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Page not found | UkeVault</title><meta name="robots" content="noindex">
<link rel="stylesheet" href="${base}/assets/site.css?v=${version}"></head>
<body class="min-h-screen flex items-center justify-center p-6 text-center">
<main class="space-y-3"><h1 class="text-2xl font-extrabold text-stone-900">Tab not found</h1>
<p class="text-sm text-stone-600">That page doesn't exist. Pick a song from the library:</p>
<nav class="flex flex-col gap-1 text-sm font-semibold text-crimson-700">${songs.map((s) => `<a href="${base}/tabs/${s.slug}/">${esc(s.title)}</a>`).join('')}</nav>
</main></body></html>
`);

const today = new Date().toISOString().slice(0, 10);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[`${siteUrl}/`, ...songs.map(songUrl)].map((u) => `  <url><loc>${u}</loc><lastmod>${today}</lastmod></url>`).join('\n')}
</urlset>
`);
// robots.txt is only honoured at the domain root; on a project page it is a
// no-op, but it starts working as soon as a custom domain is set.
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n`);
write('favicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#991B1B"/><path d="M12 23V10l11-3v13" fill="none" stroke="#FEF3C7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9.5" cy="23" r="2.6" fill="#FEF3C7"/><circle cx="20.5" cy="20" r="2.6" fill="#FEF3C7"/></svg>\n`);
write('.nojekyll', '');
if (config.cname) write('CNAME', `${config.cname}\n`);

console.log(`Built ${songs.length} song pages + home into docs/ (v${version})`);
