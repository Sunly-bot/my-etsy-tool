export default function DirectoryBadges() {
  return (
    <div className="mt-4 flex flex-col items-center gap-3 text-xs text-gray-400">
      <a
        href="https://poweredbyai.app?ref=embed&utm_source=badge&utm_medium=embed&utm_campaign=etsy-tag-generator"
        target="_blank"
        rel="noopener"
      >
        <img
          src="https://poweredbyai.gumlet.io/pba-badge.gif"
          alt="Featured on Poweredbyai.app"
          width={250}
          style={{ width: 250, maxWidth: "100%" }}
          loading="lazy"
        />
      </a>
      <div className="flex items-center gap-4">
        <a
          href="https://dang.ai"
          target="_blank"
          rel="noopener"
          className="hover:text-gray-600 underline"
        >
          Dang.ai
        </a>
        <a
          href="https://fazier.com"
          target="_blank"
          rel="noopener"
          className="hover:text-gray-600 underline"
        >
          Fazier
        </a>
      </div>
    </div>
  );
}
