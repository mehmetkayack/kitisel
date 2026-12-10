/** Geliştirici rehberi (`/{dil}/developers`): yasal metinler gibi Markdown, Türkçe ve İngilizce. */
const sources = import.meta.glob<string>('./*.md', { query: '?raw', import: 'default', eager: true });

export function developerGuideSource(lang: 'tr' | 'en'): string {
  const source = sources[`./${lang}.md`];
  if (source === undefined) throw new Error(`developer guide missing: ${lang}`);
  return source;
}
