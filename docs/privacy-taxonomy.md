# Personal data review catalog

The proposed ChatGPT export importer offers personal data removal on every export. Use these 100 categories to plan review before the importer extracts instructions, preferences, projects, decisions, tasks, workflows, and knowledge for reuse. The categories define what to look for. A separate detector inventory should record which formats and categories local rules cover, with their limits and test evidence.

## Review an export

1. Validate the source locally and keep the original archive separate and read-only. Show counts of inspected and excluded items, with local source references for unsupported files, opaque attachments, and parser failures. Exclude content the importer cannot parse or inspect from every export with removal enabled.
2. Let the user choose categories or skip removal for this export. When removal is off, export only the content explicitly supported by the export format. Show each proposed change to supported extracted content beside its original context in a local preview. Allow the user to keep, edit, label, or remove that content, including items the detector missed. Flag uncertain cases and data about other people for review.
3. Review combinations across the selected output. A detail can identify someone through a search, a second record, or knowledge of their community. A quote can expose its author and people it mentions. Use more than one category when one span discloses multiple facts. Show one proposed change for overlapping spans so the user can see its full effect. [European Commission explanation of personal data](https://commission.europa.eu/law/law-topic/data-protection/data-protection-explained_en)
4. Extract from the reviewed text and check the final output again. Include generated summaries, titles, filenames, metadata, and source links in the check. Keep traceable local references where a portable reference would expose private content. Show accepted changes, items kept, uninspected content, and unresolved findings before the user exports. Personal data can remain after review.

### Choose a change

- **Remove** the value or passage from the outgoing artifact. Leave the original archive intact. Use a neutral marker if the omission would otherwise confuse the reader.
- **Generalize** a value when the broader detail still serves the task. An age band or region can still identify someone when combined with other details.
- **Pseudonymize** an identifier with a stand-in, such as `Person A`, when the reader needs to follow the same person through the output. Repeated stand-ins can link records. A local map that connects labels to original values can reveal identities. Prefer no saved map. If the user needs one, treat it as private data and exclude it from exports, logs, and evaluator inputs. Scope stand-ins to one export by default.
- **Anonymization** requires that people can no longer be identified from the released data in context, including through linkage. Removal and pseudonymization are editing options. Any anonymity claim requires a separate assessment. [European Commission explanation of anonymization](https://commission.europa.eu/law/law-topic/data-protection/data-protection-explained_en)

## Categories

The examples use invented people, places, records, or reserved example values. The handling column suggests a change for user review. Include personal credentials when they expose a person's account or data. Business secrets with no link to an identifiable person belong in a separate confidentiality review.

### Civil identity and attributes

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-001` | Legal name | A person's name on official records. | `Fable Person Q` | Even a common name can identify someone beside an employer. | Replace with a person label. |
| `PD-002` | Chosen name or alias | A nickname, chosen name, or pen name connected to a person. | `Moth Cartographer` | An online login name also fits `PD-022`. | Replace with a person label. |
| `PD-003` | Handwritten signature | A mark someone uses to sign a document. | `[DEMO SIGNATURE IMAGE]` | A visible signature can disclose identity and support impersonation. | Remove the mark and its embedded image. |
| `PD-004` | Civil identity number | A government identifier for a person in a general identity registry. | `DEMO-CIVIL-ID` | Retirement or benefits records can join on the same number. | Remove the value and any encoded copy. |
| `PD-005` | Travel document number | An identifier on a passport or other border-crossing document. | `DEMO-PASSPORT-ID` | A scan can also expose photos and other identity fields. | Remove the value or omit the scan. |
| `PD-006` | Driver license number | An identifier on an individual's driving credential. | `DEMO-DRIVER-ID` | The issuing authority can add matching context. | Remove the value. |
| `PD-007` | Immigration document number | A number on a visa, residence permit, or equivalent document. | `DEMO-RESIDENCE-PERMIT` | A document number can reveal status under `PD-081`. | Remove the value and linked document image. |
| `PD-008` | Taxpayer number | An identifier used to administer a person's taxes. | `DEMO-TAXPAYER-ID` | Some jurisdictions reuse a civil identity number. | Remove the value across all copies. |
| `PD-009` | Date of birth | A person's calendar birth date. | `Year 42, Month Lantern, Day 8` | Partial dates can still narrow a search. | Keep only an age band if needed. |
| `PD-010` | Age | A stated or inferred age or age band. | `Age 83 in the fixture` | Unusual ages and information about minors need context review. | Broaden the band or omit it. |
| `PD-011` | Birthplace | A person's place of birth. | `Born in Lantern Borough` | A small place can identify someone alongside a birth date. | Keep a broader region if needed. |
| `PD-012` | Citizenship | A person's nationality or citizenship status. | `Citizen of the Paper Isles` | Citizenship differs from residence and from ethnic identity. | Generalize or remove the status. |

### Contact and whereabouts

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-013` | Email address | A mailbox address associated with an individual. | `person-q@example.invalid` | A shared inbox can identify one person in context. | Replace or remove the mailbox address. |
| `PD-014` | Phone number | A voice, text, or fax number assigned to or used by a person. | `DEMO-PHONE-INVALID` | A callback extension can identify a person within an office. | Remove the number and extension. |
| `PD-015` | Postal address | A street or mailing address tied to a person. | `Unit Q, Sample Lane, Lantern Borough` | A home, work, or mailing address can identify occupants. | Remove the street and unit or generalize the area. |
| `PD-016` | Precise physical position | Coordinates or a map pin that places an individual at a point. | `Lat DEMO, Lon DEMO` | Image metadata and map links can carry the same position. | Remove the point, including metadata copies. |
| `PD-017` | Approximate area | A city, district, or estimated area tied to an individual. | `Likely in the Lantern district` | A small area can identify someone in a narrow group. | Keep a broader region if needed. |
| `PD-018` | Location history | A sequence of places where an individual has been. | `Sample Stop A, then Sample Stop B` | A route can reveal home and work even without names. | Remove or summarize the trace. |
| `PD-019` | Future itinerary | A booking or plan that predicts where a person will be. | `Person Q booked the Demo Ferry for Day 8` | A date and uncommon trip can identify a passenger. | Remove exact times, stops, and booking locators. |
| `PD-020` | Recurring movement routine | A repeated commute or visit pattern. | `Person Q visits Sample Stop A every Lantern Day` | A routine can be inferred from several history records. | Remove the repeated place and time. |
| `PD-021` | Current presence | A check-in or observation of a person's current whereabouts. | `Person Q is at Sample Stop A now` | Presence can be sensitive even at a public venue. | Remove the place and time together. |

### Accounts and access

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-022` | Account handle | A username or messaging handle that points to a person's account. | `@demo-moth-q on example.invalid` | Handle reuse can join separate identities. | Replace with a scoped account label. |
| `PD-023` | Service-assigned account ID | A service-generated key that identifies a person's account. | `DEMO-ACCOUNT-Q` | An opaque key can still join records. | Replace with a scoped account label if needed. |
| `PD-024` | Personal profile link | A link that leads to an individual's profile or personal site. | `https://example.invalid/profiles/demo-q` | A link can expose the profile even if the display text is neutral. | Remove the target and replace its visible label. |
| `PD-025` | Login secret | A password, passphrase, or login PIN used by a person. | `[DEMO PASSWORD OMITTED]` | The secret can expose a personal account when paired with a username. | Remove it without a reversible label. |
| `PD-026` | Second-factor or recovery code | Material that completes or bypasses a second login factor. | `[DEMO SECOND FACTOR OMITTED]` | A seed, backup code, or temporary code can expose the account. | Remove the material and any image encoding. |
| `PD-027` | Authenticated session token | A value that continues an already authenticated session. | `[DEMO SESSION TOKEN OMITTED]` | A browser cookie can serve this purpose. Tracking cookies fit `PD-033`. | Remove the token and copied headers. |
| `PD-028` | Recovery question answer | A personal fact supplied to recover account access. | `My demo recovery answer is Lantern Pet` | The answer may also identify a member of the person's household. | Remove the answer and any hint that reveals it. |
| `PD-029` | Personal integration credential | An application key or delegated token tied to a person's data or account. | `[DEMO PERSONAL API KEY OMITTED]` | A shared corporate key can require removal for confidentiality on its own grounds. | Remove the full credential from all output fields. |

### Devices, networks, and record links

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-030` | Hardware serial or equipment number | A manufacturer or carrier number for a person's device. | `DEMO-DEVICE-SERIAL-Q` | Asset ownership can link a number to its user. | Replace with a device label if needed. |
| `PD-031` | Network interface address | A Media Access Control address for an interface associated with a person. | `DEMO-MAC-INVALID` | A changing address can still link activity within a time window. | Remove the value. |
| `PD-032` | Internet Protocol address | An Internet Protocol address tied to a device or user session. | `192.0.2.42` | A shared address can identify a household or narrow a search. | Remove or generalize only if needed. |
| `PD-033` | Tracking cookie ID | A browser identifier used to recognize activity across visits. | `tracking_id=DEMO-BROWSER-Q` | Repeated IDs link actions without a login. | Remove the value and copied metadata. |
| `PD-034` | Mobile advertising ID | An operating system identifier used for advertising attribution. | `DEMO-AD-ID-Q` | It can link a device across apps. | Remove the value. |
| `PD-035` | Device or browser fingerprint | A set of technical traits or a digest that distinguishes a client. | `DEMO-FONT-SET plus DEMO-SCREEN-PROFILE` | Individual traits can be ordinary while the combination is rare. | Remove the digest and simplify the component traits. |
| `PD-036` | Personal file path | A path that shows a person's local account, files, or folders. | `/Users/DEMO_PERSON_Q/Documents/sample.txt` | The path can reveal an account name and private project names. | Replace the personal segments. |
| `PD-037` | Personal network name | A wireless or private network label tied to a household or person. | `DEMO-LANTERN-HOUSE-WIFI` | A known network name can point to a location. | Replace with a generic network label. |
| `PD-038` | Private conversation locator | A key or link that resolves to a person's conversation or message. | `https://example.invalid/threads/demo-q` | Access controls can limit opening the record while the locator still links copies. | Use an export-local source reference. |
| `PD-039` | Private file locator | A key or link that resolves to an individual's private attachment. | `https://example.invalid/files/demo-q` | A sharing link can carry the permission needed to open the file. | Remove the target and use an export-local reference. |
| `PD-040` | Media capture timestamp | A precise device timestamp on media tied to a person. | `Captured on Fixture Day 8 at 09:17` | A timestamp can tie the same event across files. | Strip it from metadata and generalize it in text. |

### Physical and biometric data

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-041` | Face image | A picture or video frame in which a person can be recognized by their face. | `[DEMO PORTRAIT PLACEHOLDER]` | Background details can identify other people or places. | Omit the media or obscure identifying regions in a verified derivative. |
| `PD-042` | Voice recording | Recorded speech or sound that can reveal a person's voice. | `[DEMO VOICE CLIP PLACEHOLDER]` | A transcript can still disclose the speaker or what they said. | Omit the audio and review any transcript. |
| `PD-043` | Biometric face or voice template | A derived representation used to compare faces or voices. | `[DEMO FACE MATCH VECTOR]` | A reusable vector can support matching after the source media is removed. | Remove the derived template and any copies. |
| `PD-044` | Fingerprint or palm print | Ridge patterns captured as an image or a matching template. | `[DEMO RIDGE PATTERN]` | An image and a derived template can expose the same person. | Omit the image and template. |
| `PD-045` | Iris or retina scan | Eye patterns captured for recognition. | `[DEMO IRIS SCAN]` | A derived feature representation can still support matching. | Omit the scan and derived data. |
| `PD-046` | Gait signature | A recording or features that distinguish how a person walks. | `[DEMO GAIT TRACE]` | Video can remain identifying with the face hidden. | Omit the motion trace or source clip. |
| `PD-047` | Genetic profile | Genetic variants, sequence data, or test markers tied to a person. | `[DEMO GENETIC VARIANT SET]` | Genetic data can also reveal information about relatives. | Omit the profile and review genetic inferences. |
| `PD-048` | Distinctive body mark | A recognizable tattoo, scar, birthmark, or other feature. | `A paper-lantern tattoo on the outer wrist` | A distinctive design can identify someone in text or photos. | Generalize the description or obscure the feature. |

### Health and care

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-049` | Diagnosis | A known or suspected physical or mental health condition. | `Person Q has a fictional Lantern syndrome diagnosis` | Rare conditions can identify someone in a local group. | Remove or generalize the condition. |
| `PD-050` | Symptom | A reported sign or experience that describes health. | `Person Q reports recurring dizziness` | Symptoms can reveal health before any diagnosis. | Remove specifics or retain a general health constraint. |
| `PD-051` | Medication or prescription | The medicine, dose, or regimen associated with a person. | `Person Q takes DEMO-MED each morning` | A drug can indirectly reveal a condition. | Remove the drug, dose, and schedule. |
| `PD-052` | Procedure or treatment history | Past or planned visits, therapies, or other care events. | `Person Q attends weekly physical therapy` | A provider and date can identify a patient. | Generalize the care event and remove provider details. |
| `PD-053` | Health test or measurement | A result from a lab, screening, or personal health monitor. | `Person Q's demo lab result was above range` | Measurements can disclose a condition even without the report. | Remove the result or retain a broader constraint. |
| `PD-054` | Disability or accommodation | A disability, functional limitation, or support need. | `Person Q needs captions at meetings` | A support request can reveal private health information. | Keep the required adjustment if the user approves. |
| `PD-055` | Pregnancy or fertility information | Pregnancy status, reproductive outcomes, or fertility care. | `Person Q scheduled a fertility consultation` | Appointment context can reveal a fact the user never stated directly. | Remove the reproductive detail and precise timing. |
| `PD-056` | Sexual health information | Sexual health screening, symptoms, diagnoses, or care. | `Person Q booked a sexual health screening` | Tag a diagnosis under `PD-049` too when the same text discloses it. | Remove the specific health disclosure. |
| `PD-057` | Substance use history | A person's use of or recovery from alcohol or other drugs. | `Person Q attends an alcohol recovery group` | Recovery and treatment context can expose a person in a small group. | Remove details or omit the passage. |
| `PD-058` | Patient record number | A care provider's key for a patient's clinical records. | `DEMO-PATIENT-Q` | The number can link multiple visits or copies. | Remove the value or use a scoped patient label. |
| `PD-059` | Health plan membership number | An insurer's identifier for a member or dependent. | `DEMO-HEALTH-PLAN-Q` | A family plan number can link several people. | Remove the number and any dependent suffix. |
| `PD-060` | Family medical history | A health condition or pattern attributed to a person's relatives. | `Two of Person Q's relatives have a demo inherited condition` | The same detail can expose relatives and indicate risk for the person. | Generalize the risk or omit the relationship and condition. |

### Identity, beliefs, and private life

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-061` | Racial or ethnic identity | A stated or attributed racial identity, ethnic identity, or ancestry. | `Person Q identifies with a fictional Paper Isles ethnic group` | An inference from a name or origin can be wrong. | Remove the attribution if selected for review. |
| `PD-062` | Religious or philosophical belief | A person's convictions, faith, or participation that reveals beliefs. | `Person Q follows the fictional Lantern Path faith` | A small congregation can identify someone by itself. | Remove the belief or retain a general scheduling constraint. |
| `PD-063` | Political view or affiliation | A person's political opinion, party membership, or activism. | `Person Q supports the fictional Paper Party` | A public donation or organizer role can link records. | Remove the view and affiliation details. |
| `PD-064` | Union membership | A person's labor union membership or representative role. | `Person Q is a steward for Demo Local Q` | A role and small workplace can identify a member. | Remove the role or union details. |
| `PD-065` | Gender identity | A person's stated or attributed gender identity or transition history. | `Person Q describes their gender as nonbinary` | A pronoun or name alone can be ambiguous. | Review in context and remove the disclosure if selected. |
| `PD-066` | Sexual orientation | A person's stated or attributed sexual orientation. | `Person Q says they are bisexual` | A third party's claim can expose or misrepresent someone. | Remove the disclosure and review any linked quote. |
| `PD-067` | Intimate activity | Information about a person's sexual activity or intimate experiences. | `Person Q discussed an intimate encounter with Person R` | The details can expose both participants. | Omit the intimate passage. |

### Finances and benefits

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-068` | Bank account identifier | An identifier used to recognize a person's deposit or transfer account. | `DEMO-BANK-ACCOUNT-Q` | Bank routing details add context when paired with the account. | Remove the account and its attached routing details. |
| `PD-069` | Payment card number | A number assigned to a person's debit, credit, or prepaid card. | `DEMO-CARD-NUMBER-INVALID` | Card fragments can still link receipts or authorizations. | Remove the number and associated card secrets. |
| `PD-070` | Transaction history | A record of where, when, or how much a person paid or received. | `Person Q paid Demo Shop 12 sample credits on Day 8` | Purchases can reveal interests, routines, and relationships. | Remove the trace or summarize across transactions. |
| `PD-071` | Income or compensation | A person's salary, wages, or other earnings. | `Person Q earns 40 sample credits per hour` | A pay band can identify someone on a small team. | Use a broader band or omit the amount. |
| `PD-072` | Debt or account balance | A person's outstanding obligations or available balance. | `Person Q owes 300 sample credits on a demo loan` | A lender and amount can link a record. | Generalize the amount and remove the lender. |
| `PD-073` | Credit assessment | A person's credit rating, report result, or lending risk assessment. | `Person Q received DEMO-CREDIT-TIER-B` | A rating may remain sensitive without listed debts. | Remove the rating or retain a general constraint. |
| `PD-074` | Tax filing details | A person's filing status, deductions, or return figures. | `Person Q claimed a demo dependent deduction` | A return can expose household details as well as finances. | Remove the filing details and review dependent fields. |
| `PD-075` | Property or casualty claim | An individual's claim for property loss, damage, or liability. | `Person Q filed a demo claim for damaged equipment` | Claim narratives can reveal locations and third parties. | Generalize the incident and remove the claim reference. |
| `PD-076` | Financial assets or holdings | A person's assets, ownership stakes, or investment positions. | `Person Q holds 9 demo fund units` | An unusual ownership stake can identify an investor. | Generalize the holding or omit it. |
| `PD-077` | Benefits or assistance | An individual's eligibility for or receipt of public or private aid. | `Person Q receives demo housing assistance` | The benefit can reveal income, disability, or household status. | Remove the program and eligibility details. |

### Legal and immigration information

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-078` | Allegation or investigation | A claim of wrongdoing or investigation involving an individual. | `Person Q was questioned in a fictional theft inquiry` | A claim can expose someone even when its truth is unknown. | Omit the allegation and identifying context. |
| `PD-079` | Legal matter reference | A docket, case, or complaint key tied to an individual. | `DEMO-CASE-REFERENCE-Q` | A lookup can reveal parties or filings. | Replace with an export-local case label. |
| `PD-080` | Conviction or legal sanction | A formal finding or penalty attributed to a person. | `Person Q received a fictional court fine` | A court and exact date can identify the person. | Generalize or omit the outcome and case context. |
| `PD-081` | Immigration status | A person's immigration classification or application outcome. | `Person Q's fictional residency application is pending` | The status can be disclosed even without a document number. | Remove the status and precise timing. |
| `PD-082` | Victim or witness role | A person's involvement as a witness, victim, or confidential source. | `Person Q witnessed the Demo Hall incident` | An event description can identify someone even when names are absent. | Omit the role or generalize the event. |
| `PD-083` | Private settlement terms | The terms of an agreement that resolves a person's dispute. | `Person Q accepted 20 sample credits in a demo settlement` | Specific terms can reveal the parties or dispute. | Remove the terms and identifying circumstances. |

### Work, credentials, and education

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-084` | Employer affiliation | A person's employment or contractor relationship with an organization. | `Person Q works at Demo Umbrella Works` | Organization size can make an affiliation identifying. | Replace with a broad sector or employer label. |
| `PD-085` | Job title or function | A person's duties, title, or place in a reporting structure. | `Person Q is the sole umbrella archivist` | A unique title may identify someone without their name. | Use a broader function. |
| `PD-086` | Worker identifier | An employer-assigned employee or contractor record number. | `DEMO-WORKER-Q` | It can join schedules, payroll, and internal messages. | Replace with a scoped worker label. |
| `PD-087` | Student enrollment | A person's school, program, class, or cohort participation. | `Person Q is in Demo Academy's one-person cloudcraft cohort` | A school, year, and small cohort can single out a student. | Remove the institution and broaden the program. |
| `PD-088` | Academic assessment | A student's grade, score, or evaluation. | `Person Q received DEMO-GRADE-B` | A course and term can tie the result to a specific student. | Remove the score and narrow course details. |
| `PD-089` | Workplace assessment | A person's performance review, discipline, or promotion assessment. | `Person Q received a fictional improvement plan` | Reviewer comments can also identify colleagues. | Generalize or omit the assessment and its author. |
| `PD-090` | Professional license | A qualification or registry entry that permits a person to practice. | `DEMO-LICENSE-Q for fictional cloudcraft` | A public registry can expose the holder by specialty and region. | Remove the registry reference or broaden the specialty. |

### Relationships, behavior, and combinations

| ID | Kind | What it captures | Synthetic example | Context | Proposed handling |
| --- | --- | --- | --- | --- | --- |
| `PD-091` | Family or household relationship | A connection such as parent, spouse, relative, or co-resident. | `Person Q is Person R's only sibling` | The relationship can identify either person. | Remove the relationship or label both people in context. |
| `PD-092` | Caregiving dependency | A relationship in which one person provides or relies on care. | `Person Q relies on Person R for daily care` | The tie can disclose a private support need even when the cause is absent. | Generalize the arrangement and review both identities. |
| `PD-093` | Private correspondence | A personal message, quote, or record of a private exchange. | `Person Q to Person R in a demo direct message: I need some time alone` | Exact wording and the speaker or recipient can reveal the exchange. | Remove the quote and recipient or summarize the point. |
| `PD-094` | Browsing or search history | Web pages visited or search terms used by a person. | `Person Q searched example.invalid for demo housing help` | Queries can reveal intentions and private interests. | Remove or generalize the sequence and terms. |
| `PD-095` | Product activity pattern | A person's timing, frequency, or sequence of actions in an app or service. | `Person Q opens Demo Notes before dawn every Fixture Day` | A distinctive pattern can link a user across logs. | Aggregate or remove the timestamps and sequence. |
| `PD-096` | Writing signature | Distinctive writing features that can help match an author across texts. | `Person Q closes every memo with 'fold the moon twice'` | A searchable phrase can identify the author without a username. | Paraphrase the phrase while preserving the intended meaning. |
| `PD-097` | Preference profile | Stated or inferred interests, likes, or choices tied to a person. | `Person Q wants paper-lantern diagrams in every planning note` | A usual preference can be useful yet recognizable in combination. | Retain the working preference if approved or generalize it. |
| `PD-098` | Distinctive life event | A personal milestone or incident that can identify a participant. | `Person Q won the sole Demo Lantern Contest in Fixture Year 42` | A searchable story can identify someone after names are removed. | Generalize the event and remove unique details. |
| `PD-099` | Social connection | A friendship, acquaintance, or other personal link outside a household. | `Person Q introduced Person R to the Demo Kite Club` | Repeated links can map a group and reveal unnamed people. | Omit unnecessary links or replace the people with scoped labels. |
| `PD-100` | Identifying attribute combination | Multiple details that together single out a person. | `The 83-year-old umbrella archivist in Lantern Borough` | Record each relevant category and flag the combined exposure separately. | Remove or broaden enough details to break the link, then review again. |

## Evaluate the review

1. Label synthetic fixtures with the expected spans, category IDs, and acceptable changes. Include third-party quotes, overlapping spans, cases that only identify someone in combination, and safe text that should stay. Send unsupported categories or uncertain matches to manual review. Use an `other` option for material outside the catalog.
2. Measure detection recall as the share of labeled findings the detector catches and precision as the share of proposed findings the labels confirm. Measure removal coverage as the share of labeled findings selected for editing that the final output handles as expected. Count residual exposures in the finished output and track useful details lost. Report manual review and uninspected content separately. Show counts with each rate and leave a rate blank when its denominator is zero. Count a span once for edit totals even if it has several categories.
3. Use Jev to propose category labels and score residual exposure and preservation of meaning against defined criteria. Compare these judgments with human labels and examine errors at different confidence levels. Jev confidence describes how concentrated its answer probabilities are. Use observed correctness on labeled examples to assess reliability. Start with synthetic content and require authorization for any permitted external excerpt. This proposal contains no measured scores. [Jev evaluation and access notes](jev-readiness.md)
