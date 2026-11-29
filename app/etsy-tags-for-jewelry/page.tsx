import type { Metadata } from 'next';
import CategoryPageView from '@/components/CategoryPageView';
import { CATEGORY_PAGES } from '@/lib/categories';

const page = CATEGORY_PAGES.find((p) => p.slug === 'etsy-tags-for-jewelry')!;

export const metadata: Metadata = {
  title: page.metaTitle,
  description: page.metaDescription,
  alternates: { canonical: `/${page.slug}` },
  openGraph: {
    title: page.metaTitle,
    description: page.metaDescription,
    url: `/${page.slug}`,
    type: 'website',
  },
};

export default function JewelryTagsPage() {
  return <CategoryPageView page={page} />;
}
