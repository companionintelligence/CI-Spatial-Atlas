/**
 * The words of a description that may be HTML.
 *
 * Google Earth, My Maps and most map software write descriptions as HTML. Atlas
 * shows them as text, so the tags end here, and nothing that comes out may be
 * read as HTML again: escape it where HTML is written (`kml-export.ts`).
 *
 * Scanned by hand, and only forward: a search that finds no end finishes the
 * scan. So the time grows with the length of the text, whatever is in it.
 */

const names = (list: string): Set<string> => new Set(list.split(/\s+/));

/** Anything else in angle brackets is what somebody wrote: `<Null>`, `<john@example.com>`. */
const ELEMENTS = names(`a abbr acronym address applet area article aside audio b base basefont bdi bdo big blink
  blockquote body br button canvas caption center cite code col colgroup data datalist dd del details dfn dialog dir
  div dl dt em embed fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup
  hr html i iframe img input ins kbd label legend li link main map mark marquee menu meta meter nav nobr noframes
  noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script section
  select small source span strike strong style sub summary sup svg table tbody td template textarea tfoot th thead
  time title tr track tt u ul var video wbr xmp`);

/** What Word adds to a text that is copied from it: `<o:p>`, `<st1:City w:st="on">`. */
const WORD = /^(?:o|st\d):\w/;

/** These need no closing tag. Of the others, one alone in a text can still be a word: `meet at <address>`. */
const ALONE = names('br dd dt hr img li p td th tr');

/** These stand on lines of their own. */
const LINES = names(`address article aside blockquote br caption center dd details dialog dir div dl dt fieldset
  figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr legend li main menu nav ol option p pre section summary
  table tbody tfoot thead tr ul xmp`);

/** The names of HTML 4, which is what editors write, and of the letters of Central and Eastern Europe. Each list
 * goes on from the number of its first character. */
const NAMES: [first: number, list: string][] = [
  [0xa0, `nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3
    acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig
    Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash
    Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc
    euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml
    yacute thorn yuml`],
  // A few of these have no name.
  [0x100, `Amacr amacr Abreve abreve Aogon aogon Cacute cacute Ccirc ccirc Cdot cdot Ccaron ccaron Dcaron dcaron
    Dstrok dstrok Emacr emacr - - Edot edot Eogon eogon Ecaron ecaron Gcirc gcirc Gbreve gbreve Gdot gdot Gcedil -
    Hcirc hcirc Hstrok hstrok Itilde itilde Imacr imacr - - Iogon iogon Idot imath IJlig ijlig Jcirc jcirc Kcedil
    kcedil kgreen Lacute lacute Lcedil lcedil Lcaron lcaron Lmidot lmidot Lstrok lstrok Nacute nacute Ncedil ncedil
    Ncaron ncaron napos ENG eng Omacr omacr - - Odblac odblac OElig oelig Racute racute Rcedil rcedil Rcaron rcaron
    Sacute sacute Scirc scirc Scedil scedil Scaron scaron Tcedil tcedil Tcaron tcaron Tstrok tstrok Utilde utilde
    Umacr umacr Ubreve ubreve Uring uring Udblac udblac Uogon uogon Wcirc wcirc Ycirc ycirc Yuml Zacute zacute Zdot
    zdot Zcaron zcaron`],
  [0x391, 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho'],
  [0x3a3, 'Sigma Tau Upsilon Phi Chi Psi Omega'],
  [0x3b1, `alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau
    upsilon phi chi psi omega`],
  [0x200c, 'zwnj zwj lrm rlm'],
  [0x2190, 'larr uarr rarr darr harr'],
  [0x21d0, 'lArr uArr rArr dArr hArr'],
  [0x2227, 'and or cap cup int'],
  [0x2308, 'lceil rceil lfloor rfloor'],
];

const ENTITIES = new Map([
  ...NAMES.flatMap(([first, list]) =>
    list.split(/\s+/).map((name, i): [string, string] => [name, String.fromCharCode(first + i)])),
  ...Object.entries({
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
    ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', bull: '\u2022', euro: '\u20ac', trade: '\u2122',
    lsquo: '\u2018', rsquo: '\u2019', sbquo: '\u201a', ldquo: '\u201c', rdquo: '\u201d', bdquo: '\u201e',
    lsaquo: '\u2039', rsaquo: '\u203a', dagger: '\u2020', Dagger: '\u2021', permil: '\u2030',
    fnof: '\u0192', circ: '\u02c6', tilde: '\u02dc', thetasym: '\u03d1', upsih: '\u03d2', piv: '\u03d6',
    prime: '\u2032', Prime: '\u2033', oline: '\u203e', frasl: '\u2044',
    image: '\u2111', weierp: '\u2118', real: '\u211c', alefsym: '\u2135', crarr: '\u21b5',
    forall: '\u2200', part: '\u2202', exist: '\u2203', empty: '\u2205', nabla: '\u2207', isin: '\u2208',
    notin: '\u2209', ni: '\u220b', prod: '\u220f', sum: '\u2211', minus: '\u2212', lowast: '\u2217',
    radic: '\u221a', prop: '\u221d', infin: '\u221e', ang: '\u2220', there4: '\u2234', sim: '\u223c',
    cong: '\u2245', asymp: '\u2248', ne: '\u2260', equiv: '\u2261', le: '\u2264', ge: '\u2265',
    sub: '\u2282', sup: '\u2283', nsub: '\u2284', sube: '\u2286', supe: '\u2287', oplus: '\u2295',
    otimes: '\u2297', perp: '\u22a5', sdot: '\u22c5', lang: '\u2329', rang: '\u232a',
    loz: '\u25ca', spades: '\u2660', clubs: '\u2663', hearts: '\u2665', diams: '\u2666',
    ensp: ' ', emsp: ' ', thinsp: ' ',
  }),
]);

/** 128 to 159 are control characters in Unicode. HTML reads `&#146;` as Windows does: an apostrophe. */
const WINDOWS = '\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f' +
  '\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178';

function character(code: number): string {
  if (!code || code > 0x10ffff) return '\ufffd';
  return WINDOWS.charAt(code - 128) || String.fromCodePoint(code);
}

/** `&amp;` and its kind as the characters that they stand for, once: `&amp;lt;` is `&lt;`. */
export function decodeEntities(text: string): string {
  let halves = false;
  const decoded = text.replace(/&(?:#x([0-9a-f]{1,8})|#(\d{1,8})|([a-z][a-z0-9]{1,9}));/gi, (entity, hex, decimal, name) => {
    if (name) return ENTITIES.get(name) ?? entity;
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    halves ||= code >= 0xd800 && code < 0xe000;
    return character(code);
  });
  // Some programs write an emoji as two numbers. This finds a half without the other one, which is no character.
  return halves ? decoded.replace(/[\ud800-\udfff]/gu, '\ufffd') : decoded;
}

interface Tag {
  name: string;
  closing: boolean;
  /** Where the text goes on. Nothing when the tag is cut off, as in descriptions that an export shortened. */
  end?: number;
  /** Whether a text with this tag is HTML for certain. */
  sure: boolean;
  /** The address of a link. */
  href?: string;
}

const COMMENT = /<(?:!--|!doctype\b|!\[|\?[a-z])/iy;
/** An attribute with a value, or the slash of `<br />`. */
const MORE = /\s+[\w:-]+\s*=|\s*\/\s*>/y;
const AFTER_NAME = /[\s>]|$/y;
/** A letter with words behind it is a variable: `a<b and c>d` has no tag. */
const AFTER_LETTER = /\s*>/y;
const HREF = /[\s"']href\s*=\s*(?:"([^"]*)"|'([^']*)'|["']?([^\s"'>]*))/i;

function isAt(expression: RegExp, text: string, at: number): boolean {
  expression.lastIndex = at;
  return expression.test(text);
}

/** Letters, digits, and the signs of `<st1:country-region>`. */
const inName = (code: number): boolean =>
  (code > 96 && code < 123) || (code > 64 && code < 91) || (code > 47 && code < 59) || code === 45;

/** The tag or comment that begins with the `<` at `at`, or nothing when that is only a character. */
function readTag(html: string, at: number): Tag | undefined {
  const next = html[at + 1];
  if (next === '!' || next === '?') {
    if (!isAt(COMMENT, html, at)) return undefined;
    const close = html.startsWith('<!--', at) ? '-->' : '>';
    const end = html.indexOf(close, at + 2);
    return { name: '!', closing: false, end: end < 0 ? undefined : end + close.length, sure: end >= 0 };
  }

  const closing = next === '/';
  const start = at + (closing ? 2 : 1);
  let stop = start;
  while (inName(html.charCodeAt(stop))) stop += 1;
  const name = html.slice(start, stop).toLowerCase();
  if (!ELEMENTS.has(name) && !WORD.test(name)) return undefined;
  const more = isAt(MORE, html, stop);
  if (!more && !isAt(closing || name.length > 1 ? AFTER_NAME : AFTER_LETTER, html, stop)) return undefined;

  const end = tagEnd(html, stop);
  if (end === undefined) return { name, closing, sure: false };
  const tag: Tag = { name, closing, end, sure: closing || more || ALONE.has(name) };
  if (closing) return tag;
  if (name === 'script' || name === 'style') tag.end = contentEnd(html, name, end);
  if (name === 'a' && end > stop + 1) {
    const href = HREF.exec(html.slice(stop, end));
    tag.href = href?.[1] ?? href?.[2] ?? href?.[3];
  }
  return tag;
}

/** Behind the first `>` that is not in the quotes of an attribute. */
function tagEnd(html: string, at: number): number | undefined {
  for (let i = at; i < html.length; i += 1) {
    if (html[i] === '>') return i + 1;
    if (html[i] !== '=') continue;
    while (html.charCodeAt(i + 1) <= 32) i += 1;
    const quote = html[i + 1];
    // A quote that never closes is only a character, or it would take the rest of the words with it.
    const close = quote === '"' || quote === "'" ? html.indexOf(quote, i + 2) : -1;
    if (close > 0) i = close;
  }
  return undefined;
}

/** Where a script or a style ends: at its closing tag, or with the text. */
function contentEnd(html: string, name: string, at: number): number {
  const close = new RegExp(`</${name}\\b`, 'gi');
  close.lastIndex = at;
  return close.exec(html)?.index ?? html.length;
}

/** The texts and the tags of `html`, one after the other. */
function* read(html: string): Generator<string | Tag> {
  let done = 0;
  for (let at = html.indexOf('<'); at >= 0; ) {
    const tag = readTag(html, at);
    if (tag) {
      if (at > done) yield html.slice(done, at);
      yield tag;
      done = tag.end ?? html.length;
    }
    at = html.indexOf('<', tag ? done : at + 1);
  }
  if (done < html.length) yield html.slice(done);
}

function hasTag(html: string, matches: (tag: Tag) => boolean): boolean {
  for (const part of read(html)) if (typeof part !== 'string' && matches(part)) return true;
  return false;
}

/** An address as people write it: `www.example.com` for `https://www.example.com/`. */
const bare = (address: string): string =>
  address.replace(/^(?:https?:\/\/|mailto:|tel:)/i, '').replace(/^www\./i, '').replace(/\/$/, '').toLowerCase();

function wordsOf(html: string): string {
  // Where no tag makes a line, the lines that somebody typed are meant.
  const typedLines = /[\r\n]/.test(html) && !hasTag(html, ({ name }) => LINES.has(name));
  const out: string[] = [];
  /** What comes before the next word: line breaks, or else a space. */
  let breaks = 0;
  let space = false;
  /** The cells of a row share a line, also when each of them has a paragraph inside. */
  let cell: 'empty' | 'filled' | undefined;
  let link: { href: string; words: string } | undefined;
  let preformatted = false;

  const write = (text: string): void => {
    // A single space stays: to replace every one took longer than all the rest.
    const line = text.replace(/[ \t\r\n\f\u00a0]{2,}|[\t\r\n\f\u00a0]/g, ' ');
    // The narrow and the wide spaces of other languages are spaces too.
    const rest = line.trimStart();
    const words = rest.trimEnd();
    if (rest.length < line.length) space = true;
    if (!words) return;
    const before = !out.length ? '' : breaks ? '\n'.repeat(breaks) : space ? ' ' : '';
    out.push(before + words);
    if (link) link.words += link.words ? before + words : words;
    if (cell) cell = 'filled';
    breaks = 0;
    space = words.length < rest.length;
  };
  /** One empty line at the most. */
  const breakLine = (lines: number): void => {
    if (cell !== 'empty') breaks = Math.min(2, lines);
  };
  const endLink = (): void => {
    if (!link) return;
    const { href, words } = link;
    link = undefined;
    if (!words) write(href);
    else if (bare(words) !== bare(href)) out.push(` (${href})`);
  };

  for (const part of read(html)) {
    if (typeof part === 'string') {
      const text = decodeEntities(part);
      (typedLines || preformatted ? text.split(/\r\n?|\n/) : [text]).forEach((line, i) => {
        if (i) breakLine(breaks + 1);
        write(line);
      });
      continue;
    }
    const { name } = part;
    if (name === 'a') {
      endLink();
      const href = decodeEntities(part.href ?? '').trim();
      if (/^(?:https?:\/\/|mailto:|tel:|www\.)/i.test(href)) link = { href, words: '' };
    } else if (name === 'td' || name === 'th') {
      if (cell === 'filled') breaks = 0;
      cell = 'empty';
      space = true;
    } else if (name === 'br') {
      breakLine(breaks + 1);
    } else if (LINES.has(name)) {
      if (name === 'table' || name === 'tr') cell = undefined;
      if (name === 'pre') preformatted = !part.closing;
      breakLine(Math.max(breaks, name === 'p' && !cell ? 2 : 1));
    }
  }
  endLink();
  return out.join('');
}

/**
 * A description as words. A text without tags stays as it is, `a < b` too.
 * `isHtml` is for a text that its file says is HTML, so that `&amp;` counts also without a tag.
 */
export function plainText(text: string, isHtml = false): string {
  // Some converters leave the marks of a CDATA block in the text. As a tag, they would take the words with them.
  const marked = text.includes('<![CDATA[');
  const html = marked ? text.replace(/<!\[CDATA\[|\]\]>/g, '').trim() : text;
  if (hasTag(html, ({ sure }) => isHtml || marked || sure)) return wordsOf(html);
  return isHtml || marked ? decodeEntities(html) : html;
}
