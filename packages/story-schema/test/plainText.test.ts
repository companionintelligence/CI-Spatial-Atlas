import { describe, expect, it } from 'vitest';
import { plainText } from '../src/plainText.js';

/** A text that its file says is HTML, as every KML description is. */
const words = (html: string): string => plainText(html, true);

describe('a text without HTML', () => {
  it.each([
    'a < b, and 5 > 3',
    'Tom & Jerry <3',
    'Line one\nLine  two\r\n\r\n\r\nLine three',
    'if (a<b && c>d) go, a<b and c>d',
    'List<String>, <Null>, <john@example.com>, <https://example.com/?a=1&b=2>',
    'Meet <time> at <address>, press <b> to go, <map of Rome>, <A/C>',
    'AT&amp;T',
    'a <!-- b',
  ])('stays as it is: %j', (text) => {
    expect(plainText(text)).toBe(text);
  });

  it('keeps its lines and signs also where a file calls it HTML', () => {
    expect(words('a < b\n\n\n5 > 3 <3 Tom & Jerry')).toBe('a < b\n\n\n5 > 3 <3 Tom & Jerry');
  });
});

describe('the words of HTML', () => {
  it('decodes entities once, so that text about tags stays text', () => {
    expect(words('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;');
    expect(words('<p>&amp;lt;b&amp;gt; and &lt;b&gt;</p>')).toBe('&lt;b&gt; and <b>');
  });

  it('knows the letters and signs of old map software, and leaves the rest', () => {
    expect(words('Caf&eacute; &#201;t&#xE9; 5&deg; it&#146;s &euro;3')).toBe('Café Été 5° it’s €3');
    expect(words('&unknown; &constructor; AT&T; &#55555555;')).toBe('&unknown; &constructor; AT&T; \ufffd');
    expect(words('5 &times; 4 &ne; 9 &frac12; &Omega;&alpha; &there4; &hearts; &rArr; &infin;')).toBe('5 × 4 ≠ 9 ½ Ωα ∴ ♥ ⇒ ∞');
    expect(words('&Scaron;koda, &oelig;uvre, &Lstrok;&oacute;d&zacute;, Gy&odblac;r, &Zcaron;i&zcaron;ka')).toBe('Škoda, œuvre, Łódź, Győr, Žižka');
  });

  it('reads an emoji that is written as one number or as two', () => {
    expect(words('Beach &#128512; &#x1F600; &#55357;&#56832; &#xD83D;&#xDE00;')).toBe('Beach 😀 😀 😀 😀');
    expect(words('Beach &#55357; &#56832;&#55357;!')).toBe('Beach \ufffd \ufffd\ufffd!');
  });

  it('keeps words apart that only a narrow or a wide space keeps apart', () => {
    expect(words('27<b>&#8239;m</b>, <i>5&emsp;</i>km, <u>東京\u3000</u>駅')).toBe('27 m, 5 km, 東京 駅');
  });

  it('leaves out scripts, styles and comments, closed or not', () => {
    expect(words('<style>td { color: red }</style>One<script>if (a < b) alert("<b>")</script> two<!-- <p>three -->'))
      .toBe('One two');
    expect(words('One<SCRIPT src="x">alert(1)')).toBe('One');
  });

  it('keeps what stands between the marks of a CDATA block that a converter left in', () => {
    expect(plainText('<![CDATA[Tom &amp; Jerry]]>')).toBe('Tom & Jerry');
    expect(plainText('<![CDATA[\n<b>Tower</b><br>Open daily\n]]>')).toBe('Tower\nOpen daily');
  });

  it('leaves out what Word adds to a text that is copied from it', () => {
    expect(words('<p>In <st1:country-region w:st="on"><st1:place w:st="on">France</st1:place></st1:country-region><o:p></o:p></p>'))
      .toBe('In France');
  });

  it('reads a table row by row', () => {
    expect(words(`<table border="1">
      <tr><th>Name</th><th>Height</th></tr>
      <tr>
        <td>Tower</td>
        <td>27&nbsp;m</td>
      </tr>
      <tr><td><p>Bridge</p></td><td><p>&lt;Null&gt;</p></td></tr>
    </table>`)).toBe('Name Height\nTower 27 m\nBridge <Null>');
  });

  it('keeps the address of a link that has other words', () => {
    expect(words('See <a href="https://example.com/x?a=1&amp;b=2">the menu</a>.')).toBe('See the menu (https://example.com/x?a=1&b=2).');
    expect(words('<a href="https://www.example.com/">www.example.com</a>')).toBe('www.example.com');
    expect(words('<a href=\'mailto:a@example.com\'>a@example.com</a>')).toBe('a@example.com');
    expect(words('<a href="#place-7">Place 7</a> <a href="javascript:alert(1)">more</a>')).toBe('Place 7 more');
  });

  it('drops a picture, and keeps the address that it links to', () => {
    expect(words('<img src="https://example.com/a.jpg" height="200" /><br><br>Lunch here')).toBe('Lunch here');
    expect(words('<a href="https://example.com/set"><img src="https://example.com/a.jpg"></a>')).toBe('https://example.com/set');
    expect(words('<img src="https://example.com/a.jpg">')).toBe('');
  });

  it('makes a line where HTML does, and no more than one empty line', () => {
    expect(words('One<br>Two<BR/>Three<p>Four</p><p>Five</p><br><br><br><ul><li>Six<li>Seven</ul>'))
      .toBe('One\nTwo\nThree\n\nFour\n\nFive\n\nSix\nSeven');
  });

  it('keeps the lines that somebody typed, unless the tags make their own', () => {
    expect(words('Day 1: up\nDay 2: <b>down</b>\n\nBring water')).toBe('Day 1: up\nDay 2: down\n\nBring water');
    expect(words('<p>One\n  sentence</p>')).toBe('One sentence');
  });

  it('loses no words to a missing quote', () => {
    expect(words('<a href="https://example.com>Site</a> and <b title="a > b">more</b>')).toContain('more');
    expect(words('Go <a href="https://example.com>there</a> today')).toBe('Go there (https://example.com) today');
  });

  it('ends with the tag that an export cut off', () => {
    expect(plainText('<table width="300"><tr><td>Owner</td><td bgcolor="#E3E3F3')).toBe('Owner');
  });
});

describe('hostile text', () => {
  /** Of the processor, because on a busy machine everything waits. */
  const seconds = (run: () => void): number => {
    const start = process.cpuUsage();
    run();
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1e6;
  };

  it.each([
    '<a ', '<!--', '<b>', '</div', '<a href="', '<a a="<a " ', '<td x=\'', '<script>', '<script></script>', '<<', '&#', ' \n',
    '<![CDATA[',
  ])('takes well under a second for 5 MB of %j', (piece) => {
    // The short one stops a scan that is not linear, which would take hours for the long one.
    for (const length of [3e5, 5e6]) {
      const text = `<i>${piece.repeat(length / piece.length)}`;
      for (const isHtml of [true, false]) {
        const read = (): number => seconds(() => plainText(text, isHtml));
        expect(Math.min(read(), read())).toBeLessThan(1);
      }
    }
  }, 60_000);
});
