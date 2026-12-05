import { describe, expect, it } from 'vitest';
import { TextCleaner, basic_english_tokenize } from '../src/kitten/text-cleaner.js';
import { TextPreprocessor } from '../src/kitten/preprocess.js';
import { phonemize } from '../src/kitten/phonemizer.js';

describe('Kitten: Textverarbeitung bis zu den Token-IDs', () => {
  it('wandelt einen englischen Satz in Phoneme und IDs um', async () => {
    const pre = new TextPreprocessor({ remove_punctuation: false });
    const ph = await phonemize(pre.process('Oh, so you finally decided to talk to me, 3 times.'));
    expect(ph.length).toBeGreaterThan(10);
    const ids = new TextCleaner().clean(basic_english_tokenize(ph).join(' '));
    expect(ids.length).toBeGreaterThan(10);
    expect(ids.every((n) => Number.isInteger(n) && n >= 0 && n < 178)).toBe(true);
  }, 60000);
});
