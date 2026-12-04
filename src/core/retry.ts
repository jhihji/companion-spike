/** Entscheidet, ob ein Fehler der Spracherkennung einen automatischen zweiten Versuch verdient. */
export function shouldRetryRecognition(error: string, attempt: number, userStopped: boolean): boolean {
  if (userStopped || attempt >= 1) return false;
  return error === 'audio-capture' || error === 'aborted' || error === 'network';
}

export function recognitionErrorMessage(error: string): string {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone or speech recognition is not allowed. Check iOS settings for this app.';
    case 'no-speech':
      return 'I did not hear anything. Tap and try again.';
    case 'audio-capture':
      return 'The microphone was not ready. Tap and try again.';
    case 'network':
      return 'Speech recognition needs a connection. Try typing instead.';
    default:
      return 'Speech recognition stopped (' + error + '). You can type instead.';
  }
}
