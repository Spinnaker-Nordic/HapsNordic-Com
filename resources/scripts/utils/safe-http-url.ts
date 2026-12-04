// Must stay in sync with src/snippets/safe-http-url.liquid.
export default (value: unknown): string => {
  const url = String(value ?? '').trim();

  if (/^https?:\/\//i.test(url)) return url;
  if (url !== '' && !url.includes(':')) return `https://${url}`;

  return '';
};
