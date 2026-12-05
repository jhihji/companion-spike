/** Erkennt Fehler, die bedeuten: das eingestellte Sprachmodell gibt es beim Anbieter nicht mehr (abgeschaltet, umbenannt). */
export function isModelUnavailable(message: string): boolean {
  return /no such model|model.*(not found|deprecat|retired|discontinued|unavailable)|deprecat.*model|unknown model|\b5007\b|upstream_(404|410)\b/i.test(message);
}
