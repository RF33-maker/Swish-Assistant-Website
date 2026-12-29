import LegalPageShell from "@/components/layout/LegalPageShell";
import { COMPANY } from "@/lib/company";

export default function PrivacyPolicyPage() {
  return (
    <LegalPageShell
      title="Privacy Policy"
      path="/privacy"
      updated="Last updated: December 2026"
      draftNote={"This policy is a working draft. Final wording, lawful bases, and retention periods require review and approval by a qualified legal/privacy adviser before public launch."}
    >
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-6">
        Swish Assistant ("we", "our", "us") is operated by {COMPANY.legalName}, a company registered in {COMPANY.registeredIn}. We are
        committed to protecting your personal data in line with the UK General Data Protection Regulation
        (UK GDPR), the Data Protection Act 2018, and the Privacy and Electronic Communications
        Regulations (PECR). This policy explains what data we collect, why, how long we keep it, and
        the rights you can exercise at any time.
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">1. Who We Are</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-6">
        {COMPANY.legalName} is the data controller for personal data collected through Swish Assistant.
        Contact us at{" "}
        <a href={`mailto:${COMPANY.email}`} className="font-medium text-[color:var(--ch-accent)] underline underline-offset-2 hover:opacity-80">
          {COMPANY.email}
        </a>{" "}
        for any privacy-related enquiry.
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">2. Data We Collect and Why</h2>

      <h3 className="text-base font-semibold text-[color:var(--ch-text)] mt-6 mb-2">2a. Account registration</h3>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-4">
        When you create an account we collect:
      </p>
      <ul className="list-disc pl-6 space-y-2 text-[color:var(--ch-text-2)] mb-6 marker:text-[color:var(--ch-muted)]">
        <li><strong>Email address</strong> — to identify your account, send verification and security emails, and, if you consent, occasional product updates.</li>
        <li><strong>Password</strong> — stored as a salted hash; we never see the plaintext.</li>
        <li><strong>Display name</strong> (optional) — shown in your account area.</li>
        <li><strong>Consent records</strong> — a timestamped log of your acceptance of these Terms and Privacy Policy, and your marketing consent choice. This record is retained for legal compliance and cannot be deleted on request (see §6).</li>
      </ul>

      <h3 className="text-base font-semibold text-[color:var(--ch-text)] mt-6 mb-2">2b. Usage data</h3>
      <ul className="list-disc pl-6 space-y-2 text-[color:var(--ch-text-2)] mb-6 marker:text-[color:var(--ch-muted)]">
        <li>If you allow it, the pages you open and the features you use on the site and in the app, linked to your account by a code when you are signed in. This never includes your name, your email or the questions you ask.</li>
        <li>If you allow it, crash reports from the iPhone app: what the app was doing when it stopped, the app version, your iPhone model and iOS version, linked to your account by the same code when you are signed in. We use them only to find and fix faults.</li>
        <li>Device type and browser via cookies and similar technologies.</li>
      </ul>

      <h3 className="text-base font-semibold text-[color:var(--ch-text)] mt-6 mb-2">2c. Uploaded content</h3>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-6">
        If you upload game-data files or PDFs, those files and any extracted data are processed to
        provide the service. Files are stored in our provider's managed object storage.
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">3. Lawful Basis for Processing</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-4">
        We rely on the following lawful bases (final bases subject to legal review):
      </p>
      <ul className="list-disc pl-6 space-y-2 text-[color:var(--ch-text-2)] mb-6 marker:text-[color:var(--ch-muted)]">
        <li><strong>Contract</strong> — processing your account and providing the service you signed up for.</li>
        <li><strong>Legal obligation</strong> — retaining consent audit records and responding to regulatory requests.</li>
        <li><strong>Legitimate interests</strong> — security monitoring, fraud prevention, and platform improvement.</li>
        <li><strong>Consent</strong> — optional marketing emails, usage analytics and crash reports. You can withdraw consent at any time.</li>
      </ul>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">4. Marketing Communications</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-6">
        We send marketing emails only if you explicitly opted in during registration or later in your
        account settings. You can withdraw that consent at any time by unchecking the option in
        Account → Profile, or by replying to any email with "unsubscribe". Withdrawal does not affect
        service-essential emails (verification, security alerts, deletion confirmations).
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">5. Cookies and Tracking</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-4">
        We use strictly necessary cookies for authentication and session management. With your
        consent (asked by the cookie banner, or while setting up the app) we also count how the
        site and app are used, and the iPhone app sends us crash reports. Without your consent
        neither is collected. See our{" "}
        <a href="/cookies" className="font-medium text-[color:var(--ch-accent)] underline underline-offset-2 hover:opacity-80">Cookie Policy</a>{" "}
        for full details and how to manage preferences.
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">6. Data Retention</h2>
      <div className="overflow-x-auto mb-6">
        <table className="w-full text-sm text-[color:var(--ch-text-2)] border-collapse">
          <thead>
            <tr className="bg-[color:var(--ch-surface-2)]">
              <th className="text-left p-3 border border-[color:var(--ch-border)] font-semibold text-[color:var(--ch-text)]">Data category</th>
              <th className="text-left p-3 border border-[color:var(--ch-border)] font-semibold text-[color:var(--ch-text)]">Retention period</th>
              <th className="text-left p-3 border border-[color:var(--ch-border)] font-semibold text-[color:var(--ch-text)]">Basis for retention</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="p-3 border border-[color:var(--ch-border)]">Account profile &amp; email</td>
              <td className="p-3 border border-[color:var(--ch-border)]">Until deletion request is processed (30-day schedule)</td>
              <td className="p-3 border border-[color:var(--ch-border)]">Contract</td>
            </tr>
            <tr className="bg-[color:var(--ch-surface-2)]">
              <td className="p-3 border border-[color:var(--ch-border)]">Consent audit log</td>
              <td className="p-3 border border-[color:var(--ch-border)]">7 years (subject to legal review)</td>
              <td className="p-3 border border-[color:var(--ch-border)]">Legal obligation / legitimate interests</td>
            </tr>
            <tr>
              <td className="p-3 border border-[color:var(--ch-border)]">Uploaded game-data files</td>
              <td className="p-3 border border-[color:var(--ch-border)]">Until account deletion; or 90 days after last access if account is inactive</td>
              <td className="p-3 border border-[color:var(--ch-border)]">Contract</td>
            </tr>
            <tr className="bg-[color:var(--ch-surface-2)]">
              <td className="p-3 border border-[color:var(--ch-border)]">Security / abuse logs</td>
              <td className="p-3 border border-[color:var(--ch-border)]">90 days rolling (subject to legal review)</td>
              <td className="p-3 border border-[color:var(--ch-border)]">Legitimate interests</td>
            </tr>
            <tr>
              <td className="p-3 border border-[color:var(--ch-border)]">Usage counts and crash reports</td>
              <td className="p-3 border border-[color:var(--ch-border)]">Per cookie policy (typically 12 months)</td>
              <td className="p-3 border border-[color:var(--ch-border)]">Consent</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-[color:var(--ch-text-2)] text-sm mb-6">
        <em>All retention periods are working estimates pending legal review before launch.</em>
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">7. Account Deletion</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-4">
        You can request account deletion from Account → Your data rights. On request:
      </p>
      <ul className="list-disc pl-6 space-y-2 text-[color:var(--ch-text-2)] mb-6 marker:text-[color:var(--ch-muted)]">
        <li>Your account access is revoked immediately (you are signed out on all devices).</li>
        <li>A deletion record is created and your personal data (profile, email, uploaded files, usage counts, crash reports) is deleted by our operations team within 30 days. To request earlier deletion, email us.</li>
        <li>Consent audit records, security logs, and any data required by law are retained for the periods shown above and then deleted or anonymised by our team.</li>
        <li>Public basketball statistics are not personal data owned by your account and are not affected by a deletion request.</li>
      </ul>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">8. Data Export (Portability)</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-6">
        You can request a copy of the personal data we hold about you from Account → Your data rights.
        Requests are reviewed and fulfilled manually by our team. We aim to compile and deliver your data
        by email within 72 hours of receiving the request. If you do not hear from us within 72 hours,
        please contact us at{" "}
        <a href="mailto:admin@swishassistant.com" className="font-medium text-[color:var(--ch-accent)] underline underline-offset-2 hover:opacity-80">
          admin@swishassistant.com
        </a>.
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">9. Data Sharing and Transfers</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-4">
        We do not sell your data. We share data only with:
      </p>
      <ul className="list-disc pl-6 space-y-2 text-[color:var(--ch-text-2)] mb-6 marker:text-[color:var(--ch-muted)]">
        <li><strong>Our database and sign-in provider</strong> — authentication and database hosting (data stored in EU region).</li>
        <li><strong>Our AI provider</strong> — AI-generated summaries (data processed under that provider's API data policy).</li>
        <li><strong>Our analytics provider</strong> — the pages and features you use, and crash reports from the iPhone app (only if you allowed it).</li>
        <li>Regulatory authorities, if required by law.</li>
      </ul>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-4">
        The names of these providers, and where your data is held, are available on request at{" "}
        <a href="mailto:admin@swishassistant.com" className="font-medium text-[color:var(--ch-accent)] underline underline-offset-2 hover:opacity-80">
          admin@swishassistant.com
        </a>.
      </p>
      <p className="text-[color:var(--ch-text-2)] text-sm mb-6">
        <em>International transfer safeguards (UK adequacy decisions, SCCs) to be confirmed by legal review.</em>
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">10. Your Rights</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-4">Under UK GDPR you have the right to:</p>
      <ul className="list-disc pl-6 space-y-2 text-[color:var(--ch-text-2)] mb-4 marker:text-[color:var(--ch-muted)]">
        <li><strong>Access</strong> — request a copy of your data (use the export feature or email us).</li>
        <li><strong>Rectification</strong> — correct inaccurate data in your account settings.</li>
        <li><strong>Erasure</strong> — request deletion of your account and personal data.</li>
        <li><strong>Portability</strong> — receive your data in a machine-readable format.</li>
        <li><strong>Restriction</strong> — ask us to pause processing while a dispute is resolved.</li>
        <li><strong>Object</strong> — object to processing based on legitimate interests.</li>
        <li><strong>Withdraw consent</strong> — withdraw marketing, analytics or crash report consent at any time.</li>
        <li><strong>Complain</strong> — lodge a complaint with the Information Commissioner's Office (ICO) at{" "}
          <a href="https://ico.org.uk" className="font-medium text-[color:var(--ch-accent)] underline underline-offset-2 hover:opacity-80" rel="noopener noreferrer">ico.org.uk</a>.
        </li>
      </ul>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-6">
        To exercise any right, contact:{" "}
        <a href="mailto:admin@swishassistant.com" className="font-medium text-[color:var(--ch-accent)] underline underline-offset-2 hover:opacity-80">
          admin@swishassistant.com
        </a>. We will respond within one calendar month.
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">11. Security</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-6">
        Passwords are stored as bcrypt hashes. Data in transit is encrypted via TLS. Access to
        production data requires service-role authentication. No system can be 100% secure; you use
        the service at your own risk and should use a unique, strong password.
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">12. Changes to This Policy</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed mb-6">
        We will notify registered members of material changes by email at least 14 days before they
        take effect. The "last updated" date at the top of this page reflects the most recent revision.
      </p>

      <h2 className="ch-display uppercase font-bold tracking-tight leading-none text-[1.4rem] md:text-[1.55rem] text-[color:var(--ch-text)] mt-10 mb-3">13. Contact</h2>
      <p className="text-[color:var(--ch-text-2)] leading-relaxed">
        📧{" "}
        <a href="mailto:admin@swishassistant.com" className="font-medium text-[color:var(--ch-accent)] underline underline-offset-2 hover:opacity-80">
          admin@swishassistant.com
        </a>
      </p>
    </LegalPageShell>
  );
}
