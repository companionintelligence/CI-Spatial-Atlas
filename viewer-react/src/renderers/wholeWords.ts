import * as Cesium from 'cesium';

/** The scripts whose letters change beside each other, or run from right to left: Hebrew to Burmese, Khmer to those of Indonesia. */
const JOINED = /[\u0590-\u109F\u1780-\u1CFF\uA800-\uABFF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const LEFTWARD = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;
const LETTER = /\p{L}/u;
/** Read what follows from right to left. */
const FROM_RIGHT = '\u202B';

/** Every word takes room on the graphics card, and a layer from the web can bring any number of any length. */
const MANY = 600;
const LONG = 40;
const drawn = new Set<string>();

/** Cesium cuts a text by the codes of its letters. These say that each belongs to the one before it, up to the next space. */
class WholeWords extends String {
  override charCodeAt(at: number): number {
    return at > 0 && this[at] !== ' ' && this[at - 1] !== ' ' ? 0x300 : 0x61;
  }
}

/** The words from left to right as they stand in a line. Those of the other direction keep their own order. */
function inLine(text: string): string[] {
  const start = LEFTWARD.test(LETTER.exec(text)?.[0] ?? '');
  const runs: { leftward: boolean; words: string[] }[] = [];
  let leftward = start;
  for (const word of text.trim().split(/\s+/)) {
    // A number goes with the word before it.
    leftward = LEFTWARD.test(word) || (leftward && !LETTER.test(word));
    const run = runs[runs.length - 1];
    if (run?.leftward === leftward) run.words.push(word); else runs.push({ leftward, words: [word] });
  }
  if (start) runs.reverse();
  return runs.flatMap((run) => (run.leftward ? run.words.reverse().map((word) => FROM_RIGHT + word) : run.words));
}

/** What Cesium is to draw for a text. */
export function wholeWords(text: string): string {
  if (!JOINED.test(text)) return text;
  const words = inLine(text);
  if (words.some((word) => word.length > LONG)) return text;
  if (drawn.size + words.length > MANY && !words.every((word) => drawn.has(word))) return text;
  for (const word of words) drawn.add(word);
  return new WholeWords(words.join(' ')) as string;
}

/**
 * Cesium draws a name letter by letter from left to right. Hebrew and Arabic run backwards then, and the
 * letters of Arabic, Hindi or Khmer come apart. After this it draws word by word, and the browser sets each
 * word as it does everywhere else.
 */
export function drawWholeWords(): void {
  const label = Cesium.Label as unknown as { filterUnsupportedCharacters: (text: string) => string };
  const supported = label.filterUnsupportedCharacters;
  label.filterUnsupportedCharacters = (text) => wholeWords(supported(text));
}
