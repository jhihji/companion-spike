export interface VoiceOut {
  onStart: () => void;
  onIdle: () => void;
  onFirstAudio: () => void;
  readonly speaking: boolean;
  begin(): void;
  say(sentence: string): void;
  finish?(): void;
  cancel(): void;
  unlock(): void;
}
