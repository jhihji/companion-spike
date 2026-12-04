/** Sammelt technische Messwerte für den Testbericht. Keine personenbezogenen Daten. */
export const report: Record<string, unknown> = {};
export function setReport(key: string, value: unknown) {
  report[key] = value;
  const el = document.getElementById('report') as HTMLTextAreaElement | null;
  if (el) el.value = JSON.stringify(report, null, 2);
}
