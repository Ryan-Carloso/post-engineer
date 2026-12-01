import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { findRepoRoot } from '@/test/repo-root';

const logError = vi.fn();
vi.mock('@/lib/logger', () => ({ logger: { error: (...args: unknown[]) => logError(...args) } }));

import {
  SPEECH_CHUNK_MAX,
  defaultSpeechLanguage,
  speechChunks,
  useScriptSpeech,
} from '../use-script-speech';

class FakeUtterance {
  text: string;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

class FakeSynth extends EventTarget {
  voices: SpeechSynthesisVoice[] = [];
  queue: FakeUtterance[] = [];
  spoken: FakeUtterance[] = [];
  cancel = vi.fn((): void => {
    const interrupted = this.queue;
    this.queue = [];
    for (const utterance of interrupted) utterance.onerror?.({ error: 'interrupted' });
  });

  getVoices(): SpeechSynthesisVoice[] {
    return this.voices;
  }

  speak(utterance: FakeUtterance): void {
    this.queue.push(utterance);
    this.spoken.push(utterance);
  }

  finishAll(): void {
    const done = this.queue;
    this.queue = [];
    for (const utterance of done) utterance.onend?.();
  }
}

function voice(lang: string, name: string): SpeechSynthesisVoice {
  return { lang, name, voiceURI: name, default: false, localService: true };
}

let synth: FakeSynth;

beforeEach(() => {
  logError.mockClear();
  synth = new FakeSynth();
  synth.voices = [voice('en-US', 'Samantha'), voice('pt_BR', 'Luciana'), voice('pt-PT', 'Joana'), voice('pt-BR', 'Felipe')];
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('speechChunks', () => {
  it('merges short sentences into chunks under the cap', () => {
    expect(speechChunks('First line. Second line!\n\nThird line?')).toEqual(['First line. Second line! Third line?']);
  });

  it('splits a sentence longer than the cap on word boundaries', () => {
    const sentence = Array.from({ length: 80 }, (_, index) => `word${index}`).join(' ');
    const chunks = speechChunks(sentence);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= SPEECH_CHUNK_MAX)).toBe(true);
    expect(chunks.join(' ')).toBe(sentence);
  });

  it('returns nothing for blank text', () => {
    expect(speechChunks('  \n\n ')).toEqual([]);
  });

  it('keeps an ellipsis run with its sentence', () => {
    expect(speechChunks('Wait... Really?')).toEqual(['Wait... Really?']);
  });

  it('does not split on a terminator without following whitespace', () => {
    expect(speechChunks('Hello.World')).toEqual(['Hello.World']);
  });

  it('uses no regex lookbehind so older browsers can parse the chunker', () => {
    const source = readFileSync(path.join(findRepoRoot(import.meta.url), 'apps/web/lib/use-script-speech.ts'), 'utf8');
    const lookbehind = ['(?', '<'].join('');
    expect(source.includes(lookbehind)).toBe(false);
  });
});

describe('defaultSpeechLanguage', () => {
  it('prefers Brazilian Portuguese for the pt locale', () => {
    expect(defaultSpeechLanguage(['pt-PT', 'en-US', 'pt-BR'], 'pt')).toBe('pt-BR');
  });

  it('falls back to any region of the locale language', () => {
    expect(defaultSpeechLanguage(['de-DE', 'en-GB'], 'en')).toBe('en-GB');
  });

  it('falls back to the first language when none matches the locale', () => {
    expect(defaultSpeechLanguage(['de-DE', 'fr-FR'], 'pt')).toBe('de-DE');
  });

  it('returns null without voices', () => {
    expect(defaultSpeechLanguage([], 'pt')).toBeNull();
  });
});

describe('useScriptSpeech', () => {
  it('offers no language and never speaks when the browser has no speech synthesis', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    Reflect.deleteProperty(window, 'speechSynthesis');
    const { result } = renderHook(() => useScriptSpeech('pt'));
    expect(result.current.languageOptions).toEqual([]);
    expect(result.current.language).toBeNull();
    act(() => result.current.speak('script-1', 'Hello.'));
    expect(result.current.speakingId).toBeNull();
  });

  it('lists each voice language once, normalized and labeled in the UI locale', () => {
    const { result } = renderHook(() => useScriptSpeech('pt'));
    expect(result.current.languageOptions.map((option) => option.value).sort()).toEqual(['en-US', 'pt-BR', 'pt-PT']);
    expect(result.current.languageOptions.find((option) => option.value === 'pt-BR')?.label).toBe(
      new Intl.DisplayNames(['pt'], { type: 'language' }).of('pt-BR'),
    );
    expect(result.current.language).toBe('pt-BR');
  });

  it('picks up voices the browser loads later', () => {
    synth.voices = [];
    const { result } = renderHook(() => useScriptSpeech('en'));
    expect(result.current.language).toBeNull();
    synth.voices = [voice('en-US', 'Samantha')];
    act(() => {
      synth.dispatchEvent(new Event('voiceschanged'));
    });
    expect(result.current.language).toBe('en-US');
  });

  it('speaks every chunk in the chosen language and clears when the last chunk ends', () => {
    const { result } = renderHook(() => useScriptSpeech('pt'));
    act(() => result.current.setLanguage('pt-PT'));
    const longBody = Array.from({ length: 60 }, (_, index) => `Frase ${index}.`).join(' ');
    act(() => result.current.speak('script-1', `Gancho\n\n${longBody}`));
    expect(result.current.speakingId).toBe('script-1');
    expect(synth.spoken.length).toBeGreaterThan(1);
    expect(synth.spoken.every((utterance) => utterance.lang === 'pt-PT')).toBe(true);
    expect(synth.spoken.every((utterance) => utterance.voice?.name === 'Joana')).toBe(true);
    expect(synth.spoken[0]?.text.startsWith('Gancho Frase 0.')).toBe(true);
    act(() => synth.finishAll());
    expect(result.current.speakingId).toBeNull();
    expect(result.current.failedId).toBeNull();
  });

  it('keeps the new script speaking when it interrupts another one', () => {
    const { result } = renderHook(() => useScriptSpeech('pt'));
    act(() => result.current.speak('script-1', 'Primeiro.'));
    act(() => result.current.speak('script-2', 'Segundo.'));
    expect(result.current.speakingId).toBe('script-2');
    expect(result.current.failedId).toBeNull();
    expect(logError).not.toHaveBeenCalled();
  });

  it('logs a real speech failure and marks only that script as failed', () => {
    const { result } = renderHook(() => useScriptSpeech('pt'));
    act(() => result.current.speak('script-1', 'Texto.'));
    const event = { error: 'synthesis-failed' };
    act(() => synth.spoken[0]?.onerror?.(event));
    expect(logError).toHaveBeenCalledWith('[scripts] speech synthesis failed', event, {
      speechError: 'synthesis-failed',
      language: 'pt-BR',
    });
    expect(synth.cancel).toHaveBeenCalledTimes(2);
    expect(result.current.speakingId).toBeNull();
    expect(result.current.failedId).toBe('script-1');
  });

  it('clears the failure when the script is played again', () => {
    const { result } = renderHook(() => useScriptSpeech('pt'));
    act(() => result.current.speak('script-1', 'Texto.'));
    act(() => synth.spoken[0]?.onerror?.({ error: 'audio-busy' }));
    act(() => result.current.speak('script-1', 'Texto.'));
    expect(result.current.failedId).toBeNull();
    expect(result.current.speakingId).toBe('script-1');
  });

  it('stops speaking on request', () => {
    const { result } = renderHook(() => useScriptSpeech('pt'));
    act(() => result.current.speak('script-1', 'Texto.'));
    synth.cancel.mockClear();
    act(() => result.current.stop());
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    expect(result.current.speakingId).toBeNull();
  });

  it('cancels speech on unmount only while speaking', () => {
    const idle = renderHook(() => useScriptSpeech('pt'));
    idle.unmount();
    expect(synth.cancel).not.toHaveBeenCalled();

    const speaking = renderHook(() => useScriptSpeech('pt'));
    act(() => speaking.result.current.speak('script-1', 'Texto.'));
    synth.cancel.mockClear();
    speaking.unmount();
    expect(synth.cancel).toHaveBeenCalledTimes(1);
  });
});
