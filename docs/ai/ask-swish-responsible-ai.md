# Ask Swish: responsible use of AI and data retention

**Status:** working draft, 15 December 2026. Written to line up with ISO/IEC 42001 (AI management systems), the NCSC's logging guidance and the ICO's storage-limitation principle. It is not a certification. Legal review is still needed before launch, as it is for the rest of the privacy policy.

**Owner:** Automated Athlete Ltd (Swish Assistant). **Review:** every 6 months, and whenever Ask gains a new data source, tool, model or audience.

---

## 1. What Ask Swish is (42001: context, scope)

Ask Swish is a question-and-answer assistant in the Swish Assistant website and app. A signed-in user asks about British basketball (standings, fixtures, player and team statistics, records, history). An AI model answers by calling a fixed set of read-only tools that look up Swish Assistant's own statistics. It writes a short answer, usually with tables.

**In scope:** the Ask Swish feature on the website and in the iOS app, its server, its usage records, and the AI provider it uses.

**Out of scope:** the separate coach tools (scouting reports and the review agent), the article writer tools and the Feed. Those are covered elsewhere.

**Who it's for:** fans, players, coaches and parents. Some players in the statistics are under 18 (college and academy leagues).

## 2. Policy (42001 clause 5.2; Annex A.2)

1. **Public data only.** Ask answers only from statistics already public on the site. It cannot reach private data: accounts, emails, scouting notes, coach reports, unpublished competitions.
2. **No personal data retained from conversations.** The content of a question or answer is never stored on our servers linked to a person. The only personal data Ask keeps server-side is a usage record (account ID, time, model, token counts) for quotas and security, for a fixed period (section 5).
3. **Grounded answers.** Every number, name and result in an answer must come from a tool result in that conversation. The model is told never to estimate or fill gaps from memory, and to say plainly when it has no data.
4. **Honest about being AI.** Every Ask screen says answers are AI-generated and may include inaccuracies. Answers point to the site page with the same numbers so people can check.
5. **Not used to decide things about people.** Ask does not score, rank or profile users. It does not make or support decisions about selection, recruitment, eligibility or anyone's rights. Its rankings are basketball statistics with stated qualifiers.
6. **No training on users.** We don't train or fine-tune any model on users' questions. The AI provider is used under commercial terms that don't allow training on our inputs (to be checked at each review: action 7.1).
7. **Human oversight.** A person owns the feature, reviews answer accuracy and can switch Ask off (section 6).

## 3. How it works and where data goes (Annex A.6, A.7, A.10)

| Step | What happens | Data involved |
|---|---|---|
| 1. Ask | The app sends the question and the last few turns of the conversation to our server, with the user's sign-in token | Question text, recent turns, page context (which competition, team, game or player is on screen) |
| 2. Check | The server checks the sign-in and the daily allowance, and writes a usage record | Account ID, time, tier, model |
| 3. Answer | The server sends the question, recent turns and a fixed instruction to the AI provider. The model calls read-only tools on public competitions only (`visibleCompetitions()` in `server/askSwish/data.ts`) | Question text and public statistics. **No account ID, name or email is sent to the AI provider** |
| 4. Return | The answer streams back to the user; token counts are added to the usage record | Token counts |
| 5. History | The conversation is saved on the user's own device so they can reopen it | On the device only; we cannot see it |

**Data in answers:** answers are built only from public basketball statistics: box scores, play-by-play, standings, schedules and records for public competitions. Players' names and statistics are already published on the site and by the leagues. Ask adds nothing that isn't already public.

**What a user types:** someone could type personal information into a question. It goes to the AI provider to be answered and isn't kept on our servers (section 5). The provider handles it under its own retention terms (action 7.1).

## 4. Risks and impact assessment (42001 clause 6.1.2 and 6.1.4; Annex A.5)

| Risk | Who could be affected | Likelihood / impact | Controls |
|---|---|---|---|
| Wrong answer (a number, ranking or result) | Fans, players, coaches | Medium / Low–medium | Grounding rule (policy 3); answers cite the competition and season; "check it" link to the page; AI notice on every screen; accuracy review (section 6) |
| Unfair picture of a player (small samples, missing games, mis-merged records) | Players, especially young players | Medium / Medium | Qualifiers on rankings (minimum games and attempts), sample-size warnings in answers, the duplicate-player audits and merges, a correction route (section 6) |
| Answers about under-18 players | Young players and parents | Medium / Medium | Only what is already public on the site; no commentary on character or personal life (the instruction keeps answers to basketball statistics); takedown route same as the site |
| Personal data typed into a question | The person typing, or someone they name | Low / Medium | Not stored by us; minimal retention by the provider (action 7.1); privacy policy explains it |
| Off-topic, harmful or manipulative requests | Anyone | Low / Low | Ask declines anything that isn't basketball on the site in one sentence, and won't reveal its instructions; read-only tools cannot change data |
| Over-reliance (treating Ask as official) | Coaches, media | Medium / Low | AI notice; links to source pages; not used for decisions (policy 5) |
| Cost or abuse (scripted use) | The business | Low / Medium | Sign-in required, daily and hourly limits, usage record kept for security (section 5) |
| Provider outage or change | Users | Low / Low | Clear error message; nothing else depends on Ask |

## 5. Retention schedule (ICO storage limitation; NCSC logging)

**How the periods were set:**
- The ICO has no fixed periods: keep personal data no longer than the purpose needs, write the periods down, and delete or anonymise afterwards.
- The NCSC recommends keeping security-relevant logs for **at least 6 months**, because attacks often go unnoticed for months (average detection time cited at about 101 days). It suggests 13 months only for critical systems.
- Ask is not a critical system, so security-relevant records are kept for 6 months and then deleted. Nothing else is kept longer than its purpose needs.

| Data | Where | Purpose | Kept for | Then |
|---|---|---|---|---|
| Usage record: account ID, time, tier, model, token counts, status (`ask_swish_questions`) | Our database | Quotas (up to a month) and security and abuse investigation (NCSC) | **6 months** | Deleted automatically. Included in account export and deleted with the account |
| Question and answer text | Our servers | None: never stored linked to a person | **Not kept** | — |
| Accuracy-review log (`ask_swish_answers`, not yet live) | Our database | Checking answers against the data | **30 days**, with **no account ID** stored | Deleted automatically |
| Conversation history | The user's own device | Reopening past conversations | **90 days**, or until the user clears it or signs out | Deleted on the device |
| Question sent to the AI provider | AI provider | Producing the answer | Per the provider's commercial terms (action 7.1) | Provider deletes |
| Security and access logs from hosting | Hosting and database providers | Security | Per provider; at least 6 months where we control it | — |

## 6. Operation, monitoring and people (42001 clauses 8–10; Annex A.3, A.6.2, A.9)

- **Owner:** the director responsible for Swish Assistant owns Ask Swish: model choice, instructions, tools, limits, this document.
- **Accuracy review:** a sample of answers is checked against the underlying data. Ranking answers are recomputed against the site's Leaders tab. Fixes go into the tools or instructions, not into individual answers.
- **Corrections and complaints:** a player, parent, club or user can report a wrong or unfair answer through the site's contact route. Data errors are fixed at the source, so Ask and the site agree.
- **Switching off:** Ask can be switched off for everyone without affecting the rest of the site.
- **Changes:** a new tool, data source, model or audience gets a fresh look at section 4 before it goes live.
- **Incidents:** a data leak, harmful output or provider incident is handled under the site's incident process, using the 6-month usage records to investigate.

## 7. Actions to finish

| # | Action | Status |
|---|---|---|
| 7.1 | Confirm and record the AI provider's current retention period and its no-training terms for API use; name the provider type in the privacy policy | To do |
| 7.2 | Scheduled job: delete `ask_swish_questions` rows older than 6 months | To do (server) |
| 7.3 | Include `ask_swish_questions` in account export and deletion | To do (server) |
| 7.4 | Accuracy-review log: store no account ID; delete after 30 days | To do (on `fix/ask-leaders-qualifier` before it merges) |
| 7.5 | App: history auto-deletes after 90 days, is tied to the signed-in account, has a "Clear history" button | Done (app, 15 Dec 2026): `AskSwishProvider.tsx`, `AskHistory.tsx` |
| 7.6 | Privacy policy: add an Ask Swish section with this retention schedule | To do (legal review) |
| 7.7 | Server instructions: stop sending app users to the Coaches Hub; Swish+ wording | To do (server) |

## Sources

- ISO/IEC 42001:2023, *Information technology — Artificial intelligence — Management system*
- NCSC, [10 Steps to Cyber Security: Logging and monitoring](https://www.ncsc.gov.uk/collection/10-steps/logging-and-monitoring)
- NCSC, [Introduction to logging for security purposes](https://www.ncsc.gov.uk/guidance/introduction-logging-security-purposes)
- NCSC, [What exactly should we be logging?](https://www.ncsc.gov.uk/blog-post/what-exactly-should-we-be-logging)
- ICO, [Principle (e): Storage limitation](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/data-protection-principles/a-guide-to-the-data-protection-principles/storage-limitation/)
