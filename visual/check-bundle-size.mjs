/**
 * Enforce the size of the artifact an embedder actually downloads.
 *
 * Angular's `initial` budget is useful but measures emitted chunks before CEE's
 * packaging step. CEE ships one file, so this measures that file — raw and
 * gzip-9.
 *
 * It reads `public/cedar-embeddable-editor.js` rather than rebuilding the byte
 * sequence in memory. Reproducing it was only possible while packaging was a
 * concatenation of three known files; how the parts are joined is now the
 * build's business, and the shipped file is what the limit is actually about.
 * check-bundle-fresh.mjs is what guarantees that file is current and unmodified
 * — it compares a recorded sha256 — so this gate can trust it without
 * re-deriving it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync, constants as zlibConstants } from 'node:zlib';

const COPY = fileURLToPath(new URL('./public/cedar-embeddable-editor.js', import.meta.url));

// Measured 2026-11-05 before modular-model adoption: standalone 2,362,227 raw /
// 629,899 gzip-9; host fonts 2,239,571 / 537,062. Keep separate ceilings so the
// host-font entry cannot silently regain embedded fonts. Changes need measured
// evidence; Angular's initial budget does not measure the final packaged file.
//
// 2026-12-23: dependency updates took the standalone file from 2,399,989 to 2,402,509 raw bytes
// and the host-font file from 2,277,346 to 2,279,866 (+2,520 each). DOMPurify 3.5.2 adds 1,885,
// ngx-translate 18.2.0 adds 961 and Material 22.3.5 adds 308. Angular 22.3.4 saves 634. The
// standalone file had 11 bytes left, so both raw ceilings move by 8,000 bytes. The gzip ceilings
// stay fixed.
// The model library then gained the Java validator's rules for IRIs and schema patterns, which adds
// 2,993 bytes to each file: 2,405,502 standalone and 2,282,859 with host fonts. Angular's initial
// budget in angular.json moves from 2.4 MB to 2,408,000 bytes, the standalone ceiling below.
// 2026-12-25: the model library's strict readers refuse a text or numeric field whose rules conflict or
// whose default breaks them, as Java's do, and answer a pattern while reading where that is certain to
// be quick. With it the standalone file goes from 2,407,598 to 2,412,933 raw bytes and the host-font
// file from 2,284,955 to 2,290,290 (+5,335 each). Both raw ceilings and Angular's budget rise by 8,000
// bytes.
// 2026-12-26: the model library answers every pattern with a matcher of its own, the one the Java validator
// runs, in place of a browser worker. The standalone file goes to 2,417,382 raw bytes and the host-font file
// to 2,294,739 (+4,449 each). Both raw ceilings and Angular's budget rise by 8,000 bytes.
// 2026-12-27: a read-only form prints every page and every entry of a repeating group. That adds 4,107 raw
// bytes and about 1,300 compressed ones to each file. The host-font file, which had some 200 compressed bytes
// left, goes to 561,099, so its gzip ceiling rises by 8,000 bytes. The other ceilings stay fixed.
// 2026-12-27: UI audit fixes (multi-select maxItems uncheck, numeric badInput/non-numeric display,
// temporal decimalSecond & read-only precision, read-only select/attribute-value wrapping, page-break
// indicators, CEF inline problems, accessibility & i18n fixes) take the standalone bundle to
// 2,432,562 raw bytes and the host-font bundle to 2,310,167 raw bytes; raise both raw ceilings and
// Angular's initial budget by 16,000 bytes.
// 2026-12-30: explicit WCAG 1.3.5 input-purpose configuration (token grammar validation, input-type
// compatibility, and occurrence-scoped autocomplete resolution for CEE and CEF) takes the standalone
// bundle to 2,440,422 raw bytes and the host-font bundle to 2,318,035 raw bytes; raise both raw
// ceilings and Angular's initial budget by 8,000 bytes.
// 2026-12-31: the model library refuses the YAML documents, self-referring value constraints and malformed
// languages that the Java library refuses, and says where each one is. A build on both versions of the
// library puts all the growth there, with nothing duplicated. CI measured the standalone file at 2,446,138
// raw bytes and 660,029 compressed (+4,282 and +1,396). The host-font file measures 568,012 compressed
// (+1,442). Both gzip ceilings rise by 8,000 bytes. The raw ceilings and Angular's budget stay fixed.
// The model library at e1394358 refuses a repeated constraint entry and labels that are not text, reads
// attribute-value groups from their own YAML key and compares value constraint ids as URIs. A local build on
// it measures the standalone file at 2,447,817 raw bytes (+1,679), which leaves 183 free. No ceiling moves.
// 2027-01-01: the model library refuses a prefixed name as the IRI of a property, a term or a class, and the
// editor holds such a name back so the form still opens. The two add about 3,460 raw bytes. Packaging now lets
// terser replace a local object's constant properties with variables (`hoist_props`), which removes 5,900. A
// local build measures the standalone file at 2,445,382 and the host-font file at 2,322,995. No ceiling moves.
const LIMITS = {
  standalone: { raw: 2_448_000, gzip: 668_000 },
  hostFonts: { raw: 2_328_000, gzip: 576_000 },
};

const die = (message) => {
  console.error(`\n  bundle-size: ${message}\n`);
  process.exit(1);
};

for (const file of [COPY, COPY.replace('.js', '.host-fonts.js')]) {
  const limits = file.endsWith('.host-fonts.js') ? LIMITS.hostFonts : LIMITS.standalone;
  console.log(`  bundle-size: ${file.split('/').pop()}`);
  let bundle;
  try {
    bundle = readFileSync(file);
  } catch (error) {
    die('cannot read public/cedar-embeddable-editor.js. Run: npm run build:production && npm run bundle\n' + error);
  }

  const sizes = {
    raw: bundle.byteLength,
    gzip: gzipSync(bundle, { level: zlibConstants.Z_BEST_COMPRESSION }).byteLength,
  };

  const format = (bytes) => `${bytes.toLocaleString('en-US')} bytes`;
  for (const kind of ['raw', 'gzip']) {
    const delta = limits[kind] - sizes[kind];
    console.log(
      `  bundle-size: ${kind.padEnd(4)} ${format(sizes[kind])} / ${format(limits[kind])} (${format(delta)} free)`,
    );
    if (delta < 0) {
      die(`${kind} bundle is ${format(-delta)} over its ${format(limits[kind])} limit.`);
    }
  }
}
