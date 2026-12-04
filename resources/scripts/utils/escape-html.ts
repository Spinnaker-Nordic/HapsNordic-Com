const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export default (value: unknown): string =>
  String(value ?? '').replace(/[&<>"']/g, (character) => entities[character]);
