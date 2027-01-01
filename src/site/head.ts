import type { HtmlTagDescriptor } from 'vite';

export const SITE_URL = 'https://photo.hubnx.com';
export const SHARE_PICTURE = 'share.jpg';

export function pageTags(path: string, title?: string, description?: string): HtmlTagDescriptor[] {
  if (!title || !description) throw new Error(`photo.page_without_head: ${path}`);
  const url = new URL(path, SITE_URL).href;
  const image = `${SITE_URL}/${SHARE_PICTURE}`;
  const name = 'hubnx Photo';
  const properties = {
    type: 'website', site_name: name, title, description, url, image,
    'image:width': '1200', 'image:height': '630', 'image:alt': 'hubnx Photo with a dog cut out of its photo',
  };
  const tags: HtmlTagDescriptor[] = [
    { tag: 'link', attrs: { rel: 'canonical', href: url } },
    ...Object.entries(properties).map(([key, content]) => ({ tag: 'meta', attrs: { property: 'og:' + key, content } })),
    { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
  ];
  if (path === '/') {
    const application = {
      '@context': 'https://schema.org', '@type': 'WebApplication', name, description, url, image,
      applicationCategory: 'MultimediaApplication', operatingSystem: 'Web browser, iOS, iPadOS, Android',
      isAccessibleForFree: true, offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
      publisher: { '@type': 'Organization', name: 'Hub Nexus', url: 'https://www.hubnx.com' },
    };
    tags.push({ tag: 'script', attrs: { type: 'application/ld+json' }, children: JSON.stringify(application) });
  }
  return tags;
}
