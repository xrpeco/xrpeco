import { useEffect, useRef, useState } from 'react';
import useHydrated from '../lib/useHydrated.ts';

// lib.dom types the events but not the recognizer itself (Chrome and Safari still ship it as webkitSpeechRecognition).
type Recognizer = {
  abort: () => void;
  interimResults: boolean;
  lang: string;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  start: () => void;
  stop: () => void;
};

type RecognizerClass = new () => Recognizer;

const recognizerClass = (): RecognizerClass | null => {
  // SAFETY: only read, and only called after hydration; both names are the same constructor where present.
  const scope = globalThis as {
    SpeechRecognition?: RecognizerClass;
    webkitSpeechRecognition?: RecognizerClass;
  };

  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
};

/** Speech to text for the question box. `supported` is false on the server and in browsers without the API. */
export const useDictation = (lang: string, onText: (text: string) => void) => {
  const hydrated = useHydrated();
  const recognizer = useRef<Recognizer | null>(null);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = hydrated && recognizerClass() !== null;

  useEffect(() => () => recognizer.current?.abort(), []);

  const toggle = () => {
    if (recognizer.current) {
      recognizer.current.stop();

      return;
    }

    const Recognition = recognizerClass();

    if (!Recognition) {
      return;
    }

    const next = new Recognition();
    next.lang = lang;
    next.interimResults = false;

    next.onresult = (event) => {
      const text = Array.from(event.results)
        .slice(event.resultIndex)
        .filter((result) => result.isFinal)
        .map((result) => result[0]?.transcript ?? '')
        .join('')
        .trim();

      if (text) {
        onText(text);
      }
    };

    // `no-speech` and `aborted` are ordinary endings, not failures worth a message.
    next.onerror = (event) =>
      setError(event.error === 'no-speech' || event.error === 'aborted' ? null : event.error);

    next.onend = () => {
      recognizer.current = null;
      setListening(false);
    };

    setError(null);
    recognizer.current = next;
    setListening(true);
    next.start();
  };

  return { error, listening, supported, toggle };
};

/** Reads one answer at a time aloud; `reading` is the key of the answer being read. */
export const useReadAloud = (lang: string) => {
  const hydrated = useHydrated();
  const [reading, setReading] = useState<number | null>(null);
  const supported = hydrated && 'speechSynthesis' in globalThis;

  useEffect(() => () => globalThis.speechSynthesis?.cancel(), []);

  const toggle = (key: number, text: string) => {
    globalThis.speechSynthesis.cancel();

    if (reading === key) {
      setReading(null);

      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    // Slightly slower than the default, for older listeners.
    utterance.rate = 0.9;
    utterance.onend = () => setReading((current) => (current === key ? null : current));
    utterance.onerror = utterance.onend;
    setReading(key);
    globalThis.speechSynthesis.speak(utterance);
  };

  return { reading, supported, toggle };
};
