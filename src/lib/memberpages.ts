import { getGraph, CATEGORY_COLLECTIONS } from './graph';
import { loadPages, type PageEntry } from './content';
import {
  MEMBERS_PER_PAGE, sortByName, membersPageHtml, paginationNavHtml, headLinksFor, pageNameOf,
} from './categorypage';
import { shouldRender } from './renderlist';

function categoryPages(): PageEntry[] {
  const g = getGraph();
  return loadPages().filter(
    (p) => CATEGORY_COLLECTIONS.has(p.collection) || g.catChildren.has(p.slug) || g.catParents.has(p.slug),
  );
}

export interface MemberPageProps {
  page: PageEntry;
  current: number;
  pages: number;
  total: number;
  listHtml: string;
  navHtml: string;
  links: { rel: string; href: string }[];
}

/** 直接の所属ページの2ページ目以降 */
export function directMemberPaths(): { params: { slug: string; n: string }; props: MemberPageProps }[] {
  const g = getGraph();
  const out: { params: { slug: string; n: string }; props: MemberPageProps }[] = [];
  for (const page of categoryPages()) {
    const members = sortByName(g.directMembers.get(page.slug) ?? []);
    const pages = Math.ceil(members.length / MEMBERS_PER_PAGE);
    for (let n = 2; n <= pages; n++) {
      if (!shouldRender(`catpage:${page.slug}:${n}`)) continue;
      out.push({
        params: { slug: page.slug, n: String(n) },
        props: {
          page,
          current: n,
          pages,
          total: members.length,
          listHtml: membersPageHtml(members, n),
          navHtml: paginationNavHtml({ slug: page.slug, current: n, pages, kind: 'direct' }),
          links: headLinksFor({ slug: page.slug, current: n, pages, kind: 'direct' }),
        },
      });
    }
  }
  return out;
}

/** 子孫を含む全所属ページ（n=1 は /all/、n>=2 は /all/<n>/） */
export function allMemberPaths(nth: number): { params: { slug: string; n?: string }; props: MemberPageProps }[] {
  const g = getGraph();
  const out: { params: { slug: string; n?: string }; props: MemberPageProps }[] = [];
  for (const page of categoryPages()) {
    const members = sortByName(g.allMembers(page.slug));
    const pages = Math.max(1, Math.ceil(members.length / MEMBERS_PER_PAGE));
    if (nth > pages) continue;
    if (!shouldRender(`catall:${page.slug}:${nth}`)) continue;
    out.push({
      params: nth === 1 ? { slug: page.slug } : { slug: page.slug, n: String(nth) },
      props: {
        page,
        current: nth,
        pages,
        total: members.length,
        listHtml: members.length ? membersPageHtml(members, nth) : '<p>所属ページはありません。</p>',
        navHtml: paginationNavHtml({ slug: page.slug, current: nth, pages, kind: 'all' }),
        links: headLinksFor({ slug: page.slug, current: nth, pages, kind: 'all' }),
      },
    });
  }
  return out;
}

export function memberPageTitle(props: MemberPageProps, kind: 'direct' | 'all'): string {
  const base = pageNameOf(props.page);
  return kind === 'direct'
    ? `${base} の所属ページ（${props.current}ページ目）`
    : `${base} 配下の全ページ（${props.current}ページ目）`;
}
