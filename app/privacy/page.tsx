export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-gray-50 flex justify-center p-4">
      <div className="w-full max-w-2xl bg-white p-8 rounded-xl shadow-md">
        <h1 className="text-2xl font-bold mb-6 text-gray-800">Privacy Policy</h1>
        <div className="space-y-4 text-sm text-gray-700 leading-relaxed">
          <p>
            This Privacy Policy explains what information we collect when you use
            the Etsy Tag Generator, how it is used, and the choices you have.
          </p>

          <h2 className="text-lg font-semibold text-gray-800">Information we collect</h2>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              <strong>Usage quota data:</strong> a browser identifier stored in a
              cookie and your IP address are used only to count daily free
              generations and prevent abuse.
            </li>
            <li>
              <strong>Product input you provide:</strong> the product title and
              category you enter are sent to the AI model solely to generate
              tags, and are not sold or used for advertising.
            </li>
          </ul>

          <h2 className="text-lg font-semibold text-gray-800">How we use information</h2>
          <p>
            We use the collected information to operate the service, enforce the
            daily generation limit, and improve tool quality. We do not sell,
            rent, or share your personal information with third parties for
            marketing purposes.
          </p>

          <h2 className="text-lg font-semibold text-gray-800">Cookies</h2>
          <p>
            We use a single essential cookie to remember your browser identity
            for quota counting. You can clear cookies at any time in your
            browser settings; doing so resets your daily free quota.
          </p>

          <h2 className="text-lg font-semibold text-gray-800">Data retention</h2>
          <p>
            Daily usage counters are stored in local usage files and are reset
            each day. Generated tags are kept only in your browser history
            during the current session.
          </p>

          <h2 className="text-lg font-semibold text-gray-800">Contact</h2>
          <p>
            If you have questions about this policy, please reach out through
            the contact channel listed on the home page.
          </p>

          <p className="text-gray-400 text-xs">Last updated: November 19, 2026</p>
        </div>
      </div>
    </div>
  );
}
