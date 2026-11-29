export type CategoryPage = {
  slug: string;
  /** 用于生成器里锁定的品类值 */
  categoryValue: string;
  h1: string;
  metaTitle: string;
  metaDescription: string;
  /** 首屏导语，2-3 段 */
  intro: string[];
  /** 示例标签组，给访客直接的参考价值 */
  sampleSets: { label: string; tags: string[] }[];
  /** 常见问题，用于 FAQ 结构化数据 */
  faqs: { q: string; a: string }[];
};

export const CATEGORY_PAGES: CategoryPage[] = [
  {
    slug: 'etsy-tags-for-jewelry',
    categoryValue: 'Jewelry',
    h1: 'Etsy Tags for Jewelry: 13 Tags That Actually Get Found',
    metaTitle: 'Etsy Tags for Jewelry — Free 13-Tag Generator | Etsy Tag Generator',
    metaDescription:
      'Free Etsy tag generator for jewelry sellers. Audit your current necklace, ring or earring tags, find what buyers never search for, and get 13 tuned tags in seconds.',
    intro: [
      'Jewelry is one of the most competitive categories on Etsy. A buyer searching "necklace" has thousands of listings to scroll, so the tags that matter are the ones describing intent: the gift occasion, the metal, the style, the recipient.',
      'Most jewelry listings waste slots on single words — "jewelry", "gift", "handmade" — that are either too broad to rank for or too vague to attract a buyer. The 13 slots should each answer a different question a shopper might type.',
      'Use the tool above to rewrite an existing listing, or start from scratch. Every tag is checked against the 20-character Etsy limit.',
    ],
    sampleSets: [
      {
        label: 'Silver moon pendant necklace',
        tags: [
          'moon pendant necklace',
          'silver moon necklace',
          'celestial necklace',
          'gift for her',
          'dainty silver necklace',
          'moon phase jewelry',
          'handmade pendant',
          'layering necklace',
          'sterling silver pendant',
          'boho moon necklace',
          'birthday gift necklace',
          'everyday silver necklace',
          'minimalist pendant',
        ],
      },
      {
        label: 'Personalized birthstone ring',
        tags: [
          'birthstone ring',
          'personalized ring',
          'custom name ring',
          'family birthstone ring',
          'gift for mom',
          'stackable ring',
          'gold filled ring',
          'mothers day gift',
          'initial ring',
          'dainty stacking ring',
          'custom jewelry gift',
          'birthday gift for her',
          'heirloom ring',
        ],
      },
    ],
    faqs: [
      {
        q: 'How many tags should an Etsy jewelry listing use?',
        a: 'All 13. Etsy gives every listing 13 tag slots and each tag can be up to 20 characters. Leaving slots empty just hands free ranking surface to competitors.',
      },
      {
        q: 'Should jewelry tags repeat words from the title?',
        a: 'Partly. Etsy matches tags and titles separately, so a few overlapping phrase tags help, but duplicating the whole title wastes slots that could cover occasion or recipient searches.',
      },
      {
        q: 'Do longer tags rank better?',
        a: 'Long-tail phrases usually convert better because they match buyers who know what they want. But a tag over 20 characters is cut off by Etsy, so keep each tag inside the limit.',
      },
    ],
  },
  {
    slug: 'etsy-tags-for-candles',
    categoryValue: 'Candles',
    h1: 'Etsy Tags for Candles: Fill All 13 Slots Without Wasting One',
    metaTitle: 'Etsy Tags for Candles — Free 13-Tag Generator | Etsy Tag Generator',
    metaDescription:
      'Free Etsy tag generator for candle makers. Audit your soy candle, wax melt or gift set tags and get 13 buyer-intent tags that fit Etsy\u2019s 20-character limit.',
    intro: [
      'Candle shoppers search by scent, by vessel, and by occasion — three different intents that a listing often only covers once. That is why so many candle listings rank for their scent but never show up for "housewarming gift" or "soy candle gift set".',
      'The strongest candle tag sets mix one scent family, one format, one occasion, and one recipient angle. Anything else is a slot you could have used to reach a different shopper.',
      'Paste your current tags above to see which ones are dead weight, or generate a fresh set in seconds.',
    ],
    sampleSets: [
      {
        label: 'Soy wax candle in a tin',
        tags: [
          'soy candle tin',
          'hand poured candle',
          'lavender soy candle',
          'wood wick candle',
          'housewarming gift',
          'candle gift set',
          'small batch candle',
          'cozy home decor',
          'natural soy wax',
          'birthday gift candle',
          'minimalist candle',
          'scented tin candle',
          'eco friendly candle',
        ],
      },
      {
        label: 'Seasonal wax melts',
        tags: [
          'wax melts',
          'soy wax melts',
          'scented wax melts',
          'wax melt gift',
          'fall wax melts',
          'wax melt sampler',
          'wax warmer melts',
          'strong scent melts',
          'handmade wax melts',
          'gift for her',
          'cozy fall decor',
          'wax melt bundle',
          'stocking stuffer',
        ],
      },
    ],
    faqs: [
      {
        q: 'What are the best tags for candles on Etsy?',
        a: 'Tags that combine format and intent: "soy candle tin", "hand poured candle", "housewarming gift". Single words like "candle" or "gift" are too broad to rank against shops with thousands of sales.',
      },
      {
        q: 'Can I use scent names as tags?',
        a: 'Yes, if buyers search them. Generic scent words ("lavender", "vanilla") work better when paired with the format, for example "lavender soy candle".',
      },
      {
        q: 'Is it worth tagging seasonal scents?',
        a: 'Yes, but swap them in ahead of the season — Etsy search traffic builds weeks before the holiday, so update tags before demand peaks, not during it.',
      },
    ],
  },
];
