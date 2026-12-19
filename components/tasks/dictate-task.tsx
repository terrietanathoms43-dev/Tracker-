"use client";

import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

type Recognition = {
  lang: string;
  start(): void;
  abort(): void;
  stop(): void;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

// The browser owns microphone permission and recognition. Only final text goes into the unsent draft.
export function DictateTask({ append, disabled }: { append: (words: string) => void; disabled: boolean }) {
  const session = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  const onText = useRef(append);
  useEffect(() => { onText.current = append; }, [append]);
  useEffect(() => () => {
    const current = session.current;
    session.current = null;
    current?.abort();
  }, []);

  function toggle() {
    if (session.current) { session.current.stop(); return; }
    const browser = window as SpeechWindow;
    const Recognizer = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Recognizer) {
      toast.info("Dictation is unavailable in this browser. Try your keyboard’s microphone.");
      return;
    }
    const recognition = new Recognizer();
    recognition.lang = navigator.language;
    recognition.onresult = (event) => {
      if (session.current === recognition) onText.current(event.results[0][0].transcript);
    };
    recognition.onerror = ({ error }) => {
      if (error !== "aborted") toast.error(error === "not-allowed" ? "Allow microphone access to dictate." : "Couldn’t hear that. Try again or type the task.");
    };
    recognition.onend = () => {
      if (session.current === recognition) { session.current = null; setListening(false); }
    };
    try {
      recognition.start();
      session.current = recognition;
      setListening(true);
    } catch { toast.error("Couldn’t start dictation."); }
  }
  const label = listening ? "Stop dictation" : "Dictate task";
  return <button type="button" title={label} aria-label={label} aria-pressed={listening} onClick={toggle} disabled={disabled}
    className="grid size-10 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-accent aria-pressed:bg-destructive/10 aria-pressed:text-destructive">
    {listening ? <Square className="size-4 fill-current" /> : <Mic className="size-5" />}
  </button>;
}
