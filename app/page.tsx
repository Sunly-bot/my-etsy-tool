import Link from 'next/link';
import TagGenerator from '@/components/TagGenerator';
import DirectoryBadges from '@/components/DirectoryBadges';

export default function Home() {
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-12 flex flex-col items-center">
      <div className="w-full max-w-2xl">
        <header className="text-center mb-8">
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">
            Free Etsy Tag Generator &amp; Tag Audit
          </h1>
          <p className="mt-3 text-sm sm:text-base text-gray-600 leading-relaxed">
            Write 13 buyer-intent tags from scratch, or paste the tags you already use and let AI
            show you which ones are dead weight. No account needed, 10 free runs a day.
          </p>
        </header>

        <div className="flex justify-center">
          <TagGenerator />
        </div>

        {/* 品类入口：SEO 与站内互链 */}
        <section className="mt-12">
          <h2 className="text-lg font-bold text-gray-800 mb-3">Category-specific tag guides</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Link
              href="/etsy-tags-for-jewelry"
              className="block bg-white rounded-xl border border-gray-200 p-4 hover:border-blue-300 hover:shadow-sm transition"
            >
              <div className="font-semibold text-gray-800">Jewelry tags</div>
              <p className="text-sm text-gray-600 mt-1">
                Necklaces, rings, birthstone and personalized pieces — 13 slots built around
                material, style and gift intent.
              </p>
              <span className="inline-block mt-2 text-sm text-blue-600">Open jewelry guide →</span>
            </Link>
            <Link
              href="/etsy-tags-for-candles"
              className="block bg-white rounded-xl border border-gray-200 p-4 hover:border-blue-300 hover:shadow-sm transition"
            >
              <div className="font-semibold text-gray-800">Candle tags</div>
              <p className="text-sm text-gray-600 mt-1">
                Soy candles, wax melts and gift sets — scent, format, occasion and recipient in one
                set.
              </p>
              <span className="inline-block mt-2 text-sm text-blue-600">Open candle guide →</span>
            </Link>
          </div>
        </section>

        <section className="mt-10 text-sm text-gray-600 leading-relaxed">
          <h2 className="text-lg font-bold text-gray-800 mb-2">Why tags decide your reach</h2>
          <p>
            Etsy gives every listing 13 tags, each capped at 20 characters. Those slots are free
            ranking surface — most sellers fill them with single words that are too broad to rank
            anywhere. A tag set that covers product type, material, style, occasion and recipient
            reaches five different shoppers instead of one.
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
    </main>
  );
}
