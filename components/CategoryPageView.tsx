import Link from 'next/link';
import TagGenerator from '@/components/TagGenerator';
import DirectoryBadges from '@/components/DirectoryBadges';
import type { CategoryPage } from '@/lib/categories';

export default function CategoryPageView({ page }: { page: CategoryPage }) {
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: page.faqs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-12 flex flex-col items-center">
      <div className="w-full max-w-2xl">
        <nav className="mb-6 text-xs text-gray-500">
          <Link href="/" className="hover:text-gray-800 underline">
            Etsy Tag Generator
          </Link>
          <span className="mx-2">/</span>
          <span>{page.categoryValue} tags</span>
        </nav>

        <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 mb-4">{page.h1}</h1>

        {page.intro.map((p, i) => (
          <p key={i} className="text-sm sm:text-base text-gray-600 mb-3 leading-relaxed">
            {p}
          </p>
        ))}

        <div className="mt-8 flex justify-center">
          <TagGenerator
            defaultCategory={page.categoryValue}
            lockCategory
            heading={`${page.categoryValue} tag generator`}
          />
        </div>

        {/* 示例标签组 */}
        <section className="mt-12">
          <h2 className="text-xl font-bold text-gray-800 mb-3">
            Example tag sets that already work
          </h2>
          <p className="text-sm text-gray-600 mb-5">
            Copy these as a starting point, then swap in your own material, scent and style details.
          </p>
          <div className="space-y-6">
            {page.sampleSets.map((set) => (
              <div key={set.label} className="bg-white rounded-xl border border-gray-200 p-5">
                <h3 className="text-sm font-semibold text-gray-800 mb-3">{set.label}</h3>
                <div className="flex flex-wrap gap-2">
                  {set.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-xs px-2.5 py-1 rounded-full bg-gray-100 text-gray-700"
                    >
                      {tag}
                      <span className="text-gray-400 ml-1">{tag.length}/20</span>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section className="mt-12">
          <h2 className="text-xl font-bold text-gray-800 mb-4">Common questions</h2>
          <div className="space-y-3">
            {page.faqs.map((f) => (
              <details
                key={f.q}
                className="bg-white rounded-xl border border-gray-200 p-4 text-sm"
              >
                <summary className="font-medium text-gray-800 cursor-pointer">{f.q}</summary>
                <p className="mt-2 text-gray-600 leading-relaxed">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* 交叉链接 */}
        <section className="mt-10 text-sm text-gray-600">
          <p>
            Selling something else?{' '}
            <Link href="/etsy-tags-for-jewelry" className="text-blue-600 underline">
              Jewelry tags
            </Link>{' '}
            ·{' '}
            <Link href="/etsy-tags-for-candles" className="text-blue-600 underline">
              Candle tags
            </Link>{' '}
            · or use the{' '}
            <Link href="/" className="text-blue-600 underline">
              general generator
            </Link>
            .
          </p>
        </section>

        <footer className="mt-12 pt-6 border-t border-gray-200 flex items-center justify-center gap-4 text-xs text-gray-400">
          <Link href="/privacy" className="hover:text-gray-600 underline">
            Privacy Policy
          </Link>
          <Link href="/terms" className="hover:text-gray-600 underline">
            Terms of Service
          </Link>
        </footer>
        <DirectoryBadges />
      </div>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
    </main>
  );
}
