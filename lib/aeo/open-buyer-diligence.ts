/**
 * Buyer-vocabulary diligence copy for Open `/architecture` (R1 fix, org vote 2026-12-05).
 * §6b: regulatory names appear as diligence questions, never as compliance warranties.
 */

export const OPEN_BUYER_DILIGENCE = {
  heading: 'Private AI for client portfolio data: ZDR vs single-tenant VPC vs edge context compilation',
  intro:
    'Wealth managers evaluating AI on client holdings usually compare three deployment patterns. The difference that matters to a risk committee is where raw client ledgers sit while the model is answering — and who could be compelled, breached, or subpoenaed for them.',
  columns: ['Standard ZDR API', 'Single-tenant VPC SaaS', 'Edge context compilation (Open Portfolio)'],
  rows: [
    {
      criterion: 'Where raw client ledgers live',
      values: [
        'Your systems, then sent per request to the model provider',
        'A vendor-operated copy inside a dedicated cloud tenancy',
        'Your systems and approved storage; parsed on the client edge',
      ],
    },
    {
      criterion: 'What reaches the model',
      values: [
        'Whatever your prompt contains — often full rows',
        'Whatever the vendor pipeline retrieves from its copy',
        'A minimized, approved aggregate summary per request',
      ],
    },
    {
      criterion: 'Provider retention',
      values: [
        'Zero data retention by contract; content still transits',
        'Retained by design in the vendor tenancy',
        'Stateless hop; no vendor ledger store on the designed path',
      ],
    },
    {
      criterion: 'Custody / third-party risk',
      values: [
        'Low at rest, but every prompt is a disclosure',
        'Highest: a second warehouse of client data to audit',
        'Bounded to the summary your policy approves',
      ],
    },
    {
      criterion: 'Fits when',
      values: [
        'Prompts carry no client identifiers',
        'You accept vendor custody for managed retrieval',
        'You must keep IdP and ledger storage in your perimeter',
      ],
    },
    {
      criterion: 'Fails when',
      values: [
        'Advisers paste holdings or names into prompts',
        'Your DPO rejects new processors of client ledgers',
        'You want the vendor to host and operate your data lake',
      ],
    },
  ],
  footnote:
    'Patterns, not vendor rankings. Your contract, DPA, and configuration decide the real data flows — verify them in diligence.',
  regulatoryHeading: 'Questions your risk, DPO, and compliance teams will ask',
  regulatoryIntro:
    'Open Portfolio does not certify compliance with any regime. These are the questions buyers bring to an architecture review, and the part of the design each one tests.',
  regulatory: [
    {
      regime: 'FCA Consumer Duty (UK)',
      question: 'Can you evidence good outcomes and explain how AI-assisted reviews of client holdings were produced?',
      tests: 'Audit trail of the summary each model call received',
    },
    {
      regime: 'UK GDPR / Data Protection Act 2018',
      question: 'Is the AI vendor a new processor of client personal data, and is that minimized?',
      tests: 'Whether raw ledgers ever leave your controlled storage',
    },
    {
      regime: 'FINMA outsourcing expectations (CH)',
      question: 'Is material client data being outsourced to a third-party cloud, and can you exit cleanly?',
      tests: 'BYOC boundary: you keep the store and the identity provider',
    },
    {
      regime: 'revFADP / nFADP (CH)',
      question: 'Where is client data processed, and does any cross-border disclosure occur per request?',
      tests: 'Content of the per-request summary and the model endpoint region',
    },
    {
      regime: 'DORA (EU)',
      question: 'Does the AI service add an ICT third-party dependency holding client data?',
      tests: 'Stateless inference hop vs a vendor-held warehouse',
    },
  ],
  checklistHeading: 'Five diligence questions to ask any AI vendor',
  checklist: [
    'Do raw client ledgers or statements leave our storage at any point — including for "fine-tuning" or "indexing"?',
    'What exactly is in the payload of a single model request, and can we inspect it?',
    'Is zero data retention contractual, and does it cover logs, abuse monitoring, and sub-processors?',
    'If your tenancy is breached or subpoenaed, what client data is in it?',
    'Can we keep our identity provider and storage, and remove you without a data migration?',
  ],
} as const;
