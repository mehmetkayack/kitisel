import type { ReactNode } from 'react';
import { Link } from 'react-router';

/**
 * Yasal metinler ve geliştirici rehberi için sınırlı Markdown: `#`/`##`/`###` başlık, `- ` ve `1. ` liste, paragraf
 * (satır sonları korunur), `**kalın**`, `` `kod` ``, `[metin](adres)`, ```` ``` ```` kod bloğu ve `|` tablo.
 * HTML üretilmez (React öğeleri): metin dosyası avukatça düzenlenebilir, enjeksiyon yok.
 * `/` ile başlayan adreslere dil öneki eklenir.
 */
export interface LegalBlock {
  type: 'h1' | 'h2' | 'h3' | 'p' | 'ul' | 'ol' | 'code' | 'table';
  lines: string[];
  /** Kod bloğunun dili (```js) */
  lang?: string;
}

/** Başlık metninden çapa kimliği (`#webhook`); harf dışı karakterler tireye döner. */
export function headingId(text: string): string {
  return (
    text
      .toLocaleLowerCase('en')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/ı/g, 'i')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

export function parseLegalMarkdown(source: string): LegalBlock[] {
  // Kod blokları boş satır içerebilir: önce ayrılır, aradaki metin paragraflara bölünür
  const blocks: LegalBlock[] = [];
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let text: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const fence = /^\s*```(\w*)\s*$/.exec(lines[i]!);
    if (!fence) {
      text.push(lines[i]!);
      continue;
    }
    blocks.push(...parseText(text.join('\n')));
    text = [];
    const code: string[] = [];
    for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]!); i++) code.push(lines[i]!);
    blocks.push({ type: 'code', lines: code, ...(fence[1] ? { lang: fence[1] } : {}) });
  }
  blocks.push(...parseText(text.join('\n')));
  return blocks;
}

function parseText(source: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  for (const chunk of source.split(/\n\s*\n/)) {
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    const first = lines[0]!;
    const heading = /^(#{1,3})\s+(.*)$/.exec(first);
    if (heading) {
      blocks.push({ type: (['h1', 'h2', 'h3'] as const)[heading[1]!.length - 1]!, lines: [heading[2]!] });
      if (lines.length > 1) blocks.push(...parseText(lines.slice(1).join('\n')));
      continue;
    }
    if (lines.length > 1 && lines.every((l) => l.startsWith('|')) && /^\|[\s:|-]+\|$/.test(lines[1]!)) {
      blocks.push({ type: 'table', lines: [lines[0]!, ...lines.slice(2)] });
    } else if (lines.every((l) => /^- /.test(l))) blocks.push({ type: 'ul', lines: lines.map((l) => l.slice(2)) });
    else if (lines.every((l) => /^\d+\.\s/.test(l))) blocks.push({ type: 'ol', lines: lines.map((l) => l.replace(/^\d+\.\s+/, '')) });
    else blocks.push({ type: 'p', lines });
  }
  return blocks;
}

/** Tablo satırı hücreleri: `| a | b |` → ['a', 'b'] */
function cells(row: string): string[] {
  return row
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

/** `{{anahtar}}` yer tutucuları; değer yoksa köşeli parantezli etiket kalır (doldurulması gerektiği görünsün). */
export function fillPlaceholders(source: string, values: Record<string, string | null>, missing: (key: string) => string): string {
  return source.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? `[${missing(key)}]`);
}

function inline(text: string, locale: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*(.+?)\*\*|\[(.+?)\]\((.+?)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined)
      out.push(
        <code key={m.index} className="rounded-control bg-surface-muted px-1 py-0.5 font-mono text-[0.9em] break-words">
          {m[1]}
        </code>,
      );
    else if (m[2] !== undefined) out.push(<strong key={m.index}>{m[2]}</strong>);
    else {
      const href = m[4]!;
      out.push(
        href.startsWith('/') ? (
          <Link key={m.index} to={`/${locale}${href}`} className="font-medium text-primary underline-offset-2 hover:underline">
            {m[3]}
          </Link>
        ) : (
          <a key={m.index} href={href} className="font-medium break-words text-primary underline-offset-2 hover:underline" rel="noopener noreferrer">
            {m[3]}
          </a>
        ),
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function LegalMarkdown({ blocks, locale, anchors = false }: { blocks: LegalBlock[]; locale: string; anchors?: boolean }) {
  return (
    <div className="flex flex-col gap-4 text-ink">
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'h1':
            return (
              <h1 key={i} className="text-3xl font-bold break-words sm:text-4xl">
                {inline(b.lines[0]!, locale)}
              </h1>
            );
          case 'h2':
            return (
              <h2 key={i} id={anchors ? headingId(b.lines[0]!) : undefined} className="mt-6 scroll-mt-6 text-xl font-semibold break-words">
                {inline(b.lines[0]!, locale)}
              </h2>
            );
          case 'h3':
            return (
              <h3 key={i} className="mt-2 font-semibold break-words">
                {inline(b.lines[0]!, locale)}
              </h3>
            );
          case 'ul':
            return (
              <ul key={i} className="measure flex list-disc flex-col gap-2 pl-6">
                {b.lines.map((l, j) => (
                  <li key={j}>{inline(l, locale)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={i} className="measure flex list-decimal flex-col gap-2 pl-6">
                {b.lines.map((l, j) => (
                  <li key={j}>{inline(l, locale)}</li>
                ))}
              </ol>
            );
          case 'code':
            // Uzun satırlar kutunun içinde kayar; klavyeyle de kaydırılabilsin diye odaklanabilir
            return (
              <pre
                key={i}
                tabIndex={0}
                aria-label={b.lang ? b.lang.toUpperCase() : undefined}
                className="overflow-x-auto rounded-card border border-border bg-surface-muted p-4 font-mono text-sm leading-relaxed"
              >
                <code>{b.lines.join('\n')}</code>
              </pre>
            );
          case 'table': {
            const [head, ...rows] = b.lines.map(cells);
            return (
              <div key={i} tabIndex={0} className="overflow-x-auto rounded-card border border-border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-surface-muted">
                    <tr>
                      {head!.map((c, j) => (
                        <th key={j} scope="col" className="px-3 py-2 font-semibold">
                          {inline(c, locale)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, j) => (
                      <tr key={j} className="border-t border-border align-top">
                        {r.map((c, k) => (
                          <td key={k} className="px-3 py-2 break-words">
                            {inline(c, locale)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
          default:
            // Paragraf içindeki satır sonları korunur (adres ve taraf bilgileri satır satır)
            return (
              <p key={i} className="measure break-words">
                {b.lines.map((l, j) => (
                  <span key={j}>
                    {j > 0 ? <br /> : null}
                    {inline(l, locale)}
                  </span>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
