import type { Metadata } from 'next';
import SovereignPillarArticle from '@/app/components/learn/SovereignPillarArticle';

export const metadata: Metadata = {
  title: 'ZDR vs Single-Tenant VPC vs Edge: Where Client Data Lives When AI Runs',
  description:
    'Zero data retention APIs, single-tenant VPC SaaS, or client-side context compilation? An honest comparison of custody risk for AI over wealth and portfolio data — including when a warehouse still wins.',
  alternates: { canonical: 'https://www.openportfolio.co.uk/learn/edge-ingestion-vs-warehouse' },
  openGraph: {
    title: 'ZDR vs Single-Tenant VPC vs Edge for Wealth AI | Open Portfolio',
    description: 'Custody risk of AI deployment patterns over client portfolio data — with concessions.',
    url: 'https://www.openportfolio.co.uk/learn/edge-ingestion-vs-warehouse',
    type: 'article',
  },
};

export default function EdgeVsWarehousePage() {
  return (
    <SovereignPillarArticle
      articleSlug="edge-ingestion-vs-warehouse"
      breadcrumbLabel="ZDR vs VPC vs Edge"
      title="ZDR vs single-tenant VPC vs edge: where client data lives when AI runs"
      subtitle="Three ways wealth firms deploy AI over client portfolio data — pick the custody and liability model your risk committee can defend."
      body={[
        'Most AI vendor conversations in wealth management collapse into one question: while the model answers, where are the raw client ledgers, and who else holds a copy? The three common answers are a zero data retention (ZDR) API, a single-tenant VPC SaaS deployment, and client-side context compilation at the edge.',
        'Open Portfolio competes on the third. We concede the others where they fit: if your procurement already requires a hosted portfolio warehouse and your risk committee has signed that perimeter, a warehouse-first API may be simpler than a boundary retrofit.',
      ]}
      sections={[
        {
          heading: 'Zero data retention API vs client-side context compilation',
          paragraphs: [
            'A ZDR agreement means the model provider does not store your prompts or outputs. It does not stop the content from leaving your systems: every request still transmits whatever the prompt contains. If advisers paste holdings, names, or statements, each call is a disclosure that ZDR merely promises not to keep.',
            'Client-side context compilation changes what is sent, not just how long it is kept. Broker exports are parsed where they already are, and only a minimized, approved aggregate summary is built for each model request. ZDR on the model endpoint and edge compilation are complementary — the second shrinks what the first has to protect.',
          ],
        },
        {
          heading: 'Single-tenant VPC data custody risk',
          paragraphs: [
            'Single-tenant VPC SaaS isolates your data from other customers, but it is still a vendor-operated copy of client ledgers. For a DPO, that is a new processor and a second warehouse to audit, breach-test, and include in exit planning under outsourcing rules such as FINMA expectations or DORA ICT third-party requirements.',
            'Edge ingestion with a bring-your-own-cloud (BYOC) boundary keeps primary state in stores you already govern and treats the inference hop as stateless. You trade "one vendor lake for everything" for a smaller third-party blast radius on the AI path.',
          ],
        },
        {
          heading: 'When a client-ledger warehouse is still the right answer',
          paragraphs: [
            'A governed warehouse that already serves reporting and analytics is often correct; AI becomes one more consumer of a perimeter you have accepted. The edge pattern earns its place when adding AI would otherwise create a new store of client PII you cannot justify.',
          ],
        },
      ]}
      comparisonHeading="Comparison: ZDR API vs single-tenant VPC vs edge context compilation"
      ctaHref="/architecture"
      ctaLabel="Read the architecture"
      procurementFaqIndices={[0, 1, 4]}
      aeo={{
        definition:
          'Edge context compilation normalizes broker exports at the client or operator edge and sends only a minimized summary to a stateless model call; a client-ledger warehouse or single-tenant VPC mirrors holdings into a vendor-operated store that all downstream tools, including AI, read from.',
        limitation:
          'No deployment pattern removes regulatory accountability; Open Portfolio does not certify compliance and does not claim warehouses are always wrong.',
        sourceReceipt: '/architecture · /learn/stateless-edge-ingestion · @pocket-portfolio/importer',
        lastReviewed: '2026-12-05',
        comparisonRows: [
          {
            approach: 'Standard ZDR API',
            fitsWhen: 'Prompts carry no client identifiers or holdings',
            failsWhen: 'Advisers paste client rows; every request is still a disclosure',
          },
          {
            approach: 'Single-tenant VPC SaaS',
            fitsWhen: 'You accept vendor custody in exchange for managed retrieval',
            failsWhen: 'Your DPO rejects a new processor holding client ledgers',
          },
          {
            approach: 'Edge context compilation + BYOC (Open Portfolio)',
            fitsWhen: 'AI is the new liability; ledger custody must stay with the firm',
            failsWhen: 'You need one vendor-hosted truth for all reporting tools tomorrow',
          },
          {
            approach: 'Client-ledger warehouse',
            fitsWhen: 'Governed lake already exists; AI is another consumer',
            failsWhen: 'Adding AI would create a new PII warehouse you cannot justify',
          },
        ],
        siblingLinks: [
          { href: '/learn/ai-in-wealth-management', label: 'AI in wealth management' },
          { href: '/learn/open-portfolio-vs-portfolio-data-api', label: 'vs portfolio-data API' },
          { href: '/learn/stateless-edge-ingestion', label: 'Stateless edge ingestion' },
        ],
      }}
    />
  );
}
