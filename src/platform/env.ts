export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || matchMedia('(display-mode: standalone)').matches;
}
export function describeEnv() {
  return {
    standalone: isStandalone(),
    userAgent: navigator.userAgent,
    language: navigator.language,
    online: navigator.onLine,
    screen: `${screen.width}x${screen.height}@${devicePixelRatio}`,
    speechRecognition: !!(window.SpeechRecognition || window.webkitSpeechRecognition),
    speechSynthesis: 'speechSynthesis' in window,
    webgl2: !!document.createElement('canvas').getContext('webgl2'),
    indexedDB: 'indexedDB' in window,
    serviceWorker: 'serviceWorker' in navigator,
  };
}
