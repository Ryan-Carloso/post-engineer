'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Locale } from '@/lib/i18n';
import { logger } from '@/lib/logger';

export const SPEECH_CHUNK_MAX = 200;

const PREFERRED_LANGUAGES: Record<Locale, readonly string[]> = {
  pt: ['pt-BR', 'pt'],
  en: ['en-US', 'en'],
};

const CANCELLATION_ERRORS: ReadonlySet<string> = new Set(['interrupted', 'canceled']);

export interface SpeechLanguageOption {
  value: string;
  label: string;
}

export interface ScriptSpeech {
  languageOptions: SpeechLanguageOption[];
  language: string | null;
  setLanguage: (language: string) => void;
  speakingId: string | null;
  failedId: string | null;
  speak: (id: string, text: string) => void;
  stop: () => void;
}

function normalizeLanguage(tag: string): string {
  return tag.replace(/_/g, '-');
}

function speechSynthesisOrNull(): SpeechSynthesis | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  return window.speechSynthesis;
}

function splitLongSentence(sentence: string): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const word of sentence.split(/\s+/)) {
    const next = current.length === 0 ? word : `${current} ${word}`;
    if (next.length > SPEECH_CHUNK_MAX && current.length > 0) {
      pieces.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current.length > 0) pieces.push(current);
  return pieces;
}

export function speechChunks(text: string): string[] {
  const sentences = (text.match(/(?:[^.!?…\n]|[.!?…](?!\s))+[.!?…]*/g) ?? [])
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0)
    .flatMap(splitLongSentence);
  const chunks: string[] = [];
  for (const sentence of sentences) {
    const last = chunks.at(-1);
    if (last !== undefined && last.length + 1 + sentence.length <= SPEECH_CHUNK_MAX) {
      chunks[chunks.length - 1] = `${last} ${sentence}`;
    } else {
      chunks.push(sentence);
    }
  }
  return chunks;
}

function languageLabel(tag: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(tag) ?? tag;
  } catch {
    return tag;
  }
}

export function defaultSpeechLanguage(languages: readonly string[], locale: Locale): string | null {
  for (const preferred of PREFERRED_LANGUAGES[locale]) {
    if (languages.includes(preferred)) return preferred;
  }
  return languages.find((language) => language.startsWith(`${locale}-`)) ?? languages[0] ?? null;
}

export function useScriptSpeech(locale: Locale): ScriptSpeech {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [chosenLanguage, setChosenLanguage] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const speakingRef = useRef<string | null>(null);

  useEffect(() => {
    const synth = speechSynthesisOrNull();
    if (synth === null) return;
    const load = (): void => setVoices(synth.getVoices());
    load();
    synth.addEventListener('voiceschanged', load);
    return () => {
      synth.removeEventListener('voiceschanged', load);
      if (speakingRef.current !== null) synth.cancel();
    };
  }, []);

  const languages = useMemo(
    () => [...new Set(voices.map((voice) => normalizeLanguage(voice.lang)).filter((tag) => tag.length > 0))],
    [voices],
  );
  const languageOptions = useMemo(
    () =>
      languages
        .map((value) => ({ value, label: languageLabel(value, locale) }))
        .sort((left, right) => left.label.localeCompare(right.label, locale)),
    [languages, locale],
  );
  const language =
    chosenLanguage !== null && languages.includes(chosenLanguage)
      ? chosenLanguage
      : defaultSpeechLanguage(languages, locale);

  const stop = useCallback((): void => {
    const synth = speechSynthesisOrNull();
    if (synth === null) return;
    speakingRef.current = null;
    synth.cancel();
    setSpeakingId(null);
  }, []);

  const speak = useCallback(
    (id: string, text: string): void => {
      const synth = speechSynthesisOrNull();
      const chunks = speechChunks(text);
      if (synth === null || language === null || chunks.length === 0) return;
      synth.cancel();
      const voice = voices.find((candidate) => normalizeLanguage(candidate.lang) === language) ?? null;
      const finish = (): void => {
        if (speakingRef.current === id) speakingRef.current = null;
        setSpeakingId((current) => (current === id ? null : current));
      };
      chunks.forEach((chunk, index) => {
        const utterance = new SpeechSynthesisUtterance(chunk);
        utterance.lang = language;
        if (voice !== null) utterance.voice = voice;
        if (index === chunks.length - 1) utterance.onend = finish;
        utterance.onerror = (event: SpeechSynthesisErrorEvent): void => {
          if (CANCELLATION_ERRORS.has(event.error)) return;
          logger.error('[scripts] speech synthesis failed', event, { speechError: event.error, language });
          synth.cancel();
          finish();
          setFailedId(id);
        };
        synth.speak(utterance);
      });
      speakingRef.current = id;
      setFailedId(null);
      setSpeakingId(id);
    },
    [language, voices],
  );

  return { languageOptions, language, setLanguage: setChosenLanguage, speakingId, failedId, speak, stop };
}
